// The skill detail's own operations: deleting a waiting skill, plugin on and off (and which plugins are required), showing a skill in
// the file manager, and copying a plugin skill into an org without a role. Temp folders only; the CLI is a stub that records its calls.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseSkillsYaml } from '../../src/shared/skills-yaml';
import { deletePendingSkill, requiredPluginIds, setPluginEnabled } from '../../src/main/skills/detail-ops';
import { connectSkill, type OpsDeps } from '../../src/main/skills/org-ops';
import { SkillRecords } from '../../src/main/skills/records';
import { fingerprintOfFolder } from '../../src/main/skills/scan';
import { SkillsService } from '../../src/main/skills/service';
import { parsePluginList } from '../../src/main/skills/sources';
import { makeEnv, makeSkill, ok, ORG_YAML, read, rm, write, type TestEnv } from './helpers';

const posixOnly = process.platform === 'win32';
const OWN = 'ceo-of-agents@ceo-of-agents';
const FP = `sha256:${'ab'.repeat(32)}`;
let e: TestEnv;
let hq: string;
beforeEach(() => {
  e = makeEnv(2);
  hq = e.hqs[0].hqPath;
});
afterEach(() => rm(e.tmp));

const pluginJson = (items: object[]) => JSON.stringify(items);
const LIST = [
  { id: OWN, version: '0.34.0', scope: 'user', enabled: true, installPath: '' },
  { id: 'delta-pack@claude-plugins-official', version: '1.2.0', scope: 'user', enabled: true, installPath: '' },
  { id: 'gamma-pack@claude-plugins-official', version: '1.0.0', scope: 'user', enabled: false, installPath: '' },
];
const MARKETS = new Map([
  ['ceo-of-agents', 'ceo-of-agents/ceo-of-agents-core'],
  ['claude-plugins-official', 'anthropics/claude-plugins-official'],
]);
const plugins = (list = LIST) => parsePluginList(pluginJson(list.map((p) => ({ ...p, installPath: path.join(e.tmp, 'plugins', p.id.split('@')[0]) }))), MARKETS)!;
const pendingDir = () => path.join(e.dataDir, 'skills', 'pending');
const rolesYaml = (...refs: string[]) => `schema: skills/1\nroles:\n  engineering:\n    skills:\n${refs.map((r) => `      - ${r}\n`).join('')}`;

