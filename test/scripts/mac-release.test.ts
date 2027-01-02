import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, missingSecrets, parseKeychains, prepare, SECRETS } from '../../scripts/ci/mac-keychain.mjs';
import { claudeDirs, isOfficialRemote, parseReleaseArgs, preconditions, releaseState, remoteTagCommit } from '../../scripts/mac-fallback.mjs';
import { DRY_RUN_ENTITLEMENT, dryRunPlist, teamProblem, verifyRules } from '../../scripts/mac-release.mjs';
import { DRY_RUN_IDENTITY, ENTITLEMENTS, TEAM_ID, archProblem, notarize, parseIdentities, preflight, signatureProblems, type Runner } from '../../scripts/mac-signing.mjs';
import { parseSignArgs } from '../../scripts/sign-mac.mjs';
import { usualBinDirs } from '../../src/main/system/exec';
import { makeTagOrigin, type TagOrigin } from './tag-origin';

const ok = { code: 0, stdout: '', stderr: '' };
const A = 'A'.repeat(40);
const identities = (name: string, suffix = '') => `  1) ${A} "${name}"${suffix}\n     1 identities found`;

describe('a keychain other than the login one', () => {
  const env = { COA_MAC_NOTARY_KEYCHAIN: '/tmp/k.keychain-db' };
  it('is passed to every notarytool call', () => {
    const runner = vi.fn<Runner>((cmd) => (cmd === 'security' ? { ...ok, stdout: identities('Developer ID Application: Some One (T)') } : ok));
    expect(preflight({ release: true, env, runner })?.keychain).toBe('/tmp/k.keychain-db');
    expect(runner.mock.calls.at(-1)?.[1].slice(-2)).toEqual(['--keychain', '/tmp/k.keychain-db']);
    const submit = vi.fn<Runner>(() => ({ ...ok, stdout: JSON.stringify({ id: 'x', status: 'Accepted' }) }));
    notarize('a.dmg', 'p', submit, '/tmp/k.keychain-db');
    expect(submit.mock.calls[0][1]).toEqual(['notarytool', 'submit', 'a.dmg', '--keychain-profile', 'p', '--keychain', '/tmp/k.keychain-db', '--wait', '--output-format', 'json']);
  });
});

describe('the architecture of the app', () => {
  const lipo = (stdout: string, code = 0) => archProblem('Electron', () => ({ ...ok, code, stdout }));
  it('accepts arm64 only', () => {
    expect(lipo('arm64\n')).toBeNull();
    for (const archs of ['x86_64\n', 'x86_64 arm64\n', 'arm64e\n']) expect(lipo(archs)).toMatch(/not arm64 only/);
    expect(lipo('', 1)).toMatch(/not readable/);
  });
});

