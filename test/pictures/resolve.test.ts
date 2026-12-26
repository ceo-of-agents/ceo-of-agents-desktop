import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openAllowed, partBelow, refusedSrc, resolveAllowed, type AllowedRoots } from '../../src/main/files/allowed-path';
import { readRepoPaths } from '../../src/main/pictures/repo-paths';
import { scratchpad, SESSION_ID } from './helpers';

const posix = process.platform !== 'win32';
const OUTSIDE = { ok: false, problem: 'outside' };
const MISSING = { ok: false, problem: 'missing' };

let root: string;
let hq: string;
let repo: string;
let out: string;
let opts: AllowedRoots;

const write = (file: string, data = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};
const link = (target: string, at: string, type: 'dir' | 'file' = 'file') => fs.symlinkSync(target, at, type);

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-pic-')));
  hq = path.join(root, 'hq');
  repo = path.join(root, 'repo');
  out = path.join(root, 'out');
  for (const dir of [hq, repo, out]) fs.mkdirSync(dir);
  write(path.join(hq, 'pictures', 'a.png'));
  write(path.join(repo, 'b.png'));
  write(path.join(out, 'secret.png'));
  opts = { hqPath: hq, repoPaths: [repo] };
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('resolveAllowed', () => {
  it('opens a relative path under the hq and an absolute one inside the hq or a repo', () => {
    const a = path.join(hq, 'pictures', 'a.png');
    expect(resolveAllowed('pictures/a.png', opts)).toEqual({ ok: true, file: a });
    expect(resolveAllowed('./pictures/a.png', opts)).toEqual({ ok: true, file: a });
    expect(resolveAllowed(a, opts)).toEqual({ ok: true, file: a });
    expect(resolveAllowed(path.join(repo, 'b.png'), opts)).toEqual({ ok: true, file: path.join(repo, 'b.png') });
  });

  it('tries the path as written, then percent-decoded', () => {
    const spaced = write(path.join(hq, 'my chart.png'));
    const literal = write(path.join(hq, 'a%20b.png'));
    write(path.join(hq, 'a b.png'));
    expect(resolveAllowed('my%20chart.png', opts)).toEqual({ ok: true, file: spaced });
    expect(resolveAllowed('my chart.png', opts)).toEqual({ ok: true, file: spaced });
    expect(resolveAllowed('a%20b.png', opts)).toEqual({ ok: true, file: literal });
    expect(resolveAllowed('100%.png', opts)).toEqual(MISSING);
  });

  it('says missing for a file that is not there, a folder or a file used as a folder', () => {
    expect(resolveAllowed('pictures/none.png', opts)).toEqual(MISSING);
    expect(resolveAllowed('none/none.png', opts)).toEqual(MISSING);
    expect(resolveAllowed('pictures', opts)).toEqual(MISSING);
    expect(resolveAllowed(hq, opts)).toEqual(MISSING);
    expect(resolveAllowed('pictures/a.png/x.png', opts)).toEqual(MISSING);
  });

  it('refuses by its text, with no look at the disk', () => {
    const calls = [vi.spyOn(fs, 'lstatSync'), vi.spyOn(fs, 'statSync'), vi.spyOn(fs, 'openSync'), vi.spyOn(fs.realpathSync, 'native')];
    const bad = [
      '',
      'a\0.png',
      'a\n.png',
      'a\u0085.png',
      '../out/secret.png',
      'pictures/../pictures/a.png', // would stay inside
      'pictures\\..\\a.png',
      `${hq}/pictures/../pictures/a.png`,
      '//host/share/a.png',
      '\\\\host\\share\\a.png',
      '\\\\?\\C:\\a.png',
      '\\\\.\\pipe\\a',
      'a.png:stream',
      'C:a.png',
      'file:a.png',
      'x'.repeat(5000),
    ];
    for (const src of bad) expect(resolveAllowed(src, opts), src).toEqual(OUTSIDE);
    for (const spy of calls) expect(spy).not.toHaveBeenCalled();
  });

  it('refuses .. written percent-encoded', () => {
    for (const src of ['%2e%2e/out/secret.png', '%2E%2E%2Fout%2Fsecret.png', 'pictures/%2e%2e/pictures/a.png']) {
      expect(resolveAllowed(src, opts), src).toEqual(OUTSIDE);
    }
  });

  it('refuses an absolute path outside the folders the same way whether or not it exists, without looking at it', () => {
    const lstat = vi.spyOn(fs, 'lstatSync');
    const native = vi.spyOn(fs.realpathSync, 'native');
    expect(resolveAllowed(path.join(out, 'secret.png'), opts)).toEqual(OUTSIDE);
    expect(resolveAllowed(path.join(out, 'none.png'), opts)).toEqual(OUTSIDE);
    const looked = [...lstat.mock.calls, ...native.mock.calls].map((c) => String(c[0]));
    expect(looked.filter((p) => p.startsWith(out))).toEqual([]);
  });

  it('refuses a sibling folder that only shares the prefix', () => {
    write(path.join(root, 'hq-other', 'a.png'));
    expect(resolveAllowed(path.join(root, 'hq-other', 'a.png'), opts)).toEqual(OUTSIDE);
  });

  it.runIf(posix)('refuses links that lead outside, with the same answer whether the target exists', () => {
    link(out, path.join(hq, 'dirlink'), 'dir');
    link(path.join(out, 'secret.png'), path.join(hq, 'filelink.png'));
    link(path.join(out, 'none.png'), path.join(hq, 'dangling.png'));
    link(path.join(hq, 'loop.png'), path.join(hq, 'loop.png'));
    for (const src of ['dirlink', 'dirlink/secret.png', 'dirlink/none.png', 'dirlink/none/deeper.png', 'dirlink/secret.png/x', 'filelink.png', 'dangling.png', 'dangling.png/x', 'loop.png']) {
      expect(resolveAllowed(src, opts), src).toEqual(OUTSIDE);
      expect(resolveAllowed(path.join(hq, src), opts), src).toEqual(OUTSIDE);
    }
  });

  it.runIf(posix)('follows links that stay inside, also from the hq into a repo', () => {
    link(path.join(hq, 'pictures'), path.join(hq, 'also'), 'dir');
    link(repo, path.join(hq, 'code'), 'dir');
    expect(resolveAllowed('also/a.png', opts)).toEqual({ ok: true, file: path.join(hq, 'pictures', 'a.png') });
    expect(resolveAllowed('code/b.png', opts)).toEqual({ ok: true, file: path.join(repo, 'b.png') });
    expect(resolveAllowed('also/none.png', opts)).toEqual(MISSING);
  });

  it.runIf(posix && process.getuid?.() !== 0)('refuses what it cannot read through', () => {
    const closed = path.join(hq, 'closed');
    write(path.join(closed, 'a.png'));
    fs.chmodSync(closed, 0o000);
    try {
      expect(resolveAllowed('closed/a.png', opts)).toEqual(OUTSIDE);
      expect(resolveAllowed('closed/none.png', opts)).toEqual(OUTSIDE);
    } finally {
      fs.chmodSync(closed, 0o700);
    }
  });

  it.runIf(posix)('takes an hq that is itself a link, by the path given or by the real one', () => {
    const via = path.join(root, 'via');
    link(hq, via, 'dir');
    const linked = { hqPath: via, repoPaths: [] };
    const a = path.join(hq, 'pictures', 'a.png');
    expect(resolveAllowed('pictures/a.png', linked)).toEqual({ ok: true, file: a });
    expect(resolveAllowed(path.join(via, 'pictures', 'a.png'), linked)).toEqual({ ok: true, file: a });
    expect(resolveAllowed(a, linked)).toEqual({ ok: true, file: a });
  });

  it.runIf(posix)('takes an absolute path in another case as outside', () => {
    expect(resolveAllowed(path.join(root, 'HQ', 'pictures', 'a.png'), opts)).toEqual(OUTSIDE);
  });

  it('ignores a repo folder that is missing, relative or a whole disk', () => {
    const bad = { hqPath: hq, repoPaths: [path.join(root, 'none'), 'repo', path.parse(root).root] };
    expect(resolveAllowed(path.join(out, 'secret.png'), bad)).toEqual(OUTSIDE);
    expect(resolveAllowed(path.join(repo, 'b.png'), bad)).toEqual(OUTSIDE);
    expect(resolveAllowed('pictures/a.png', { hqPath: path.join(root, 'none'), repoPaths: [] })).toEqual(OUTSIDE);
  });

  it('ignores a repo folder that is the home folder or holds it', () => {
    const home = path.join(root, 'users', 'me');
    const file = write(path.join(home, 'x', 'a.png'));
    for (const folder of [home, path.join(root, 'users'), root]) {
      expect(resolveAllowed(file, { hqPath: hq, repoPaths: [folder], home }), folder).toEqual(OUTSIDE);
    }
    expect(resolveAllowed(file, { hqPath: hq, repoPaths: [path.join(home, 'x')], home })).toEqual({ ok: true, file });
    vi.spyOn(os, 'homedir').mockReturnValue(home);
    expect(resolveAllowed(file, { hqPath: hq, repoPaths: [home] })).toEqual(OUTSIDE);
  });

  it.runIf(posix)('says missing for a special file', () => {
    execFileSync('mkfifo', [path.join(hq, 'pipe.png')]);
    expect(resolveAllowed('pipe.png', opts)).toEqual(MISSING);
    expect(openAllowed('pipe.png', opts)).toEqual(MISSING);
  });
});

