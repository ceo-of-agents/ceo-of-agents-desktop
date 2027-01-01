import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrereqStatus } from '../../src/shared/types';
import { runSmokeIfRequested, writeSmokeReport } from '../../src/main/system/smoke';

const status: PrereqStatus = {
  claude: { found: true, path: '/x/claude', version: '2.1.326', supported: true, range: '>=2.1.326 <2.2.0' },
  signedIn: true,
  git: { found: true, version: '2.43.0', devToolsMissing: false },
  plugin: null,
  checkedAt: '2027-01-01T00:00:00Z',
};

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-smoke-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('writeSmokeReport', () => {
  it('writes only the agreed fields, atomically', () => {
    const file = path.join(dir, 'smoke.json');
    expect(writeSmokeReport(status, { env: { COA_SMOKE_FILE: file }, platform: 'win32', packaged: true })).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      ok: true,
      platform: 'win32',
      packaged: true,
      claude: { found: true, path: '/x/claude', version: '2.1.326', supported: true },
      git: { found: true, version: '2.43.0' },
      bundledPlugin: { found: false, version: null },
    });
    expect(fs.readdirSync(dir)).toEqual(['smoke.json']); // no temp file left
  });
  it('reports the bundled plugin version, or not found', () => {
    const file = path.join(dir, 'b.json');
    const env = { COA_SMOKE_FILE: file };
    expect(writeSmokeReport(status, { env, packaged: true, bundledPlugin: () => ({ version: '0.30.0' }) })).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).bundledPlugin).toEqual({ found: true, version: '0.30.0' });
    expect(writeSmokeReport(status, { env, packaged: true, bundledPlugin: () => null })).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).bundledPlugin).toEqual({ found: false, version: null });
  });
  it('does nothing without the variable or with a relative path', () => {
    expect(writeSmokeReport(status, { env: {}, packaged: false })).toBe(false);
    expect(writeSmokeReport(status, { env: { COA_SMOKE_FILE: 'rel.json' }, packaged: false })).toBe(false);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
  it('never throws on an unwritable path', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(writeSmokeReport(status, { env: { COA_SMOKE_FILE: path.join(dir, 'no', 'such', 'f.json') }, packaged: false })).toBe(false);
  });
});

describe('the Python part of the report (Windows)', () => {
  const probe = { executable: 'C:\\App\\python3.exe', version: '3.15.3', utf8Mode: 1, encoding: 'utf-8', isolated: 1 };
  it('reports what python3 and python run, and the PATH', async () => {
    const file = path.join(dir, 'py.json');
    const runner = vi.fn(async (name: string) =>
      name === 'python3' ? { code: 0, stdout: JSON.stringify(probe), stderr: '', error: null } : { code: 9009, stdout: '', stderr: 'no', error: null },
    );
    expect(await runSmokeIfRequested(async () => status, { env: { COA_SMOKE_FILE: file }, platform: 'win32', packaged: true, runner })).toBe(true);
    const report = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(report.python).toEqual({ python3: probe, python: { error: 'exit 9009: no' } });
    expect(typeof report.path).toBe('string');
    expect(report.pythonState).toBeNull();
    expect(report).toHaveProperty('pythonIoEncoding');
    expect(runner.mock.calls.map((c) => c[0])).toEqual(['python3', 'python']);
  });
  it('is left out elsewhere', async () => {
    const file = path.join(dir, 'mac.json');
    const runner = vi.fn();
    await runSmokeIfRequested(async () => status, { env: { COA_SMOKE_FILE: file }, platform: 'darwin', packaged: true, runner });
    expect(runner).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).not.toHaveProperty('python');
  });
});

describe('runSmokeIfRequested', () => {
  it('runs the check once and writes, only when asked', async () => {
    const check = vi.fn(async () => status);
    expect(await runSmokeIfRequested(check, { env: {}, packaged: false })).toBe(false);
    expect(check).not.toHaveBeenCalled();
    const file = path.join(dir, 's.json');
    const runner = vi.fn(async () => ({ code: 0, stdout: '{}', stderr: '', error: null })); // no real Python on Windows
    expect(await runSmokeIfRequested(check, { env: { COA_SMOKE_FILE: file }, packaged: false, runner })).toBe(true);
    expect(check).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(file)).toBe(true);
  });
  it('a failing check writes nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const file = path.join(dir, 's.json');
    expect(await runSmokeIfRequested(async () => { throw new Error('x'); }, { env: { COA_SMOKE_FILE: file }, packaged: false })).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });
});
