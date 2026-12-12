import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseSkillsYaml } from '../../src/shared/skills-yaml';
import { readAgentSkillFields } from '../../src/main/skills/frontmatter';
import { addDraftToOrg, applyConnections, connectSkill, deleteDraftFromOrg, disconnectSkill, fixAgentFileFromRecord, setRoleMode, sessionNames, type OpsDeps } from '../../src/main/skills/org-ops';
import { getOrgSkills } from '../../src/main/skills/org-read';
import { SkillRecords } from '../../src/main/skills/records';
import { scanSkillFolder } from '../../src/main/skills/scan';
import { parsePluginList } from '../../src/main/skills/sources';
import { agentFile, makeEnv, makeHq, makeSkill, mkTmp, ORG_YAML, read, rm, skillMd, write, type TestEnv } from './helpers';

const posixOnly = process.platform === 'win32';
let e: TestEnv;
let deps: OpsDeps;
let hq: string;
beforeEach(() => {
  e = makeEnv(2);
  hq = e.hqs[0].hqPath;
  deps = { env: e.env, plugins: null };
});
afterEach(() => rm(e.tmp));

const yamlOf = (h = hq) => parseSkillsYaml(read(path.join(h, 'company', 'skills.yaml')), ['design-brand', 'engineering', 'legal']);
const hqFile = (...p: string[]) => path.join(hq, ...p);
const agentText = (name: string, h = hq) => read(path.join(h, '.claude', 'agents', `${name}.md`));

/** An account skill (personal area): a bucket with a manifest, a folder per skill. */
function personal(name: string, o: { source?: string; description?: string; extra?: string; files?: Record<string, string>; exec?: string[]; body?: string } = {}): string {
  const bucket = path.join(e.configDir, 'skills', 'synced', 'bucket-xyz');
  const mpath = path.join(bucket, 'manifest.json');
  const m = fs.existsSync(mpath) ? (JSON.parse(read(mpath)) as { skills: object[] }) : { skills: [] };
  m.skills.push({ skillId: `id-${name}`, name, description: o.description ?? `The ${name} skill`, source: o.source ?? 'custom', updatedAt: '2026-11-30T10:12:00Z' });
  write(mpath, JSON.stringify(m));
  return makeSkill(bucket, name, { description: o.description, extra: o.extra, files: o.files, exec: o.exec, body: o.body });
}
const computer = (name: string, o: Parameters<typeof makeSkill>[2] = {}) => makeSkill(path.join(e.configDir, 'skills'), name, o);
const connect = (name: string, roleId = 'design-brand', sourceId = 'personal', extra: object = {}) => connectSkill(deps, { orgId: 'ACME', roleId, sourceId, name, ...extra });

