import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseFrontmatter } from '../../src/main/skills/frontmatter';
import { SkillRecords } from '../../src/main/skills/records';
import { SkillsService } from '../../src/main/skills/service';
import { MAX_SKILL_BYTES } from '../../src/main/skills/safe-fs';
import { ORG_YAML, makeEnv, makeSkill, read, rm, write, type TestEnv } from './helpers';

let e: TestEnv;
let svc: SkillsService;
beforeEach(() => {
  e = makeEnv(1);
  svc = new SkillsService(e.env);
});
afterEach(() => rm(e.tmp));

const hq = (): string => e.hqs[0].hqPath;
const liveRoot = (): string => path.join(hq(), '.claude', 'skills');
const pendingRoot = (): string => path.join(e.dataDir, 'skills', 'pending');
const ORG = 'org:ACME';

/** Opens a file in the editor and returns its version token. */
async function open(sourceId: string, name: string, rel: string): Promise<string> {
  const r = await svc.readSkillFileForEdit(sourceId, name, rel);
  if (!r.ok) throw new Error(`cannot open ${rel}: ${r.error}`);
  return r.version;
}

describe('save an org skill', () => {
  beforeEach(() => {
    makeSkill(liveRoot(), 'brand-review', { files: { 'ref/rules.md': 'Rules v1\n', 'scripts/run.sh': '#!/bin/sh\necho hi\n' }, exec: ['scripts/run.sh'] });
    write(path.join(hq(), 'company', 'skill-origins', 'brand-review', 'SKILL.md'), 'BASE\n');
  });

  it('reads the whole text with a version token and saves the new text in the working tree; the original (base) is untouched', async () => {
    const r = await svc.readSkillFileForEdit(ORG, 'brand-review', 'ref/rules.md');
    expect(r).toMatchObject({ ok: true, path: 'ref/rules.md', text: 'Rules v1\n' });
    const version = r.ok ? r.version : '';
    expect(version).toMatch(/^sha256:[0-9a-f]{64}$/);
    const saved = await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'Rules v2\n', version);
    expect(saved.ok).toBe(true);
    expect(read(path.join(liveRoot(), 'brand-review', 'ref', 'rules.md'))).toBe('Rules v2\n');
    expect(read(path.join(hq(), 'company', 'skill-origins', 'brand-review', 'SKILL.md'))).toBe('BASE\n');
    // the new token works for the next save
    const again = await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'Rules v3\n', saved.ok ? saved.version : '');
    expect(again.ok).toBe(true);
    expect(read(path.join(liveRoot(), 'brand-review', 'ref', 'rules.md'))).toBe('Rules v3\n');
    expect(fs.readdirSync(path.join(liveRoot(), 'brand-review', 'ref'))).toEqual(['rules.md']); // no temporary file left
  });

  it('writes no git state: only the file changes', async () => {
    const before = fs.readdirSync(hq()).sort();
    await svc.saveSkillFile(ORG, 'brand-review', 'SKILL.md', '---\nname: brand-review\ndescription: New text\n---\nBody\n', await open(ORG, 'brand-review', 'SKILL.md'));
    expect(fs.readdirSync(hq()).sort()).toEqual(before);
    expect(fs.existsSync(path.join(hq(), '.git'))).toBe(false);
  });

  it('keeps the executable bit of a script', async () => {
    if (process.platform === 'win32') return;
    const file = path.join(liveRoot(), 'brand-review', 'scripts', 'run.sh');
    await svc.saveSkillFile(ORG, 'brand-review', 'scripts/run.sh', '#!/bin/sh\necho edited\n', await open(ORG, 'brand-review', 'scripts/run.sh'));
    expect(read(file)).toContain('edited');
    expect(fs.statSync(file).mode & 0o111).not.toBe(0);
  });

  it('a draft is edited the same way', async () => {
    makeSkill(path.join(hq(), 'company', 'skill-drafts'), 'onboarding');
    const v = await open('org-draft:ACME', 'onboarding', 'SKILL.md');
    expect((await svc.saveSkillFile('org-draft:ACME', 'onboarding', 'SKILL.md', 'edited\n', v)).ok).toBe(true);
    expect(read(path.join(hq(), 'company', 'skill-drafts', 'onboarding', 'SKILL.md'))).toBe('edited\n');
  });

  it('refuses a path that is not in the skill\'s own file list, however it is written', async () => {
    write(path.join(hq(), 'secret.txt'), 'outside');
    write(path.join(liveRoot(), 'other', 'SKILL.md'), 'another skill');
    const v = await open(ORG, 'brand-review', 'SKILL.md');
    for (const rel of ['nope.md', 'ref', '../other/SKILL.md', '../../secret.txt', 'ref/../../../secret.txt', 'ref/../SKILL.md', './SKILL.md', '/etc/passwd', 'C:\\x.txt', 'ref\\rules.md', 'a\0b', '', 'ref//rules.md', 'ref/rules.md/']) {
      const r = await svc.saveSkillFile(ORG, 'brand-review', rel, 'x', v);
      expect(r, rel).toMatchObject({ ok: false });
      expect(await svc.readSkillFileForEdit(ORG, 'brand-review', rel), rel).toMatchObject({ ok: false });
    }
    expect(read(path.join(hq(), 'secret.txt'))).toBe('outside');
    expect(read(path.join(liveRoot(), 'other', 'SKILL.md'))).toBe('another skill');
  });

  it('refuses a source that is not editable, a skill name with path parts, and the saved originals', async () => {
    const v = await open(ORG, 'brand-review', 'SKILL.md');
    for (const src of ['personal', 'computer', 'plugin:tools', 'bogus', 'org:NOPE', 'org:ACME/../x']) expect(await svc.saveSkillFile(src, 'brand-review', 'SKILL.md', 'x', v), src).toMatchObject({ ok: false });
    for (const name of ['../brand-review', 'brand-review/..', '..', '.', '', 'a/b']) expect(await svc.saveSkillFile(ORG, name, 'SKILL.md', 'x', v), name).toMatchObject({ ok: false });
    expect(await svc.readSkillFileForEdit(ORG, '../../company/skill-origins/brand-review', 'SKILL.md')).toMatchObject({ ok: false });
    expect(read(path.join(hq(), 'company', 'skill-origins', 'brand-review', 'SKILL.md'))).toBe('BASE\n');
    expect(await svc.saveSkillFile(5 as never, {} as never, null as never, 7 as never, [] as never)).toMatchObject({ ok: false });
  });

  it('refuses a file that is a link, and a file below a linked folder; nothing outside is read or written', async () => {
    if (process.platform === 'win32') return;
    const dir = path.join(liveRoot(), 'brand-review');
    write(path.join(e.tmp, 'outside', 'secret.txt'), 'secret');
    fs.symlinkSync(path.join(e.tmp, 'outside', 'secret.txt'), path.join(dir, 'leak.txt'));
    fs.symlinkSync(path.join(e.tmp, 'outside'), path.join(dir, 'linked'));
    const v = await open(ORG, 'brand-review', 'SKILL.md');
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'leak.txt', 'x', v)).toEqual({ ok: false, error: 'symlink' });
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'linked/secret.txt', 'x', v)).toEqual({ ok: false, error: 'symlink' });
    expect(await svc.readSkillFileForEdit(ORG, 'brand-review', 'leak.txt')).toEqual({ ok: false, error: 'symlink' });
    expect(read(path.join(e.tmp, 'outside', 'secret.txt'))).toBe('secret');
  });

  it('refuses a skill folder that is itself a link', async () => {
    if (process.platform === 'win32') return;
    write(path.join(e.tmp, 'elsewhere', 'SKILL.md'), 'elsewhere');
    fs.symlinkSync(path.join(e.tmp, 'elsewhere'), path.join(liveRoot(), 'linked-skill'));
    expect(await svc.saveSkillFile(ORG, 'linked-skill', 'SKILL.md', 'x', 'sha256:00')).toMatchObject({ ok: false });
    expect(read(path.join(e.tmp, 'elsewhere', 'SKILL.md'))).toBe('elsewhere');
  });

  it('a file that changed on disk since it was opened is not overwritten: changed', async () => {
    const file = path.join(liveRoot(), 'brand-review', 'ref', 'rules.md');
    const v = await open(ORG, 'brand-review', 'ref/rules.md');
    fs.writeFileSync(file, 'Edited elsewhere\n');
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'Mine\n', v)).toEqual({ ok: false, error: 'changed' });
    expect(read(file)).toBe('Edited elsewhere\n');
    // Reload gives the new token and the save then goes through
    const again = await svc.readSkillFileForEdit(ORG, 'brand-review', 'ref/rules.md');
    expect(again).toMatchObject({ ok: true, text: 'Edited elsewhere\n' });
    expect((await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'Mine\n', again.ok ? again.version : '')).ok).toBe(true);
    // a wrong or empty token never writes
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'X\n', '')).toEqual({ ok: false, error: 'changed' });
    expect(read(file)).toBe('Mine\n');
  });

  it('text over 256 KB is refused, and a file over 256 KB cannot be opened', async () => {
    const v = await open(ORG, 'brand-review', 'ref/rules.md');
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'x'.repeat(256 * 1024 + 1), v)).toEqual({ ok: false, error: 'tooLarge' });
    expect((await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'x'.repeat(256 * 1024), v)).ok).toBe(true);
    write(path.join(liveRoot(), 'brand-review', 'big.txt'), 'y'.repeat(256 * 1024 + 1));
    expect(await svc.readSkillFileForEdit(ORG, 'brand-review', 'big.txt')).toEqual({ ok: false, error: 'tooLarge' });
  });

  it('the folder as a whole stays under the 20 MB limit', async () => {
    const dir = path.join(liveRoot(), 'brand-review');
    const fd = fs.openSync(path.join(dir, 'filler.bin'), 'w');
    fs.ftruncateSync(fd, MAX_SKILL_BYTES - 1000); // sparse: no disk used
    fs.closeSync(fd);
    const v = await open(ORG, 'brand-review', 'ref/rules.md');
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'x'.repeat(5000), v)).toEqual({ ok: false, error: 'tooLarge' });
    expect(read(path.join(dir, 'ref', 'rules.md'))).toBe('Rules v1\n');
  });

  it('a binary file is not opened or written', async () => {
    write(path.join(liveRoot(), 'brand-review', 'logo.png'), Buffer.from([0x89, 0x50, 0, 1, 2]));
    expect(await svc.readSkillFileForEdit(ORG, 'brand-review', 'logo.png')).toEqual({ ok: false, error: 'binary' });
    const v = await open(ORG, 'brand-review', 'SKILL.md');
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'SKILL.md', 'a\0b', v)).toEqual({ ok: false, error: 'binary' });
  });

  it('a closed org is refused and nothing is written', async () => {
    const v = await open(ORG, 'brand-review', 'ref/rules.md');
    write(path.join(hq(), 'org.yaml'), ORG_YAML.replace('status: active', 'status: closed'));
    expect(await svc.saveSkillFile(ORG, 'brand-review', 'ref/rules.md', 'x', v)).toEqual({ ok: false, error: 'closedOrg' });
    expect(read(path.join(liveRoot(), 'brand-review', 'ref', 'rules.md'))).toBe('Rules v1\n');
  });

  it('a SKILL.md whose name no longer equals the folder is saved and reported as a problem, not renamed', async () => {
    const v = await open(ORG, 'brand-review', 'SKILL.md');
    expect((await svc.saveSkillFile(ORG, 'brand-review', 'SKILL.md', '---\nname: renamed\ndescription: d\n---\nBody\n', v)).ok).toBe(true);
    expect(fs.existsSync(path.join(liveRoot(), 'brand-review'))).toBe(true);
    expect(fs.existsSync(path.join(liveRoot(), 'renamed'))).toBe(false);
    const skill = (await svc.listSkills(ORG)).skills.find((s) => s.ref === 'org/brand-review');
    expect(skill?.problems).toContain('nameMismatch');
  });
});