describe('dry run rules', () => {
  it('reads an identity that is not trusted', () => {
    expect(parseIdentities(identities(DRY_RUN_IDENTITY, ' (CSSMERR_TP_NOT_TRUSTED)'))).toEqual([{ hash: A, name: DRY_RUN_IDENTITY }]);
  });
  it('skips only what needs Apple', () => {
    expect(verifyRules(true).apple).toBe(false);
    expect(verifyRules(false).apple).toBe(true);
    const info = { authorities: [DRY_RUN_IDENTITY], teamId: null, runtime: false, adhoc: false, timestamp: null };
    expect(signatureProblems(info, { teamId: null, team: false })).toEqual(['no secure timestamp', 'no hardened runtime']);
    expect(signatureProblems(info, { teamId: null })).toContain('not the team of the disk image');
  });
  it('takes the dry run certificate only in a dry run, and only it there', () => {
    expect(verifyRules(true).authority(DRY_RUN_IDENTITY)).toBe(true);
    expect(verifyRules(true).authority('Developer ID Application: Some One (T)')).toBe(false);
    expect(verifyRules(false).authority(DRY_RUN_IDENTITY)).toBe(false);
    expect(verifyRules(false).authority('Developer ID Application: Some One (T)')).toBe(true);
  });
  it('adds one entitlement, which the shipped files do not have', () => {
    for (const file of Object.values(ENTITLEMENTS)) {
      const xml = fs.readFileSync(file, 'utf8');
      expect(xml).not.toContain(DRY_RUN_ENTITLEMENT);
      expect(dryRunPlist(xml)).toContain(`<key>${DRY_RUN_ENTITLEMENT}</key>\n  <true/>\n</dict>`);
    }
    expect(() => dryRunPlist('<plist/>')).toThrow(/not an entitlements plist/);
    expect(verifyRules(true).entitlements({ a: true })).toEqual({ a: true, [DRY_RUN_ENTITLEMENT]: true });
    expect(verifyRules(false).entitlements({ a: true })).toEqual({ a: true });
  });
  it('names a dry run file, and only it, dry-run-*', () => {
    expect(parseSignArgs(['a.app', 'out/dry-run-x.dmg', '--dry-run'])).toEqual({ appDir: 'a.app', dmg: 'out/dry-run-x.dmg', dryRun: true });
    expect(parseSignArgs(['a.app', 'out/x.dmg']).dryRun).toBe(false);
    expect(() => parseSignArgs(['a.app', 'out/x.dmg', '--dry-run'])).toThrow(/dry-run/);
    expect(() => parseSignArgs(['a.app', 'out/dry-run-x.dmg'])).toThrow(/dry-run/);
    expect(() => parseSignArgs(['a.app'])).toThrow(/usage/);
    expect(() => parseSignArgs(['a.app', 'x.dmg', '--other'])).toThrow(/usage/);
  });
});

