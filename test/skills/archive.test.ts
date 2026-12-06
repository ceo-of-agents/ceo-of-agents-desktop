import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArchiveFailure, extractEntries, listEntryPaths, readZip, readZipCommit, safeRelPath } from '../../src/main/skills/archive';
import { folder, makeZip, symlink, type ZipFile } from './archive-helpers';
import { mkTmp, rm } from './helpers';

const SHA = 'a'.repeat(40);
const MB = 1024 * 1024;
let tmp: string;
let dest: string;
beforeEach(() => {
  tmp = mkTmp();
  dest = path.join(tmp, 'out');
  fs.mkdirSync(dest);
});
afterEach(() => rm(tmp));

const limits = { maxFiles: 500, maxBytes: 20 * MB };
const run = (files: ZipFile[], o: Partial<Parameters<typeof extractEntries>[1]> = {}) => extractEntries(readZip(makeZip(files), 200 * MB), { strip: 0, dest, ...limits, ...o });

describe('safeRelPath', () => {
  it('cleans safe paths and refuses unsafe ones', () => {
    expect(safeRelPath('a/b/c.txt')).toBe('a/b/c.txt');
    expect(safeRelPath('./a//b/./c')).toBe('a/b/c');
    expect(safeRelPath('')).toBe('');
    for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'a\\b', 'C:/x', 'C:\\x', 'a/\0b']) expect(safeRelPath(bad)).toBeNull();
  });
});