describe('Windows rules on the text of a path', () => {
  it('refuses streams, devices, drive-relative and rooted paths, trailing dots and spaces', () => {
    const bad = ['C:a.png', 'C:\\a.png:s', '\\a.png', '/a.png', 'a\\NUL', 'con.png', 'x/Com1.svg', 'lpt9 .png', 'x\\.. \\a.png', 'x\\...\\a.png', 'a.png.', 'a.png ', '\\\\?\\C:\\a', 'a\\..\\b.png'];
    for (const src of bad) expect(refusedSrc(src, 'win32'), src).toBe(true);
    for (const src of ['C:\\Users\\x\\a.png', 'c:/x/a.png', 'pictures\\a.png', './a.png', 'console.png', 'com.png']) expect(refusedSrc(src, 'win32'), src).toBe(false);
  });

  it('takes a drive path as refused elsewhere', () => {
    expect(refusedSrc('C:\\a.png', 'darwin')).toBe(true);
    expect(refusedSrc('aux.png', 'darwin')).toBe(false);
  });

  it('compares folders without case, never across drives or by prefix', () => {
    const w = path.win32;
    expect(partBelow('C:\\Work\\hq', 'c:\\work\\HQ\\a.png', w)).toBe('a.png');
    expect(partBelow('C:\\Work\\hq', 'C:\\Work\\hq-other\\a.png', w)).toBeNull();
    expect(partBelow('C:\\Work\\hq', 'D:\\Work\\hq\\a.png', w)).toBeNull();
    expect(partBelow('C:\\Work\\hq', 'C:\\Work', w)).toBeNull();
  });
});

