import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { SECRETS } from '../../scripts/ci/mac-keychain.mjs';
import { makeTagOrigin, type TagOrigin } from './tag-origin';

interface Step {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  if?: string;
  with?: Record<string, unknown>;
}
interface Job {
  needs?: string | string[];
  if?: string;
  strategy?: { 'fail-fast'?: boolean; matrix?: { part?: number[] } };
  uses?: string;
  environment?: string;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  'runs-on'?: string;
  'timeout-minutes'?: number;
  steps?: Step[];
}
const text = fs.readFileSync('.github/workflows/release.yml', 'utf8');
const workflow = parse(text) as { on: Record<string, unknown>; jobs: Record<string, Job> };
const KEYCHAIN_STEP = 'Prepare the signing keychain';

describe('the Release workflow', () => {
  it('never runs on a pull request', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['push', 'workflow_dispatch']);
  });

  it('runs test, build and sign on Intel by default, pages and start on Apple Silicon', () => {
    const { inputs } = workflow.on.workflow_dispatch as { inputs: Record<string, { default?: unknown; options?: string[] }> };
    expect(inputs.macos_runner).toMatchObject({ default: 'macos-26-intel', options: ['macos-26-intel', 'macos-15-intel', 'macos-26', 'macos-15'] });
    expect(inputs.start_runner).toMatchObject({ default: 'macos-26', options: ['macos-26', 'macos-15'] });
    const on = (job: string) => workflow.jobs[job]['runs-on'];
    expect(on('build')).toBe("${{ inputs.macos_runner || 'macos-26-intel' }}");
    expect(on('sign')).toBe(on('build'));
    expect(on('test')).toBe(on('build'));
    expect(on('start')).toBe("${{ inputs.start_runner || 'macos-26' }}");
    expect(on('pages')).toBe(on('start'));
    expect(workflow.jobs.pages['timeout-minutes']).toBe(30);
    expect(workflow.jobs.build['timeout-minutes']).toBe(60);
    expect(workflow.jobs.test['timeout-minutes']).toBe(60);
  });

  it('runs the whole suite in parts beside build, and signs only when both pass', () => {
    const { test, build, sign } = workflow.jobs;
    const runs = (job: Job) => (job.steps ?? []).map((s) => s.run ?? '').join('\n');
    expect(test.strategy).toEqual({ 'fail-fast': false, matrix: { part: [1, 2, 3, 4] } });
    expect(runs(test)).toContain('npx vitest run --shard=${{ matrix.part }}/${{ strategy.job-total }}');
    expect(runs(build)).toContain('npm run lint');
    expect(runs(build)).not.toMatch(/npm run check|npm test|vitest|test:pages/);
    // Both skipped in the fallback; with no `if` of their own, sign and start are then skipped too.
    for (const job of [test, build]) expect([job.needs, job.if]).toEqual(['version', "${{ needs.version.outputs.fallback != 'true' }}"]);
    expect(sign.needs).toEqual(['version', 'build', 'test']);
    expect(sign.if).toBeUndefined();
    expect(workflow.jobs.start.if).toBeUndefined();
  });

  it('attacks the isolated pages in a job of its own, which sign does not wait for', () => {
    const { pages, sign } = workflow.jobs;
    expect((pages.steps ?? []).map((s) => s.run ?? '')).toContain('npm run test:pages');
    expect([pages.needs, pages.if, pages.environment]).toEqual(['version', "${{ needs.version.outputs.fallback != 'true' }}", undefined]);
    expect(sign.needs).not.toContain('pages');
  });

  // The condition of `release`, evaluated: which results of the jobs before it let it publish.
  it('cannot publish when pages, start, test or sign did not succeed', () => {
    const { sign, start, release } = workflow.jobs;
    // With no `if` of their own, a failed test skips sign, and a skipped or failed sign skips start.
    expect([sign.needs, sign.if, start.needs, start.if]).toEqual([['version', 'build', 'test'], undefined, ['version', 'sign'], undefined]);
    expect(release.needs).toEqual(expect.arrayContaining(['sign', 'pages', 'start']));
    const condition = (release.if ?? '').replace(/^\$\{\{|\}\}$/g, '').replace(/needs\.([\w-]+)/g, "needs['$1']");
    const publishes = (results: Record<string, string>, fallback = 'false', publish = 'true') => {
      const needs: Record<string, unknown> = { version: { outputs: { publish, fallback } } };
      for (const job of ['build', 'sign', 'pages', 'start', 'check-mac', 'build-windows']) needs[job] = { result: results[job] ?? 'success' };
      return new Function('needs', 'cancelled', `return ${condition}`)(needs, () => false) as boolean;
    };
    expect(publishes({})).toBe(true);
    expect(publishes({}, 'false', 'false')).toBe(false);
    for (const result of ['failure', 'skipped', 'cancelled']) {
      expect(publishes({ pages: result }), `pages ${result}`).toBe(false);
      expect(publishes({ start: result }), `start ${result}`).toBe(false);
      expect(publishes({ 'build-windows': result }), `build-windows ${result}`).toBe(false);
    }
    // The fallback skips the Mac jobs, but for check-mac, which it cannot do without.
    const skipped = { build: 'skipped', sign: 'skipped', pages: 'skipped', start: 'skipped' };
    expect(publishes(skipped, 'true')).toBe(true);
    for (const result of ['failure', 'skipped', 'cancelled']) {
      expect(publishes({ ...skipped, 'check-mac': result }, 'true'), `check-mac ${result}`).toBe(false);
    }
    // A normal run skips check-mac.
    expect(publishes({ 'check-mac': 'skipped' })).toBe(true);
  });

  it('binds the signed .dmg with a hash that start and release check', () => {
    const { sign, start, release } = workflow.jobs;
    const steps = (job: Job) => job.steps ?? [];
    const at = (job: Job, what: RegExp) => steps(job).findIndex((s) => what.test(`${s.name ?? ''} ${s.uses ?? ''} ${s.run ?? ''}`));
    expect(sign.outputs).toEqual({ sha256: '${{ steps.hash.outputs.sha256 }}' });
    const hash = steps(sign).findIndex((s) => s.id === 'hash');
    expect(steps(sign)[hash].run).toMatch(/shasum -a 256 "out\/\$DMG\.dmg"[\s\S]*sha256=.*GITHUB_OUTPUT/);
    expect(at(sign, /Delete the signing keychain/)).toBeLessThan(hash);
    expect(hash).toBeLessThan(at(sign, /upload-artifact/));

    for (const [job, tool] of [[start, 'shasum -a 256 -c -'], [release, 'sha256sum -c -']] as const) {
      const check = at(job, /against the hash from sign/);
      expect(steps(job)[check].env?.SHA256).toBe('${{ needs.sign.outputs.sha256 }}');
      expect(steps(job)[check].run).toContain(tool);
      expect(steps(job)[check].run).toContain('$SHA256  ');
      expect(steps(job)[check - 1].uses).toMatch(/^actions\/download-artifact@/);
    }
    expect(start.needs).toContain('sign');
    expect(at(start, /against the hash from sign/)).toBeLessThan(at(start, /claude\.ai\/install\.sh/));
    const inRelease = at(release, /against the hash from sign/);
    expect(steps(release)[inRelease].if).toBe("needs.version.outputs.fallback != 'true'");
    expect(steps(release)[inRelease].run).toContain('[ -n "$SHA256" ] ||');
    // Nothing else is downloaded into the folder after the check.
    expect(steps(release).slice(inRelease + 1).some((s) => s.uses)).toBe(false);
  });

  it('keeps the artifacts for longer than an approval can take', () => {
    const windows = parse(fs.readFileSync('.github/workflows/build-windows.yml', 'utf8')) as typeof workflow;
    const days = (job: Job) => (job.steps ?? []).find((s) => s.uses?.startsWith('actions/upload-artifact@'))?.with?.['retention-days'];
    expect([days(workflow.jobs.build), days(workflow.jobs.sign), days(windows.jobs.installer)]).toEqual([35, 35, 35]);
  });

  it("publishes only a tag's commit that is on main", () => {
    const steps = workflow.jobs.version.steps ?? [];
    expect(steps[0].with?.['fetch-depth']).toBe(0);
    const ancestor = steps.findIndex((s) => s.run?.includes('merge-base --is-ancestor HEAD origin/main'));
    expect(ancestor).toBeGreaterThan(steps.findIndex((s) => s.id === 'resolve'));
    expect(steps[ancestor].if).toBe("steps.resolve.outputs.publish == 'true'");
  });

  it('checks the .dmg of the fallback on a Mac with nothing third party, the token in one step', () => {
    const job = workflow.jobs['check-mac'];
    const steps = job.steps ?? [];
    expect([job.needs, job.if]).toEqual(['version', "${{ needs.version.outputs.fallback == 'true' }}"]);
    expect([job['runs-on'], job['timeout-minutes']]).toEqual(["${{ inputs.macos_runner || 'macos-26-intel' }}", 20]);
    expect(job.permissions).toEqual({ contents: 'write' });
    expect(job.environment).toBeUndefined();
    expect(JSON.stringify(job)).not.toContain('secrets');
    expect(steps.filter((s) => s.uses).map((s) => s.uses?.split('@')[0])).toEqual(['actions/checkout']);
    expect(steps[0].with).toEqual({ 'persist-credentials': false });
    for (const step of steps) expect(step.run ?? '').not.toMatch(/\b(npm|npx|pnpm|yarn|brew|curl|pip)\b/);
    const token = steps.filter((s) => JSON.stringify(s).includes('github.token'));
    expect(token).toHaveLength(1);
    expect(token[0].run).toContain('isDraft');
    expect(token[0].run).toContain('$MAC_SHA256  release/CEO-of-Agents-$VERSION.dmg" | shasum -a 256 -c -');
    expect(steps.at(-1)?.run).toBe('node scripts/verify-mac-release.mjs "release/CEO-of-Agents-$VERSION.dmg" --require-team');
    expect(workflow.jobs.release.needs).toContain('check-mac');
  });

  // The script of the step, run in a full clone as the runner's checkout is (real git).
  describe.skipIf(process.platform === 'win32')('the commit on main', () => {
    const script = workflow.jobs.version.steps?.find((s) => s.run?.includes('merge-base'))?.run ?? '';
    let origin: TagOrigin;
    beforeAll(() => {
      origin = makeTagOrigin();
    });
    afterAll(() => origin.remove());
    const runOn = (tag: string) => {
      const dir = origin.clone(tag);
      return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { cwd: dir, encoding: 'utf8', env: { ...origin.env, TAG: tag } });
    };

    it('lets a tag on main through and refuses one off main', () => {
      expect(runOn('v1.0.0').status).toBe(0);
      const off = runOn('v2.0.0');
      expect(off.status).toBe(1);
      expect(off.stdout).toMatch(/::error::The commit of v2\.0\.0 is not on main/);
    });
  });

  it('puts the arm64 Electron in after lint and before packaging', () => {
    const runs = (workflow.jobs.build.steps ?? []).map((s) => s.run ?? '');
    const at = (what: string) => runs.findIndex((r) => r.includes(what));
    const swap = at('ELECTRON_INSTALL_ARCH=arm64');
    expect(runs[swap]).toContain('rm -rf node_modules/electron/dist');
    expect(at('npm run lint')).toBeLessThan(swap);
    expect(swap).toBeLessThan(at('npm run package:mac'));
  });

  it('blocks the Python cache before any signing', () => {
    const script = fs.readFileSync('scripts/package-mac.mjs', 'utf8');
    const block = script.indexOf('blockPycache(join(');
    expect(block).toBeGreaterThan(0);
    for (const signing of ["sh('codesign'", 'releaseApp({']) expect(script.indexOf(signing)).toBeGreaterThan(block);
  });

  it('gives the signing secrets to the keychain step of sign only', () => {
    const where: string[] = [];
    const visit = (value: unknown, at: string) => {
      if (typeof value === 'string') {
        for (const m of value.matchAll(/secrets\.(\w+)/g)) if (m[1] !== 'SITE_PR_TOKEN') where.push(`${at}:${m[1]}`);
        if (/secrets\s*\[|toJSON\(secrets|^inherit$/i.test(value)) where.push(`${at}:all`);
      } else if (value && typeof value === 'object') {
        for (const [key, inner] of Object.entries(value)) visit(inner, `${at}/${(value as Step[])[Number(key)]?.name ?? key}`);
      }
    };
    visit(workflow, '');
    expect(where.sort()).toEqual(SECRETS.map((name) => `/jobs/sign/steps/${KEYCHAIN_STEP}/env/${name}:${name}`).sort());
  });

  it('runs nothing third party in sign', () => {
    const steps = workflow.jobs.sign.steps ?? [];
    for (const step of steps) {
      if (step.uses) expect(step.uses).toMatch(/^actions\/(checkout|download-artifact|upload-artifact)@/);
      expect(step.run ?? '').not.toMatch(/\b(npm|npx|pnpm|yarn|brew|curl|pip)\b/);
    }
    expect(workflow.jobs.sign.environment).toContain("'mac-signing'");
  });

  it('keeps the signing scripts to node built-ins', () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\b[^;]*?from\s+'([^']+)';/gm)) {
        if (m[1].startsWith('.')) visit(path.join(path.dirname(file), m[1]));
        else expect(m[1], `${file} imports ${m[1]}`).toMatch(/^node:/);
      }
    };
    for (const file of ['scripts/sign-mac.mjs', 'scripts/ci/mac-keychain.mjs', 'scripts/verify-mac-release.mjs', 'scripts/release-mac.mjs']) visit(file);
    expect(seen.size).toBeGreaterThan(5);
  });

  it('pins every action to a commit, but the own-org reusable workflow', () => {
    for (const name of ['release.yml', 'build-windows.yml']) {
      const uses = [...fs.readFileSync(`.github/workflows/${name}`, 'utf8').matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)].map((m) => m[1]);
      expect(uses.length).toBeGreaterThan(0);
      for (const ref of uses) {
        if (ref.startsWith('./') || ref.startsWith('ceo-of-agents/ceo-of-agents.github.io/.github/workflows/')) continue;
        expect(ref).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });

  // The script of the first job, run as the runner would (bash): what each kind of run does.
  describe.skipIf(process.platform === 'win32')('resolving a run', () => {
    const script = workflow.jobs.version.steps?.find((s) => s.id === 'resolve')?.run ?? '';
    const resolve = (env: Record<string, string>) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-version-'));
      try {
        fs.writeFileSync(path.join(dir, 'package.json'), '{"version":"1.2.3"}');
        const output = path.join(dir, 'output');
        const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
          cwd: dir,
          encoding: 'utf8',
          env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, EVENT: 'workflow_dispatch', PUBLISH_INPUT: 'false', REF_TYPE: 'branch', REF_NAME: 'main', MAC_SHA256: '', ...env },
        });
        if (r.status !== 0) return { error: r.stdout.trim() };
        return Object.fromEntries(fs.readFileSync(output, 'utf8').trim().split('\n').map((l) => l.split('=')));
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    };
    const tag = { REF_TYPE: 'tag', REF_NAME: 'v1.2.3' };
    const published = { version: '1.2.3', tag: 'v1.2.3', publish: 'true', fallback: 'false', dmg: 'CEO-of-Agents-1.2.3' };
    const dry = { version: '1.2.3', tag: '', publish: 'false', fallback: 'false', dmg: 'dry-run-CEO-of-Agents-1.2.3' };
    const sha = 'a'.repeat(64);

    it('publishes on a tag push and on a publishing manual run from the tag', () => {
      expect(resolve({ EVENT: 'push', PUBLISH_INPUT: '', ...tag })).toEqual(published);
      expect(resolve({ PUBLISH_INPUT: 'true', ...tag })).toEqual(published);
    });
    it('is a dry run without publish, on a branch or a tag', () => {
      expect(resolve({})).toEqual(dry);
      expect(resolve(tag)).toEqual(dry);
    });
    it('is the fallback with a hash', () => {
      expect(resolve({ PUBLISH_INPUT: 'true', MAC_SHA256: sha, ...tag })).toEqual({ ...published, fallback: 'true' });
    });
    it('refuses wrong input', () => {
      expect(resolve({ PUBLISH_INPUT: 'true' }).error).toMatch(/publish needs a run on a tag/);
      expect(resolve({ PUBLISH_INPUT: 'true', REF_TYPE: 'branch', REF_NAME: 'v1.2.3' }).error).toMatch(/publish needs a run on a tag/);
      expect(resolve({ PUBLISH_INPUT: 'true', REF_TYPE: 'tag', REF_NAME: 'v1.2.3-rc1' }).error).toMatch(/not of the form/);
      expect(resolve({ PUBLISH_INPUT: 'true', REF_TYPE: 'tag', REF_NAME: 'v1.2.4' }).error).toMatch(/does not match/);
      expect(resolve({ MAC_SHA256: sha, ...tag }).error).toMatch(/needs publish=true/);
      expect(resolve({ PUBLISH_INPUT: 'true', MAC_SHA256: 'abc', ...tag }).error).toMatch(/not a SHA-256/);
    });
  });
});
