import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findLocalSkillDirs, skillDirsFromPaths } from '../../src/main/skills/import';
import { SkillRecords } from '../../src/main/skills/records';
import { SkillsService } from '../../src/main/skills/service';
import { folder, makeZip, symlink } from './archive-helpers';
import type { FetchResult } from '../../src/main/skills/download';
import { fakeFetcher, makeEnv, makeSkill, rm, skillMd, write, type TestEnv } from './helpers';

const SHA = 'd'.repeat(40);
let e: TestEnv;
beforeEach(() => {
  e = makeEnv(1);
});
afterEach(() => rm(e.tmp));

const svcWith = (table: Record<string, Buffer | string | FetchResult> = {}, picked: string | null = null) => {
  const f = fakeFetcher(table);
  const svc = new SkillsService(e.env, { fetcher: f.fetcher, pickFolder: async () => picked, tmpRoot: () => e.tmp });
  return { svc, ...f };
};
const pendingDir = (): string => path.join(e.dataDir, 'skills', 'pending');
const tmpLeft = (): string[] => fs.readdirSync(e.tmp).filter((n) => n.startsWith('coa-import-'));

describe('import from a folder', () => {
  it('a folder with SKILL.md is one skill; copied, never moved; the folder name is the origin and the full path stays on this computer', async () => {
    const src = path.join(e.tmp, 'My Skills', 'brand-review');
    makeSkill(path.dirname(src), 'brand-review', { files: { 'notes.md': 'n' } });
    const { svc } = svcWith({}, src);
    const staged = await svc.importSkillsFromFolder();
    expect(staged).toMatchObject({ ok: true, origin: { kind: 'folder', label: 'brand-review' }, candidates: [{ id: '.', name: 'brand-review', problems: [], accountProblems: [], exists: false }] });
    if (!staged.ok) return;
    const r = svc.commitSkillImport(staged.stage, ['.']);
    expect(r).toEqual({ ok: true, added: [{ name: 'brand-review', accountProblems: [] }], skipped: [] });
    expect(fs.readFileSync(path.join(pendingDir(), 'brand-review', 'notes.md'), 'utf8')).toBe('n');
    expect(fs.existsSync(path.join(src, 'SKILL.md'))).toBe(true);
    const rec = new SkillRecords(e.dataDir);
    expect(rec.getPendingMeta('brand-review')).toMatchObject({ kind: 'folder', ref: 'folder/brand-review', added: '2026-12-05' });
    expect(rec.getOrigin('$pending', 'brand-review')).toBe(fs.realpathSync(src));
    expect(JSON.stringify(rec.getPendingMeta('brand-review'))).not.toContain(e.tmp);
    const list = (await svc.listSkills('personal-pending')).skills;
    expect(list.map((s) => s.name)).toEqual(['brand-review']);
    expect(list[0].check.status).toBe('not-needed');
    expect(list[0].importRef).toBe('folder/brand-review');
  });

  it('a folder of skill folders gives a checklist; problems are listed and cannot be added; the account rules flag but do not block', async () => {
    const root = path.join(e.tmp, 'pack');
    makeSkill(root, 'alpha');
    makeSkill(root, 'beta', { extra: 'argument-hint: x\n', description: 'd'.repeat(250) });
    write(path.join(root, 'broken', 'SKILL.md'), '---\nname: other-name\n---\nbody\n');
    fs.mkdirSync(path.join(root, 'empty'));
    const { svc } = svcWith();
    const staged = svc.stages.stageFolder(root);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    expect(staged.candidates.map((c) => c.id)).toEqual(['alpha', 'beta', 'broken']);
    const by = Object.fromEntries(staged.candidates.map((c) => [c.id, c]));
    expect(by.alpha.accountProblems).toEqual([]);
    expect(by.beta.accountProblems).toEqual(['description', 'keys']);
    expect(by.beta.problems).toEqual([]);
    expect(by.broken.problems).toEqual(expect.arrayContaining(['missingDescription', 'nameMismatch']));
    const r = svc.commitSkillImport(staged.stage, ['alpha', 'beta', 'broken', 'nope']);
    expect(r).toMatchObject({ ok: true, added: [{ name: 'alpha' }, { name: 'beta', accountProblems: ['description', 'keys'] }] });
    expect(r.ok && r.skipped).toEqual([{ name: 'broken', reason: 'problems' }, { name: 'nope', reason: 'unknown' }]);
    expect(fs.readdirSync(pendingDir()).sort()).toEqual(['alpha', 'beta']);
  });

  it('does not overwrite a skill already waiting, and a link inside a skill is refused', async () => {
    const root = path.join(e.tmp, 'pack');
    makeSkill(root, 'alpha');
    makeSkill(root, 'linked');
    fs.symlinkSync('/etc/hosts', path.join(root, 'linked', 'hosts'));
    makeSkill(pendingDir(), 'alpha', { body: 'mine\n' });
    const { svc } = svcWith();
    const staged = svc.stages.stageFolder(root);
    if (!staged.ok) throw new Error('stage');
    expect(staged.candidates.find((c) => c.id === 'alpha')?.exists).toBe(true);
    expect(staged.candidates.find((c) => c.id === 'linked')?.problems).toContain('symlink');
    const r = svc.commitSkillImport(staged.stage, ['alpha', 'linked']);
    expect(r.ok && r.skipped).toEqual([{ name: 'alpha', reason: 'exists' }, { name: 'linked', reason: 'problems' }]);
    expect(fs.readFileSync(path.join(pendingDir(), 'alpha', 'SKILL.md'), 'utf8')).toContain('mine');
  });

  it('keeps the record of a pending skill that appears while another import is being committed', () => {
    const root = path.join(e.tmp, 'pack');
    makeSkill(root, 'alpha');
    const rec = new SkillRecords(e.dataDir);
    const mine = { kind: 'folder' as const, ref: 'folder/mine', added: '2026-12-01' };
    rec.setPendingMeta('alpha', mine);
    const { svc } = svcWith();
    const staged = svc.stages.stageFolder(root);
    if (!staged.ok) throw new Error('stage');
    const original = SkillRecords.prototype.setPendingMeta;
    const spy = vi.spyOn(SkillRecords.prototype, 'setPendingMeta').mockImplementation(function (this: SkillRecords, name, meta) {
      // The other skill's folder lands after the "exists" check and before the copy.
      if (meta !== null && meta.ref !== 'folder/mine') makeSkill(pendingDir(), 'alpha', { body: 'mine\n' });
      return original.call(this, name, meta);
    });
    try {
      const r = svc.commitSkillImport(staged.stage, ['alpha']);
      expect(r.ok && r.skipped).toEqual([{ name: 'alpha', reason: 'exists' }]);
    } finally {
      spy.mockRestore();
    }
    expect(new SkillRecords(e.dataDir).getPendingMeta('alpha')).toEqual(mine);
    expect(fs.readFileSync(path.join(pendingDir(), 'alpha', 'SKILL.md'), 'utf8')).toContain('mine');
  });

  it('says what is wrong with a folder that has no skills, a missing folder, a canceled dialog and a stage that is gone', async () => {
    const { svc } = svcWith();
    fs.mkdirSync(path.join(e.tmp, 'nothing'));
    expect(svc.stages.stageFolder(path.join(e.tmp, 'nothing'))).toEqual({ ok: false, reason: 'noSkills' });
    expect(svc.stages.stageFolder(path.join(e.tmp, 'missing'))).toEqual({ ok: false, reason: 'notAFolder' });
    expect(await svc.importSkillsFromFolder()).toEqual({ ok: false, reason: 'canceled' });
    expect(svc.commitSkillImport('stage-x', ['.'])).toEqual({ ok: false, reason: 'unknownStage' });
    expect(fs.existsSync(pendingDir())).toBe(false);
  });

  it('finds skills in a folder: itself, or the folders directly in it; links and hidden folders are not followed', () => {
    const root = path.join(e.tmp, 'r');
    makeSkill(root, 'one');
    makeSkill(path.join(root, 'group'), 'deep');
    makeSkill(root, '.hidden');
    fs.symlinkSync(path.join(root, 'one'), path.join(root, 'alias'));
    expect(findLocalSkillDirs(root)).toEqual(['one']);
    expect(findLocalSkillDirs(path.join(root, 'one'))).toEqual(['']);
  });
});