describe('connect: copy, base, record, assignment', () => {
  it('copies into .claude/skills, keeps the base, writes the origin record, assigns and updates the agent file', () => {
    personal('brand-review', { files: { 'ref/guide.md': 'Guide' } });
    const before = agentText('dsgn');
    const r = connect('brand-review');
    expect(r).toMatchObject({ ok: true, ref: 'org/brand-review', name: 'brand-review', createdCopy: true, reusedCopy: false, alreadyAssigned: false, assignedPluginSkill: false, agentFile: 'updated' });
    expect(read(hqFile('.claude', 'skills', 'brand-review', 'ref', 'guide.md'))).toBe('Guide');
    expect(read(hqFile('company', 'skill-origins', 'brand-review', 'ref', 'guide.md'))).toBe('Guide');
    const y = yamlOf();
    expect(y.problems).toEqual([]);
    expect(y.file.roles['design-brand'].skills).toEqual(['org/brand-review']);
    const rec = y.file.copies['brand-review'];
    expect(rec).toMatchObject({ origin: { kind: 'personal', provider: 'claude', ref: 'personal/brand-review', version: '2026-11-30T10:12:00Z' }, copied: '2026-12-05' });
    expect(rec.origin.fingerprint).toBe(scanSkillFolder({ dir: hqFile('company', 'skill-origins', 'brand-review'), folderName: 'brand-review', sourceId: 'x', ref: 'x' })!.hash);
    expect(rec.check).toBeUndefined(); // no check applied
    // the agent file: only skills changed, the body is the same bytes
    const after = agentText('dsgn');
    expect(after).toBe(before.replace('model: opus\n---', 'model: opus\nskills:\n  - brand-review\n---'));
    expect(readAgentSkillFields(after).skills).toEqual(['brand-review']);
    // no personal data in the record: no email, no home or config path, no bucket name
    const yamlText = read(hqFile('company', 'skills.yaml'));
    for (const bad of [e.tmp, e.configDir, 'bucket-xyz', '@']) expect(yamlText).not.toContain(bad);
    // nothing but the working tree: no git folder was created
    expect(fs.existsSync(hqFile('.git'))).toBe(false);
  });
  it('a second role reuses the existing copy (adapted or not) and does not copy again', () => {
    personal('brand-review');
    connect('brand-review', 'design-brand');
    write(hqFile('.claude', 'skills', 'brand-review', 'SKILL.md'), skillMd('brand-review', 'Adapted by the org')); // the org adapts its copy
    const r = connect('brand-review', 'engineering');
    expect(r).toMatchObject({ ok: true, createdCopy: false, reusedCopy: true, ref: 'org/brand-review' });
    expect(read(hqFile('.claude', 'skills', 'brand-review', 'SKILL.md'))).toContain('Adapted by the org');
    expect(yamlOf().file.roles.engineering.skills).toEqual(['org/brand-review']);
    expect(yamlOf().file.roles['design-brand'].skills).toEqual(['org/brand-review']);
    expect(agentText('engr')).toContain('skills:\n  - brand-review\n');
    expect(connect('brand-review', 'engineering')).toMatchObject({ ok: true, alreadyAssigned: true });
  });
  it('a name clash with a different origin gives a typed clash with a free name; targetName copies under it with the name in its frontmatter', () => {
    makeSkill(hqFile('.claude', 'skills'), 'notes', { description: 'The org own notes' });
    personal('notes');
    const clash = connect('notes');
    expect(clash).toEqual({ ok: false, reason: 'clash', name: 'notes', suggestedName: 'notes-2' });
    expect(read(hqFile('.claude', 'skills', 'notes', 'SKILL.md'))).toContain('The org own notes'); // untouched
    const r = connect('notes', 'design-brand', 'personal', { targetName: 'notes-2' });
    expect(r).toMatchObject({ ok: true, ref: 'org/notes-2', name: 'notes-2', createdCopy: true });
    expect(read(hqFile('.claude', 'skills', 'notes-2', 'SKILL.md'))).toContain('name: notes-2');
    expect(read(hqFile('company', 'skill-origins', 'notes-2', 'SKILL.md'))).toContain('name: notes\n'); // the base is the original as it was
    expect(yamlOf().file.copies['notes-2'].origin.ref).toBe('personal/notes');
    // "use the org's skill" is a plain assignment of the org's own folder
    expect(connect('notes', 'engineering', 'org:ACME')).toMatchObject({ ok: true, ref: 'org/notes', createdCopy: false });
    // a draft of another origin is a clash too, and the suggested name skips taken ones
    makeSkill(hqFile('company', 'skill-drafts'), 'other', {});
    personal('other');
    expect(connect('other')).toMatchObject({ ok: false, reason: 'clash', suggestedName: 'other-2' });
  });
  it('the same origin in the drafts comes back instead of a second copy', () => {
    personal('brand-review');
    connect('brand-review', 'design-brand');
    disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/brand-review' });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'brand-review'))).toBe(false);
    const r = connect('brand-review', 'legal');
    expect(r).toMatchObject({ ok: true, createdCopy: false, reusedCopy: true });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'brand-review', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(hqFile('company', 'skill-drafts', 'brand-review'))).toBe(false);
  });
  it('full at 32: a typed result and nothing copied', () => {
    for (let i = 0; i < 32; i++) {
      makeSkill(hqFile('.claude', 'skills'), `own-${i}`);
      expect(connect(`own-${i}`, 'legal', 'org:ACME')).toMatchObject({ ok: true });
    }
    personal('one-more');
    expect(connect('one-more', 'legal')).toEqual({ ok: false, reason: 'full', max: 32 });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'one-more'))).toBe(false);
    expect(yamlOf().file.roles.legal.skills).toHaveLength(32);
    makeSkill(hqFile('.claude', 'skills'), 'own-x');
    expect(connect('own-x', 'legal', 'org:ACME')).toEqual({ ok: false, reason: 'full', max: 32 });
    expect(connect('own-3', 'legal', 'org:ACME')).toMatchObject({ ok: true, alreadyAssigned: true });
  });
  it('blocked by the check gate until a check passes for this fingerprint; the record then goes into the copy', () => {
    const dir = computer('scripted', { files: { 'scripts/run.sh': 'echo hi\n' }, extra: 'allowed-tools: Bash(echo *)\n' });
    const r = connect('scripted', 'design-brand', 'computer');
    expect(r).toMatchObject({ ok: false, reason: 'blocked', check: { status: 'needed', blocks: true } });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'scripted'))).toBe(false);
    expect(fs.existsSync(hqFile('company', 'skills.yaml'))).toBe(false);
    const hash = scanSkillFolder({ dir, folderName: 'scripted', sourceId: 'computer', ref: 'computer/scripted' })!.hash;
    const rec = new SkillRecords(e.dataDir);
    rec.saveCheck('claude', 'computer/scripted', { status: 'failed', date: '2026-12-04', by: 'app-check', fingerprint: hash });
    expect(connect('scripted', 'design-brand', 'computer')).toMatchObject({ ok: false, reason: 'blocked', check: { status: 'failed' } });
    rec.saveCheck('claude', 'computer/scripted', { status: 'passed', date: '2026-12-05', by: 'app-check', fingerprint: hash });
    expect(connect('scripted', 'design-brand', 'computer')).toMatchObject({ ok: true, createdCopy: true });
    expect(yamlOf().file.copies.scripted.check).toEqual({ status: 'passed', date: '2026-12-05', by: 'app-check' });
    // a change in the original after the check is "changed since check" and blocks a new copy
    write(path.join(dir, 'scripts', 'run.sh'), 'echo changed\n');
    expect(connect('scripted', 'engineering', 'computer')).toMatchObject({ ok: true, reusedCopy: true }); // already in the org: no gate
    makeSkill(path.join(e.configDir, 'skills'), 'scripted2', { files: { 'scripts/a.sh': 'x' } });
    const h2 = scanSkillFolder({ dir: path.join(e.configDir, 'skills', 'scripted2'), folderName: 'scripted2', sourceId: 'computer', ref: 'computer/scripted2' })!.hash;
    rec.saveCheck('claude', 'computer/scripted2', { status: 'allowed', date: '2026-12-05', by: 'user', fingerprint: h2 });
    write(path.join(e.configDir, 'skills', 'scripted2', 'scripts', 'a.sh'), 'y');
    expect(connect('scripted2', 'design-brand', 'computer')).toMatchObject({ ok: false, reason: 'blocked', check: { status: 'changed' } });
  });
  it('trusted and text-only skills pass without a check; an unknown account source needs one', () => {
    personal('from-provider', { source: 'anthropic', files: { 'scripts/x.py': 'print(1)' } });
    expect(connect('from-provider')).toMatchObject({ ok: true });
    personal('strange', { source: 'unknown-source' });
    expect(connect('strange')).toMatchObject({ ok: false, reason: 'blocked', check: { status: 'needed', reasons: [{ rule: 'R3', why: 'account-source' }] } });
  });
  it('a skill with problems cannot be connected; a link inside the skill is refused', () => {
    write(hqFileOf(e, 'config', 'skills', 'broken', 'SKILL.md'), '---\nname: broken\n---\nno description');
    expect(connect('broken', 'design-brand', 'computer')).toMatchObject({ ok: false, reason: 'problems', problems: ['missingDescription'] });
    if (posixOnly) return;
    const dir = computer('linky');
    fs.symlinkSync(e.configDir, path.join(dir, 'l'));
    expect(connect('linky', 'design-brand', 'computer')).toMatchObject({ ok: false, reason: 'problems', problems: ['symlink'] });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'linky'))).toBe(false);
  });
  it('over 5 MB asks first (large), then copies the folder twice when confirmed', () => {
    computer('heavy', { files: { 'data.dat': Buffer.alloc(5 * 1024 * 1024 + 100, 7) as unknown as string } });
    expect(connect('heavy', 'design-brand', 'computer')).toMatchObject({ ok: false, reason: 'large', bytes: expect.any(Number) });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'heavy'))).toBe(false);
    expect(connect('heavy', 'design-brand', 'computer', { confirmLarge: true })).toMatchObject({ ok: true });
    expect(fs.statSync(hqFile('company', 'skill-origins', 'heavy', 'data.dat')).size).toBe(5 * 1024 * 1024 + 100);
  });
  it('checks names, roles, sources and orgs before building any path', () => {
    personal('fine');
    for (const name of ['../x', 'a/b', 'Bad', '', '.', '..']) expect(connect(name)).toMatchObject({ ok: false, reason: 'badName' });
    expect(connect('fine', 'design-brand', 'personal', { targetName: '../evil' })).toMatchObject({ ok: false, reason: 'badName' });
    expect(connect('fine', 'ghost')).toEqual({ ok: false, reason: 'unknownRole' });
    expect(connect('fine', '__proto__')).toEqual({ ok: false, reason: 'unknownRole' });
    expect(connect('fine', '../x')).toEqual({ ok: false, reason: 'unknownRole' });
    expect(connect('fine', 'design-brand', 'bogus')).toMatchObject({ ok: false, reason: 'unknownSkill' });
    expect(connect('missing')).toMatchObject({ ok: false, reason: 'unknownSkill' });
    expect(connectSkill(deps, { orgId: 'NOPE', roleId: 'cos', sourceId: 'personal', name: 'fine' })).toEqual({ ok: false, reason: 'unknownOrg' });
    expect(fs.existsSync(path.join(e.tmp, 'evil'))).toBe(false);
  });
  it('the chief of staff has no agent file: only skills.yaml changes; an own agent with no hq file too', () => {
    personal('meeting-notes');
    const agentsBefore = fs.readdirSync(hqFile('.claude', 'agents')).map((f) => read(hqFile('.claude', 'agents', f)));
    expect(connect('meeting-notes', 'cos')).toMatchObject({ ok: true, agentFile: 'none' });
    expect(yamlOf().file.roles.cos.skills).toEqual(['org/meeting-notes']);
    fs.rmSync(hqFile('.claude', 'agents', 'lgl.md'));
    expect(connect('meeting-notes', 'legal')).toMatchObject({ ok: true, agentFile: 'none' });
    expect(yamlOf().file.roles.legal.skills).toEqual(['org/meeting-notes']);
    expect(fs.readdirSync(hqFile('.claude', 'agents')).map((f) => read(hqFile('.claude', 'agents', f))).every((t) => !t.includes('skills:'))).toBe(true);
    expect(agentsBefore).toHaveLength(3);
  });
  it('another caller changed the role list: a typed conflict and nothing is left behind', () => {
    personal('brand-review');
    connect('brand-review');
    personal('second');
    const r = connect('second', 'design-brand', 'personal', { expectedSkills: [] });
    expect(r).toMatchObject({ ok: false, reason: 'conflict', current: ['org/brand-review'] });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'second'))).toBe(false);
    expect(fs.existsSync(hqFile('company', 'skill-origins', 'second'))).toBe(false);
    expect(yamlOf().file.copies.second).toBeUndefined();
    expect(connect('second', 'design-brand', 'personal', { expectedSkills: ['org/brand-review'] })).toMatchObject({ ok: true });
  });
  it('a damaged skills.yaml stops the copy before anything is written', () => {
    personal('brand-review');
    write(hqFile('company', 'skills.yaml'), 'schema: skills/9\n');
    expect(connect('brand-review')).toEqual({ ok: false, reason: 'fileProblem' });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'brand-review'))).toBe(false);
    expect(read(hqFile('company', 'skills.yaml'))).toBe('schema: skills/9\n');
  });
});

