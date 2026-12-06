import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LARGE_SKILL_BYTES, MAX_SKILL_FILES, copySkillFolder, hqFolderExists, measureSkillFolder, moveHqFolder, readHqText, removeHqFolder, resolveHqPath, walkFolder, writeFileAtomic, writeHqText } from '../../src/main/skills/safe-fs';
import { makeSkill, mkTmp, read, rm, write } from './helpers';

const posixOnly = process.platform === 'win32';
let tmp: string;
let hq: string;
let src: string;
beforeEach(() => {
  tmp = mkTmp();
  hq = path.join(tmp, 'hq');
  src = path.join(tmp, 'source');
  fs.mkdirSync(hq);
  fs.mkdirSync(src);
});
afterEach(() => rm(tmp));

describe('walkFolder', () => {
  it('lists files in name order, skips .DS_Store, reports links without following them', () => {
    const dir = makeSkill(src, 'a', { files: { 'b/z.txt': 'z', 'b/y.txt': 'y', '.DS_Store': 'x', 'Thumbs.db': 'x' } });
    expect(walkFolder(dir).files.map((f) => f.path)).toEqual(['SKILL.md', 'b/y.txt', 'b/z.txt']);
    if (posixOnly) return;
    fs.writeFileSync(path.join(tmp, 'secret.txt'), 'secret');
    fs.symlinkSync(path.join(tmp, 'secret.txt'), path.join(dir, 'link.txt'));
    const w = walkFolder(dir);
    expect(w.problems).toContain('symlink');
    expect(w.files.map((f) => f.path)).not.toContain('link.txt');
  });
  it('a missing folder, a file and a link as the folder are problems', () => {
    expect(walkFolder(path.join(src, 'nope')).problems).toContain('unreadable');
    write(path.join(src, 'f'), 'x');
    expect(walkFolder(path.join(src, 'f')).problems).toContain('unreadable');
    if (posixOnly) return;
    makeSkill(src, 'real');
    fs.symlinkSync(path.join(src, 'real'), path.join(src, 'linked'));
    expect(walkFolder(path.join(src, 'linked')).problems).toContain('symlink');
  });
  it('stops at the file cap', () => {
    const dir = path.join(src, 'many');
    for (let i = 0; i < MAX_SKILL_FILES + 5; i++) write(path.join(dir, `f${i}.txt`), 'x');
    const w = walkFolder(dir);
    expect(w.problems).toContain('tooManyFiles');
    expect(w.files.length).toBe(MAX_SKILL_FILES);
  });
});

