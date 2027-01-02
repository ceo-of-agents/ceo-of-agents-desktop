import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chooseIdentity,
  executableReader,
  findCode,
  isMachO,
  notarize,
  parseArgs,
  parseCodesign,
  parseIdentities,
  parseNotaryResult,
  preflight,
  sameEntitlements,
  signArgs,
  signatureProblems,
  signingPlan,
  type Runner,
} from '../../scripts/mac-signing.mjs';

const A = 'A'.repeat(40);
const B = 'B'.repeat(40);
const line = (n: number, hash: string, name: string) => `  ${n}) ${hash} "${name}"`;
const LIST = [line(1, A, 'Developer ID Application: Some One (TEAM123456)'), line(2, B, 'Apple Development: Some One (TEAM123456)'), '     2 valid identities found'].join('\n');
const ok = { code: 0, stdout: '', stderr: '' };

describe('options and preflight', () => {
  it('knows --test and --release and refuses anything else', () => {
    expect(parseArgs([])).toEqual({ test: false, release: false });
    expect(parseArgs(['--release', '--test'])).toEqual({ test: true, release: true });
    expect(() => parseArgs(['--relase'])).toThrow(/unknown option: --relase/);
    expect(() => parseArgs(['release'])).toThrow(/unknown option/);
  });
  it('looks for no certificate without --release', () => {
    const runner = vi.fn<Runner>(() => ok);
    expect(preflight({ release: false, env: {}, runner })).toBeNull();
    expect(runner).not.toHaveBeenCalled();
  });
  it('gives the hash and the profile, and checks the profile with no output', () => {
    const runner = vi.fn<Runner>((cmd) => (cmd === 'security' ? { ...ok, stdout: LIST } : ok));
    expect(preflight({ release: true, env: {}, runner })).toEqual({ identity: A, profile: 'ceo-of-agents-notary' });
    expect(runner).toHaveBeenLastCalledWith('xcrun', ['notarytool', 'history', '--keychain-profile', 'ceo-of-agents-notary'], { stdio: 'ignore' });
    expect(preflight({ release: true, env: { COA_MAC_NOTARY_PROFILE: 'other' }, runner })?.profile).toBe('other');
  });
  it('says what is missing when the notary profile does not work', () => {
    const runner: Runner = (cmd) => (cmd === 'security' ? { ...ok, stdout: LIST } : { ...ok, code: 69 });
    expect(() => preflight({ release: true, env: {}, runner })).toThrow(/notarytool store-credentials ceo-of-agents-notary/);
  });
});

describe('identities', () => {
  const two = [LIST, line(3, B.replaceAll('B', 'C'), 'Developer ID Application: Other (OTHER12345)')].join('\n');
  it('finds none', () => {
    expect(() => chooseIdentity(parseIdentities('     0 valid identities found'))).toThrow(/no "Developer ID Application"/);
    expect(() => chooseIdentity(parseIdentities(line(1, B, 'Apple Development: Some One (T)')))).toThrow(/no "Developer ID Application"/);
  });
  it('takes the only Developer ID Application one, listed once or twice', () => {
    expect(parseIdentities(`${LIST}\n${LIST}`)).toHaveLength(2);
    expect(chooseIdentity(parseIdentities(LIST)).hash).toBe(A);
  });
  it('asks to choose between several, by hash or full name', () => {
    const ids = parseIdentities(two);
    expect(() => chooseIdentity(ids)).toThrow(/COA_MAC_SIGN_IDENTITY/);
    expect(chooseIdentity(ids, A.toLowerCase()).hash).toBe(A);
    expect(chooseIdentity(ids, 'Developer ID Application: Other (OTHER12345)').hash).toBe('C'.repeat(40));
    expect(() => chooseIdentity(ids, B)).toThrow(/matches no/);
  });
});

