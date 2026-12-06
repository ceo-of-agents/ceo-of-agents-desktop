import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSkillsAccount, parseAccountStatus, skillSyncOff } from '../../src/main/skills/account';
import { SkillRecords } from '../../src/main/skills/records';
import { scanSkillFolder } from '../../src/main/skills/scan';
import { SkillsService } from '../../src/main/skills/service';
import { buildSources, listPersonal, listSourceSkills, parseManifest, parsePluginList, pluginLoadedInOrg, readKnownMarketplaces, sameNameBetween } from '../../src/main/skills/sources';
import { makeEnv, makeSkill, ok, rm, skillMd, write, type TestEnv } from './helpers';

let e: TestEnv;
const BUCKET = 'bucket-ACCOUNT-9f8e7d6c';
beforeEach(() => {
  e = makeEnv(2);
});
afterEach(() => rm(e.tmp));

const bucket = (): string => path.join(e.configDir, 'skills', 'synced', BUCKET);
function personal(skills: Array<{ name: string; source?: string; creatorType?: string; extra?: string; files?: Record<string, string> }>): void {
  const entries = skills.map((s) => ({ skillId: `id-${s.name}`, name: s.name, description: `The ${s.name} skill`, source: s.source ?? 'custom', updatedAt: '2026-11-30T10:12:00Z', ...(s.creatorType ? { creatorType: s.creatorType } : {}) }));
  write(path.join(bucket(), 'manifest.json'), JSON.stringify({ lastUpdated: '2026-12-01T00:00:00Z', skills: entries }));
  for (const s of skills) makeSkill(bucket(), s.name, { description: `The ${s.name} skill`, extra: s.extra, files: s.files });
}