const hqFileOf = (env: TestEnv, base: 'config' | 'data', ...p: string[]) => path.join(base === 'config' ? env.configDir : env.dataDir, ...p);

describe('connect: plugin skills', () => {
  const plugins = () =>
    parsePluginList(
      JSON.stringify([
        { id: 'ceo-of-agents@ceo-of-agents', version: '0.34.0', scope: 'project', enabled: true, projectPath: hq, installPath: path.join(e.tmp, 'plugins', 'coa') },
        { id: 'delta-pack@claude-plugins-official', version: '1.2.0', scope: 'user', enabled: true, installPath: path.join(e.tmp, 'plugins', 'delta-pack') },
      ]),
      new Map([
        ['ceo-of-agents', 'ceo-of-agents/ceo-of-agents-core'],
        ['claude-plugins-official', 'anthropics/claude-plugins-official'],
      ]),
    );
  beforeEach(() => {
    makeSkill(path.join(e.tmp, 'plugins', 'coa', 'skills'), 'intake', { body: 'See ${CLAUDE_PLUGIN_ROOT}/gates/permissions.md\n' });
    makeSkill(path.join(e.tmp, 'plugins', 'delta-pack', 'skills'), 'delta', {
      body: 'Run `bash scripts/run.sh` or ${CLAUDE_PLUGIN_ROOT}/skills/delta/scripts/run.sh\n```bash\ncat references/guide.md\n```\n',
      files: { 'scripts/run.sh': 'echo ${CLAUDE_PLUGIN_ROOT}/skills/delta/references/guide.md\n', 'references/guide.md': 'Guide' },
    });
    deps = { env: e.env, plugins: plugins() };
  });
  it('a plugin loaded in the org is assigned as plugin/<plugin>/<name>, no copy, session name <plugin>:<name>', () => {
    const r = connect('intake', 'cos', 'plugin:ceo-of-agents@ceo-of-agents');
    expect(r).toMatchObject({ ok: true, ref: 'plugin/ceo-of-agents/intake', assignedPluginSkill: true, createdCopy: false, agentFile: 'none' });
    expect(fs.existsSync(hqFile('.claude', 'skills'))).toBe(false);
    expect(fs.existsSync(hqFile('company', 'skill-origins'))).toBe(false);
    expect(yamlOf().file.roles.cos.skills).toEqual(['plugin/ceo-of-agents/intake']);
    expect(yamlOf().file.copies).toEqual({});
    const d = connect('intake', 'engineering', 'plugin:ceo-of-agents@ceo-of-agents');
    expect(d).toMatchObject({ ok: true, assignedPluginSkill: true, agentFile: 'updated' });
    expect(readAgentSkillFields(agentText('engr')).skills).toEqual(['ceo-of-agents:intake']);
    expect(sessionNames(['org/a', 'plugin/p/q'])).toEqual(['a', 'p:q']);
  });
  it('a user-scope plugin skill is copied with the paths rewritten and flagged when it needs plugin files', () => {
    const r = connect('delta', 'engineering', 'plugin:delta-pack@claude-plugins-official');
    expect(r).toMatchObject({ ok: true, ref: 'org/delta', createdCopy: true, needsPluginFiles: false });
    expect(read(hqFile('.claude', 'skills', 'delta', 'SKILL.md'))).toContain('Run `bash ${CLAUDE_SKILL_DIR}/scripts/run.sh` or ${CLAUDE_SKILL_DIR}/scripts/run.sh');
    expect(read(hqFile('.claude', 'skills', 'delta', 'SKILL.md'))).toContain('cat ${CLAUDE_SKILL_DIR}/references/guide.md');
    expect(read(hqFile('.claude', 'skills', 'delta', 'scripts', 'run.sh'))).toBe('echo ${CLAUDE_SKILL_DIR}/references/guide.md\n');
    // the base is the original as copied (not rewritten)
    expect(read(hqFile('company', 'skill-origins', 'delta', 'SKILL.md'))).toContain('${CLAUDE_PLUGIN_ROOT}/skills/delta/scripts/run.sh');
    const rec = yamlOf().file.copies.delta;
    expect(rec.origin).toMatchObject({ kind: 'plugin', ref: 'plugin/delta-pack/delta', version: '1.2.0' });
    // the rewritten copy counts as "Same as the original"
    const view = getOrgSkills(deps, 'ACME').roles.find((x) => x.roleId === 'engineering')!.skills[0];
    expect(view.fork).toMatchObject({ adapted: false, originalChanged: false, originalAvailable: true, needsPluginFiles: false });
    // a plugin skill that uses files outside its folder is flagged
    makeSkill(path.join(e.tmp, 'plugins', 'delta-pack', 'skills'), 'gamma', { body: 'Read ${CLAUDE_PLUGIN_ROOT}/gates/x.md and ${CLAUDE_PLUGIN_DATA}/y\n' });
    const g = connect('gamma', 'engineering', 'plugin:delta-pack@claude-plugins-official');
    expect(g).toMatchObject({ ok: true, needsPluginFiles: true });
    expect(getOrgSkills(deps, 'ACME').roles.find((x) => x.roleId === 'engineering')!.skills.find((s) => s.name === 'gamma')!.fork!.needsPluginFiles).toBe(true);
  });
});