describe('copySkillFolder', () => {
  it('copies file by file with modes, never .DS_Store, through a temporary sibling', () => {
    const dir = makeSkill(src, 'brand', { files: { 'scripts/run.sh': '#!/bin/sh\necho hi\n', 'ref/a.md': 'a', '.DS_Store': 'junk' }, exec: ['scripts/run.sh'] });
    const r = copySkillFolder({ src: dir, srcRoot: src, hq, destRel: ['.claude', 'skills', 'brand'] });
    expect(r).toMatchObject({ ok: true, files: 3 });
    const out = path.join(hq, '.claude', 'skills', 'brand');
    expect(read(path.join(out, 'ref', 'a.md'))).toBe('a');
    expect(fs.existsSync(path.join(out, '.DS_Store'))).toBe(false);
    if (!posixOnly) expect(fs.statSync(path.join(out, 'scripts', 'run.sh')).mode & 0o111).not.toBe(0);
    expect(fs.readdirSync(path.join(hq, '.claude', 'skills'))).toEqual(['brand']); // no temp folder left
  });
  it('refuses an existing destination unless replacing, and replaces completely', () => {
    const dir = makeSkill(src, 'brand', { files: { 'a.txt': '1' } });
    const opts = { src: dir, srcRoot: src, hq, destRel: ['.claude', 'skills', 'brand'] };
    expect(copySkillFolder(opts).ok).toBe(true);
    expect(copySkillFolder(opts)).toEqual({ ok: false, error: 'exists' });
    fs.rmSync(path.join(dir, 'a.txt'));
    write(path.join(dir, 'b.txt'), '2');
    expect(copySkillFolder({ ...opts, replace: true }).ok).toBe(true);
    expect(fs.readdirSync(path.join(hq, '.claude', 'skills', 'brand')).sort()).toEqual(['SKILL.md', 'b.txt']);
    expect(fs.readdirSync(path.join(hq, '.claude', 'skills'))).toEqual(['brand']);
  });
  it('transforms text files only', () => {
    const dir = makeSkill(src, 'brand', { files: { 'a.md': 'x', 'img.bin': Buffer.from([0, 1, 2]) } });
    const seen: string[] = [];
    copySkillFolder({ src: dir, srcRoot: src, hq, destRel: ['out'], transform: (rel, b) => (seen.push(rel), Buffer.from(b.toString().toUpperCase())) });
    expect(seen.sort()).toEqual(['SKILL.md', 'a.md']);
    expect(read(path.join(hq, 'out', 'a.md'))).toBe('X');
    expect([...fs.readFileSync(path.join(hq, 'out', 'img.bin'))]).toEqual([0, 1, 2]);
  });
  it('refuses a symlink inside the source (not followed) and copies nothing', () => {
    if (posixOnly) return;
    const dir = makeSkill(src, 'brand');
    write(path.join(tmp, 'outside.txt'), 'secret');
    fs.symlinkSync(path.join(tmp, 'outside.txt'), path.join(dir, 'link.txt'));
    expect(copySkillFolder({ src: dir, srcRoot: src, hq, destRel: ['out'] })).toEqual({ ok: false, error: 'symlink' });
    expect(fs.existsSync(path.join(hq, 'out'))).toBe(false);
  });
  it('refuses a symlinked skill folder and a folder whose real path is outside the root', () => {
    if (posixOnly) return;
    const real = makeSkill(path.join(tmp, 'elsewhere'), 'brand');
    fs.symlinkSync(real, path.join(src, 'brand'));
    expect(copySkillFolder({ src: path.join(src, 'brand'), srcRoot: src, hq, destRel: ['out'] })).toEqual({ ok: false, error: 'symlink' });
    expect(measureSkillFolder(real, src)).toEqual({ ok: false, error: 'outside' });
    expect(measureSkillFolder(path.join(src, 'missing'), src)).toEqual({ ok: false, error: 'noSource' });
  });
  it('refuses a destination through a symlink and one outside the hq', () => {
    if (posixOnly) return;
    const dir = makeSkill(src, 'brand');
    const outside = path.join(tmp, 'outside-dir');
    fs.mkdirSync(outside);
    fs.mkdirSync(path.join(hq, '.claude'));
    fs.symlinkSync(outside, path.join(hq, '.claude', 'skills'));
    expect(copySkillFolder({ src: dir, srcRoot: src, hq, destRel: ['.claude', 'skills', 'brand'] })).toEqual({ ok: false, error: 'badPath' });
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(copySkillFolder({ src: dir, srcRoot: src, hq, destRel: ['..', 'escape'] })).toEqual({ ok: false, error: 'badPath' });
    expect(copySkillFolder({ src: dir, srcRoot: src, hq, destRel: ['a/b'] })).toEqual({ ok: false, error: 'badPath' });
    expect(fs.existsSync(path.join(tmp, 'escape'))).toBe(false);
  });
  it('caps: more than 500 files, more than 20 MB; over 5 MB asks first', () => {
    const many = path.join(src, 'many');
    for (let i = 0; i < MAX_SKILL_FILES + 1; i++) write(path.join(many, `f${i}`), 'x');
    expect(copySkillFolder({ src: many, srcRoot: src, hq, destRel: ['m'] })).toEqual({ ok: false, error: 'tooManyFiles' });
    const big = makeSkill(src, 'big', { files: { 'a.bin': Buffer.alloc(LARGE_SKILL_BYTES + 10, 1) } });
    const r = copySkillFolder({ src: big, srcRoot: src, hq, destRel: ['b'] });
    expect(r).toMatchObject({ ok: false, error: 'large' });
    expect(fs.existsSync(path.join(hq, 'b'))).toBe(false);
    expect(copySkillFolder({ src: big, srcRoot: src, hq, destRel: ['b'], confirmLarge: true }).ok).toBe(true);
    const huge = makeSkill(src, 'huge', { files: { 'a.bin': Buffer.alloc(21 * 1024 * 1024, 1) } });
    expect(copySkillFolder({ src: huge, srcRoot: src, hq, destRel: ['h'], confirmLarge: true })).toEqual({ ok: false, error: 'tooLarge' });
  });
});