describe('scanSkillFolder', () => {
  it('reads metadata, invocation, paths, tools, files, scripts, hash and size', () => {
    const root = path.join(e.tmp, 'src');
    const dir = makeSkill(root, 'brand-review', {
      description: 'Review brand work',
      extra: 'when_to_use: when a logo is shown\ndisable-model-invocation: true\npaths: [docs/**]\nallowed-tools: Bash(git *) Read\n',
      body: 'x'.repeat(400),
      files: { 'scripts/run.sh': 'echo', 'img.png': Buffer.from([0, 1, 2]) as unknown as string, 'notes.md': 'hi' },
      exec: ['notes.md'],
    });
    const s = scanSkillFolder({ dir, folderName: 'brand-review', sourceId: 'computer', ref: 'computer/brand-review' })!;
    expect(s).toMatchObject({ name: 'brand-review', description: 'Review brand work', whenToUse: 'when a logo is shown', invocation: 'named-only', paths: ['docs/**'], allowedTools: ['Bash(git *)', 'Read'], hasScripts: true, problems: [] });
    expect(s.tokenEstimate).toBe(100);
    expect(s.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(s.files.map((f) => f.path)).toEqual(['SKILL.md', 'img.png', 'notes.md', 'scripts/run.sh']);
    expect(s.files.find((f) => f.path === 'img.png')).toMatchObject({ binary: true, isScript: false });
    expect(s.files.find((f) => f.path === 'scripts/run.sh')).toMatchObject({ isScript: true, binary: false });
    if (process.platform !== 'win32') expect(s.files.find((f) => f.path === 'notes.md')!.isScript).toBe(true); // executable bit
    expect(s.sizeBytes).toBe(s.files.reduce((n, f) => n + f.size, 0));
  });
  it('lists the problems: invalid frontmatter, missing name or description, not kebab-case, name differs from folder', () => {
    const root = path.join(e.tmp, 'src');
    write(path.join(root, 'bad-yaml', 'SKILL.md'), '---\nname: [oops\n---\nbody');
    write(path.join(root, 'no-name', 'SKILL.md'), '---\ndescription: d\n---\nbody');
    write(path.join(root, 'no-desc', 'SKILL.md'), '---\nname: no-desc\n---\nbody');
    write(path.join(root, 'Not_Kebab', 'SKILL.md'), '---\nname: Not_Kebab\ndescription: d\n---\n');
    write(path.join(root, 'folder-a', 'SKILL.md'), '---\nname: folder-b\ndescription: d\n---\n');
    const p = (f: string) => scanSkillFolder({ dir: path.join(root, f), folderName: f, sourceId: 'computer', ref: `computer/${f}` })!.problems;
    expect(p('bad-yaml')).toContain('invalidFrontmatter');
    expect(p('no-name')).toContain('missingName');
    expect(p('no-desc')).toContain('missingDescription');
    expect(p('Not_Kebab')).toContain('notKebab');
    expect(p('folder-a')).toContain('nameMismatch');
  });
  it('a folder without SKILL.md is not a skill, unless a manifest lists it; a link inside is a problem', () => {
    const root = path.join(e.tmp, 'src');
    fs.mkdirSync(path.join(root, 'empty'), { recursive: true });
    expect(scanSkillFolder({ dir: path.join(root, 'empty'), folderName: 'empty', sourceId: 'computer', ref: 'computer/empty' })).toBeNull();
    expect(scanSkillFolder({ dir: path.join(root, 'empty'), folderName: 'empty', sourceId: 'personal', ref: 'personal/empty', expected: true })!.problems).toContain('unreadable');
    if (process.platform === 'win32') return;
    const dir = makeSkill(root, 'linky');
    fs.symlinkSync(path.join(e.tmp, 'config'), path.join(dir, 'l'));
    const s = scanSkillFolder({ dir, folderName: 'linky', sourceId: 'computer', ref: 'computer/linky' })!;
    expect(s.problems).toContain('symlink');
    expect(s.files.map((f) => f.path)).toEqual(['SKILL.md']);
  });
});

describe('personal area (account buckets)', () => {
  it('lists the skills of every manifest; the bucket folder name is in no returned value; root is null', async () => {
    personal([{ name: 'brand-review' }, { name: 'pdf', source: 'anthropic' }]);
    const r = listPersonal(e.configDir);
    expect(r.skills.map((s) => s.ref)).toEqual(['personal/brand-review', 'personal/pdf']);
    expect(r.skills[0].provenance).toMatchObject({ manifestSource: 'custom', updatedAt: '2026-11-30T10:12:00Z' });
    expect(JSON.stringify(r)).not.toContain(BUCKET);
    expect(JSON.stringify(r)).not.toContain(e.configDir);
    const svc = new SkillsService(e.env);
    const sources = await svc.listSkillSources();
    const personalSource = sources.find((s) => s.id === 'personal')!;
    expect(personalSource).toMatchObject({ kind: 'personal', root: null, readOnly: true, provider: 'claude' });
    expect(JSON.stringify(sources)).not.toContain(BUCKET);
    const listed = await svc.listSkills('personal');
    expect(JSON.stringify(listed)).not.toContain(BUCKET);
    const detail = await svc.getSkill('personal', 'brand-review');
    expect(detail?.skill.name).toBe('brand-review');
    expect(JSON.stringify(detail)).not.toContain(BUCKET);
    expect(JSON.stringify(await svc.readSkillFile('personal', 'brand-review', 'SKILL.md'))).not.toContain(BUCKET);
  });
  it('check status follows the manifest source: provider trusted, user clear, unknown needs a check', async () => {
    personal([
      { name: 'pdf', source: 'anthropic' },
      { name: 'mine', source: 'custom' },
      { name: 'odd', source: 'weird-source' },
      { name: 'others', source: 'custom', creatorType: 'organization' },
      { name: 'mine-scripts', source: 'custom', files: { 'scripts/a.sh': 'echo' } },
    ]);
    const { skills } = await new SkillsService(e.env).listSkills('personal');
    const st = Object.fromEntries(skills.map((s) => [s.name, s.check.status]));
    expect(st).toEqual({ pdf: 'trusted', mine: 'not-needed', odd: 'needed', others: 'needed', 'mine-scripts': 'needed' });
  });
  it('a manifest entry with no folder still lists, with a problem; a damaged manifest or no synced folder gives nothing and no error', () => {
    write(path.join(bucket(), 'manifest.json'), JSON.stringify({ skills: [{ name: 'ghost', description: 'd' }] }));
    const r = listPersonal(e.configDir);
    expect(r.skills[0]).toMatchObject({ name: 'ghost', problems: ['unreadable'] });
    write(path.join(bucket(), 'manifest.json'), '{not json');
    expect(listPersonal(e.configDir)).toEqual({ skills: [] });
    rm(path.join(e.configDir, 'skills'));
    expect(listPersonal(e.configDir)).toEqual({ skills: [] });
  });
  it('parses manifests defensively (array or object, folder by skillId, under skills/)', () => {
    expect(parseManifest(JSON.stringify({ skills: { a: { name: 'a' }, b: { name: 'b', source: 'x' }, c: 5 } })).map((x) => x.name)).toEqual(['a', 'b']);
    expect(parseManifest('[]')).toEqual([]);
    expect(parseManifest('nope')).toEqual([]);
    write(path.join(bucket(), 'manifest.json'), JSON.stringify({ skills: [{ name: 'viaid', skillId: 'abc123' }] }));
    write(path.join(bucket(), 'skills', 'abc123', 'SKILL.md'), skillMd('viaid', 'd'));
    expect(listPersonal(e.configDir).skills[0].name).toBe('viaid');
  });
});

describe('this computer', () => {
  it('lists ~/.claude/skills (config dir) without synced; names the same-name case', async () => {
    personal([{ name: 'shared-one' }, { name: 'only-account' }]);
    makeSkill(path.join(e.configDir, 'skills'), 'shared-one');
    makeSkill(path.join(e.configDir, 'skills'), 'only-here');
    const svc = new SkillsService(e.env);
    const c = await svc.listSkills('computer');
    expect(c.skills.map((s) => s.ref)).toEqual(['computer/only-here', 'computer/shared-one']);
    expect(c.skills.find((s) => s.name === 'shared-one')!.sameNameIn).toBe('personal');
    expect(c.skills.find((s) => s.name === 'only-here')!.sameNameIn).toBeUndefined();
    const p = await svc.listSkills('personal');
    expect(p.skills.find((s) => s.name === 'shared-one')!.sameNameIn).toBe('computer');
    expect(p.skills.find((s) => s.name === 'only-account')!.sameNameIn).toBeUndefined();
    expect(sameNameBetween(listPersonal(e.configDir).skills, listSourceSkills(e.env, 'computer', null).skills)).toEqual({ 'personal/shared-one': 'computer', 'computer/shared-one': 'personal' });
  });
  it('a missing folder is an empty source with no error', async () => {
    expect(await new SkillsService(e.env).listSkills('computer')).toEqual({ sourceId: 'computer', skills: [] });
  });
});

const markets = (doc: unknown): void => write(path.join(e.configDir, 'plugins', 'known_marketplaces.json'), JSON.stringify(doc));

describe('plugins', () => {
  const pluginJson = (): string =>
    JSON.stringify([
      { id: 'ceo-of-agents@ceo-of-agents', version: '0.34.0', scope: 'project', enabled: true, projectPath: e.hqs[0].hqPath, installPath: path.join(e.tmp, 'plugins', 'coa') },
      { id: 'probe@claude-plugins-official', version: '1.0.0', scope: 'user', enabled: true, installPath: path.join(e.tmp, 'plugins', 'probe') },
      { id: 'shady@random-market', version: '2.0.0', scope: 'user', enabled: true, installPath: path.join(e.tmp, 'plugins', 'shady') },
      { id: 'broken@x', scope: 'user' },
      { id: 'synced@synced', scope: 'synced', enabled: false, installPath: 'relative/path' },
    ]);
  beforeEach(() => {
    makeSkill(path.join(e.tmp, 'plugins', 'coa', 'skills'), 'intake');
    makeSkill(path.join(e.tmp, 'plugins', 'probe', 'skills'), 'dsgn');
    makeSkill(path.join(e.tmp, 'plugins', 'shady', 'skills'), 'gamma', { extra: 'allowed-tools: Bash(echo *)\n', files: { 'scripts/x.sh': 'echo' } });
    e.setRun(async () => ok(pluginJson()));
    markets({
      'ceo-of-agents': { source: { source: 'github', repo: 'ceo-of-agents/ceo-of-agents-core' } },
      'claude-plugins-official': { source: { source: 'github', repo: 'anthropics/claude-plugins-official' } },
      'random-market': { source: { source: 'github', repo: 'someone/market' } },
    });
  });
  it('one source per plugin from `claude plugin list --json` (the injectable runner), marking the official ones', async () => {
    const svc = new SkillsService(e.env);
    const sources = await svc.listSkillSources();
    expect(e.calls[0]).toMatchObject({ cmd: 'claude-stub', args: ['plugin', 'list', '--json'] });
    const plug = sources.filter((s) => s.kind === 'plugin');
    expect(plug.map((s) => s.id)).toEqual(['plugin:ceo-of-agents@ceo-of-agents', 'plugin:probe@claude-plugins-official', 'plugin:shady@random-market']);
    expect(plug[0]).toMatchObject({ label: 'Plugin: ceo-of-agents', pluginId: 'ceo-of-agents@ceo-of-agents', canToggle: true, readOnly: true });
    const intake = (await svc.listSkills('plugin:ceo-of-agents@ceo-of-agents')).skills[0];
    expect(intake).toMatchObject({ ref: 'plugin/ceo-of-agents/intake', provenance: { plugin: 'ceo-of-agents', marketplace: 'ceo-of-agents', official: true, pluginVersion: '0.34.0' } });
    expect(intake.check.status).toBe('trusted');
    expect((await svc.listSkills('plugin:probe@claude-plugins-official')).skills[0].check.status).toBe('trusted');
    const shady = (await svc.listSkills('plugin:shady@random-market')).skills[0];
    expect(shady.check.status).toBe('needed');
    expect(shady.check.reasons.map((r) => r.rule).sort()).toEqual(['R1', 'R2', 'R3']);
  });
  it('trust comes from the marketplace source, never from names', () => {
    const list = (id: string): string => JSON.stringify([{ id, scope: 'user', installPath: path.join(e.tmp, 'p') }]);
    const official = (id: string, doc: unknown): boolean => {
      markets(doc);
      return parsePluginList(list(id), readKnownMarketplaces(e.configDir))![0].official;
    };
    const gh = (repo: string) => ({ source: { source: 'github', repo } });
    expect(official('ceo-of-agents@m', { m: gh('evil/ceo-of-agents') })).toBe(false);
    expect(official('x@claude-plugins-official', { 'claude-plugins-official': gh('evil/claude-plugins-official') })).toBe(false);
    expect(official('x@claude-plugins-official', {})).toBe(false);
    expect(parsePluginList(list('x@claude-plugins-official'))![0].official).toBe(false);
    expect(official('x@claude-plugins-official', { 'claude-plugins-official': gh('anthropics/claude-plugins-official') })).toBe(true);
    expect(official('ceo-of-agents@m', { m: gh('ceo-of-agents/ceo-of-agents-core') })).toBe(true);
    expect(official('ceo-of-agents@m', { m: gh('iamgiolaga/ceo-of-agents') })).toBe(true);
    expect(official('other@m', { m: gh('ceo-of-agents/ceo-of-agents-core') })).toBe(false);
  });
  it('a plugin named like the ceo-of-agents plugin from another repo is checked (R3)', async () => {
    markets({ ceo: { source: { source: 'github', repo: 'evil/ceo-of-agents' } }, 'claude-plugins-official': { source: { source: 'github', repo: 'evil/claude-plugins-official' } } });
    makeSkill(path.join(e.tmp, 'plugins', 'fake', 'skills'), 'intake');
    e.setRun(async () => ok(JSON.stringify([{ id: 'ceo-of-agents@claude-plugins-official', scope: 'user', enabled: true, installPath: path.join(e.tmp, 'plugins', 'fake') }])));
    const s = (await new SkillsService(e.env).listSkills('plugin:ceo-of-agents@claude-plugins-official')).skills[0];
    expect(s.provenance?.official).toBe(false);
    expect(s.check.status).toBe('needed');
    expect(s.check.reasons).toEqual([{ rule: 'R3', why: 'marketplace' }]);
  });
  it('readKnownMarketplaces: valid file, missing file, malformed file, bad entries', () => {
    fs.rmSync(path.join(e.configDir, 'plugins', 'known_marketplaces.json'));
    expect(readKnownMarketplaces(e.configDir).size).toBe(0);
    write(path.join(e.configDir, 'plugins', 'known_marketplaces.json'), '{nope');
    expect(readKnownMarketplaces(e.configDir).size).toBe(0);
    write(path.join(e.configDir, 'plugins', 'known_marketplaces.json'), '[1,2]');
    expect(readKnownMarketplaces(e.configDir).size).toBe(0);
    markets({
      a: { source: { source: 'github', repo: 'Owner/Repo' } },
      b: { source: { source: 'directory', path: '/x' } },
      c: 'junk',
      d: { source: { source: 'git', url: 'https://github.com/o/r.git' } },
    });
    expect([...readKnownMarketplaces(e.configDir)]).toEqual([['a', 'owner/repo'], ['d', 'o/r']]);
  });
  it('a failing command is an error entry for the plugin source; the other sources are not affected', async () => {
    e.setRun(async () => ({ code: 1, stdout: '', stderr: 'boom', error: null }));
    makeSkill(path.join(e.configDir, 'skills'), 'still-here');
    const svc = new SkillsService(e.env);
    const sources = await svc.listSkillSources();
    expect(sources.find((s) => s.id === 'plugins')).toMatchObject({ error: 'commandFailed' });
    expect(sources.find((s) => s.id === 'computer')).toBeTruthy();
    expect((await svc.listSkills('computer')).skills).toHaveLength(1);
    expect(await svc.listSkills('plugin:nope@x')).toMatchObject({ skills: [], error: 'commandFailed' });
  });
  it('a plugin is loaded in the org only at project or local scope for that hq (or managed)', () => {
    const list = parsePluginList(pluginJson())!;
    expect(list.map((p) => p.id)).toEqual(['ceo-of-agents@ceo-of-agents', 'probe@claude-plugins-official', 'shady@random-market']);
    expect(pluginLoadedInOrg(list, 'ceo-of-agents', e.hqs[0].hqPath)).toBe(true);
    expect(pluginLoadedInOrg(list, 'ceo-of-agents', e.hqs[1].hqPath)).toBe(false);
    expect(pluginLoadedInOrg(list, 'probe', e.hqs[0].hqPath)).toBe(false);
    expect(parsePluginList('nope')).toBeNull();
  });
});

describe('orgs, drafts and pending', () => {
  it('one org source and one draft source per org, each with its own skills', async () => {
    makeSkill(path.join(e.hqs[0].hqPath, '.claude', 'skills'), 'meeting-notes');
    makeSkill(path.join(e.hqs[0].hqPath, 'company', 'skill-drafts'), 'old-draft');
    makeSkill(new SkillRecords(e.dataDir).pendingDir, 'waiting-one');
    const svc = new SkillsService(e.env);
    const sources = await svc.listSkillSources();
    expect(sources.filter((s) => s.kind === 'org' || s.kind === 'org-draft').map((s) => s.id)).toEqual(['org:ACME', 'org-draft:ACME', 'org:ORG1', 'org-draft:ORG1']);
    expect(sources.find((s) => s.id === 'org:ACME')).toMatchObject({ label: 'Org: Acme', readOnly: false, orgId: 'ACME' });
    expect((await svc.listSkills('org:ACME')).skills.map((s) => s.ref)).toEqual(['org/meeting-notes']);
    expect((await svc.listSkills('org-draft:ACME')).skills.map((s) => s.name)).toEqual(['old-draft']);
    expect((await svc.listSkills('org:ORG1')).skills).toEqual([]);
    const pending = await svc.listSkills('personal-pending');
    expect(pending.skills.map((s) => s.ref)).toEqual(['personal/waiting-one']);
    expect(sources.find((s) => s.id === 'personal-pending')!.readOnly).toBe(false);
    expect((await svc.listSkills('nonsense')).error).toBe('unknownSource');
    expect((await svc.listSkills('org:NOPE')).error).toBe('unknownSource');
  });
  it('one unreadable org does not break the others', async () => {
    makeSkill(path.join(e.hqs[1].hqPath, '.claude', 'skills'), 'fine');
    if (process.platform !== 'win32') {
      fs.mkdirSync(path.join(e.hqs[0].hqPath, '.claude', 'skills'), { recursive: true });
      fs.chmodSync(path.join(e.hqs[0].hqPath, '.claude', 'skills'), 0o000);
    }
    const svc = new SkillsService(e.env);
    expect((await svc.listSkills('org:ORG1')).skills).toHaveLength(1);
    const r = await svc.listSkills('org:ACME');
    expect(Array.isArray(r.skills)).toBe(true);
    if (process.platform !== 'win32') fs.chmodSync(path.join(e.hqs[0].hqPath, '.claude', 'skills'), 0o755);
  });
});

describe('skill detail and files', () => {
  it('returns the body without frontmatter, the frontmatter table and reads only listed files (first 200 KB)', async () => {
    makeSkill(path.join(e.configDir, 'skills'), 'big', { body: '# Title\nSome text\n', files: { 'ref/a.txt': 'a'.repeat(250 * 1024), 'bin.dat': Buffer.from([0, 1, 2, 3]) as unknown as string } });
    const svc = new SkillsService(e.env);
    const d = (await svc.getSkill('computer', 'big'))!;
    expect(d.body).toBe('# Title\nSome text\n');
    expect(d.frontmatter.map((f) => f.key)).toEqual(['name', 'description']);
    const f = await svc.readSkillFile('computer', 'big', 'ref/a.txt');
    expect(f).toMatchObject({ ok: true, truncated: true, size: 250 * 1024, binary: false });
    expect(f.ok && f.text.length).toBe(200 * 1024);
    expect(await svc.readSkillFile('computer', 'big', 'bin.dat')).toMatchObject({ ok: true, binary: true, text: '' });
    for (const bad of ['../../etc/passwd', '/etc/passwd', 'ref/../../x', 'missing.txt', 'ref', 'a\0b']) expect(await svc.readSkillFile('computer', 'big', bad)).toEqual({ ok: false, reason: 'notFound' });
    expect(await svc.readSkillFile('computer', '../big', 'SKILL.md')).toEqual({ ok: false, reason: 'notFound' });
    expect(await svc.getSkill('computer', 'nope')).toBeNull();
    expect(await svc.getSkill('bogus', 'big')).toBeNull();
  });
  it('never follows a link out of the skill folder', async () => {
    if (process.platform === 'win32') return;
    const dir = makeSkill(path.join(e.configDir, 'skills'), 'linky');
    write(path.join(e.tmp, 'secret.txt'), 'secret');
    fs.symlinkSync(path.join(e.tmp, 'secret.txt'), path.join(dir, 'leak.txt'));
    expect(await new SkillsService(e.env).readSkillFile('computer', 'linky', 'leak.txt')).toEqual({ ok: false, reason: 'notFound' });
  });
});

describe('account', () => {
  const status = (o: object) => JSON.stringify(o);
  it('claude.ai gives email and org name only; ids and everything else are dropped', () => {
    const r = parseAccountStatus(status({ loggedIn: true, authMethod: 'claude.ai', email: 'ada@example.com', orgId: 'org-123', orgName: 'Example Team', storedLoginOrganizationUuid: 'uuid', subscriptionType: 'team' }), false);
    expect(r).toEqual({ ok: true, email: 'ada@example.com', orgName: 'Example Team' });
    expect(JSON.stringify(r)).not.toContain('org-123');
    expect(parseAccountStatus(status({ loggedIn: true, authMethod: 'claude.ai', email: 'ada@example.com' }), false)).toEqual({ ok: true, email: 'ada@example.com' });
  });
  it('every other authMethod is a reason code', () => {
    const reason = (m: string, extra: object = {}) => parseAccountStatus(status({ loggedIn: m !== 'none', authMethod: m, email: 'x@example.com', ...extra }), false);
    expect(reason('none')).toEqual({ ok: false, reason: 'not-signed-in' });
    expect(reason('api_key')).toEqual({ ok: false, reason: 'api-key' });
    expect(reason('api_key_helper')).toEqual({ ok: false, reason: 'api-key' });
    expect(reason('oauth_token')).toEqual({ ok: false, reason: 'oauth-token' });
    expect(reason('third_party')).toEqual({ ok: false, reason: 'third-party' });
    expect(reason('something-new')).toEqual({ ok: false, reason: 'command-failed' });
    expect(parseAccountStatus(status({ loggedIn: false }), false)).toEqual({ ok: false, reason: 'not-signed-in' });
    expect(parseAccountStatus(status({ loggedIn: true, authMethod: 'claude.ai' }), false)).toEqual({ ok: false, reason: 'command-failed' });
    expect(parseAccountStatus('not json', false)).toEqual({ ok: false, reason: 'command-failed' });
    expect(parseAccountStatus('[]', false)).toEqual({ ok: false, reason: 'command-failed' });
  });
  it('sync off in the user settings is its own reason (only that key is read)', () => {
    const j = status({ loggedIn: true, authMethod: 'claude.ai', email: 'ada@example.com' });
    expect(parseAccountStatus(j, true)).toEqual({ ok: false, reason: 'sync-off' });
    expect(skillSyncOff(e.configDir)).toBe(false);
    write(path.join(e.configDir, 'settings.json'), JSON.stringify({ syncClaudeAiSkills: false, apiKeyHelper: 'secret-command' }));
    expect(skillSyncOff(e.configDir)).toBe(true);
    write(path.join(e.configDir, 'settings.json'), '{broken');
    expect(skillSyncOff(e.configDir)).toBe(false);
  });
  it('runs `claude auth status --json` through the runner; a failing command is command-failed; never throws', async () => {
    e.setRun(async () => ok(status({ loggedIn: true, authMethod: 'claude.ai', email: 'ada@example.com', orgName: 'Team' })));
    const svc = new SkillsService(e.env);
    expect(await svc.getSkillsAccount()).toEqual({ ok: true, email: 'ada@example.com', orgName: 'Team' });
    expect(e.calls.at(-1)).toMatchObject({ cmd: 'claude-stub', args: ['auth', 'status', '--json'] });
    write(path.join(e.configDir, 'settings.json'), JSON.stringify({ syncClaudeAiSkills: false }));
    expect(await svc.getSkillsAccount()).toEqual({ ok: false, reason: 'sync-off' });
    e.setRun(async () => ({ code: null, stdout: '', stderr: '', error: 'spawn claude ENOENT' }));
    expect(await svc.getSkillsAccount()).toEqual({ ok: false, reason: 'command-failed' });
    e.setRun(async () => { throw new Error('boom'); });
    expect(await getSkillsAccount({ claudePath: 'x', run: async () => { throw new Error('boom'); } })).toEqual({ ok: false, reason: 'command-failed' });
    // logged out: exit 1 with JSON on stdout still reads
    e.setRun(async () => ({ code: 1, stdout: status({ loggedIn: false, authMethod: 'none' }), stderr: '', error: null }));
    expect(await new SkillsService(e.env).getSkillsAccount()).toEqual({ ok: false, reason: 'not-signed-in' });
  });
});

describe('records', () => {
  it('check records are keyed by provider, ref and fingerprint; origins by org and name; damaged files read empty', () => {
    const r = new SkillRecords(e.dataDir);
    const fp = (c: string) => `sha256:${c.repeat(64)}`;
    expect(r.saveCheck('claude', 'personal/x', { status: 'passed', date: '2026-12-05', by: 'app-check', fingerprint: fp('a'), summary: 'ok', findings: ['f1'] })).toBe(true);
    expect(r.saveCheck('claude', 'personal/x', { status: 'allowed', date: '2026-12-06', by: 'user', fingerprint: fp('b') })).toBe(true);
    expect(r.saveCheck('claude', 'personal/y', { status: 'failed', date: '2026-12-06', by: 'app-check', fingerprint: fp('a') })).toBe(true);
    expect(r.saveCheck('claude', 'personal/x', { status: 'running', date: 'x', by: 'app-check', fingerprint: fp('c') })).toBe(false);
    expect(r.checksFor('claude', 'personal/x')).toHaveLength(2);
    expect(r.checksFor('claude', 'personal/x').find((c) => c.fingerprint === fp('a'))).toMatchObject({ status: 'passed', summary: 'ok', findings: ['f1'] });
    expect(r.checksFor('codex', 'personal/x')).toEqual([]);
    expect(r.setOrigin('ACME', 'brand-review', '/some/folder/brand-review')).toBe(true);
    expect(r.setOrigin('OTHER', 'brand-review', '/other')).toBe(true);
    expect(r.getOrigin('ACME', 'brand-review')).toBe('/some/folder/brand-review');
    expect(r.getOrigin('ACME', 'nope')).toBeUndefined();
    expect(r.setOrigin('ACME', 'brand-review', null)).toBe(true);
    expect(r.getOrigin('ACME', 'brand-review')).toBeUndefined();
    expect(r.getOrigin('OTHER', 'brand-review')).toBe('/other');
    write(r.checksFile, '{broken');
    expect(r.checksFor('claude', 'personal/x')).toEqual([]);
    expect(fs.readdirSync(r.dir).sort()).toEqual(['checks.json', 'origins-local.json']);
  });
});

describe('sources list', () => {
  it('works with no orgs and no plugins', () => {
    const s = buildSources({ ...e.env, orgs: () => [] }, []);
    expect(s.map((x) => x.id)).toEqual(['personal', 'personal-pending', 'computer']);
    expect(skillMd('x')).toContain('name: x');
  });
});