describe('save a skill waiting to be added', () => {
  beforeEach(() => {
    makeSkill(pendingRoot(), 'meeting-notes', { files: { 'ref/a.md': 'A\n' } });
  });
  it('reads and saves inside the pending folder, atomically', async () => {
    const v = await open('personal-pending', 'meeting-notes', 'ref/a.md');
    expect((await svc.saveSkillFile('personal-pending', 'meeting-notes', 'ref/a.md', 'B\n', v)).ok).toBe(true);
    expect(read(path.join(pendingRoot(), 'meeting-notes', 'ref', 'a.md'))).toBe('B\n');
    expect(fs.readdirSync(path.join(pendingRoot(), 'meeting-notes', 'ref'))).toEqual(['a.md']);
  });
  it('the same refusals: not in the list, a link, changed on disk, closed org does not apply', async () => {
    const v = await open('personal-pending', 'meeting-notes', 'ref/a.md');
    for (const rel of ['../../x', '../other/SKILL.md', '/etc/passwd', 'nope', 'ref/../ref/a.md']) expect(await svc.saveSkillFile('personal-pending', 'meeting-notes', rel, 'x', v), rel).toMatchObject({ ok: false });
    if (process.platform !== 'win32') {
      write(path.join(e.tmp, 'outside.txt'), 'out');
      fs.symlinkSync(path.join(e.tmp, 'outside.txt'), path.join(pendingRoot(), 'meeting-notes', 'leak.txt'));
      expect(await svc.saveSkillFile('personal-pending', 'meeting-notes', 'leak.txt', 'x', v)).toEqual({ ok: false, error: 'symlink' });
      expect(read(path.join(e.tmp, 'outside.txt'))).toBe('out');
    }
    fs.writeFileSync(path.join(pendingRoot(), 'meeting-notes', 'ref', 'a.md'), 'elsewhere');
    expect(await svc.saveSkillFile('personal-pending', 'meeting-notes', 'ref/a.md', 'x', v)).toEqual({ ok: false, error: 'changed' });
  });
  it('the SKILL.md of a link import is edited too, and the account checks are what the preview runs on the text', async () => {
    const v = await open('personal-pending', 'meeting-notes', 'SKILL.md');
    expect((await svc.saveSkillFile('personal-pending', 'meeting-notes', 'SKILL.md', '---\nname: meeting-notes\ndescription: Short\n---\nBody\n', v)).ok).toBe(true);
    expect((await svc.listSkills('personal-pending')).skills[0].description).toBe('Short');
  });
});