describe('readZipCommit (the end-of-central-directory comment)', () => {
  it('reads a 40-hex commit id', () => {
    expect(readZipCommit(makeZip([{ path: 'r/a', data: 'x' }], SHA))).toBe(SHA);
    expect(readZip(makeZip([{ path: 'r/a', data: 'x' }], SHA), MB).commit).toBe(SHA);
  });
  it('is undefined when the comment is absent, empty, the wrong length, upper case, padded or not hex', () => {
    const f = [{ path: 'r/a', data: 'x' }];
    for (const c of ['', 'a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), ` ${'a'.repeat(39)}`, `${'a'.repeat(39)}g`, 'hello']) expect(readZipCommit(makeZip(f, c)), c).toBeUndefined();
    expect(readZipCommit(Buffer.from('PK'))).toBeUndefined();
    expect(readZipCommit(Buffer.alloc(0))).toBeUndefined();
    expect(readZip(makeZip(f), MB).commit).toBeUndefined();
  });
  it('does not take a fake end record hidden inside a long comment, and only looks at the last 65,557 bytes', () => {
    const f = [{ path: 'r/a', data: 'x' }];
    const inner = makeZip(f, SHA); // ends with a real-looking record and the id
    const wrapped = makeZip(f, `${inner.toString('latin1')}tail`);
    expect(readZipCommit(wrapped)).toBeUndefined();
    const far = Buffer.concat([makeZip(f, SHA), Buffer.alloc(70_000)]);
    expect(readZipCommit(far)).toBeUndefined();
  });
});

describe('zip reading and extracting', () => {
  it('lists files and folders and writes only chosen entries below a stripped top folder', () => {
    const info = readZip(makeZip([folder('r-1'), { path: 'r-1/skills/x/SKILL.md', data: 'x' }, { path: 'r-1/skills/x/scripts/go.sh', data: 'echo', unix: 0o100755 }, { path: 'r-1/other/y.txt', data: 'y' }], SHA), 200 * MB);
    expect(info.entries.map((e) => [e.path, e.type])).toEqual([['r-1/', 'dir'], ['r-1/skills/x/SKILL.md', 'file'], ['r-1/skills/x/scripts/go.sh', 'file'], ['r-1/other/y.txt', 'file']]);
    expect(listEntryPaths(info, 1)).toEqual({ ok: true, paths: ['skills/x/SKILL.md', 'skills/x/scripts/go.sh', 'other/y.txt'] });
    expect(extractEntries(info, { strip: 1, under: ['skills/x'], dest, ...limits })).toEqual({ ok: true, files: 2, bytes: 5 });
    expect(fs.readFileSync(path.join(dest, 'skills/x/SKILL.md'), 'utf8')).toBe('x');
    expect(fs.existsSync(path.join(dest, 'other'))).toBe(false);
    if (process.platform !== 'win32') expect(fs.statSync(path.join(dest, 'skills/x/scripts/go.sh')).mode & 0o111).not.toBe(0); // Windows has no exec bits
    expect(fs.statSync(path.join(dest, 'skills/x/SKILL.md')).mode & 0o111).toBe(0);
  });

  it('refuses damaged data and an encrypted entry', () => {
    expect(() => readZip(Buffer.from('PK nothing'), MB)).toThrow(ArchiveFailure);
    expect(() => readZip(Buffer.from('not a zip at all, just text'), MB)).toThrow(ArchiveFailure);
    expect(() => readZip(makeZip([{ path: 'a/b', data: 'x', encrypted: true }]), MB)).toThrow(expect.objectContaining({ code: 'badArchive' }));
    const good = makeZip([{ path: 'a/b.txt', data: Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37) % 251)) }]);
    const cut = good.subarray(0, 40); // local header kept, central directory gone
    expect(() => readZip(cut, MB)).toThrow(ArchiveFailure);
    const flipped = Buffer.from(good);
    flipped[30 + 'a/b.txt'.length + 5] ^= 0xff; // a data byte changed: the output or the CRC no longer matches
    expect(extractEntries(readZip(flipped, MB), { strip: 0, dest, ...limits })).toEqual({ ok: false, error: 'badArchive' });
  });

  it('refuses a symlink entry (any folder, any target) and writes nothing', () => {
    expect(run([{ path: 'a/ok.txt', data: 'x' }, symlink('a/l', '/etc/passwd')])).toEqual({ ok: false, error: 'symlink' });
    expect(run([symlink('a/l2', '../x')])).toEqual({ ok: false, error: 'symlink' });
    expect(fs.readdirSync(dest)).toEqual([]);
  });

  it('refuses a device or other special file', () => {
    expect(run([{ path: 'a/dev', unix: 0o020644 }])).toEqual({ ok: false, error: 'unsafePath' });
  });

  it('refuses paths that leave the folder (zip-slip), absolute paths, backslashes and drive letters, and writes nothing', () => {
    for (const bad of ['../escape.txt', 'a/../../escape.txt', '/abs.txt', '..\\escape.txt', 'a\\b.txt', 'C:/x.txt', 'C:\\x.txt', 'a/..']) {
      expect(run([{ path: 'good.txt', data: 'g' }, { path: bad, data: 'x' }]), bad).toEqual({ ok: false, error: 'unsafePath' });
    }
    expect(fs.existsSync(path.join(tmp, 'escape.txt'))).toBe(false);
    expect(fs.readdirSync(dest)).toEqual([]);
  });

  it('refuses two entries that clean to one path', () => {
    expect(run([{ path: 'a/x', data: '1' }, { path: 'a//x', data: '2' }])).toEqual({ ok: false, error: 'unsafePath' });
    expect(run([{ path: 'a/x', data: '1' }, { path: './a/x', data: '2' }])).toEqual({ ok: false, error: 'unsafePath' });
    expect(fs.readdirSync(dest)).toEqual([]);
  });

  it('caps the number of files (500) and the declared total size (20 MB) before inflating', () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ path: `a/f${i}.txt`, data: 'x' }));
    expect(run(many)).toEqual({ ok: false, error: 'tooManyFiles' });
    expect(run(many.slice(0, 500)).ok).toBe(true);
    const dest2 = path.join(tmp, 'out2');
    fs.mkdirSync(dest2);
    expect(run([{ path: 'a/big.bin', data: Buffer.alloc(21 * MB, 7) }], { dest: dest2, maxBytes: 20 * MB })).toMatchObject({ ok: false });
    expect(fs.readdirSync(dest2)).toEqual([]);
    const lie = readZip(makeZip([{ path: 'a/b.bin', data: 'x', declaredSize: 50 * MB }]), 200 * MB);
    expect(extractEntries(lie, { strip: 0, dest: dest2, ...limits })).toEqual({ ok: false, error: 'tooLarge' });
    expect(fs.readdirSync(dest2)).toEqual([]);
  });

  it('refuses a zip whose entries add up to more than the unpack cap', () => {
    const z = makeZip([{ path: 'a/1.bin', data: Buffer.alloc(3000, 1) }, { path: 'a/2.bin', data: Buffer.alloc(3000, 2) }]);
    expect(() => readZip(z, 5000)).toThrow(expect.objectContaining({ code: 'tooLarge' }));
  });

  it('refuses a compression bomb: a huge ratio, and a size that lies', () => {
    expect(run([{ path: 'a/zeros.bin', data: Buffer.alloc(10 * MB, 0) }])).toEqual({ ok: false, error: 'tooLarge' });
    // A small, highly repetitive file stays allowed (the ratio rule applies from 1 MB up).
    expect(run([{ path: 'a/small.txt', data: Buffer.alloc(100_000, 0) }]).ok).toBe(true);
    const dest2 = path.join(tmp, 'out2');
    fs.mkdirSync(dest2);
    // Declares 3 bytes, holds many more: the output stops at the declared size, so the CRC check refuses it.
    expect(extractEntries(readZip(makeZip([{ path: 'a/b.txt', data: 'hello hello hello', declaredSize: 3 }]), MB), { strip: 0, dest: dest2, ...limits })).toEqual({ ok: false, error: 'badArchive' });
    expect(fs.readdirSync(dest2)).toEqual([]);
  });

  it('never overwrites a file and refuses a file where a folder is needed', () => {
    const r = run([{ path: 'a', data: 'file' }, { path: 'a/b', data: 'x' }]);
    expect(r.ok).toBe(false);
    expect(fs.readFileSync(path.join(dest, 'a'), 'utf8')).toBe('file');
  });
});