describe('disconnect, drafts', () => {
  it('removes the assignment and the agent entry; the last role to go moves the copy to the drafts, record kept', () => {
    personal('brand-review');
    connect('brand-review', 'design-brand');
    connect('brand-review', 'engineering');
    const r1 = disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/brand-review' });
    expect(r1).toMatchObject({ ok: true, removed: true, movedToDraft: null, agentFile: 'updated' });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'brand-review'))).toBe(true);
    expect(readAgentSkillFields(agentText('dsgn')).skills).toBeNull();
    expect(agentText('dsgn')).not.toContain('skills:');
    const r2 = disconnectSkill(deps, { orgId: 'ACME', roleId: 'engineering', ref: 'org/brand-review' });
    expect(r2).toMatchObject({ ok: true, removed: true, movedToDraft: 'brand-review', draftExists: false });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'brand-review'))).toBe(false);
    expect(read(hqFile('company', 'skill-drafts', 'brand-review', 'SKILL.md'))).toContain('brand-review');
    expect(fs.existsSync(hqFile('company', 'skill-origins', 'brand-review', 'SKILL.md'))).toBe(true);
    expect(yamlOf().file.copies['brand-review']).toBeTruthy();
    expect(yamlOf().file.roles.engineering.skills).toEqual([]);
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'engineering', ref: 'org/brand-review' })).toMatchObject({ ok: true, removed: false });
  });
  it('a plugin reference is removed and nothing moves; a bad reference is refused', () => {
    deps = { env: e.env, plugins: parsePluginList(JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', scope: 'project', projectPath: hq, installPath: path.join(e.tmp, 'p') }])) };
    makeSkill(path.join(e.tmp, 'p', 'skills'), 'intake');
    connect('intake', 'cos', 'plugin:ceo-of-agents@ceo-of-agents');
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'cos', ref: 'plugin/ceo-of-agents/intake' })).toMatchObject({ ok: true, removed: true, movedToDraft: null });
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'cos', ref: '../etc' })).toEqual({ ok: false, reason: 'badRef' });
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'cos', ref: 'personal/x' })).toEqual({ ok: false, reason: 'badRef' });
  });
  it('addDraftToOrg moves it back (assigned to no one); deleteDraftFromOrg removes only the draft, the base and the record', () => {
    personal('brand-review');
    personal('other-one');
    connect('brand-review');
    connect('other-one');
    disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/brand-review' });
    disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/other-one' });
    expect(addDraftToOrg(deps, { orgId: 'ACME', name: 'brand-review' })).toEqual({ ok: true });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'brand-review', 'SKILL.md'))).toBe(true);
    expect(yamlOf().file.roles['design-brand'].skills).toEqual([]);
    expect(addDraftToOrg(deps, { orgId: 'ACME', name: 'brand-review' })).toEqual({ ok: false, reason: 'notADraft' });
    write(hqFile('company', 'notes.txt'), 'keep me');
    write(path.join(e.configDir, 'skills', 'synced', 'x', 'keep.txt'), 'account untouched');
    const del = deleteDraftFromOrg(deps, { orgId: 'ACME', name: 'other-one' });
    expect(del).toEqual({ ok: true });
    expect(fs.existsSync(hqFile('company', 'skill-drafts', 'other-one'))).toBe(false);
    expect(fs.existsSync(hqFile('company', 'skill-origins', 'other-one'))).toBe(false);
    expect(yamlOf().file.copies['other-one']).toBeUndefined();
    // the other copy is untouched
    expect(yamlOf().file.copies['brand-review']).toBeTruthy();
    expect(fs.existsSync(hqFile('company', 'skill-origins', 'brand-review', 'SKILL.md'))).toBe(true);
    expect(read(hqFile('company', 'notes.txt'))).toBe('keep me');
    expect(read(path.join(e.configDir, 'skills', 'synced', 'x', 'keep.txt'))).toBe('account untouched');
    // not a draft, bad name, live copy: refused or limited
    expect(deleteDraftFromOrg(deps, { orgId: 'ACME', name: 'brand-review' })).toEqual({ ok: false, reason: 'notADraft' });
    expect(deleteDraftFromOrg(deps, { orgId: 'ACME', name: '../x' })).toEqual({ ok: false, reason: 'badName' });
    makeSkill(hqFile('company', 'skill-drafts'), 'brand-review'); // a stale draft next to the live copy
    expect(deleteDraftFromOrg(deps, { orgId: 'ACME', name: 'brand-review' })).toEqual({ ok: true });
    expect(yamlOf().file.copies['brand-review']).toBeTruthy(); // a live copy keeps its record and base
    expect(fs.existsSync(hqFile('company', 'skill-origins', 'brand-review'))).toBe(true);
  });
  it('a draft of that name already there keeps the copy where it is and says so', () => {
    personal('brand-review');
    connect('brand-review');
    makeSkill(hqFile('company', 'skill-drafts'), 'brand-review');
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/brand-review' })).toMatchObject({ ok: true, movedToDraft: null, draftExists: true });
    expect(fs.existsSync(hqFile('.claude', 'skills', 'brand-review'))).toBe(true);
  });
});