describe('move, remove and write inside the hq', () => {
  it('moves a folder within the hq; refuses an existing target, a missing source, a link', () => {
    write(path.join(hq, 'a', 'x', 'f.txt'), '1');
    expect(moveHqFolder(hq, ['a', 'x'], ['b', 'x'])).toEqual({ ok: true });
    expect(read(path.join(hq, 'b', 'x', 'f.txt'))).toBe('1');
    expect(moveHqFolder(hq, ['a', 'x'], ['b', 'y'])).toEqual({ ok: false, error: 'missing' });
    write(path.join(hq, 'a', 'x', 'g.txt'), '2');
    expect(moveHqFolder(hq, ['a', 'x'], ['b', 'x'])).toEqual({ ok: false, error: 'exists' });
    expect(moveHqFolder(hq, ['a', 'x'], ['..', 'out'])).toEqual({ ok: false, error: 'badPath' });
    if (posixOnly) return;
    fs.symlinkSync(path.join(hq, 'b'), path.join(hq, 'link'));
    expect(moveHqFolder(hq, ['link', 'x'], ['c', 'x'])).toEqual({ ok: false, error: 'badPath' });
    expect(moveHqFolder(hq, ['a', 'x'], ['link', 'z'])).toEqual({ ok: false, error: 'badPath' });
  });
  it('removes a folder inside the hq only, never through a link, missing counts as done', () => {
    write(path.join(hq, 'a', 'x', 'f.txt'), '1');
    expect(removeHqFolder(hq, ['a', 'x'])).toEqual({ ok: true });
    expect(hqFolderExists(hq, ['a', 'x'])).toBe(false);
    expect(removeHqFolder(hq, ['a', 'x'])).toEqual({ ok: true });
    expect(removeHqFolder(hq, ['..', 'x'])).toEqual({ ok: false, error: 'badPath' });
    if (posixOnly) return;
    const outside = path.join(tmp, 'outside');
    write(path.join(outside, 'keep.txt'), 'keep');
    fs.symlinkSync(outside, path.join(hq, 'link'));
    expect(removeHqFolder(hq, ['link', 'x'])).toEqual({ ok: false, error: 'badPath' });
    expect(removeHqFolder(hq, ['link'])).toEqual({ ok: false, error: 'badPath' });
    expect(read(path.join(outside, 'keep.txt'))).toBe('keep');
  });
  it('resolveHqPath refuses links, dots and separators in parts', () => {
    expect(resolveHqPath(hq, ['a', 'b'])).toMatchObject({ exists: false });
    expect(resolveHqPath(hq, ['..', 'b'])).toBeNull();
    expect(resolveHqPath(hq, ['a/b'])).toBeNull();
    expect(resolveHqPath(hq, [])).toBeNull();
    expect(resolveHqPath(hq, ['a', 'b'], true)).toMatchObject({ exists: false });
    expect(fs.existsSync(path.join(hq, 'a'))).toBe(true);
  });
  it('writeHqText is atomic, refuses a link and reads back with caps', () => {
    expect(writeHqText(hq, ['company', 'f.yaml'], 'one')).toBe(true);
    expect(readHqText(hq, ['company', 'f.yaml'], 100)).toEqual({ kind: 'ok', text: 'one' });
    expect(readHqText(hq, ['company', 'f.yaml'], 2)).toEqual({ kind: 'tooLarge' });
    expect(readHqText(hq, ['company', 'none.yaml'], 100)).toEqual({ kind: 'missing' });
    expect(fs.readdirSync(path.join(hq, 'company'))).toEqual(['f.yaml']);
    if (posixOnly) return;
    write(path.join(tmp, 'target.txt'), 'keep');
    fs.symlinkSync(path.join(tmp, 'target.txt'), path.join(hq, 'company', 'l.yaml'));
    expect(writeHqText(hq, ['company', 'l.yaml'], 'x')).toBe(false);
    expect(readHqText(hq, ['company', 'l.yaml'], 100)).toEqual({ kind: 'unreadable' });
    expect(read(path.join(tmp, 'target.txt'))).toBe('keep');
  });
  it('writeFileAtomic (data folder) refuses a link and a folder at the path', () => {
    const f = path.join(tmp, 'data', 'x.json');
    expect(writeFileAtomic(f, '{}')).toBe(true);
    expect(read(f)).toBe('{}');
    fs.mkdirSync(path.join(tmp, 'data', 'dir'));
    expect(writeFileAtomic(path.join(tmp, 'data', 'dir'), 'x')).toBe(false);
    if (posixOnly) return;
    fs.symlinkSync(path.join(tmp, 'hq'), path.join(tmp, 'data', 'l.json'));
    expect(writeFileAtomic(path.join(tmp, 'data', 'l.json'), 'x')).toBe(false);
  });
});