describe('delete a skill waiting to be added', () => {
  it('removes only that folder, its import record and the stored check of its content; other pending skills stay', () => {
    makeSkill(pendingDir(), 'brand-review', { files: { 'notes.md': 'n' } });
    makeSkill(pendingDir(), 'other');
    const records = new SkillRecords(e.dataDir);
    records.setPendingMeta('brand-review', { kind: 'folder', ref: 'folder/brand-review', added: '2026-12-05' });
    records.setPendingMeta('other', { kind: 'folder', ref: 'folder/other', added: '2026-12-05' });
    const hash = fingerprintOfFolder(path.join(pendingDir(), 'brand-review'))!;
    expect(records.saveCheck('claude', 'folder/brand-review', { status: 'passed', date: '2026-12-05T10:00:00Z', by: 'app-check', fingerprint: hash })).toBe(true);
    expect(records.saveCheck('claude', 'folder/other', { status: 'passed', date: '2026-12-05T10:00:00Z', by: 'app-check', fingerprint: FP })).toBe(true);
    expect(deletePendingSkill(e.env, 'brand-review')).toEqual({ ok: true });
    expect(fs.existsSync(path.join(pendingDir(), 'brand-review'))).toBe(false);
    expect(fs.existsSync(path.join(pendingDir(), 'other', 'SKILL.md'))).toBe(true);
    expect(records.getPendingMeta('brand-review')).toBeUndefined();
    expect(records.getPendingMeta('other')).toBeDefined();
    expect(records.checksFor('claude', 'folder/brand-review')).toEqual([]);
    expect(records.checksFor('claude', 'folder/other')).toHaveLength(1);
  });
  it('leaves an org copy that points at personal/<name> untouched', () => {
    makeSkill(pendingDir(), 'brand-review');
    makeSkill(path.join(hq, '.claude', 'skills'), 'brand-review');
    write(path.join(hq, 'company', 'skills.yaml'), 'schema: skills/1\ncopies:\n  brand-review:\n    origin: { kind: personal, provider: claude, ref: personal/brand-review, fingerprint: "sha256:' + 'ab'.repeat(32) + '" }\n    copied: "2026-12-01"\n');
    const before = read(path.join(hq, 'company', 'skills.yaml'));
    expect(deletePendingSkill(e.env, 'brand-review')).toEqual({ ok: true });
    expect(read(path.join(hq, 'company', 'skills.yaml'))).toBe(before);
    expect(fs.existsSync(path.join(hq, '.claude', 'skills', 'brand-review', 'SKILL.md'))).toBe(true);
  });
  it('refuses bad names, a missing skill and anything that is not a plain folder', () => {
    makeSkill(pendingDir(), 'real');
    for (const bad of ['../real', 'Real', 'a/b', '', '..', 'x\0y', 5 as unknown as string, null as unknown as string]) expect(deletePendingSkill(e.env, bad), String(bad)).toEqual({ ok: false, reason: 'badName' });
    expect(deletePendingSkill(e.env, 'nothing')).toEqual({ ok: false, reason: 'unknownSkill' });
    write(path.join(pendingDir(), 'afile'), 'x');
    expect(deletePendingSkill(e.env, 'afile')).toEqual({ ok: false, reason: 'unknownSkill' });
    expect(fs.existsSync(path.join(pendingDir(), 'afile'))).toBe(true);
  });
  it('never follows a folder that is a link: the target keeps its files', () => {
    if (posixOnly) return;
    const target = path.join(e.tmp, 'precious');
    write(path.join(target, 'SKILL.md'), 'x');
    fs.mkdirSync(pendingDir(), { recursive: true });
    fs.symlinkSync(target, path.join(pendingDir(), 'linked'));
    expect(deletePendingSkill(e.env, 'linked')).toEqual({ ok: false, reason: 'symlink' });
    expect(fs.existsSync(path.join(target, 'SKILL.md'))).toBe(true);
    expect(fs.lstatSync(path.join(pendingDir(), 'linked')).isSymbolicLink()).toBe(true);
  });
  it('goes through the service too', () => {
    makeSkill(pendingDir(), 'brand-review');
    const svc = new SkillsService(e.env);
    expect(svc.deletePendingSkill('brand-review')).toEqual({ ok: true });
    expect(svc.deletePendingSkill('brand-review')).toEqual({ ok: false, reason: 'unknownSkill' });
  });
});

describe('which plugins an org needs', () => {
  it('the app\'s own plugin always; plus any plugin a role of a registered org names', () => {
    expect(requiredPluginIds(e.env, plugins(), OWN)).toEqual([OWN]);
    write(path.join(hq, 'company', 'skills.yaml'), rolesYaml('plugin/delta-pack/delta', 'org/mine'));
    expect(requiredPluginIds(e.env, plugins(), OWN).sort()).toEqual([OWN, 'delta-pack@claude-plugins-official'].sort());
  });
  it('reads every registered org, and a broken skills file adds nothing', () => {
    write(path.join(e.hqs[1].hqPath, 'company', 'skills.yaml'), rolesYaml('plugin/gamma-pack/g'));
    write(path.join(hq, 'company', 'skills.yaml'), 'schema: skills/1\nroles: [unclosed\n');
    expect(requiredPluginIds(e.env, plugins(), OWN).sort()).toEqual([OWN, 'gamma-pack@claude-plugins-official'].sort());
  });
});