describe('modes', () => {
  it('only-assigned adds Skill to disallowedTools and never touches tools; the other mode removes it', () => {
    const toolsBefore = readAgentSkillFields(agentText('dsgn')).tools;
    const r = setRoleMode(deps, { orgId: 'ACME', roleId: 'engineering', mode: 'only-assigned' });
    expect(r).toEqual({ ok: true, mode: 'only-assigned', agentFile: 'updated' });
    expect(readAgentSkillFields(agentText('engr')).disallowedTools).toEqual(['Skill']);
    expect(readAgentSkillFields(agentText('engr')).tools).toEqual(toolsBefore);
    expect(yamlOf().file.roles.engineering.mode).toBe('only-assigned');
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'engineering', mode: 'only-assigned' })).toMatchObject({ ok: true, agentFile: 'unchanged' });
    // switching back to on-demand needs Skill in the tools when the list exists: with Skill in the list it works
    write(hqFile('.claude', 'agents', 'engr.md'), agentFile('engr', 'Read, Skill', 'disallowedTools: Skill\n'));
    const back = setRoleMode(deps, { orgId: 'ACME', roleId: 'engineering', mode: 'assigned-plus-on-demand' });
    expect(back).toEqual({ ok: true, mode: 'assigned-plus-on-demand', agentFile: 'updated' });
    expect(readAgentSkillFields(agentText('engr'))).toMatchObject({ disallowedTools: [], tools: ['Read', 'Skill'] });
    expect(yamlOf().file.roles.engineering.mode).toBeUndefined(); // the default is not written
  });
  it('a tools list without Skill: switching to the first mode is needs-tool-grant and writes nothing', () => {
    const before = agentText('dsgn');
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'design-brand', mode: 'assigned-plus-on-demand' })).toEqual({ ok: false, reason: 'needs-tool-grant' });
    expect(agentText('dsgn')).toBe(before);
    expect(fs.existsSync(hqFile('company', 'skills.yaml'))).toBe(false);
    const info = getOrgSkills(deps, 'ACME').roles.find((x) => x.roleId === 'design-brand')!;
    expect(info).toMatchObject({ toolsLackSkill: true, effectiveMode: 'only-assigned', modeSwitch: 'needs-tool-grant' });
    // and an agent with no tools list gets every tool: Skill is allowed there
    write(hqFile('.claude', 'agents', 'dsgn.md'), '---\nname: dsgn\ndescription: d\n---\nBody\n');
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'design-brand', mode: 'only-assigned' })).toMatchObject({ ok: true, agentFile: 'updated' });
    expect(agentText('dsgn')).toBe('---\nname: dsgn\ndescription: d\ndisallowedTools: Skill\n---\nBody\n');
  });
  it('the chief of staff has no mode; an own agent with no hq file gets the yaml entry only', () => {
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'cos', mode: 'only-assigned' })).toEqual({ ok: false, reason: 'cosHasNoMode' });
    fs.rmSync(hqFile('.claude', 'agents', 'lgl.md'));
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'legal', mode: 'only-assigned' })).toEqual({ ok: true, mode: 'only-assigned', agentFile: 'none' });
    expect(yamlOf().file.roles.legal.mode).toBe('only-assigned');
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'legal', mode: 'nonsense' as never })).toEqual({ ok: false, reason: 'badRef' });
  });
});