describe('the team of the releases', () => {
  it('has the form of an Apple team id', () => {
    expect(TEAM_ID).toMatch(/^[A-Z0-9]{10}$/);
  });

  it('is the one a signature is held to by default', () => {
    expect(teamProblem(TEAM_ID)).toBeNull();
    for (const required of [true, false]) {
      expect(teamProblem('AAAAAAAAAA', { required })).toContain(`team is AAAAAAAAAA, not ${TEAM_ID}`);
      expect(teamProblem(null, { required })).toContain(`team is none, not ${TEAM_ID}`);
    }
  });

  it('is required only where asked, and must match once set', () => {
    expect(teamProblem('T', { expected: null })).toBeNull();
    expect(teamProblem('T', { expected: null, required: true })).toBe('TEAM_ID is not set in scripts/mac-signing.mjs');
    expect(teamProblem('T', { expected: 'T', required: true })).toBeNull();
    expect(teamProblem('U', { expected: 'T' })).toMatch(/team is U, not T/);
    expect(teamProblem(null, { expected: 'T' })).toMatch(/team is none, not T/);
  });

  // The options are read before anything macOS only, so this runs everywhere.
  it('is not asked of a dry run', () => {
    const r = spawnSync(process.execPath, ['scripts/verify-mac-release.mjs', 'package.json', '--dry-run', '--require-team'], { encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/usage/);
  });
});

describe('the temporary keychain', () => {
  const secrets = Object.fromEntries(SECRETS.map((name) => [name, name === 'MAC_CERTIFICATE_P12_BASE64' ? 'cDEy' : `value of ${name}`]));
  let temp: string;
  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-keychain-'));
  });
  afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

  const fake = (found: (calls: string[][]) => string = () => identities('Developer ID Application: Some One (T)')) => {
    const calls: string[][] = [];
    const runner: Runner = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'list-keychains' && !args.includes('-s')) return { ...ok, stdout: '    "/login.keychain-db"\n' };
      if (args[0] === 'find-identity') return { ...ok, stdout: found(calls) };
      return ok;
    };
    return { calls, runner };
  };
  const keyFiles = () => fs.readdirSync(temp).filter((n) => n.startsWith('coa-keys-'));

  it('names the missing secrets, and refuses a dry run that has one', async () => {
    expect(missingSecrets({ ...secrets, MAC_NOTARY_KEY_ID: '' })).toEqual(['MAC_NOTARY_KEY_ID']);
    const { calls, runner } = fake();
    await expect(prepare({ env: { RUNNER_TEMP: temp, MAC_NOTARY_KEY_ID: 'x' }, runner })).rejects.toThrow(
      'missing secrets: MAC_CERTIFICATE_P12_BASE64, MAC_CERTIFICATE_PASSWORD, MAC_NOTARY_KEY_P8, MAC_NOTARY_ISSUER_ID',
    );
    await expect(prepare({ env: { RUNNER_TEMP: temp, MAC_NOTARY_KEY_ID: 'x' }, dryRun: true, runner })).rejects.toThrow(/takes no secret/);
    expect(calls).toEqual([]);
  });

  it('imports for codesign only, stores the notary key, deletes the key files and gives no secret on', async () => {
    const { calls, runner } = fake();
    const vars = await prepare({ env: { ...secrets, RUNNER_TEMP: temp }, runner });
    const keychain = path.join(temp, 'coa-signing.keychain-db');
    expect(vars).toEqual({ COA_MAC_SIGN_IDENTITY: A, COA_MAC_NOTARY_PROFILE: 'ceo-of-agents-notary', COA_MAC_NOTARY_KEYCHAIN: keychain });
    const call = (name: string) => calls.find((c) => c.includes(name)) ?? [];
    expect(call('import')).toEqual(expect.arrayContaining(['-T', '/usr/bin/codesign', '-x']));
    expect(call('import')).not.toContain('-A');
    expect(call('set-key-partition-list')).toContain('apple-tool:,apple:,codesign:');
    expect(calls.find((c) => c[1] === 'list-keychains' && c.includes('-s'))?.slice(-2)).toEqual([keychain, '/login.keychain-db']);
    expect(call('store-credentials').slice(-2)).toEqual(['--keychain', keychain]);
    expect(keyFiles()).toEqual([]);

    calls.length = 0;
    cleanup({ env: { RUNNER_TEMP: temp }, runner });
    expect(calls[0]).toEqual(['security', 'list-keychains', '-d', 'user', '-s', '/login.keychain-db']);
    cleanup({ env: { RUNNER_TEMP: temp }, runner });
    expect(calls).toHaveLength(1);
  });

  it('deletes the key files when a step fails', async () => {
    const runner: Runner = (_cmd, args) => (args[0] === 'import' ? { ...ok, code: 1, stderr: 'wrong password' } : ok);
    await expect(prepare({ env: { ...secrets, RUNNER_TEMP: temp }, runner })).rejects.toThrow('security import failed: wrong password');
    expect(keyFiles()).toEqual([]);
  });

  it('imports the intermediate only when needed, and only the expected one', async () => {
    const { calls, runner } = fake(() => '     0 valid identities found');
    const fetchFile = vi.fn(async () => Buffer.from('not it'));
    await expect(prepare({ env: { ...secrets, RUNNER_TEMP: temp }, runner, fetchFile })).rejects.toThrow(/not the expected certificate/);
    expect(calls.filter((c) => c[1] === 'import')).toHaveLength(1);
    expect(keyFiles()).toEqual([]);
  });

  it('reads the search list', () => {
    expect(parseKeychains('    "/a b/login.keychain-db"\n    "/Library/Keychains/System.keychain"\n')).toEqual(['/a b/login.keychain-db', '/Library/Keychains/System.keychain']);
  });
});