describe('plugin on and off', () => {
  const run = (id: string, enabled: boolean, list = plugins()) => {
    e.setRun(async () => ok(''));
    return setPluginEnabled(e.env, list, id, enabled, OWN);
  };
  it('runs the CLI with an argument list at user scope, then reports the new state', async () => {
    expect(await run('delta-pack@claude-plugins-official', false)).toEqual({ ok: true, enabled: false });
    expect(e.calls).toEqual([{ cmd: 'claude-stub', args: ['plugin', 'disable', 'delta-pack@claude-plugins-official', '--scope', 'user'], cwd: expect.any(String) }]);
    expect(await run('gamma-pack@claude-plugins-official', true)).toEqual({ ok: true, enabled: true });
    expect(e.calls[1].args).toEqual(['plugin', 'enable', 'gamma-pack@claude-plugins-official', '--scope', 'user']);
  });
  it('an id the CLI did not list is refused and nothing runs', async () => {
    for (const id of ['nope@claude-plugins-official', 'delta-pack', 'delta-pack@claude-plugins-official --scope project', '--help', '', 5 as unknown as string]) expect(await run(id, false), String(id)).toEqual({ ok: false, reason: 'unknownPlugin' });
    expect(await setPluginEnabled(e.env, null, 'delta-pack@claude-plugins-official', false, OWN)).toEqual({ ok: false, reason: 'unknownPlugin' });
    expect(await setPluginEnabled(e.env, plugins(), 'delta-pack@claude-plugins-official', 'yes' as unknown as boolean, OWN)).toEqual({ ok: false, reason: 'unknownPlugin' });
    expect(e.calls).toEqual([]);
  });
  it('the own plugin and a plugin an org uses are never turned off, but can be turned on', async () => {
    expect(await run(OWN, false)).toEqual({ ok: false, reason: 'requiredPlugin' });
    write(path.join(hq, 'company', 'skills.yaml'), rolesYaml('plugin/delta-pack/delta'));
    expect(await run('delta-pack@claude-plugins-official', false)).toEqual({ ok: false, reason: 'requiredPlugin' });
    expect(e.calls).toEqual([]);
    expect(await run('delta-pack@claude-plugins-official', true)).toEqual({ ok: true, enabled: true });
  });
  it('a failing command is a typed result', async () => {
    e.setRun(async () => ({ code: 1, stdout: '', stderr: 'boom', error: null }));
    expect(await setPluginEnabled(e.env, plugins(), 'delta-pack@claude-plugins-official', false, OWN)).toEqual({ ok: false, reason: 'commandFailed' });
  });
  it('the service reads the list again before and drops its cache after', async () => {
    let enabled = true;
    e.setRun(async (_c, args) => {
      if (args[1] === 'list') return ok(pluginJson(LIST.map((p) => ({ ...p, enabled: p.id === 'delta-pack@claude-plugins-official' ? enabled : p.enabled, installPath: path.join(e.tmp, 'p', p.id) }))));
      enabled = args[1] === 'enable';
      return ok('');
    });
    const svc = new SkillsService(e.env);
    expect((await svc.plugins())!.find((p) => p.id === 'delta-pack@claude-plugins-official')!.enabled).toBe(true);
    expect(await svc.setPluginEnabled('delta-pack@claude-plugins-official', false)).toEqual({ ok: true, enabled: false });
    expect((await svc.plugins())!.find((p) => p.id === 'delta-pack@claude-plugins-official')!.enabled).toBe(false);
    expect((await svc.listSkillSources()).find((s) => s.id === 'plugin:delta-pack@claude-plugins-official')).toMatchObject({ pluginId: 'delta-pack@claude-plugins-official', pluginEnabled: false });
    expect(await svc.setPluginEnabled('ceo-of-agents@ceo-of-agents', false)).toEqual({ ok: false, reason: 'requiredPlugin' });
    expect(await svc.getRequiredPlugins()).toEqual([OWN]);
  });
});