describe('department-scoped workers', () => {
  const workerFile = (name: string, extra = '') => `---\nname: ${name}\ndescription: The ${name} helper.\ntools: Read, Grep\nmodel: sonnet\n${extra}---\nYou help.\n`;
  const addWorkers = (agent = 'dsgn') => {
    write(hqFile('.claude', 'agents', `${agent}-reader.md`), workerFile(`${agent}-reader`));
    write(hqFile('.claude', 'agents', `${agent}-worker.md`), workerFile(`${agent}-worker`));
    write(hqFile('.claude', 'agents', 'reader.md'), workerFile('reader'));
    write(hqFile('.claude', 'agents', 'worker.md'), workerFile('worker'));
  };
  const skillsOf = (file: string) => readAgentSkillFields(agentText(file)).skills;

  it('connect writes the same skills, in order, to both worker files and never to the shared ones', () => {
    addWorkers();
    const sharedReader = agentText('reader');
    const sharedWorker = agentText('worker');
    personal('first-skill');
    personal('second-skill');
    connect('first-skill');
    expect(connect('second-skill')).toMatchObject({ ok: true, agentFile: 'updated' });
    expect(skillsOf('dsgn')).toEqual(['first-skill', 'second-skill']);
    expect(skillsOf('dsgn-reader')).toEqual(['first-skill', 'second-skill']);
    expect(skillsOf('dsgn-worker')).toEqual(['first-skill', 'second-skill']);
    // only the skills key changed, and the other department's workers are not involved
    expect(agentText('dsgn-reader')).toBe(workerFile('dsgn-reader', 'skills:\n  - first-skill\n  - second-skill\n'));
    expect(agentText('reader')).toBe(sharedReader);
    expect(agentText('worker')).toBe(sharedWorker);
  });
  it('disconnect removes the key from the worker files when the list is empty', () => {
    addWorkers();
    personal('first-skill');
    connect('first-skill');
    expect(agentText('dsgn-worker')).toContain('skills:');
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/first-skill' })).toMatchObject({ ok: true, agentFile: 'updated' });
    expect(agentText('dsgn-reader')).toBe(workerFile('dsgn-reader'));
    expect(agentText('dsgn-worker')).toBe(workerFile('dsgn-worker'));
  });
  it('a worker file found by its frontmatter name is written too', () => {
    write(hqFile('.claude', 'agents', 'helper-a.md'), workerFile('dsgn-reader'));
    personal('first-skill');
    connect('first-skill');
    expect(readAgentSkillFields(read(hqFile('.claude', 'agents', 'helper-a.md'))).skills).toEqual(['first-skill']);
  });
  it('no worker files (an older hq): nothing is created and nothing fails', () => {
    personal('first-skill');
    expect(connect('first-skill')).toMatchObject({ ok: true, agentFile: 'updated' });
    expect(fs.existsSync(hqFile('.claude', 'agents', 'dsgn-reader.md'))).toBe(false);
    expect(fs.existsSync(hqFile('.claude', 'agents', 'dsgn-worker.md'))).toBe(false);
    expect(fs.readdirSync(hqFile('.claude', 'agents')).sort()).toEqual(['dsgn.md', 'engr.md', 'lgl.md']);
  });
  it('a worker file that cannot be edited makes the result failed', () => {
    write(hqFile('.claude', 'agents', 'dsgn-reader.md'), 'no frontmatter at all\n');
    personal('first-skill');
    expect(connect('first-skill')).toMatchObject({ ok: true, agentFile: 'failed' });
  });
  it('setRoleMode leaves the worker files untouched', () => {
    addWorkers('engr');
    const before = [agentText('engr-reader'), agentText('engr-worker')];
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'engineering', mode: 'only-assigned' })).toMatchObject({ ok: true, agentFile: 'updated' });
    expect([agentText('engr-reader'), agentText('engr-worker')]).toEqual(before);
  });
  it('drift: a worker file that differs from the record counts, and the fix repairs it', () => {
    addWorkers();
    personal('first-skill');
    connect('first-skill');
    const role = () => getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'design-brand')!;
    expect(role().drift).toEqual([]);
    write(hqFile('.claude', 'agents', 'dsgn-worker.md'), workerFile('dsgn-worker', 'skills:\n  - stale\n'));
    expect(role().drift).toEqual([{ roleId: 'design-brand', kind: 'skills', expected: ['first-skill'], actual: ['stale'] }]);
    expect(fixAgentFileFromRecord(deps, { orgId: 'ACME', roleId: 'design-brand' })).toEqual({ ok: true, agentFile: 'updated' });
    expect(skillsOf('dsgn-worker')).toEqual(['first-skill']);
    expect(role().drift).toEqual([]);
  });
  it('drift: no worker files means no drift', () => {
    expect(getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'design-brand')!.drift).toEqual([]);
  });
});

describe('closed orgs', () => {
  it('every write is refused with a typed reason and nothing changes; reading still works', () => {
    personal('brand-review');
    connect('brand-review');
    write(hqFile('org.yaml'), ORG_YAML.replace('status: active', 'status: closed'));
    const yamlBefore = read(hqFile('company', 'skills.yaml'));
    const agentBefore = agentText('dsgn');
    expect(connect('brand-review', 'engineering')).toEqual({ ok: false, reason: 'closedOrg' });
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/brand-review' })).toEqual({ ok: false, reason: 'closedOrg' });
    expect(setRoleMode(deps, { orgId: 'ACME', roleId: 'design-brand', mode: 'only-assigned' })).toEqual({ ok: false, reason: 'closedOrg' });
    expect(addDraftToOrg(deps, { orgId: 'ACME', name: 'x' })).toEqual({ ok: false, reason: 'closedOrg' });
    expect(deleteDraftFromOrg(deps, { orgId: 'ACME', name: 'x' })).toEqual({ ok: false, reason: 'closedOrg' });
    expect(fixAgentFileFromRecord(deps, { orgId: 'ACME', roleId: 'design-brand' })).toEqual({ ok: false, reason: 'closedOrg' });
    expect(read(hqFile('company', 'skills.yaml'))).toBe(yamlBefore);
    expect(agentText('dsgn')).toBe(agentBefore);
    const info = getOrgSkills(deps, 'ACME');
    expect(info.closed).toBe(true);
    expect(info.roles.find((r) => r.roleId === 'design-brand')!.skills).toHaveLength(1);
  });
});

