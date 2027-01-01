import { afterEach, describe, expect, it } from 'vitest';
import { checkClaude, checkGit, checkPrereqs, checkSignedIn } from '../../src/main/system/prereqs';
import { ALLOW_UNSUPPORTED_ENV } from '../../src/main/config';
import { fail, fixture, mockRunner, ok } from './helpers';

afterEach(() => {
  delete process.env[ALLOW_UNSUPPORTED_ENV];
});

describe('checkClaude', () => {
  it('not found', async () => {
    const { runner } = mockRunner(() => ok());
    expect(await checkClaude(null, runner)).toMatchObject({ found: false, supported: false, range: '>=2.1.326 <2.2.0' });
  });
  it('supported', async () => {
    const { runner } = mockRunner(() => ok('2.1.326 (Claude Code)\n'));
    expect(await checkClaude('/x/claude', runner)).toMatchObject({ found: true, version: '2.1.326', supported: true });
  });
  it('unsupported, and forced by env', async () => {
    const { runner } = mockRunner(() => ok('2.2.1 (Claude Code)'));
    expect((await checkClaude('/x/claude', runner)).supported).toBe(false);
    process.env[ALLOW_UNSUPPORTED_ENV] = '1';
    expect((await checkClaude('/x/claude', runner)).supported).toBe(true);
  });
  it('unreadable version', async () => {
    const { runner } = mockRunner(() => fail('boom'));
    expect(await checkClaude('/x/claude', runner)).toMatchObject({ found: true, version: null, supported: false });
  });
});

describe('checkSignedIn', () => {
  it('true and false from fixtures', async () => {
    expect(await checkSignedIn('/c', mockRunner(() => ok(fixture('auth-status-in.json'))).runner)).toBe(true);
    expect(await checkSignedIn('/c', mockRunner(() => fail('', 1, fixture('auth-status-out.json'))).runner)).toBe(false);
  });
  it('garbage is false', async () => {
    expect(await checkSignedIn('/c', mockRunner(() => ok('not json')).runner)).toBe(false);
    expect(await checkSignedIn('/c', mockRunner(() => ok('null')).runner)).toBe(false);
    expect(await checkSignedIn('/c', mockRunner(() => ok('{"loggedIn":"yes"}')).runner)).toBe(false);
  });
  it('returns nothing but the boolean', async () => {
    const v = await checkSignedIn('/c', mockRunner(() => ok(fixture('auth-status-in.json'))).runner);
    expect(typeof v).toBe('boolean');
    expect(JSON.stringify(v)).toBe('true');
  });
});

describe('checkGit', () => {
  it('never runs git when devtools are missing', async () => {
    const { runner, calls } = mockRunner((l) => (l.startsWith('xcode-select') ? fail('error') : ok('git version 2.0.0')));
    expect(await checkGit(runner, 'darwin', {}, () => false)).toEqual({ found: false, version: null, devToolsMissing: true, cause: 'devTools' });
    expect(calls.some((c) => c.cmd === 'git')).toBe(false);
  });
  it('finds git', async () => {
    const { runner } = mockRunner((l) => (l.startsWith('xcode-select') ? ok('/Library/Developer/CommandLineTools') : ok('git version 2.39.5 (Apple Git-154)')));
    expect(await checkGit(runner, 'darwin')).toEqual({ found: true, version: '2.39.5', devToolsMissing: false });
  });
});

describe('checkGit: why git failed (macOS)', () => {
  const gitFails = (r: ReturnType<typeof fail>) => mockRunner((l) => (l.startsWith('xcode-select') ? ok('/Library/Developer/CommandLineTools') : r)).runner;
  const licenseText = "You have not agreed to the Xcode license agreements. Please run 'sudo xcodebuild -license' from within a Terminal window to review and agree to the Xcode and Apple SDKs license.";
  it('license not accepted', async () => {
    for (const code of [69, 1]) {
      const s = await checkGit(gitFails(fail(licenseText, code)), 'darwin');
      expect(s).toMatchObject({ found: false, devToolsMissing: false, cause: 'license' });
      expect(s.detail).toContain('Xcode license');
    }
  });
  it('developer tools missing: invalid active developer path', async () => {
    const s = await checkGit(gitFails(fail('xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun')), 'darwin');
    expect(s).toMatchObject({ found: false, devToolsMissing: true, cause: 'devTools' });
  });
  it('developer tools missing: requesting install', async () => {
    const s = await checkGit(gitFails(fail('xcode-select: note: No developer tools were found, requesting install.')), 'darwin');
    expect(s).toMatchObject({ found: false, devToolsMissing: true, cause: 'devTools' });
  });
  it('anything else is "failed" with the first line, never "not installed"', async () => {
    const s = await checkGit(gitFails(fail('\n  fatal: something broke  \nmore')), 'darwin');
    expect(s).toEqual({ found: false, version: null, devToolsMissing: false, cause: 'failed', detail: 'fatal: something broke' });
  });
  it('caps a long detail', async () => {
    const s = await checkGit(gitFails(fail('x'.repeat(500))), 'darwin');
    expect(s.detail?.length).toBeLessThanOrEqual(200);
  });
  it('git absent (ENOENT) is missing', async () => {
    const s = await checkGit(gitFails({ code: null, stdout: '', stderr: '', error: 'spawn git ENOENT' }), 'darwin');
    expect(s).toMatchObject({ found: false, cause: 'missing', devToolsMissing: false });
  });
});