describe('write a new skill', () => {
  const form = { name: 'brand-review', whatItDoes: 'Reviews a draft against the brand rules.', whenToUse: 'someone asks for a brand review', body: '# Steps\n\n1. Read the draft.\n' };

  it('creates SKILL.md in the waiting list with a header of name and description, then the body', async () => {
    expect(await svc.writeNewSkill(form)).toEqual({ ok: true, name: 'brand-review' });
    const text = read(path.join(pendingRoot(), 'brand-review', 'SKILL.md'));
    expect(text).toBe('---\nname: brand-review\ndescription: Reviews a draft against the brand rules. Use it when someone asks for a brand review.\n---\n\n# Steps\n\n1. Read the draft.\n');
    expect(parseFrontmatter(text)).toEqual({ ok: true, data: { name: 'brand-review', description: 'Reviews a draft against the brand rules. Use it when someone asks for a brand review.' } });
    const list = (await svc.listSkills('personal-pending')).skills;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'brand-review', problems: [], description: 'Reviews a draft against the brand rules. Use it when someone asks for a brand review.' });
    // "Yours": no origin record, so no check is needed
    expect(list[0].check.status).toBe('not-needed');
    expect(new SkillRecords(e.dataDir).getPendingMeta('brand-review')).toBeUndefined();
    expect(fs.readdirSync(path.join(pendingRoot(), 'brand-review'))).toEqual(['SKILL.md']);
  });

  it('YAML-hostile text in the description comes back exactly as the form composed it', async () => {
    const hostile = [
      'Colon: here, and "quotes" and \'single\' # not a comment',
      '--- not a divider ---',
      '- starts like a list',
      '{curly} [square] & *star ! |pipe >fold @at `tick` %percent',
      'yes',
      'null',
      '123',
      'multi\nline\ttext',
    ];
    for (const [i, what] of hostile.entries()) {
      const name = `hostile-${i}`;
      const r = await svc.writeNewSkill({ name, whatItDoes: what, whenToUse: 'x: y # z', body: 'Body: with colon\n---\nand a divider' });
      expect(r, what).toEqual({ ok: true, name });
      const text = read(path.join(pendingRoot(), name, 'SKILL.md'));
      const fm = parseFrontmatter(text);
      expect(fm.ok, what).toBe(true);
      const expected = `${what.replace(/\s+/g, ' ').trim()}${/[.!?]$/.test(what) ? '' : '.'} Use it when x: y # z.`;
      expect(fm.data, what).toEqual({ name, description: expected });
      expect(text.endsWith('Body: with colon\n---\nand a divider\n'), what).toBe(true);
    }
    // header keys are only name and description
    expect(Object.keys(parseFrontmatter(read(path.join(pendingRoot(), 'hostile-0', 'SKILL.md'))).data)).toEqual(['name', 'description']);
  });

  it('a name like "true" or "123" stays a string', async () => {
    for (const name of ['true', '123']) {
      expect(await svc.writeNewSkill({ ...form, name })).toEqual({ ok: true, name });
      expect(parseFrontmatter(read(path.join(pendingRoot(), name, 'SKILL.md'))).data.name).toBe(name);
    }
  });

  it('never overwrites: an existing name is refused with a free name to propose', async () => {
    expect(await svc.writeNewSkill(form)).toMatchObject({ ok: true });
    write(path.join(pendingRoot(), 'brand-review', 'extra.md'), 'keep me');
    expect(await svc.writeNewSkill({ ...form, body: 'different' })).toEqual({ ok: false, error: 'exists', suggestion: 'brand-review-2' });
    expect(read(path.join(pendingRoot(), 'brand-review', 'extra.md'))).toBe('keep me');
    expect(read(path.join(pendingRoot(), 'brand-review', 'SKILL.md'))).toContain('1. Read the draft.');
    expect(await svc.writeNewSkill({ ...form, name: 'brand-review-2' })).toMatchObject({ ok: true });
    expect(await svc.writeNewSkill(form)).toEqual({ ok: false, error: 'exists', suggestion: 'brand-review-3' });
  });

  it('a suggestion for a long name stays within 64 characters', async () => {
    const name = 'a'.repeat(64);
    expect(await svc.writeNewSkill({ ...form, name })).toMatchObject({ ok: true });
    const r = await svc.writeNewSkill({ ...form, name });
    expect(r).toMatchObject({ ok: false, error: 'exists' });
    if (!r.ok && r.error === 'exists') {
      expect(r.suggestion.length).toBeLessThanOrEqual(64);
      expect(r.suggestion.endsWith('-2')).toBe(true);
    }
  });

  it('refuses an invalid form and writes nothing', async () => {
    for (const bad of [{ name: '' }, { name: 'Bad Name' }, { name: '../x' }, { name: 'a/b' }, { name: 'claude-x' }, { name: 'a'.repeat(65) }, { whatItDoes: '' }, { whatItDoes: 'd'.repeat(250) }, { body: 'x'.repeat(256 * 1024 + 1) }]) {
      const r = await svc.writeNewSkill({ ...form, ...bad });
      expect(r, JSON.stringify(bad).slice(0, 40)).toMatchObject({ ok: false, error: 'invalid' });
    }
    expect(await svc.writeNewSkill(null as never)).toMatchObject({ ok: false, error: 'invalid' });
    expect(await svc.writeNewSkill({ name: 5, whatItDoes: {}, whenToUse: null, body: [] } as never)).toMatchObject({ ok: false, error: 'invalid' });
    expect(fs.existsSync(pendingRoot()) ? fs.readdirSync(pendingRoot()) : []).toEqual([]);
  });

  it('a stale origin record of an earlier skill of this name does not stick to the new one', async () => {
    new SkillRecords(e.dataDir).setPendingMeta('brand-review', { kind: 'link', ref: 'link/https://example.com/x.zip', added: '2026-01-01' });
    expect(await svc.writeNewSkill(form)).toMatchObject({ ok: true });
    expect(new SkillRecords(e.dataDir).getPendingMeta('brand-review')).toBeUndefined();
  });

  it('a body is optional', async () => {
    expect(await svc.writeNewSkill({ ...form, body: '' })).toMatchObject({ ok: true });
    expect(read(path.join(pendingRoot(), 'brand-review', 'SKILL.md')).endsWith('---\n')).toBe(true);
  });
});