describe('apply across orgs', () => {
  it('each org is its own unit: a closed org fails, the others stay applied; disconnects run before connects', async () => {
    personal('brand-review');
    personal('second');
    write(path.join(e.hqs[1].hqPath, 'org.yaml'), ORG_YAML.replace('id: ACME', 'id: ORG1').replace('status: active', 'status: closed'));
    connect('second', 'design-brand');
    const results = await applyConnections(
      { env: e.env },
      [
        { orgId: 'ORG1', disconnect: [], connect: [{ roleId: 'cos', sourceId: 'personal', name: 'brand-review' }] },
        { orgId: 'ACME', disconnect: [{ roleId: 'design-brand', ref: 'org/second' }], connect: [{ roleId: 'design-brand', sourceId: 'personal', name: 'brand-review' }, { roleId: 'cos', sourceId: 'personal', name: 'nope' }] },
        { orgId: 'GHOST', disconnect: [], connect: [] },
      ],
      async () => null,
    );
    expect(results.map((r) => [r.orgId, r.ok])).toEqual([['ORG1', false], ['ACME', false], ['GHOST', false]]);
    expect(results[0].connected[0].result).toEqual({ ok: false, reason: 'closedOrg' });
    expect(results[1].disconnected[0].result).toMatchObject({ ok: true, movedToDraft: 'second' });
    expect(results[1].connected[0].result).toMatchObject({ ok: true });
    expect(results[1].connected[1].result).toMatchObject({ ok: false, reason: 'unknownSkill' });
    expect(yamlOf().file.roles['design-brand'].skills).toEqual(['org/brand-review']);
    expect(fs.existsSync(path.join(e.hqs[1].hqPath, '.claude', 'skills', 'brand-review'))).toBe(false);
    const ok = await applyConnections({ env: e.env }, [{ orgId: 'ACME', disconnect: [], connect: [{ roleId: 'engineering', sourceId: 'personal', name: 'second' }] }], async () => null);
    expect(ok[0]).toMatchObject({ ok: true });
    expect(await applyConnections({ env: e.env }, 'nonsense' as never, async () => null)).toEqual([]);
  });
});