describe('checkPrereqs', () => {
  it('plugin is null without hqPath', async () => {
    const { runner } = mockRunner((l) => {
      if (l.startsWith('/x/claude --version')) return ok('2.1.326 (Claude Code)');
      if (l.startsWith('/x/claude auth')) return ok(fixture('auth-status-in.json'));
      if (l.startsWith('xcode-select')) return ok('/p');
      if (l.startsWith('git')) return ok('git version 2.39.5');
      return undefined;
    });
    const s = await checkPrereqs({ hqPath: null, runner, claudePath: '/x/claude' });
    expect(s.plugin).toBeNull();
    expect(s.signedIn).toBe(true);
    expect(s.claude.supported).toBe(true);
    expect(s.git.found).toBe(true);
  });
  it('signedIn is null without claude', async () => {
    const { runner } = mockRunner(() => fail());
    const s = await checkPrereqs({ hqPath: '/x', runner, claudePath: null });
    expect(s.signedIn).toBeNull();
    expect(s.plugin).toBeNull();
  });
});

describe('checkGit on other platforms', () => {
  it('does not run xcode-select off macOS', async () => {
    const { runner, calls } = mockRunner(() => ok('git version 2.43.0'));
    expect(await checkGit(runner, 'linux')).toMatchObject({ found: true, version: '2.43.0' });
    expect(calls.map((c) => c.cmd)).toEqual(['git']);
  });
  it('Windows: git on PATH', async () => {
    const { runner, calls } = mockRunner(() => ok('git version 2.43.0.windows.1\r\n'));
    expect(await checkGit(runner, 'win32', {})).toEqual({ found: true, version: '2.43.0', devToolsMissing: false });
    expect(calls.map((c) => c.cmd)).toEqual(['git']);
  });
  it('Windows: falls back to Program Files, then reports Git for Windows missing', async () => {
    const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
    const found = mockRunner((l) => (l.startsWith('C:\\Program Files\\Git') ? ok('git version 2.40.0.windows.1') : fail('not found')));
    expect(await checkGit(found.runner, 'win32', env)).toMatchObject({ found: true, version: '2.40.0' });
    const none = mockRunner(() => fail('not found'));
    expect(await checkGit(none.runner, 'win32', env)).toEqual({ found: false, version: null, devToolsMissing: false, gitForWindowsMissing: true });
    expect(none.calls.map((c) => c.cmd)).toEqual(['git', 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files (x86)\\Git\\cmd\\git.exe', 'C:\\Windows\\System32\\reg.exe', 'C:\\Windows\\System32\\reg.exe']);
  });
});

describe('checkClaude shim', () => {
  it('carries the shimOnly reason when nothing spawnable was found', async () => {
    expect(await checkClaude(null, mockRunner(() => ok()).runner, true)).toMatchObject({ found: false, shimOnly: true });
  });
});

describe('checkClaude: where it is installed', () => {
  it('gives the resolved path of a link, and none when the path is not a link', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-claude-')));
    try {
      const real = path.join(dir, 'real-claude');
      const link = path.join(dir, 'claude');
      fs.writeFileSync(real, '');
      fs.symlinkSync(real, link);
      const { runner } = mockRunner(() => ok('2.1.330 (Claude Code)'));
      expect((await checkClaude(link, runner)).realPath).toBe(fs.realpathSync(real));
      expect((await checkClaude(real, runner)).realPath).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
