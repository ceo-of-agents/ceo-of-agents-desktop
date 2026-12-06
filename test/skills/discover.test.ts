import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DISCOVER_TTL_MS, loadCatalog, parseAvailable, parseMarketplace, pinOf, readCache, writeCache } from '../../src/main/skills/discover';
import { SkillRecords } from '../../src/main/skills/records';
import { SkillsService } from '../../src/main/skills/service';
import { folder, makeZip } from './archive-helpers';
import { fakeFetcher, makeEnv, ok, rm, skillMd, type TestEnv } from './helpers';

const SHA = 'e'.repeat(40);
const PIN = 'f'.repeat(40);
const RAW = (repo: string): string => `https://raw.githubusercontent.com/${repo}/HEAD/.claude-plugin/marketplace.json`;
let e: TestEnv;
beforeEach(() => {
  e = makeEnv(1);
});
afterEach(() => rm(e.tmp));

const available = JSON.stringify({
  installed: [],
  available: [
    { pluginId: 'superpowers@anthropic-plugin-directory', name: 'superpowers', description: 'Core skills library', marketplaceName: 'anthropic-plugin-directory', version: '7.0.2', installCount: 1200, source: { source: 'url', url: 'https://github.com/obra/superpowers.git', sha: SHA } },
    { pluginId: 'frontend-design@anthropic-plugin-directory', name: 'frontend-design', description: 'Frontend design skill', marketplaceName: 'anthropic-plugin-directory', source: { source: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', path: 'plugins/frontend-design', sha: SHA } },
    { pluginId: 'local-helper@my-market', name: 'local-helper', marketplaceName: 'my-market', source: './plugins/local-helper' },
    { pluginId: 'weird@my-market', name: 'weird', marketplaceName: 'my-market', source: { source: 'npm', package: 'x' } },
    { name: 'no-market' },
  ],
});
const market = (name: string, plugins: unknown[]): string => JSON.stringify({ name, owner: { name: 'x' }, plugins });

describe('parsing', () => {
  it('reads the CLI list: fields, official marketplace, pins, and what cannot be added', () => {
    const r = parseAvailable(available, new Map([['anthropic-plugin-directory', 'anthropics/claude-plugins-official']]))!;
    expect(r.map((x) => x.name)).toEqual(['superpowers', 'frontend-design', 'local-helper', 'weird']);
    expect(r[0]).toMatchObject({ key: 'local:anthropic-plugin-directory|superpowers@anthropic-plugin-directory', directory: 'anthropic-plugin-directory', version: '7.0.2', installCount: 1200, check: 'needed', addable: true, pin: { owner: 'obra', repo: 'superpowers', sha: SHA, path: '' } });
    expect(r[1].pin).toEqual({ owner: 'anthropics', repo: 'claude-plugins-official', path: 'plugins/frontend-design', sha: SHA });
    expect(r[2]).toMatchObject({ check: 'needed', addable: false, pin: null });
    expect(r[3]).toMatchObject({ addable: false });
    expect(r[0]).toMatchObject({ official: false });
    expect(r[1]).toMatchObject({ official: true });
    expect(parseAvailable('nope')).toBeNull();
    expect(parseAvailable('{}')).toBeNull();
  });
  it('reads a marketplace file: relative sources are in its own repository, license and declared skills are kept', () => {
    const m = parseMarketplace(market('acme-skills', [
      { name: 'docs', description: 'Documents', license: 'MIT', source: './', skills: ['./skills/pdf', 'skills/docx', '../escape'] },
      { name: 'ext', source: { source: 'github', repo: 'other/ext', ref: 'v2' } },
      { name: 'bad', source: '../outside' },
      { name: '' },
      'junk',
    ]), 'acme/skills')!;
    expect(m.name).toBe('acme-skills');
    expect(m.entries.map((x) => x.name)).toEqual(['docs', 'ext', 'bad']);
    expect(m.entries[0]).toMatchObject({ key: 'github:acme/skills|docs', directory: 'acme/skills', license: 'MIT', check: 'needed', pin: { owner: 'acme', repo: 'skills', path: '', skills: ['skills/pdf', 'skills/docx'] } });
    expect(m.entries[1].pin).toEqual({ owner: 'other', repo: 'ext', path: '', ref: 'v2' });
    expect(m.entries[2].addable).toBe(false);
    expect(parseMarketplace('{"name":"x"}', 'a/b')).toBeNull();
    expect(parseMarketplace('[', 'a/b')).toBeNull();
    expect(parseMarketplace(market('x', []), 'not a repo')).toBeNull();
  });
  it('trusts a marketplace by its verified source, never by the name it declares', () => {
    const one = (name: string): string => JSON.stringify({ available: [{ pluginId: `ceo-of-agents@${name}`, name: 'ceo-of-agents', marketplaceName: name, source: './p' }] });
    expect(parseAvailable(one('claude-plugins-official'))![0]).toMatchObject({ official: false, check: 'needed' });
    expect(parseAvailable(one('claude-plugins-official'), new Map([['claude-plugins-official', 'evil/market']]))![0].official).toBe(false);
    expect(parseAvailable(one('claude-plugins-official'), new Map([['claude-plugins-official', 'anthropics/claude-plugins-official']]))![0]).toMatchObject({ official: true, check: 'provider' });
    const spoof = parseMarketplace(market('claude-plugins-official', [{ name: 'ceo-of-agents', source: './' }]), 'evil/market')!;
    expect(spoof.entries[0]).toMatchObject({ official: false, check: 'needed' });
    const real = parseMarketplace(market('whatever', [{ name: 'docs', source: './docs' }, { name: 'ext', source: { source: 'github', repo: 'other/repo' } }]), 'anthropics/skills')!;
    expect(real.entries[0]).toMatchObject({ official: true, check: 'provider' });
    expect(real.entries[1]).toMatchObject({ official: false, check: 'needed' });
  });
  it('a source with a short or invalid sha keeps only its ref', () => {
    expect(pinOf({ source: 'url', url: 'https://github.com/a/b.git', sha: 'abc', ref: 'main' }, null)).toEqual({ owner: 'a', repo: 'b', path: '', ref: 'main' });
    expect(pinOf({ source: 'url', url: 'https://gitlab.com/a/b.git' }, null)).toBeNull();
    expect(pinOf({ source: 'git-subdir', url: 'https://github.com/a/b', path: '../x' }, null)).toBeNull();
  });
});

describe('the catalog and its cache', () => {
  const mk = (table: Record<string, string | Buffer | { ok: false; reason: 'timeout' | 'network' | 'badStatus'; status?: number }>, ttl?: number) => {
    const f = fakeFetcher(table as never);
    const records = new SkillRecords(e.dataDir);
    const runs: string[][] = [];
    const run = async (_c: string, args: string[]) => {
      runs.push(args);
      return ok(available);
    };
    let now = new Date('2026-12-05T10:00:00Z');
    const deps = { records, run, claudePath: () => 'claude-stub', fetcher: f.fetcher, now: () => now, ttlMs: ttl, github: ['acme/skills', 'obra/superpowers-marketplace'] };
    return { deps, ...f, runs, setNow: (d: string) => (now = new Date(d)), records };
  };
  const body = market('acme-skills', [{ name: 'pdf-tools', description: 'Fill forms', source: './skills/pdf' }]);
  const body2 = market('superpowers-marketplace', [{ name: 'brainstorming', source: './' }]);

  it('lists the CLI marketplaces first, then the GitHub ones, and fetches only raw marketplace files', async () => {
    const t = mk({ [RAW('acme/skills')]: body, [RAW('obra/superpowers-marketplace')]: body2 });
    const { catalog } = await loadCatalog(t.deps);
    expect(t.runs).toEqual([['plugin', 'list', '--available', '--json']]);
    expect(t.calls).toEqual([RAW('acme/skills'), RAW('obra/superpowers-marketplace')]);
    expect(catalog.directories.map((d) => [d.id, d.ok, d.count])).toEqual([['local:anthropic-plugin-directory', true, 2], ['local:my-market', true, 2], ['github:acme/skills', true, 1], ['github:obra/superpowers-marketplace', true, 1]]);
    expect(catalog.results.map((r) => r.name)).toEqual(['brainstorming', 'frontend-design', 'local-helper', 'pdf-tools', 'superpowers', 'weird']);
    expect(catalog.results.find((r) => r.name === 'pdf-tools')).toEqual({ key: 'github:acme/skills|pdf-tools', name: 'pdf-tools', description: 'Fill forms', directory: 'acme/skills', directoryId: 'github:acme/skills', check: 'needed', addable: true });
    expect(JSON.stringify(catalog)).not.toContain('"pin"');
  });

  it('serves a fresh cache without any request, fetches again after the TTL, and when asked', async () => {
    const t = mk({ [RAW('acme/skills')]: body, [RAW('obra/superpowers-marketplace')]: body2 });
    await loadCatalog(t.deps);
    expect(t.calls).toHaveLength(2);
    expect(readCache(t.records, 'acme/skills')).toMatchObject({ fetchedAt: '2026-12-05T10:00:00.000Z' });
    t.setNow('2026-12-06T09:00:00Z');
    const again = await loadCatalog(t.deps);
    expect(t.calls).toHaveLength(2);
    expect(again.catalog.directories.find((d) => d.id === 'github:acme/skills')).toMatchObject({ ok: true, fetchedAt: '2026-12-05T10:00:00.000Z' });
    await loadCatalog(t.deps, ['github:acme/skills']);
    expect(t.calls).toHaveLength(3);
    expect(t.calls[2]).toBe(RAW('acme/skills'));
    t.setNow('2026-12-07T11:00:01Z');
    await loadCatalog(t.deps);
    expect(t.calls).toHaveLength(5);
    expect(DISCOVER_TTL_MS).toBe(86_400_000);
  });

  it('an unreachable directory is a plate with its reason; the others still show; an older cache still gives results', async () => {
    const t = mk({ [RAW('acme/skills')]: { ok: false, reason: 'timeout' }, [RAW('obra/superpowers-marketplace')]: body2 });
    const a = await loadCatalog(t.deps);
    expect(a.catalog.directories.find((d) => d.id === 'github:acme/skills')).toEqual({ id: 'github:acme/skills', label: 'acme/skills', ok: false, error: { code: 'timeout' }, count: 0 });
    expect(a.catalog.results.map((r) => r.name)).toContain('brainstorming');
    expect(a.catalog.results.map((r) => r.name)).not.toContain('pdf-tools');
    // A file that was cached once and then cannot be reached: results from the cache, marked stale, with the error.
    writeCache(t.records, 'acme/skills', '2026-12-01T00:00:00.000Z', body);
    const b = await loadCatalog(t.deps);
    expect(b.catalog.directories.find((d) => d.id === 'github:acme/skills')).toMatchObject({ ok: false, stale: true, count: 1, error: { code: 'timeout' } });
    expect(b.catalog.results.map((r) => r.name)).toContain('pdf-tools');
    const c = await loadCatalog({ ...t.deps, fetcher: async () => ({ ok: false, reason: 'badStatus', status: 503 }) });
    expect(c.catalog.directories.find((d) => d.id === 'github:acme/skills')?.error).toEqual({ code: 'badStatus', status: 503 });
  });

  it('a file that is not a marketplace is "badFile" and is not cached; a failing CLI list is its own plate', async () => {
    const t = mk({ [RAW('acme/skills')]: '<html>', [RAW('obra/superpowers-marketplace')]: body2 });
    const r = await loadCatalog({ ...t.deps, run: async () => ({ code: 1, stdout: '', stderr: 'x', error: null }) });
    expect(r.catalog.directories.find((d) => d.id === 'github:acme/skills')?.error).toEqual({ code: 'badFile' });
    expect(readCache(t.records, 'acme/skills')).toBeNull();
    expect(r.catalog.directories[0]).toMatchObject({ id: 'local', ok: false, error: { code: 'commandFailed' } });
    expect(r.catalog.results.map((x) => x.name)).toEqual(['brainstorming']);
  });

  it('a GitHub marketplace the user already added is not shown twice', async () => {
    const t = mk({ [RAW('acme/skills')]: market('my-market', [{ name: 'dup', source: './' }]), [RAW('obra/superpowers-marketplace')]: body2 });
    const r = await loadCatalog(t.deps);
    expect(r.catalog.results.map((x) => x.name)).not.toContain('dup');
    expect(r.catalog.directories.map((d) => d.id)).not.toContain('github:acme/skills');
  });

  it('a damaged cache file reads as no cache', async () => {
    const t = mk({ [RAW('acme/skills')]: body, [RAW('obra/superpowers-marketplace')]: body2 });
    fs.mkdirSync(t.records.discoverCacheDir, { recursive: true });
    fs.writeFileSync(path.join(t.records.discoverCacheDir, 'acme__skills.json'), '{oops');
    expect(readCache(t.records, 'acme/skills')).toBeNull();
    await loadCatalog(t.deps);
    expect(t.calls).toContain(RAW('acme/skills'));
    expect(readCache(t.records, '../../etc')).toBeNull();
  });
});

describe('Add (pinned, nothing installed)', () => {
  const tarball = makeZip([
    folder('skills-f'),
    { path: 'skills-f/README.md', data: 'r' },
    { path: 'skills-f/skills/pdf/SKILL.md', data: skillMd('pdf') },
    { path: 'skills-f/skills/pdf/scripts/fill.py', data: 'print(1)\n' },
    { path: 'skills-f/skills/docx/SKILL.md', data: skillMd('docx') },
    { path: 'skills-f/skills/xlsx/SKILL.md', data: skillMd('xlsx') },
    { path: 'skills-f/plugins/helper/skills/tidy/SKILL.md', data: skillMd('tidy') },
    { path: 'skills-f/plugins/solo/SKILL.md', data: skillMd('solo') },
    { path: 'skills-f/plugins/solo/refs/a.md', data: 'a' },
  ], PIN);
  const body = market('acme-skills', [
    { name: 'docs', source: './', skills: ['./skills/pdf', './skills/docx'] },
    { name: 'helper', source: './plugins/helper' },
    { name: 'solo', source: './plugins/solo' },
    { name: 'empty', source: './plugins/nothing' },
    { name: 'pinned', source: { source: 'url', url: 'https://github.com/acme/skills.git', sha: PIN } },
    { name: 'wrongpin', source: { source: 'url', url: 'https://github.com/acme/skills.git', sha: SHA } },
  ]);
  const setup = async () => {
    const f = fakeFetcher({
      [RAW('acme/skills')]: body,
      [`https://codeload.github.com/acme/skills/zip/HEAD`]: tarball,
      [`https://codeload.github.com/acme/skills/zip/${PIN}`]: tarball,
      [`https://codeload.github.com/acme/skills/zip/${SHA}`]: tarball,
    });
    const svc = new SkillsService(e.env, { fetcher: f.fetcher, tmpRoot: () => e.tmp, discoverGithub: ['acme/skills'] });
    let ran = 0;
    e.setRun(async (_c, args) => {
      ran++;
      expect(args.slice(0, 2)).toEqual(['plugin', 'list']);
      return ok('{"installed":[],"available":[]}');
    });
    const cat = await svc.getDiscover();
    return { svc, f, cat, ran: () => ran };
  };
  const pending = (): string[] => (fs.existsSync(path.join(e.dataDir, 'skills', 'pending')) ? fs.readdirSync(path.join(e.dataDir, 'skills', 'pending')).sort() : []);

  it('adds the declared skills of a plugin at the marketplace commit, records the pin, installs nothing and connects nothing', async () => {
    const { svc, f, cat } = await setup();
    const key = cat.results.find((r) => r.name === 'docs')!.key;
    const r = await svc.addDiscoveredSkill(key);
    expect(r).toMatchObject({ ok: true, commit: PIN, added: [{ name: 'pdf' }, { name: 'docx' }], skipped: [] });
    expect(pending()).toEqual(['docx', 'pdf']);
    expect(f.calls.filter((c) => c.includes('codeload'))).toEqual(['https://codeload.github.com/acme/skills/zip/HEAD']);
    expect(fs.existsSync(path.join(e.dataDir, 'skills', 'pending', 'pdf', 'scripts', 'fill.py'))).toBe(true);
    expect(fs.existsSync(path.join(e.dataDir, 'skills', 'pending', 'xlsx'))).toBe(false);
    const meta = new SkillRecords(e.dataDir).getPendingMeta('pdf');
    expect(meta).toMatchObject({ kind: 'plugin', ref: 'plugin/docs/pdf', version: PIN, plugin: 'docs', marketplace: 'acme-skills' });
    expect(meta?.official).toBeUndefined();
    expect(meta?.fingerprint).toMatch(/^sha256:/);
    const listed = (await svc.listSkills('personal-pending')).skills;
    expect(listed.find((s) => s.name === 'pdf')?.check.reasons.map((x) => `${x.rule}`)).toEqual(['R1', 'R3']);
    expect(listed[0].check.status).toBe('needed');
    expect(fs.readdirSync(e.tmp).filter((n) => n.startsWith('coa-import-'))).toEqual([]);
    expect(e.calls.every((c) => c.args[0] === 'plugin' && c.args[1] === 'list')).toBe(true);
    expect(fs.readdirSync(e.configDir)).toEqual([]);
  });

  it('finds skills/*/SKILL.md of a plugin folder, and a folder that is itself a skill', async () => {
    const { svc, cat } = await setup();
    expect(await svc.addDiscoveredSkill(cat.results.find((r) => r.name === 'helper')!.key)).toMatchObject({ ok: true, added: [{ name: 'tidy' }] });
    expect(await svc.addDiscoveredSkill(cat.results.find((r) => r.name === 'solo')!.key)).toMatchObject({ ok: true, added: [{ name: 'solo' }] });
    expect(fs.existsSync(path.join(e.dataDir, 'skills', 'pending', 'solo', 'refs', 'a.md'))).toBe(true);
    expect(pending()).toEqual(['solo', 'tidy']);
  });

  it('pins by sha when the source has one, refuses a sha the download does not match, and says when there is nothing to add', async () => {
    const { svc, f, cat } = await setup();
    const k = (n: string) => cat.results.find((r) => r.name === n)!.key;
    expect(await svc.addDiscoveredSkill(k('wrongpin'))).toEqual({ ok: false, reason: 'pinMismatch' });
    expect(pending()).toEqual([]);
    expect(await svc.addDiscoveredSkill(k('empty'))).toEqual({ ok: false, reason: 'noSkills' });
    expect(await svc.addDiscoveredSkill(k('pinned'))).toMatchObject({ ok: true, commit: PIN, added: [{ name: 'docx' }, { name: 'pdf' }, { name: 'xlsx' }] });
    expect(f.calls).toContain(`https://codeload.github.com/acme/skills/zip/${PIN}`);
  });

  it('a second add of the same skill skips it, an unknown key and a result that cannot be added are refused', async () => {
    const { svc, cat } = await setup();
    const key = cat.results.find((r) => r.name === 'solo')!.key;
    await svc.addDiscoveredSkill(key);
    expect(await svc.addDiscoveredSkill(key)).toMatchObject({ ok: true, added: [], skipped: [{ name: 'solo', reason: 'exists' }] });
    expect(await svc.addDiscoveredSkill('github:nope|x')).toEqual({ ok: false, reason: 'unknownResult' });
    expect(await svc.addDiscoveredSkill(7 as unknown as string)).toEqual({ ok: false, reason: 'unknownResult' });
  });
});