describe('import from a link', () => {
  const repo = (extra: Parameters<typeof makeZip>[0] = []): Buffer =>
    makeZip([
      folder('tools-d'),
      { path: 'tools-d/README.md', data: 'readme' },
      { path: 'tools-d/skills/alpha/SKILL.md', data: skillMd('alpha') },
      { path: 'tools-d/skills/alpha/scripts/go.sh', data: 'echo hi\n', unix: 0o100755 },
      { path: 'tools-d/skills/beta/SKILL.md', data: skillMd('beta') },
      { path: 'tools-d/docs/SKILL.md', data: '---\nname: nested\n---\n' },
      ...extra,
    ], SHA);

  it('downloads a repository at a resolved commit into a temporary folder, lists the skills, and records the link and the commit', async () => {
    const { svc, calls } = svcWith({ 'https://codeload.github.com/acme/tools/zip/HEAD': repo() });
    const staged = await svc.importSkillsFromLink('https://github.com/acme/tools');
    expect(calls).toEqual(['https://codeload.github.com/acme/tools/zip/HEAD']);
    expect(staged).toMatchObject({ ok: true, origin: { kind: 'link', label: 'https://github.com/acme/tools' }, commit: SHA });
    if (!staged.ok) return;
    expect(staged.candidates.map((c) => [c.id, c.hasScripts])).toEqual([['docs', false], ['skills/alpha', true], ['skills/beta', false]]);
    expect(tmpLeft()).toHaveLength(1);
    const r = svc.commitSkillImport(staged.stage, ['skills/alpha', 'skills/beta']);
    expect(r).toMatchObject({ ok: true, added: [{ name: 'alpha' }, { name: 'beta' }] });
    expect(tmpLeft()).toEqual([]);
    expect(fs.existsSync(path.join(pendingDir(), 'alpha', 'scripts', 'go.sh'))).toBe(true);
    expect(fs.existsSync(path.join(pendingDir(), 'alpha', 'README.md'))).toBe(false);
    const meta = new SkillRecords(e.dataDir).getPendingMeta('alpha');
    expect(meta).toMatchObject({ kind: 'link', ref: 'link/https://github.com/acme/tools', version: SHA });
    expect(meta?.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    const listed = (await svc.listSkills('personal-pending')).skills;
    expect(listed.map((s) => s.check.status)).toEqual(['needed', 'needed']);
    expect(listed[0].check.reasons.map((x) => x.rule)).toEqual(['R1', 'R3']);
  });

  it('a tree link with a branch that has a slash tries the next reading when the first is not found, and starts at the folder', async () => {
    const { svc, calls } = svcWith({ 'https://codeload.github.com/acme/tools/zip/feature/x': repo() });
    const staged = await svc.importSkillsFromLink('https://github.com/acme/tools/tree/feature/x/skills/alpha');
    expect(calls).toEqual(['https://codeload.github.com/acme/tools/zip/feature', 'https://codeload.github.com/acme/tools/zip/feature/x']);
    expect(staged).toMatchObject({ ok: true, candidates: [{ id: 'skills/alpha', name: 'alpha' }] });
  });

  it('a zip or .skill file is read as it is; a skill at its root takes its name from SKILL.md; a plain zip is pinned by its fingerprint', async () => {
    const zip = makeZip([{ path: 'SKILL.md', data: skillMd('brand-review') }, { path: 'refs/a.md', data: 'a' }]);
    const { svc } = svcWith({ 'https://example.com/brand.skill': zip });
    const staged = await svc.importSkillsFromLink('https://example.com/brand.skill');
    expect(staged).toMatchObject({ ok: true, candidates: [{ id: '.', name: 'brand-review' }] });
    expect(staged.ok && staged.commit).toMatch(/^sha256:[0-9a-f]{64}$/);
    if (!staged.ok) return;
    expect(svc.commitSkillImport(staged.stage, ['.'])).toMatchObject({ ok: true, added: [{ name: 'brand-review' }] });
    expect(new SkillRecords(e.dataDir).getPendingMeta('brand-review')?.ref).toBe('link/https://example.com/brand.skill');
  });

  it('refuses non-https and unsupported links without any request', async () => {
    const { svc, calls } = svcWith();
    expect(await svc.importSkillsFromLink('http://example.com/a.zip')).toEqual({ ok: false, reason: 'notHttps' });
    expect(await svc.importSkillsFromLink('https://127.0.0.1/a.zip')).toEqual({ ok: false, reason: 'badHost' });
    expect(await svc.importSkillsFromLink('https://example.com/page')).toEqual({ ok: false, reason: 'unsupported' });
    expect(await svc.importSkillsFromLink(5 as unknown as string)).toEqual({ ok: false, reason: 'notALink' });
    expect(calls).toEqual([]);
  });

  it('refuses archives with links, paths that leave the folder, too many files, too much data, damaged data, and no commit; leaves no folder', async () => {
    const skill = { path: 'tools-d/skills/a/SKILL.md', data: skillMd('a') };
    const cases: Array<[string, Buffer | string, string]> = [
      ['symlink', makeZip([skill, symlink('tools-d/skills/a/l', '/etc')], SHA), 'symlink'],
      ['slip', makeZip([skill, { path: 'tools-d/skills/a/../../../x', data: 'x' }], SHA), 'unsafePath'],
      ['count', makeZip([skill, ...Array.from({ length: 501 }, (_, i) => ({ path: `tools-d/skills/a/f${i}`, data: 'x' }))], SHA), 'tooManyFiles'],
      ['size', makeZip([skill, { path: 'tools-d/skills/a/big.bin', data: Buffer.alloc(21 * 1024 * 1024, 1) }], SHA), 'tooLarge'],
      ['junk', Buffer.from('<html>not an archive</html>'), 'badArchive'],
      ['encrypted', makeZip([skill, { path: 'tools-d/skills/a/e', data: 'x', encrypted: true }], SHA), 'badArchive'],
      ['dup', makeZip([skill, { path: 'tools-d/skills/a/x', data: '1' }, { path: 'tools-d/skills/a//x', data: '2' }], SHA), 'unsafePath'],
    ];
    for (const [name, body, reason] of cases) {
      const { svc } = svcWith({ 'https://codeload.github.com/acme/tools/zip/HEAD': body });
      expect(await svc.importSkillsFromLink('https://github.com/acme/tools'), name).toEqual({ ok: false, reason });
    }
    expect(tmpLeft()).toEqual([]);
    expect(fs.existsSync(pendingDir())).toBe(false);
  });

  it('a GitHub zip with no commit in its comment still imports, and is reported as not pinned to a commit', async () => {
    const skill = [folder('tools-d'), { path: 'tools-d/skills/a/SKILL.md', data: skillMd('a') }];
    for (const comment of ['', 'not a sha', 'A'.repeat(40)]) {
      const { svc } = svcWith({ 'https://codeload.github.com/acme/tools/zip/HEAD': makeZip(skill, comment) });
      const staged = await svc.importSkillsFromLink('https://github.com/acme/tools');
      expect(staged).toMatchObject({ ok: true, unpinned: true });
      expect(staged.ok && staged.commit).toMatch(/^sha256:[0-9a-f]{64}$/);
      if (staged.ok) svc.cancelSkillImport(staged.stage);
    }
    const pinned = await svcWith({ 'https://codeload.github.com/acme/tools/zip/HEAD': makeZip(skill, SHA) }).svc.importSkillsFromLink('https://github.com/acme/tools');
    expect(pinned).toMatchObject({ ok: true, commit: SHA });
    expect(pinned.ok && 'unpinned' in pinned).toBe(false);
  });

  it('refuses a download over 20 MB, a 404 and a server error', async () => {
    const big = Buffer.alloc(21 * 1024 * 1024, 1);
    expect(await svcWith({ 'https://example.com/a.zip': big }).svc.importSkillsFromLink('https://example.com/a.zip')).toEqual({ ok: false, reason: 'tooLarge' });
    expect(await svcWith().svc.importSkillsFromLink('https://example.com/a.zip')).toEqual({ ok: false, reason: 'notFound' });
    expect(await svcWith({ 'https://example.com/a.zip': { ok: false, reason: 'badStatus', status: 503 } }).svc.importSkillsFromLink('https://example.com/a.zip')).toEqual({ ok: false, reason: 'badStatus' });
    expect(await svcWith({ 'https://example.com/a.zip': { ok: false, reason: 'timeout' } }).svc.importSkillsFromLink('https://example.com/a.zip')).toEqual({ ok: false, reason: 'timeout' });
  });

  it('a repository with no skills says so, and cancelling a stage deletes its folder', async () => {
    const { svc } = svcWith({ 'https://codeload.github.com/acme/tools/zip/HEAD': makeZip([{ path: 'tools-d/README.md', data: 'x' }], SHA) });
    expect(await svc.importSkillsFromLink('https://github.com/acme/tools')).toEqual({ ok: false, reason: 'noSkills' });
    const ok = svcWith({ 'https://codeload.github.com/acme/tools/zip/HEAD': repo() });
    const staged = await ok.svc.importSkillsFromLink('https://github.com/acme/tools');
    expect(tmpLeft()).toHaveLength(1);
    if (staged.ok) ok.svc.cancelSkillImport(staged.stage);
    expect(tmpLeft()).toEqual([]);
  });

  it('keeps at most three stages open', async () => {
    const { svc } = svcWith({ 'https://codeload.github.com/acme/tools/zip/HEAD': repo() });
    for (let i = 0; i < 5; i++) await svc.importSkillsFromLink('https://github.com/acme/tools');
    expect(tmpLeft()).toHaveLength(3);
    svc.stages.dispose();
    expect(tmpLeft()).toEqual([]);
  });

  it('finds skill folders in a list of paths: not inside another, not hidden, within a depth', () => {
    const paths = ['a/SKILL.md', 'a/sub/SKILL.md', 'b/c/SKILL.md', '.hid/SKILL.md', 'node_modules/x/SKILL.md', 'd/e/f/g/h/SKILL.md', 'README.md'];
    expect(skillDirsFromPaths(paths, '', 3)).toEqual(['a', 'b/c']);
    expect(skillDirsFromPaths(['SKILL.md', 'a/SKILL.md'], '', 3)).toEqual(['']);
    expect(skillDirsFromPaths(paths, 'b', 3)).toEqual(['b/c']);
  });
});
