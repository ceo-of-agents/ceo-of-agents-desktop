import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PYTHON3_DIR, PYTHON_DIR, ensurePython, readPin, unpackLayout, unsafeEntry, verifyDownload, versionTag } from '../../scripts/fetch-python.mjs';
import { PYTHON3_DIR as APP_PYTHON3_DIR, PYTHON_DIR as APP_PYTHON_DIR } from '../../src/main/system/bundled-python';

const FILES = ['python.exe', 'pythonw.exe', 'python315.dll', 'python315.zip', 'vcruntime140.dll', 'vcruntime140_1.dll', 'LICENSE.txt', '_ssl.pyd'];
const fakeZip = (extra: Zippable = {}): Uint8Array =>
  zipSync({ ...Object.fromEntries(FILES.map((f) => [f, strToU8(f)])), 'python315._pth': strToU8('python315.zip\n.\n'), ...extra });
const entryFor = (data: Uint8Array, arch = 'amd64') => ({
  url: `https://www.python.org/ftp/python/3.15.3/python-3.15.3-embed-${arch}.zip`,
  sha256: createHash('sha256').update(data).digest('hex'),
  size: data.length,
});

let root: string;
const writePin = (pin: object) => fs.writeFileSync(path.join(root, 'python-pin.json'), JSON.stringify(pin));
const pinFor = (data: Uint8Array) => ({ version: '3.15.3', x64: entryFor(data), arm64: entryFor(data, 'arm64') });
const answering = (data: Uint8Array) => vi.fn(async () => new Response(Buffer.from(data)));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-python-'));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the pin', () => {
  it('the repo pin is valid and the app and the script agree on the folder names', () => {
    const pin = readPin(path.join(__dirname, '..', '..', 'python-pin.json'));
    expect(pin.x64.url).toContain(`/${pin.version}/`);
    expect(versionTag('3.15.3')).toBe('315');
    expect([APP_PYTHON3_DIR, APP_PYTHON_DIR]).toEqual([PYTHON3_DIR, PYTHON_DIR]);
  });
  it('refuses another host, another version folder, a short hash and a missing size', () => {
    const good = pinFor(fakeZip());
    const file = path.join(root, 'python-pin.json');
    for (const [change, message] of [
      [{ url: 'https://example.com/python.zip' }, /x64\.url/],
      [{ url: good.x64.url.replace('/3.15.3/', '/3.15.0/') }, /x64\.url/],
      [{ url: `${good.x64.url}/../other.zip` }, /x64\.url/],
      [{ sha256: 'abc' }, /x64\.sha256/],
      [{ size: 0 }, /x64\.size/],
    ] as const) {
      writePin({ ...good, x64: { ...good.x64, ...change } });
      expect(() => readPin(file)).toThrow(message);
    }
    writePin({ ...good, arm64: undefined });
    expect(() => readPin(file)).toThrow(/arm64/);
  });
  it('verifies size, then hash', () => {
    const data = fakeZip();
    expect(verifyDownload(entryFor(data), data)).toEqual([]);
    expect(verifyDownload(entryFor(data), data.subarray(1))).toEqual([expect.stringContaining('size is')]);
    expect(verifyDownload({ ...entryFor(data), sha256: 'f'.repeat(64) }, data)).toEqual([expect.stringContaining('SHA-256')]);
  });
});

describe('unpackLayout', () => {
  it('builds the installed layout: a runtime with no interpreter, and one folder per name', () => {
    const target = path.join(root, 'python');
    unpackLayout(fakeZip(), '3.15.3', target);
    expect(fs.readdirSync(target).sort()).toEqual(
      ['LICENSE.txt', '_ssl.pyd', PYTHON_DIR, PYTHON3_DIR, 'python315._pth', 'python315.dll', 'python315.zip', 'vcruntime140.dll', 'vcruntime140_1.dll'].sort(),
    );
    for (const [folder, exe] of [[PYTHON3_DIR, 'python3.exe'], [PYTHON_DIR, 'python.exe']]) {
      const dir = path.join(target, folder);
      expect(fs.readdirSync(dir).sort()).toEqual([exe, 'python315._pth', 'python315.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'].sort());
      expect(fs.readFileSync(path.join(dir, exe), 'utf8')).toBe('python.exe');
      expect(fs.readFileSync(path.join(dir, 'python315._pth'), 'utf8')).toBe('..\\python315.zip\r\n..\r\n');
    }
    expect(fs.readFileSync(path.join(target, 'python315._pth'), 'utf8')).toBe('python315.zip\n.\n');
  });
  it('refuses a zip with folders, which the installer would not remove', () => {
    expect(() => unpackLayout(fakeZip({ 'Lib/x.py': strToU8('x') }), '3.15.3', path.join(root, 'python'))).toThrow(/has folders/);
  });
  it('refuses unsafe names and links before writing anything', () => {
    const target = path.join(root, 'python');
    for (const name of ['../evil', 'a/../../evil', '/evil', 'C:/evil', 'a\\evil']) {
      const zip = fakeZip({ [name]: strToU8('x') });
      expect(unsafeEntry(zip), name).toContain('not a safe path');
      expect(() => unpackLayout(zip, '3.15.3', target)).toThrow(/refused/);
    }
    const link = fakeZip({ link: [strToU8('/etc'), { os: 3, attrs: (0o120777 << 16) >>> 0 }] });
    expect(unsafeEntry(link)).toContain('is a link');
    expect(() => unpackLayout(link, '3.15.3', target)).toThrow(/refused/);
    expect(fs.existsSync(target)).toBe(false);
  });
  it('fails when the zip lacks a needed file', () => {
    expect(() => unpackLayout(zipSync({ 'python.exe': strToU8('x') }), '3.15.3', path.join(root, 'python'))).toThrow(/has no python315\.dll/);
  });
});

describe('ensurePython', () => {
  it('fetches once, then skips', async () => {
    const data = fakeZip();
    writePin(pinFor(data));
    const fetchImpl = answering(data);
    const dir = await ensurePython('x64', root, { fetchImpl });
    expect(dir).toBe(path.join(root, 'build', 'python', 'x64'));
    expect(fs.existsSync(path.join(dir, PYTHON3_DIR, 'python3.exe'))).toBe(true);
    await ensurePython('x64', root, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('refuses a wrong hash at once, before unpacking', async () => {
    const data = fakeZip();
    writePin(pinFor(data));
    const other = Uint8Array.from(data);
    other[other.length - 1] ^= 1;
    const fetchImpl = answering(other);
    await expect(ensurePython('x64', root, { fetchImpl })).rejects.toThrow(/SHA-256 is/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(path.join(root, 'build'))).toBe(false);
  });
  it('tries a failed or cut download three times in all', async () => {
    const data = fakeZip();
    writePin(pinFor(data));
    const down = vi.fn(async () => new Response('', { status: 500 }));
    await expect(ensurePython('x64', root, { fetchImpl: down })).rejects.toThrow(/HTTP 500/);
    expect(down).toHaveBeenCalledTimes(3);
    const cut = vi.fn().mockResolvedValueOnce(new Response(Buffer.from(data.subarray(0, 10)))).mockImplementation(answering(data));
    await ensurePython('x64', root, { fetchImpl: cut });
    expect(cut).toHaveBeenCalledTimes(2);
  });
  it('knows only the pinned architectures', async () => {
    writePin(pinFor(fakeZip()));
    await expect(ensurePython('ia32', root)).rejects.toThrow(/no pinned Python/);
  });
});