describe('show in the file manager', () => {
  let shown: string[];
  let svc: SkillsService;
  beforeEach(() => {
    shown = [];
    svc = new SkillsService(e.env, { reveal: (f) => shown.push(f) });
  });
  it('a computer skill, an org skill and a draft: the SKILL.md of the folder found from the source and the name', async () => {
    makeSkill(path.join(e.configDir, 'skills'), 'notes');
    makeSkill(path.join(hq, '.claude', 'skills'), 'mine');
    makeSkill(path.join(hq, 'company', 'skill-drafts'), 'idea');
    expect(await svc.revealSkill('computer', 'notes')).toEqual({ ok: true });
    expect(await svc.revealSkill('org:ACME', 'mine')).toEqual({ ok: true });
    expect(await svc.revealSkill('org-draft:ACME', 'idea')).toEqual({ ok: true });
    const real = (p: string) => fs.realpathSync(p);
    expect(shown.map(real)).toEqual([path.join(e.configDir, 'skills', 'notes', 'SKILL.md'), path.join(hq, '.claude', 'skills', 'mine', 'SKILL.md'), path.join(hq, 'company', 'skill-drafts', 'idea', 'SKILL.md')].map(real));
  });
  it('the account, plugins, waiting skills and unknown sources have nothing to show', async () => {
    makeSkill(pendingDir(), 'waiting');
    for (const [src, name] of [['personal', 'x'], ['personal-pending', 'waiting'], ['plugin:delta-pack@claude-plugins-official', 'x'], ['nope', 'x'], ['org:NOPE', 'x']] as const) expect((await svc.revealSkill(src, name)).ok, src).toBe(false);
    expect(await svc.revealSkill(5 as unknown as string, 'x')).toMatchObject({ ok: false });
    expect(shown).toEqual([]);
  });
  it('refuses a missing skill, a path-like name, a linked folder or SKILL.md, and a service without a reveal function', async () => {
    makeSkill(path.join(e.configDir, 'skills'), 'notes');
    for (const name of ['missing', '../notes', 'a/b', '', '..']) expect((await svc.revealSkill('computer', name)).ok, name).toBe(false);
    expect(await new SkillsService(e.env).revealSkill('computer', 'notes')).toMatchObject({ ok: false });
    if (!posixOnly) {
      const outside = path.join(e.tmp, 'outside');
      makeSkill(outside, 'sneaky');
      fs.symlinkSync(path.join(outside, 'sneaky'), path.join(e.configDir, 'skills', 'sneaky'));
      expect(await svc.revealSkill('computer', 'sneaky')).toEqual({ ok: false, reason: 'symlink' });
      makeSkill(path.join(hq, '.claude', 'skills'), 'linkmd');
      fs.rmSync(path.join(hq, '.claude', 'skills', 'linkmd', 'SKILL.md'));
      fs.symlinkSync(path.join(outside, 'sneaky', 'SKILL.md'), path.join(hq, '.claude', 'skills', 'linkmd', 'SKILL.md'));
      expect(await svc.revealSkill('org:ACME', 'linkmd')).toMatchObject({ ok: false });
      // an org whose skills folder is a link to somewhere else is refused
      const other = e.hqs[1].hqPath;
      fs.mkdirSync(path.join(other, '.claude'), { recursive: true });
      fs.rmSync(path.join(other, '.claude', 'skills'), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(other, '.claude', 'skills'));
      expect(await svc.revealSkill('org:ORG1', 'sneaky')).toEqual({ ok: false, reason: 'symlink' });
      expect(shown).toEqual([]);
    }
  });
});

