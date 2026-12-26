import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { locatePage, readPageFile, type PageLocation } from '../../src/main/preview/files';
import { answerPageRequest } from '../../src/main/preview/handler';
import { ASSET_MAX_BYTES, PAGE_MAX_BYTES } from '../../src/main/preview/policy';

const posix = process.platform !== 'win32';
let root: string;
let dir: string;
let out: string;
let page: PageLocation;

const write = (file: string, data: string | Buffer = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};
const link = (target: string, at: string) => fs.symlinkSync(target, at, fs.statSync(target).isDirectory() ? 'junction' : 'file');
const read = (...names: string[]) => readPageFile(page, names)?.data.toString() ?? null;

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-page-')));
  dir = path.join(root, 'page');
  out = path.join(root, 'out');
  write(path.join(dir, 'page.html'), '<p>page');
  write(path.join(dir, 'sub', 'a.css'), 'css');
  write(path.join(out, 'secret.js'), 'secret');
  page = locatePage(path.join(dir, 'page.html'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('locatePage', () => {
  it('takes an HTML file and nothing else', () => {
    expect(page).toEqual({ folder: dir, name: 'page.html' });
    write(path.join(dir, 'a.md'));
    write(path.join(dir, '.h.html'));
    link(path.join(dir, 'page.html'), path.join(dir, 'link.html'));
    fs.mkdirSync(path.join(dir, 'd.html'));
    for (const name of ['a.md', '.h.html', 'link.html', 'd.html', 'gone.html']) expect(() => locatePage(path.join(dir, name)), name).toThrow();
    expect(() => locatePage('page.html')).toThrow();
  });
});

describe('readPageFile', () => {
  it('reads the page and the files it shows', () => {
    expect(readPageFile(page, ['page.html'])).toMatchObject({ type: 'text/html; charset=utf-8' });
    expect(readPageFile(page, ['sub', 'a.css'])).toMatchObject({ type: 'text/css; charset=utf-8' });
  });

  it('reads no other HTML, no data file and nothing above the folder', () => {
    write(path.join(dir, 'other.html'));
    write(path.join(dir, 'data.json'));
    write(path.join(dir, 'sub', 'page.html'));
    expect(read('other.html')).toBeNull();
    expect(read('sub', 'page.html')).toBeNull();
    expect(read('data.json')).toBeNull();
    expect(read('..', 'out', 'secret.js')).toBeNull();
    expect(read('../out/secret.js')).toBeNull();
    expect(read(path.join(out, 'secret.js'))).toBeNull();
    expect(read('sub')).toBeNull();
    expect(read('gone.js')).toBeNull();
    expect(read()).toBeNull();
  });

  it('follows no link at any level, wherever it leads', () => {
    link(path.join(out, 'secret.js'), path.join(dir, 'out.js'));
    link(out, path.join(dir, 'outdir'));
    write(path.join(dir, 'real.js'), 'real');
    link(path.join(dir, 'real.js'), path.join(dir, 'in.js'));
    link(path.join(dir, 'sub'), path.join(dir, 'indir'));
    expect(read('out.js')).toBeNull();
    expect(read('outdir', 'secret.js')).toBeNull();
    expect(read('in.js')).toBeNull();
    expect(read('indir', 'a.css')).toBeNull();
  });

  it('refuses when the folder itself became a link', () => {
    fs.renameSync(dir, path.join(root, 'moved'));
    write(path.join(out, 'page.html'), 'secret');
    link(out, dir);
    expect(read('page.html')).toBeNull();
  });

  it('keeps the size limits', () => {
    const sized = (name: string, size: number) => {
      const file = write(path.join(dir, name), '');
      fs.truncateSync(file, size);
      return readPageFile(page, [name]);
    };
    expect(sized('big.png', ASSET_MAX_BYTES)?.data.length).toBe(ASSET_MAX_BYTES);
    expect(sized('huge.png', ASSET_MAX_BYTES + 1)).toBeNull();
    expect(sized('page.html', PAGE_MAX_BYTES)?.data.length).toBe(PAGE_MAX_BYTES);
    expect(sized('page.html', PAGE_MAX_BYTES + 1)).toBeNull();
  });

  it.runIf(posix)('refuses a named pipe without waiting on it', () => {
    execFileSync('mkfifo', [path.join(dir, 'pipe.js')]);
    expect(read('pipe.js')).toBeNull();
  });

  it('refuses a file swapped for a link between the check and the open', () => {
    write(path.join(dir, 'a.js'), 'fine');
    const open = fs.openSync.bind(fs);
    vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => {
      fs.rmSync(path.join(dir, 'a.js'));
      link(path.join(out, 'secret.js'), path.join(dir, 'a.js'));
      return open(file, ...(rest as [number]));
    });
    expect(read('a.js')).toBeNull();
  });

  it('refuses a folder swapped for a link and back around the open', () => {
    const sub = path.join(dir, 'd');
    write(path.join(sub, 'secret.js'), 'fine');
    const open = fs.openSync.bind(fs);
    vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => {
      fs.renameSync(sub, `${sub}-aside`);
      link(out, sub);
      const fd = open(file, ...(rest as [number]));
      fs.unlinkSync(sub);
      fs.renameSync(`${sub}-aside`, sub);
      return fd;
    });
    expect(read('d', 'secret.js')).toBeNull();
  });
});

describe('answerPageRequest', () => {
  const ask = (url: string, method = 'GET', refused = vi.fn()) => ({ res: answerPageRequest({ url, method }, 'h', page, refused), refused });

  it('serves the page with its headers', async () => {
    const { res, refused } = ask('coa-preview://h/page.html?v=1#a');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<p>page');
    expect(res.headers.get('content-security-policy')).toContain('sandbox allow-scripts;');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(refused).not.toHaveBeenCalled();
  });

  it.each([
    ['another host', 'coa-preview://x/page.html', 'GET', 404],
    ['a port', 'coa-preview://h:1/page.html', 'GET', 404],
    ['credentials', 'coa-preview://u@h/page.html', 'GET', 404],
    ['another scheme', 'https://h/page.html', 'GET', 404],
    ['POST', 'coa-preview://h/page.html', 'POST', 405],
    ['HEAD', 'coa-preview://h/page.html', 'HEAD', 405],
    ['traversal', 'coa-preview://h/..%2Fout%2Fsecret.js', 'GET', 404],
  ])('refuses %s', async (_what, url, method, status) => {
    const { res, refused } = ask(url, method);
    expect(res.status).toBe(status);
    expect(await res.text()).toBe('');
    expect(res.headers.get('content-security-policy')).not.toBeNull();
    expect(refused).toHaveBeenCalled();
  });

  it('says nothing about the favicon a browser asks for by itself', () => {
    const { res, refused } = ask('coa-preview://h/favicon.ico');
    expect(res.status).toBe(404);
    expect(refused).not.toHaveBeenCalled();
  });
});