describe('openAllowed', () => {
  it('opens the file for reading', () => {
    const opened = openAllowed('pictures/a.png', opts);
    expect(opened).toMatchObject({ ok: true, size: 1 });
    if (opened.ok) fs.closeSync(opened.fd);
    expect(openAllowed(path.join(out, 'secret.png'), opts)).toEqual(OUTSIDE);
  });

  const swapBeforeOpen = (swap: () => void) => {
    const open = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementationOnce((...args: Parameters<typeof fs.openSync>) => {
      swap();
      return open(...args);
    });
  };

  it.runIf(posix)('refuses a file swapped for a link between check and open', () => {
    swapBeforeOpen(() => {
      fs.rmSync(path.join(hq, 'pictures', 'a.png'));
      link(path.join(out, 'secret.png'), path.join(hq, 'pictures', 'a.png'));
    });
    expect(openAllowed('pictures/a.png', opts)).toEqual(OUTSIDE);
  });

  it.runIf(posix)('refuses a folder swapped for one outside, also when it is swapped back after', () => {
    write(path.join(out, 'a.png'), 'outside');
    const dir = path.join(hq, 'pictures');
    swapBeforeOpen(() => {
      fs.renameSync(dir, `${dir}.real`);
      link(out, dir, 'dir');
    });
    const fstat = fs.fstatSync;
    vi.spyOn(fs, 'fstatSync').mockImplementationOnce(((...args: Parameters<typeof fs.fstatSync>) => {
      const stat = fstat(...args);
      fs.rmSync(dir);
      fs.renameSync(`${dir}.real`, dir);
      return stat;
    }) as typeof fs.fstatSync);
    expect(openAllowed('pictures/a.png', opts)).toEqual(OUTSIDE);
  });
});