describe('what the panel reads', () => {
  it('markers: adapted, the original changed, original not available, needs tools, plugin files; sizes and tokens', () => {
    personal('brand-review', { source: 'anthropic', body: 'x'.repeat(800), extra: 'allowed-tools: Bash(git *) Read\n' });
    // a role with a tools list: Read, Grep (no Bash)
    expect(connect('brand-review', 'design-brand')).toMatchObject({ ok: true, agentFile: 'updated' }); // allowed-tools makes it need a check only for unknown sources; 'custom' is the user's
    const get = () => getOrgSkills(deps, 'ACME');
    const skill = () => get().roles.find((r) => r.roleId === 'design-brand')!.skills[0];
    expect(skill()).toMatchObject({ ref: 'org/brand-review', kind: 'org', missing: false, tokenEstimate: 200, needsTools: ['Bash'], origin: { kind: 'personal' } });
    expect(skill().fork).toMatchObject({ adapted: false, originalChanged: false, originalAvailable: true, needsCheck: false });
    expect(get().roles.find((r) => r.roleId === 'design-brand')!.tokenEstimate).toBe(200);
    // the org adapts its copy
    write(hqFile('.claude', 'skills', 'brand-review', 'extra.md'), 'org addition');
    expect(skill().fork).toMatchObject({ adapted: true, originalChanged: false });
    // the original changes (adds a script: the incoming change needs a check)
    const orig = path.join(e.configDir, 'skills', 'synced', 'bucket-xyz', 'brand-review');
    write(path.join(orig, 'scripts', 'new.sh'), 'echo new');
    expect(skill().fork).toMatchObject({ adapted: true, originalChanged: true, needsCheck: true });
    // the user skips that version
    const fp = scanSkillFolder({ dir: orig, folderName: 'brand-review', sourceId: 'personal', ref: 'personal/brand-review' })!.hash;
    write(hqFile('company', 'skills.yaml'), read(hqFile('company', 'skills.yaml')).replace('    copied: 2026-12-05', `    copied: 2026-12-05\n    seen: "${fp}"`));
    expect(skill().fork).toMatchObject({ originalChanged: false, skipped: true });
    // the original disappears: information only
    fs.rmSync(path.join(e.configDir, 'skills', 'synced'), { recursive: true });
    expect(skill().fork).toMatchObject({ adapted: true, originalChanged: false, originalAvailable: false, needsCheck: false });
    expect(get().problems).toEqual([]);
  });
  it('copies lists every origin record with a folder: when it was copied, where it is, and the fork state of a loaded copy', () => {
    personal('brand-review');
    personal('second');
    connect('brand-review');
    connect('second');
    expect(disconnectSkill(deps, { orgId: 'ACME', roleId: 'design-brand', ref: 'org/second' })).toMatchObject({ ok: true, movedToDraft: 'second' });
    const copies = getOrgSkills(deps, 'ACME').copies;
    expect(copies.map((c) => [c.name, c.location]).sort()).toEqual([['brand-review', 'org'], ['second', 'draft']]);
    const live = copies.find((c) => c.name === 'brand-review')!;
    expect(live).toMatchObject({ origin: { kind: 'personal', ref: 'personal/brand-review' }, fork: { adapted: false, originalChanged: false } });
    expect(live.copied).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(copies.find((c) => c.name === 'second')!.fork).toBeUndefined();
  });
  it('a text-only incoming change does not need a check', () => {
    personal('plain');
    connect('plain');
    const orig = path.join(e.configDir, 'skills', 'synced', 'bucket-xyz', 'plain');
    write(path.join(orig, 'SKILL.md'), skillMd('plain', 'The plain skill', '', 'New body\n'));
    const s = getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'design-brand')!.skills[0];
    expect(s.fork).toMatchObject({ originalChanged: true, needsCheck: false });
  });
  it('problems: a role pointing at a missing folder, a missing base, a base edited after the copy, bad entries', () => {
    personal('brand-review');
    connect('brand-review');
    fs.rmSync(hqFile('.claude', 'skills', 'brand-review'), { recursive: true });
    let p = getOrgSkills(deps, 'ACME').problems;
    expect(p).toEqual([{ code: 'missingOrgSkill', role: 'design-brand', ref: 'org/brand-review' }]);
    expect(getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'design-brand')!.skills[0]).toMatchObject({ missing: true, name: 'brand-review' });
    makeSkill(hqFile('.claude', 'skills'), 'brand-review');
    write(hqFile('company', 'skill-origins', 'brand-review', 'tamper.txt'), 'x');
    p = getOrgSkills(deps, 'ACME').problems;
    expect(p).toEqual([{ code: 'baseEdited', name: 'brand-review' }]);
    fs.rmSync(hqFile('company', 'skill-origins', 'brand-review'), { recursive: true });
    expect(getOrgSkills(deps, 'ACME').problems).toEqual([{ code: 'missingBase', name: 'brand-review' }]);
    write(hqFile('company', 'skills.yaml'), `${read(hqFile('company', 'skills.yaml'))}  ghost:\n    skills: []\n`);
    // an indentation slip appended under copies: the file may still parse; whichever way it goes, nothing throws
    expect(() => getOrgSkills(deps, 'ACME')).not.toThrow();
    write(hqFile('company', 'skills.yaml'), 'schema: skills/9\n');
    expect(getOrgSkills(deps, 'ACME')).toMatchObject({ fileProblem: 'unknownSchema', fileExists: true });
    expect(getOrgSkills(deps, 'NOPE')).toMatchObject({ error: 'unknownOrg', roles: [] });
  });
  it('lists the roles, the unassigned org skills and the drafts; no file is fine', () => {
    makeSkill(hqFile('.claude', 'skills'), 'on-demand-one');
    makeSkill(hqFile('company', 'skill-drafts'), 'a-draft');
    const info = getOrgSkills(deps, 'ACME');
    expect(info).toMatchObject({ fileExists: false, fileProblem: null, closed: false, drafts: ['a-draft'], unassigned: ['on-demand-one'] });
    expect(info.roles.map((r) => [r.roleId, r.displayName, r.modeSwitch, r.mode, r.full])).toEqual([
      ['cos', 'Ada', 'cos-fixed', 'assigned-plus-on-demand', false],
      ['design-brand', 'Design and brand', 'needs-tool-grant', 'assigned-plus-on-demand', false],
      ['engineering', 'Engineering', 'needs-tool-grant', 'assigned-plus-on-demand', false],
      ['legal', 'Legal', 'needs-tool-grant', 'assigned-plus-on-demand', false],
    ]);
  });
  it('drift: skills.yaml wins; the fix rewrites the agent file from the record, nothing else', () => {
    personal('brand-review');
    connect('brand-review', 'design-brand');
    const original = agentText('dsgn');
    write(hqFile('.claude', 'agents', 'dsgn.md'), original.replace('skills:\n  - brand-review\n', 'skills:\n  - something-else\n'));
    let role = getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'design-brand')!;
    expect(role.drift).toEqual([{ roleId: 'design-brand', kind: 'skills', expected: ['brand-review'], actual: ['something-else'] }]);
    expect(role.skills.map((s) => s.ref)).toEqual(['org/brand-review']); // the record wins in the display
    expect(fixAgentFileFromRecord(deps, { orgId: 'ACME', roleId: 'design-brand' })).toEqual({ ok: true, agentFile: 'updated' });
    expect(agentText('dsgn')).toBe(original);
    role = getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'design-brand')!;
    expect(role.drift).toEqual([]);
    // mode drift: yaml says only-assigned, the agent file does not block Skill
    write(hqFile('.claude', 'agents', 'engr.md'), agentFile('engr', 'Read, Skill'));
    setRoleMode(deps, { orgId: 'ACME', roleId: 'engineering', mode: 'only-assigned' });
    write(hqFile('.claude', 'agents', 'engr.md'), agentFile('engr', 'Read, Skill'));
    expect(getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'engineering')!.drift).toEqual([{ roleId: 'engineering', kind: 'mode', expected: ['only-assigned'], actual: ['assigned-plus-on-demand'] }]);
    expect(fixAgentFileFromRecord(deps, { orgId: 'ACME', roleId: 'engineering' })).toMatchObject({ ok: true, agentFile: 'updated' });
    expect(readAgentSkillFields(agentText('engr')).disallowedTools).toEqual(['Skill']);
    expect(getOrgSkills(deps, 'ACME').roles.find((r) => r.roleId === 'engineering')!.drift).toEqual([]);
    expect(fixAgentFileFromRecord(deps, { orgId: 'ACME', roleId: 'cos' })).toEqual({ ok: true, agentFile: 'none' });
  });
  it('needs tools also reads mcp__server__ names in the content; no tools list means every tool', () => {
    personal('mcp-user', { body: 'Call mcp__tracker__list_issues and mcp__docs__search then.\n' });
    write(hqFile('.claude', 'agents', 'engr.md'), agentFile('engr', 'Read, mcp__docs__search, Skill'));
    connect('mcp-user', 'engineering');
    connect('mcp-user', 'cos');
    const info = getOrgSkills(deps, 'ACME');
    expect(info.roles.find((r) => r.roleId === 'engineering')!.skills[0].needsTools).toEqual(['mcp__tracker__']);
    expect(info.roles.find((r) => r.roleId === 'cos')!.skills[0].needsTools).toEqual([]);
  });
  it('a hostile org.yaml department id never reaches an inherited property', () => {
    const tmp = mkTmp();
    try {
      const odd = makeHq(tmp, { orgYaml: ORG_YAML.replace('id: legal', 'id: constructor'), agents: { dsgn: agentFile('dsgn'), engr: agentFile('engr'), lgl: agentFile('lgl') } });
      const env2 = { ...e.env, orgs: () => [{ id: 'ODD', name: 'Odd', hqPath: odd }] };
      const d2: OpsDeps = { env: env2, plugins: null };
      personal('fine');
      expect(connectSkill(d2, { orgId: 'ODD', roleId: 'constructor', sourceId: 'personal', name: 'fine' })).toMatchObject({ ok: true });
      expect(connectSkill(d2, { orgId: 'ODD', roleId: 'toString', sourceId: 'personal', name: 'fine' })).toEqual({ ok: false, reason: 'unknownRole' });
      expect(getOrgSkills(d2, 'ODD').roles.find((r) => r.roleId === 'constructor')!.skills).toHaveLength(1);
      expect(read(path.join(odd, 'company', 'skills.yaml'))).toContain('constructor:');
    } finally {
      rm(tmp);
    }
  });
});