describe('Mach-O files and the signing order', () => {
  const head = (a: number, b: number) => {
    const buf = Buffer.alloc(8);
    buf.writeUInt32BE(a, 0);
    buf.writeUInt32BE(b, 4);
    return buf;
  };
  it('knows thin and fat files by their first bytes', () => {
    expect(isMachO(head(0xcffaedfe, 0x0c000001))).toBe(true);
    expect(isMachO(head(0xfeedface, 0))).toBe(true);
    expect(isMachO(head(0xcafebabe, 2))).toBe(true);
    expect(isMachO(head(0xcafebabe, 52))).toBe(false); // a Java class file
    expect(isMachO(Buffer.from('#!/bin/sh\n'))).toBe(false);
    expect(isMachO(Buffer.alloc(0))).toBe(false);
  });

  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-signing-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (rel: string, data: Buffer | string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), data);
  };

  it('signs files first, deepest first, then bundles, then the app', () => {
    const macho = head(0xcffaedfe, 0x0c000001);
    const framework = 'Contents/Frameworks/E.framework';
    const helper = 'Contents/Frameworks/Electron Helper (GPU).app';
    for (const file of [
      'Contents/MacOS/Electron',
      'Contents/Resources/bin/tool',
      `${framework}/Versions/A/E`,
      `${framework}/Versions/A/Libraries/lib.dylib`,
      `${framework}/Versions/A/Helpers/crashpad`,
      `${helper}/Contents/MacOS/Electron Helper (GPU)`,
    ]) put(file, macho);
    put(`${framework}/Resources/Info.plist`, '');
    put(`${helper}/Contents/Info.plist`, '');
    put('Contents/Resources/script.py', 'print()');
    // A folder that only looks like a bundle is not signed as one.
    put('Contents/Resources/plugin/x.app/readme', 'x');

    const code = findCode(root);
    expect(code.bundles.sort()).toEqual([framework, helper].sort());
    // The app's own executable is signed with the app, not by itself.
    expect(signingPlan(code, (b) => (b ? 'Electron Helper (GPU)' : 'Electron'))).toEqual([
      { path: `${framework}/Versions/A/Helpers/crashpad`, entitlements: null },
      { path: `${framework}/Versions/A/Libraries/lib.dylib`, entitlements: null },
      { path: 'Contents/Resources/bin/tool', entitlements: null },
      { path: framework, entitlements: null },
      { path: helper, entitlements: 'helper' },
      { path: '', entitlements: 'app' },
    ]);
  });

  it('takes the bundle name for a helper that names no executable', () => {
    const helper = 'Contents/Frameworks/Electron Helper (GPU).app';
    expect(executableReader('App.app', () => ({ ...ok, code: 1 }))(helper)).toBe('Electron Helper (GPU)');
    expect(executableReader('App.app', () => ({ ...ok, stdout: 'Electron\n' }))('')).toBe('Electron');
  });

  it('skips links', () => {
    if (process.platform === 'win32') return; // creating links needs rights there
    put('Contents/Resources/real', head(0xcffaedfe, 0));
    fs.symlinkSync('real', path.join(root, 'Contents/Resources/link'));
    expect(findCode(root).files).toEqual(['Contents/Resources/real']);
  });

  it('asks codesign for the hardened runtime and a timestamp, never --deep', () => {
    expect(signArgs({ path: 'x', identity: A })).toEqual(['--force', '--timestamp', '--options', 'runtime', '--sign', A, 'x']);
    expect(signArgs({ path: 'x', identity: '-', timestamp: false, entitlements: 'e.plist' })).toEqual(['--force', '--options', 'runtime', '--entitlements', 'e.plist', '--sign', '-', 'x']);
  });
});

describe('notarization', () => {
  const answer = (status: string) => JSON.stringify({ id: 'abc-123', status, message: 'Processing complete' });
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it('accepts only Accepted', () => {
    expect(parseNotaryResult(answer('Accepted'))).toEqual({ accepted: true, id: 'abc-123', status: 'Accepted' });
    expect(parseNotaryResult(answer('Invalid')).accepted).toBe(false);
    expect(parseNotaryResult('Error: no network')).toEqual({ accepted: false, id: null, status: null });
  });
  it('fails a rejected file and fetches the log of the submission', () => {
    const runner = vi.fn<Runner>(() => ({ ...ok, stdout: answer('Invalid') }));
    expect(() => notarize('/tmp/app.zip', 'p', runner)).toThrow(/did not accept app\.zip \(status: Invalid, submission: abc-123\)/);
    expect(runner).toHaveBeenLastCalledWith('xcrun', ['notarytool', 'log', 'abc-123', '--keychain-profile', 'p'], { stdio: 'inherit' });
  });
  it('passes an accepted file', () => {
    expect(notarize('a.dmg', 'p', () => ({ ...ok, stdout: answer('Accepted') }))).toBe('abc-123');
  });
});

describe('a signature fit for a release', () => {
  const output = (o: { flags?: string; authority?: string; time?: string; team?: string; extra?: string } = {}) =>
    [
      `CodeDirectory v=20500 size=1 flags=${o.flags ?? '0x10000(runtime)'} hashes=1+1`,
      o.extra ?? `Authority=${o.authority ?? 'Developer ID Application: Some One (TEAM123456)'}`,
      o.time ?? 'Timestamp=2 Jan 2027 at 10:00:00',
      `TeamIdentifier=${o.team ?? 'TEAM123456'}`,
    ].join('\n');
  const problems = (text: string) => signatureProblems(parseCodesign(text), { teamId: 'TEAM123456' });

  it('accepts a Developer ID signature with runtime and timestamp', () => {
    expect(problems(output())).toEqual([]);
  });
  it('refuses an ad-hoc signature', () => {
    const adhoc = output({ flags: '0x2(adhoc)', extra: 'Signature=adhoc', time: '', team: 'not set' });
    expect(problems(adhoc)).toEqual(['ad-hoc signature', 'no Developer ID Application authority', 'no secure timestamp', 'no hardened runtime', 'not the team of the disk image']);
  });
  it('names the missing runtime flag, the missing timestamp and another team', () => {
    expect(problems(output({ flags: '0x0(none)' }))).toEqual(['no hardened runtime']);
    expect(problems(output({ time: 'Signed Time=2 Jan 2027 at 10:00:00' }))).toEqual(['no secure timestamp']);
    expect(problems(output({ team: 'OTHER12345' }))).toEqual(['not the team of the disk image']);
    expect(problems(output({ authority: 'Apple Development: Some One (TEAM123456)' }))).toEqual(['no Developer ID Application authority']);
    expect(signatureProblems(parseCodesign(output({ flags: '0x0(none)' })), { teamId: 'TEAM123456', runtime: false })).toEqual([]);
  });
  it('compares entitlements exactly', () => {
    expect(sameEntitlements({ b: true, a: true }, { a: true, b: true })).toBe(true);
    expect(sameEntitlements({ a: true, extra: true }, { a: true })).toBe(false);
    expect(sameEntitlements({}, { a: true })).toBe(false);
  });
});