describe('release:mac', () => {
  const head = 'c'.repeat(40);
  const answers: Record<string, string> = {
    'git tag': 'v1.2.3',
    'git status': '',
    'git remote': 'https://github.com/ceo-of-agents/ceo-of-agents-desktop.git',
    'git rev-parse': head,
    'git ls-remote': `${'d'.repeat(40)}\trefs/tags/v1.2.3\n${head}\trefs/tags/v1.2.3^{}`,
    'security find-identity': identities('Developer ID Application: Some One (T)'),
  };
  const check = (change: Record<string, string | null> = {}, options: { upload?: boolean; platform?: string; arch?: string; teamId?: string | null } = {}) => {
    const calls: string[] = [];
    const runner: Runner = (cmd, args) => {
      const key = `${cmd.endsWith('/claude') ? 'claude' : cmd} ${args[0]}`;
      calls.push(key);
      const answer = key in change ? change[key] : answers[key];
      return answer === null ? { ...ok, code: 1 } : { ...ok, stdout: answer ?? '' };
    };
    const run = () => preconditions({ version: '1.2.3', platform: 'darwin', arch: 'arm64', env: {}, runner, teamId: 'T', ...options });
    return { calls, run };
  };

  it('knows its options', () => {
    expect(parseReleaseArgs([])).toEqual({ upload: true, yes: false });
    expect(parseReleaseArgs(['--no-upload', '--yes'])).toEqual({ upload: false, yes: true });
    expect(() => parseReleaseArgs(['--force'])).toThrow(/unknown option/);
  });
  it('passes on a clean clone of the tag', () => {
    expect(check().run()).toMatchObject({ tag: 'v1.2.3', signing: { identity: A } });
  });
  it('needs no gh without an upload', () => {
    const { calls, run } = check({ 'gh --version': null }, { upload: false });
    run();
    expect(calls.filter((c) => c.startsWith('gh'))).toEqual([]);
  });
  it('stops at the first thing that is wrong', () => {
    expect(check({}, { platform: 'linux' }).run).toThrow(/Apple Silicon/);
    expect(check({}, { arch: 'x64' }).run).toThrow(/Apple Silicon/);
    expect(check({ 'git tag': 'v1.2.2' }).run).toThrow(/HEAD is not the tag v1\.2\.3/);
    expect(check({ 'git status': ' M package.json' }).run).toThrow(/not clean/);
    expect(check({ 'git remote': 'https://github.com/someone/ceo-of-agents-desktop.git' }).run).toThrow(/origin is not/);
    expect(check({ 'git ls-remote': `${'e'.repeat(40)}\trefs/tags/v1.2.3` }).run).toThrow(/not the one on origin/);
    expect(check({ 'git ls-remote': '' }).run).toThrow(/not there/);
    expect(check({ 'gh --version': null }).run).toThrow(/gh is not installed/);
    expect(check({ 'gh auth': null }).run).toThrow(/gh is not signed in/);
    expect(check({ 'gh api': 'false' }).run).toThrow(/published release of v1\.2\.3 exists/);
    expect(check({ 'security find-identity': '' }).run).toThrow(/no "Developer ID Application"/);
    expect(check({ 'xcrun notarytool': null }).run).toThrow(/notary credentials/);
  });
  it('refuses a commit that is not on main', () => {
    expect(check({ 'git fetch': null }).run).toThrow(/git fetch .* failed/);
    expect(check({ 'git merge-base': null }).run).toThrow('the commit of v1.2.3 is not on main');
    const broken: Runner = (cmd, args) =>
      args[0] === 'merge-base' ? { code: 128, stdout: '', stderr: 'bad object' } : { ...ok, stdout: answers[`${cmd} ${args[0]}`] ?? '' };
    expect(() => preconditions({ upload: false, version: '1.2.3', platform: 'darwin', arch: 'arm64', env: {}, runner: broken, teamId: null })).toThrow(
      'git merge-base failed: bad object',
    );
  });
  it('uploads nothing without a team, and signs only with a certificate of that team', () => {
    const unset = check({}, { teamId: null });
    expect(unset.run).toThrow(/TEAM_ID is not set/);
    expect(unset.calls).toEqual([]);
    expect(check({}, { teamId: null, upload: false }).run()).toMatchObject({ tag: 'v1.2.3' });
    for (const upload of [true, false]) expect(check({}, { teamId: 'OTHER', upload }).run).toThrow(/signing certificate: the team is T, not OTHER/);
    // With no team passed, the releases' own is the one asked for.
    expect(check({}, { teamId: undefined }).run).toThrow(`signing certificate: the team is T, not ${TEAM_ID}`);
    const theirs = identities(`Developer ID Application: Some One (${TEAM_ID})`);
    expect(check({ 'security find-identity': theirs }, { teamId: undefined }).run()).toMatchObject({ tag: 'v1.2.3' });
  });
  it('needs Claude Code where the app looks for it, before anything else', () => {
    expect(claudeDirs('/Users/x')).toEqual(usualBinDirs('/Users/x', 'darwin', {}));
    const lookup = (found: (cmd: string) => number | null) => {
      const runner: Runner = (cmd, args) => {
        if (cmd === '/bin/zsh') return { ...ok, stdout: '/nvm/bin/claude\n' };
        if (cmd.endsWith('/claude')) return { ...ok, code: found(cmd) };
        return { ...ok, stdout: answers[`${cmd} ${args[0]}`] ?? '' };
      };
      return () => preconditions({ upload: false, version: '1.2.3', platform: 'darwin', arch: 'arm64', env: {}, runner, teamId: null });
    };
    const missing = /Claude Code is not installed \(https:\/\/claude\.com\/claude-code\): the smoke test needs it/;
    expect(lookup(() => null)).toThrow(missing);
    expect(lookup((cmd) => (cmd === '/nvm/bin/claude' ? 0 : null))).not.toThrow();
    expect(lookup((cmd) => (cmd.endsWith('/.claude/local/claude') ? 0 : null))).not.toThrow();
    expect(lookup((cmd) => (cmd === '/usr/local/bin/claude' ? 1 : null))).toThrow(missing);
  });

  // Real git, in the clone the fallback asks for: shallow, of the tag only.
  describe.skipIf(process.platform === 'win32')('in a --depth 1 clone of the tag', () => {
    let origin: TagOrigin;
    beforeAll(() => {
      origin = makeTagOrigin();
    });
    afterAll(() => origin.remove());
    const runIn = (tag: string) => {
      const cwd = origin.clone(tag, ['--depth', '1']);
      expect(spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd, encoding: 'utf8', env: origin.env }).stdout.trim()).toBe('true');
      const runner: Runner = (cmd, args) => {
        // Only the address is made up: the clone's own is a folder.
        if (cmd === 'git' && args[0] === 'remote') return { ...ok, stdout: answers['git remote'] };
        if (cmd !== 'git') return { ...ok, stdout: answers[`${cmd} ${args[0]}`] ?? '' };
        const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: origin.env });
        return { code: r.status, stdout: r.stdout, stderr: r.stderr };
      };
      return () => preconditions({ upload: false, version: tag.slice(1), platform: 'darwin', arch: 'arm64', env: {}, runner, teamId: null });
    };

    it('passes a tag on main and refuses one off main', () => {
      expect(runIn('v1.0.0')).not.toThrow();
      expect(runIn('v2.0.0')).toThrow('the commit of v2.0.0 is not on main');
    });
  });
  it('knows the official repository and the commit of a tag', () => {
    expect(isOfficialRemote('git@github.com:ceo-of-agents/ceo-of-agents-desktop.git')).toBe(true);
    expect(isOfficialRemote('https://github.com/ceo-of-agents/ceo-of-agents-desktop')).toBe(true);
    expect(isOfficialRemote('https://github.com.example.org/ceo-of-agents/ceo-of-agents-desktop')).toBe(false);
    expect(isOfficialRemote('https://github.com/ceo-of-agents/ceo-of-agents-desktop-fork')).toBe(false);
    expect(remoteTagCommit(`${head}\trefs/tags/v1.2.3\n`, 'v1.2.3')).toBe(head);
  });
  it('reuses one draft and nothing else', () => {
    expect(releaseState('', 'v1.2.3')).toBe('none');
    expect(releaseState('true\n', 'v1.2.3')).toBe('draft');
    expect(() => releaseState('true\ntrue', 'v1.2.3')).toThrow(/several draft/);
    expect(() => releaseState('true\nfalse', 'v1.2.3')).toThrow(/published/);
  });
});