describe('readRepoPaths', () => {
  const home = path.resolve('/home/someone');

  it('reads the folders, with ~ as the home folder, and drops what is not an absolute path', () => {
    write(path.join(hq, 'accounts.local.yaml'), `repo_paths:\n  a/b: ${JSON.stringify(repo)}\n  c/d: ~/code\n  e/f: relative/x\n  g/h: 4\n  i/j: "~"\n`);
    expect(readRepoPaths(hq, home)).toEqual([repo, path.join(home, 'code'), home]);
  });

  it('is empty for a file that is missing, broken, too big, a link or without the map', () => {
    expect(readRepoPaths(hq, home)).toEqual([]);
    const file = path.join(hq, 'accounts.local.yaml');
    for (const text of ['', 'repo_paths: [a]', 'other: 1', 'repo_paths:\n  - [', `repo_paths:\n  a: ${repo}\n#${'x'.repeat(256 * 1024)}`]) {
      write(file, text);
      expect(readRepoPaths(hq, home)).toEqual([]);
    }
    if (!posix) return;
    fs.rmSync(file);
    link(write(path.join(out, 'accounts.yaml'), `repo_paths:\n  a: ${out}\n`), file);
    expect(readRepoPaths(hq, home)).toEqual([]);
  });
});

describe('the session’s temporary folder', () => {
  let folder: string;
  let session: AllowedRoots;
  beforeEach(() => {
    folder = scratchpad(path.join(root, 'tmp'));
    session = { ...opts, sessionFolder: { path: folder, sessionId: SESSION_ID } };
  });

  it('opens what is in it, and nothing without it', () => {
    for (const file of [write(path.join(folder, 'a.png')), write(path.join(folder, 'deep', 'b.png'))]) {
      const opened = openAllowed(file, session);
      expect(opened).toMatchObject({ ok: true, file });
      if (opened.ok) fs.closeSync(opened.fd);
      expect(openAllowed(file, opts)).toEqual(OUTSIDE);
      expect(openAllowed(file, { ...opts, sessionFolder: null })).toEqual(OUTSIDE);
    }
    expect(openAllowed(path.join(folder, 'none.png'), session)).toEqual(MISSING);
  });

  it('opens nothing beside it, of another session or elsewhere', () => {
    const other = write(path.join(scratchpad(path.join(root, 'tmp'), 'ffffffff-1111-2222-3333-444455556666'), 'a.png'));
    const beside = write(path.join(path.dirname(folder), 'a.png'));
    for (const file of [other, beside, path.join(out, 'secret.png')]) expect(openAllowed(file, session), file).toEqual(OUTSIDE);
    expect(openAllowed('a.png', session)).toEqual(MISSING); // a relative path stays under the hq
  });

  it.runIf(posix)('opens nothing a link in it leads out to', () => {
    link(path.join(out, 'secret.png'), path.join(folder, 'file.png'));
    link(out, path.join(folder, 'dir'), 'dir');
    for (const rel of ['file.png', 'dir/secret.png']) expect(openAllowed(path.join(folder, rel), session), rel).toEqual(OUTSIDE);
  });
});