describe('copy a plugin skill into an org (no role)', () => {
  let deps: OpsDeps;
  const copy = (name = 'delta', extra: object = {}, sourceId = 'plugin:delta-pack@claude-plugins-official') => connectSkill(deps, { orgId: 'ACME', sourceId, name, copyOnly: true, ...extra });
  beforeEach(() => {
    makeSkill(path.join(e.tmp, 'plugins', 'delta-pack', 'skills'), 'delta', {
      body: 'Run `bash scripts/run.sh`\n',
      files: { 'scripts/run.sh': 'echo hi\n' },
    });
    deps = { env: e.env, plugins: plugins() };
  });
  it('copies with the paths rewritten, keeps the base and the origin record, assigns no role and leaves agent files alone', () => {
    const agents = fs.readdirSync(path.join(hq, '.claude', 'agents')).map((f) => read(path.join(hq, '.claude', 'agents', f)));
    const r = copy();
    expect(r).toMatchObject({ ok: true, ref: 'org/delta', name: 'delta', createdCopy: true, assignedPluginSkill: false, alreadyAssigned: false, agentFile: 'none' });
    expect(read(path.join(hq, '.claude', 'skills', 'delta', 'SKILL.md'))).toContain('${CLAUDE_SKILL_DIR}/scripts/run.sh');
    expect(read(path.join(hq, 'company', 'skill-origins', 'delta', 'SKILL.md'))).toContain('bash scripts/run.sh');
    const y = parseSkillsYaml(read(path.join(hq, 'company', 'skills.yaml')), ['design-brand', 'engineering', 'legal']);
    expect(y.file.copies.delta.origin).toMatchObject({ kind: 'plugin', ref: 'plugin/delta-pack/delta' });
    expect(y.file.roles).toEqual({});
    expect(fs.readdirSync(path.join(hq, '.claude', 'agents')).map((f) => read(path.join(hq, '.claude', 'agents', f)))).toEqual(agents);
  });
  it('makes a copy even when the org already loads that plugin (no role needed, no assigning as it is)', () => {
    deps = { env: e.env, plugins: plugins().map((p) => (p.name === 'delta-pack' ? { ...p, scope: 'project', projectPath: hq } : p)) };
    expect(copy()).toMatchObject({ ok: true, createdCopy: true, assignedPluginSkill: false });
    expect(fs.existsSync(path.join(hq, '.claude', 'skills', 'delta', 'SKILL.md'))).toBe(true);
  });
  it('a different skill of that name clashes and nothing is overwritten; a new name makes a renamed copy; the same copy again is reused', () => {
    makeSkill(path.join(hq, '.claude', 'skills'), 'delta', { body: 'the org\'s own\n' });
    expect(copy()).toMatchObject({ ok: false, reason: 'clash', name: 'delta', suggestedName: 'delta-2' });
    expect(read(path.join(hq, '.claude', 'skills', 'delta', 'SKILL.md'))).toContain('the org\'s own');
    expect(copy('delta', { targetName: 'delta-2' })).toMatchObject({ ok: true, name: 'delta-2', createdCopy: true });
    expect(read(path.join(hq, '.claude', 'skills', 'delta-2', 'SKILL.md'))).toContain('name: delta-2');
    expect(copy('delta', { targetName: 'delta-2' })).toMatchObject({ ok: true, name: 'delta-2', createdCopy: false, reusedCopy: true });
    expect(copy('delta', { targetName: 'Bad Name' })).toEqual({ ok: false, reason: 'badName' });
  });
  it('over 5 MB asks first; the confirmation copies it', () => {
    makeSkill(path.join(e.tmp, 'plugins', 'delta-pack', 'skills'), 'heavy', { files: { 'data.dat': Buffer.alloc(5 * 1024 * 1024 + 100, 7) as unknown as string } });
    expect(copy('heavy')).toMatchObject({ ok: false, reason: 'large', bytes: expect.any(Number) });
    expect(fs.existsSync(path.join(hq, '.claude', 'skills', 'heavy'))).toBe(false);
    expect(copy('heavy', { confirmLarge: true })).toMatchObject({ ok: true, createdCopy: true });
  });
  it('a closed org refuses, only plugin skills can be copied this way, and an unknown plugin is refused', () => {
    expect(copy('delta', {}, 'computer')).toEqual({ ok: false, reason: 'unknownSource' });
    expect(copy('delta', {}, 'plugin:nope@claude-plugins-official')).toEqual({ ok: false, reason: 'unknownSource' });
    write(path.join(hq, 'org.yaml'), ORG_YAML.replace('status: active', 'status: closed'));
    expect(copy()).toEqual({ ok: false, reason: 'closedOrg' });
    expect(fs.existsSync(path.join(hq, '.claude', 'skills'))).toBe(false);
  });
  it('without copyOnly a role is still required', () => {
    expect(connectSkill(deps, { orgId: 'ACME', sourceId: 'plugin:delta-pack@claude-plugins-official', name: 'delta' })).toEqual({ ok: false, reason: 'unknownRole' });
  });
});
