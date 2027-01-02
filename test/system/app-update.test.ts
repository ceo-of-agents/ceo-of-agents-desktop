import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateDialog } from '../../src/main/app-update-dialog';
import { AppUpdater, INSTALL_SCRIPT, assetName, classifyRelease, fetchLatestOutcome, helperArgs, isNewer, isPackagedBuild, parseRelease, resolveBundle, stageUpdate, type BundleFs, type InstallableRelease, type StageFs } from '../../src/main/system/app-update';
import type { Runner } from '../../src/main/system/exec';
import en from '../../src/shared/strings/en.json';
import type { AppUpdateStatus } from '../../src/shared/types';
import { fakeHop, sha256, type Answer } from './fix-fakes';
import { fail, mockRunner, ok, type Call } from './helpers';

const DMG = Buffer.from('the new disk image');
const ASSET = { size: DMG.length, sha256: sha256(DMG) };
const assetDoc = (name: string) => ({ name, size: ASSET.size, digest: `sha256:${ASSET.sha256}` });
/** `gh release view` output. */
const release = (tag: string, names: string[]) => JSON.stringify({ tagName: tag, isDraft: false, isPrerelease: false, assets: names.map(assetDoc) });
/** The public API's answer. */
const apiDoc = (tag: string, over: Record<string, unknown> = {}) => JSON.stringify({ tag_name: tag, draft: false, prerelease: false, assets: [assetDoc(assetName(tag.replace(/^v/, '')))], ...over });

const API = 'https://api.github.com/repos/ceo-of-agents/ceo-of-agents-desktop/releases/latest';
const dmgUrl = (tag: string) => `https://github.com/ceo-of-agents/ceo-of-agents-desktop/releases/download/${tag}/${assetName(tag.replace(/^v/, ''))}`;
const FILES = 'https://release-assets.githubusercontent.com/file';
const offline: Answer = { error: Object.assign(new Error('no network'), { code: 'ENOTFOUND' }) };
const noNetwork = () => fakeHop({ [API]: offline }).hop;
const published = (tag = 'v0.2.0', bytes: Buffer = DMG) => fakeHop({ [API]: { body: apiDoc(tag) }, [dmgUrl(tag)]: { status: 302, location: FILES }, [FILES]: { body: bytes } });
const noGh: Runner = async () => ({ code: null, stdout: '', stderr: '', error: 'spawn gh ENOENT' });

/** What `gh release download` does: writes the file in `--dir`. */
const ghWrites = (call: Call, bytes: Buffer = DMG) => {
  const dir = call.args[call.args.indexOf('--dir') + 1];
  fs.writeFileSync(path.join(dir, call.args[call.args.indexOf('--pattern') + 1]), bytes);
};

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const realTemp = (prefix: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), path.basename(prefix)));
  temps.push(d);
  return d;
};

describe('isPackagedBuild', () => {
  const exe = '/Applications/MyApp.app/Contents/MacOS/Electron';
  const res = '/Applications/MyApp.app/Contents/Resources';
  it('treats an app running from its own bundle with the Electron executable name as packaged', () => {
    expect(isPackagedBuild({ execPath: exe, appPath: `${res}/app.asar`, resourcesPath: res, isPackaged: false })).toBe(true);
  });
  it('treats a dev build launched by a standalone Electron.app as not packaged', () => {
    for (const execPath of ['/Applications/Electron.app/Contents/MacOS/Electron', '/work/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron']) {
      const resourcesPath = execPath.replace('/MacOS/Electron', '/Resources');
      expect(isPackagedBuild({ execPath, appPath: '/work/app', resourcesPath, isPackaged: false })).toBe(false);
    }
  });
  it('treats the Electron default app as not packaged', () => {
    const resourcesPath = '/Applications/Electron.app/Contents/Resources';
    expect(isPackagedBuild({ execPath: '/Applications/Electron.app/Contents/MacOS/Electron', appPath: `${resourcesPath}/default_app.asar`, resourcesPath, isPackaged: false })).toBe(false);
  });
  it('treats mismatched bundles as not packaged', () => {
    expect(isPackagedBuild({ execPath: exe, appPath: '/Applications/Other.app/Contents/Resources/app.asar', resourcesPath: res, isPackaged: false })).toBe(false);
    expect(isPackagedBuild({ execPath: exe, appPath: `${res}/app.asar`, resourcesPath: '/Applications/Other.app/Contents/Resources', isPackaged: false })).toBe(false);
  });
  it('falls back to isPackaged when the executable is not in a bundle', () => {
    const o = { execPath: 'C:\\work\\app\\node_modules\\electron\\dist\\electron.exe', appPath: 'C:\\work\\app', resourcesPath: 'C:\\work\\electron\\resources' };
    expect(isPackagedBuild({ ...o, isPackaged: false })).toBe(false);
    expect(isPackagedBuild({ ...o, isPackaged: true })).toBe(true);
  });
  it('trusts isPackaged when true', () => {
    expect(isPackagedBuild({ execPath: exe, appPath: '/work/app', resourcesPath: res, isPackaged: true })).toBe(true);
  });
});

describe('parseRelease', () => {
  const got = (tag: string, version: string) => ({ version, tag, asset: ASSET, source: 'gh' });
  it('reads the tag with or without a leading v', () => {
    expect(parseRelease(release('v1.2.3', [assetName('1.2.3')]))).toEqual(got('v1.2.3', '1.2.3'));
    expect(parseRelease(release('1.2.3', [assetName('1.2.3')]))).toEqual(got('1.2.3', '1.2.3'));
  });
  it('needs the exact .dmg asset', () => {
    expect(parseRelease(release('v1.2.3', []))).toBeNull();
    expect(parseRelease(release('v1.2.3', [assetName('1.2.2'), 'CEO-of-Agents-1.2.3.zip']))).toBeNull();
  });
  it('rejects bad JSON, odd tags, drafts and prereleases', () => {
    expect(parseRelease('not json')).toBeNull();
    expect(parseRelease('null')).toBeNull();
    expect(parseRelease(JSON.stringify({ tagName: 'nightly', assets: [] }))).toBeNull();
    expect(parseRelease(JSON.stringify({ tagName: 'v1.2.3' }))).toBeNull();
    for (const tag of ['v1.2.3-beta', 'v1.2.3/../x', 'vv1.2.3', 'release-1.2.3']) expect(parseRelease(release(tag, [assetName('1.2.3')]))).toBeNull();
    for (const over of [{ isDraft: true }, { isPrerelease: true }]) expect(parseRelease(JSON.stringify({ ...JSON.parse(release('v1.2.3', [assetName('1.2.3')])), ...over }))).toBeNull();
  });
  it('gives no asset, so no in-place update, without a usable size and digest', () => {
    const hex = ASSET.sha256;
    for (const over of [{ digest: undefined }, { digest: null }, { digest: hex }, { digest: `sha1:${hex}` }, { digest: `sha256:${hex.slice(1)}` }, { digest: `sha256:${hex.toUpperCase()}` }, { size: undefined }, { size: 0 }, { size: 1.5 }, { size: '18' }, { size: 2 * 1024 ** 3 }]) {
      const doc = { tagName: 'v1.2.3', isDraft: false, isPrerelease: false, assets: [{ ...assetDoc(assetName('1.2.3')), ...over }] };
      expect(parseRelease(JSON.stringify(doc))).toMatchObject({ version: '1.2.3', asset: null });
    }
  });
});

describe('fetchLatestOutcome', () => {
  const direct = (tag: string) => ({ kind: 'release', release: { version: tag.replace(/^v/, ''), tag, asset: ASSET, source: 'direct' } });
  it('reads the public release without gh', async () => {
    const { runner, calls } = mockRunner(() => undefined);
    expect(await fetchLatestOutcome(runner, published().hop)).toEqual(direct('v0.2.0'));
    expect(calls).toHaveLength(0);
  });
  it.each<[string, Answer]>([
    ['no connection', offline],
    ['a certificate', { error: Object.assign(new Error('x'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }) }],
    ['a refusal', { status: 403 }],
    ['a rate limit', { status: 429 }],
    ['a server error', { status: 500 }],
    ['a sign-in page', { body: '<html>sign in</html>' }],
    ['an oversized answer', { body: Buffer.alloc(1024 * 1024 + 1) }],
    ['a redirect to another host', { status: 302, location: 'https://example.com/latest' }],
  ])('falls back to gh after %s', async (_name, answer) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const calls: Array<{ line: string; timeout?: number }> = [];
    const runner: Runner = async (cmd, args, o) => {
      calls.push({ line: [cmd, ...args].join(' '), timeout: o?.timeoutMs });
      return ok(release('v0.5.0', [assetName('0.5.0')]));
    };
    const h = fakeHop({ [API]: answer });
    expect(await fetchLatestOutcome(runner, h.hop)).toEqual({ kind: 'release', release: { version: '0.5.0', tag: 'v0.5.0', asset: ASSET, source: 'gh' } });
    expect(calls).toEqual([{ line: 'gh release view --repo ceo-of-agents/ceo-of-agents-desktop --json tagName,isDraft,isPrerelease,assets', timeout: 10000 }]);
    expect(h.asked).toEqual([API]);
    vi.restoreAllMocks();
  });
  it('a draft, a prerelease or an odd tag is no release, and gh is not asked', async () => {
    for (const body of [apiDoc('v0.2.0', { draft: true }), apiDoc('v0.2.0', { prerelease: true }), apiDoc('nightly')]) {
      const { runner, calls } = mockRunner(() => undefined);
      expect(await fetchLatestOutcome(runner, fakeHop({ [API]: { body } }).hop)).toEqual({ kind: 'noRelease' });
      expect(calls).toHaveLength(0);
    }
  });
  it('is failed when there is no network and gh is missing, signed out or the runner throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const runner of [noGh, (async () => fail('not logged in')) as Runner, (async () => { throw new Error('x'); }) as Runner]) {
      expect(await fetchLatestOutcome(runner, noNetwork())).toEqual({ kind: 'failed' });
    }
    vi.restoreAllMocks();
  });
});

describe('classifyRelease', () => {
  it('sorts each way gh release view can end', () => {
    expect(classifyRelease(ok(release('v1.2.3', [assetName('1.2.3')])))).toMatchObject({ kind: 'release', release: { version: '1.2.3', tag: 'v1.2.3' } });
    expect(classifyRelease(ok(release('v1.2.3', [])))).toEqual({ kind: 'noRelease' });
    expect(classifyRelease(ok('garbage'))).toEqual({ kind: 'noRelease' });
    for (const r of [{ code: null, stdout: '', stderr: '', error: 'spawn gh ENOENT' }, fail('run gh auth login'), fail('no such host'), { code: null, stdout: '', stderr: '', error: 'timeout' }]) {
      expect(classifyRelease(r)).toEqual({ kind: 'failed' });
    }
  });
});

describe('isNewer', () => {
  it('compares versions', () => {
    expect(isNewer('0.2.0', '0.1.9')).toBe(true);
    expect(isNewer('0.2.0', '0.2.0')).toBe(false);
    expect(isNewer('0.1.0', '0.2.0')).toBe(false);
    expect(isNewer(null, '0.2.0')).toBe(false);
  });
});

const bfs = (o: { real?: string; writable?: boolean } = {}): BundleFs => ({
  realpath: (p) => {
    if (o.real === 'throw') throw new Error('x');
    return o.real ?? p;
  },
  accessWritable: () => {
    if (o.writable === false) throw new Error('EACCES');
  },
});

describe('resolveBundle', () => {
  const exec = '/Applications/CEO of Agents.app/Contents/MacOS/CEO of Agents';
  it('finds the nearest .app ancestor', () => {
    expect(resolveBundle(exec, bfs())).toEqual({ ok: true, app: '/Applications/CEO of Agents.app' });
    expect(resolveBundle('/x/Outer.app/Contents/Frameworks/Inner.app/Contents/MacOS/h', bfs())).toMatchObject({ app: '/x/Outer.app/Contents/Frameworks/Inner.app' });
  });
  it('follows a link to the real bundle', () => {
    expect(resolveBundle(exec, bfs({ real: '/Volumes/Data/CEO.app' }))).toEqual({ ok: true, app: '/Volumes/Data/CEO.app' });
  });
  it('refuses without a bundle, a missing path, translocation or a read-only folder', () => {
    expect(resolveBundle('/usr/local/bin/node', bfs())).toEqual({ ok: false, error: 'notFound' });
    expect(resolveBundle(exec, bfs({ real: 'throw' }))).toEqual({ ok: false, error: 'notFound' });
    expect(resolveBundle('/private/var/folders/x/AppTranslocation/ID/d/CEO.app/Contents/MacOS/h', bfs())).toEqual({ ok: false, error: 'translocated' });
    expect(resolveBundle(exec, bfs({ writable: false }))).toEqual({ ok: false, error: 'notWritable' });
  });
});

describe('helper', () => {
  it('passes every value as an argument, in order', () => {
    const args = helperArgs('/t/install.sh', 42, { stagedApp: '/t/staged/A.app', targetApp: '/Applications/A B.app', tmpDir: '/t' }, true);
    expect(args).toEqual(['/t/install.sh', '42', '/t/staged/A.app', '/Applications/A B.app', '1', '/t']);
    expect(helperArgs('/s', 1, { stagedApp: 'a', targetApp: 'b', tmpDir: 'c' }, false)[4]).toBe('0');
  });
  it('script holds no path and deletes its folder last', () => {
    expect(INSTALL_SCRIPT).not.toMatch(/\/Applications|\/tmp|\/var/);
    expect(INSTALL_SCRIPT.startsWith('set -u')).toBe(true);
    expect(INSTALL_SCRIPT.trim().split('\n').pop()).toBe('rm -rf "$5"');
  });
});

describe('install script (run for real with shims)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const write = (p: string, body: string, mode?: number) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body, mode ? { mode } : undefined);
  };
  function world(o: { dittoFails?: boolean } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-install-test-'));
    dirs.push(root);
    const shims = path.join(root, 'shims');
    write(path.join(shims, 'ditto'), o.dittoFails ? '#!/bin/sh\nmkdir -p "$2"\necho partial > "$2/partial"\nexit 1\n' : '#!/bin/sh\ncp -R "$1" "$2"\n', 0o755);
    write(path.join(shims, 'sleep'), '#!/bin/sh\nexit 0\n', 0o755);
    const opened = path.join(root, 'opened.txt');
    write(path.join(shims, 'open'), `#!/bin/sh\necho "$1" >> '${opened}'\n`, 0o755);
    const apps = path.join(root, 'apps');
    const target = path.join(apps, 'X.app');
    const staged = path.join(root, 'tmp', 'staged', 'X.app');
    const tmp = path.join(root, 'tmp');
    write(path.join(target, 'v'), 'old');
    write(path.join(staged, 'v'), 'new');
    const run = (pid: number, relaunch: boolean) => {
      const script = path.join(root, 'install.sh');
      // sleep is a no-op function: the wait loop would otherwise fork the shim 120 times (production script unchanged).
      write(script, `sleep() { :; }\n${INSTALL_SCRIPT}`);
      return spawnSync('/bin/sh', helperArgs(script, pid, { stagedApp: staged, targetApp: target, tmpDir: tmp }, relaunch), { env: { ...process.env, PATH: `${shims}:${process.env.PATH ?? ''}` }, encoding: 'utf8' });
    };
    const content = (p: string) => fs.readFileSync(path.join(p, 'v'), 'utf8');
    const openedArgs = () => (fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8').trim().split('\n') : []);
    return { run, target, tmp, content, openedArgs, exists: fs.existsSync };
  }
  const deadPid = () => {
    const r = spawnSync('true');
    return r.pid ?? 999999;
  };

  it('replaces the target, leaves no .new or .old and deletes the temp folder', () => {
    const w = world();
    const r = w.run(deadPid(), false);
    expect(r.status).toBe(0);
    expect(w.content(w.target)).toBe('new');
    expect(w.exists(`${w.target}.new`)).toBe(false);
    expect(w.exists(`${w.target}.old`)).toBe(false);
    expect(w.exists(w.tmp)).toBe(false);
  });
  it('a failing copy keeps the old target intact and leaves no .new or .old', () => {
    const w = world({ dittoFails: true });
    w.run(deadPid(), false);
    expect(w.content(w.target)).toBe('old');
    expect(w.exists(`${w.target}.new`)).toBe(false);
    expect(w.exists(`${w.target}.old`)).toBe(false);
    expect(w.exists(w.tmp)).toBe(false);
  });
  it('restores a previous interrupted run (target missing, .old present) before swapping', () => {
    const w = world({ dittoFails: true });
    fs.renameSync(w.target, `${w.target}.old`);
    w.run(deadPid(), false);
    expect(w.content(w.target)).toBe('old');
    expect(w.exists(`${w.target}.old`)).toBe(false);
    const w2 = world();
    fs.renameSync(w2.target, `${w2.target}.old`);
    fs.mkdirSync(`${w2.target}.new`);
    w2.run(deadPid(), false);
    expect(w2.content(w2.target)).toBe('new');
    expect(w2.exists(`${w2.target}.old`)).toBe(false);
    expect(w2.exists(`${w2.target}.new`)).toBe(false);
  });
  it('opens the target only when relaunch is 1', () => {
    const a = world();
    a.run(deadPid(), true);
    expect(a.openedArgs()).toEqual([a.target]);
    const b = world();
    b.run(deadPid(), false);
    expect(b.openedArgs()).toEqual([]);
  });
  it('gives up when the app is still running: temp folder removed, target untouched, nothing opened', () => {
    const w = world();
    const r = w.run(process.pid, true);
    expect(r.status).toBe(0);
    expect(w.content(w.target)).toBe('old');
    expect(w.exists(w.tmp)).toBe(false);
    expect(w.openedArgs()).toEqual([]);
  });
});

function stageEnv(o: { bundleId?: string; version?: string; apps?: string[]; fail?: string; bytes?: Buffer } = {}) {
  const removed: string[] = [];
  const dirs: string[] = [];
  const fsx: StageFs = {
    mkdtemp: (p) => {
      dirs.push(realTemp(p));
      return dirs[dirs.length - 1];
    },
    readdir: () => o.apps ?? ['CEO of Agents.app'],
    rm: (p) => {
      removed.push(p);
      fs.rmSync(p, { recursive: true, force: true });
    },
  };
  const { runner, calls } = mockRunner((line, call) => {
    if (o.fail && line.startsWith(o.fail)) return fail('boom');
    if (line.startsWith('gh release download')) ghWrites(call, o.bytes);
    if (line.startsWith('plutil')) {
      if (line.includes('CFBundleShortVersionString')) return ok(`${o.version ?? '0.2.0'}\n`);
      return ok(line.includes('/mnt/') ? `${o.bundleId ?? 'x.id'}\n` : 'x.id\n');
    }
    return ok();
  });
  const verbs = () => calls.map((c) => c.cmd + (c.cmd === 'gh' ? ' ' + c.args[1] : c.cmd === 'hdiutil' ? ' ' + c.args[0] : ''));
  return { fsx, runner, calls, removed, dirs, verbs };
}

const fromGh: InstallableRelease = { version: '0.2.0', tag: 'v0.2.0', asset: ASSET, source: 'gh' };
const fromDirect: InstallableRelease = { ...fromGh, source: 'direct' };
const AFTER_DOWNLOAD = ['hdiutil attach', 'plutil', 'plutil', 'plutil', 'ditto', 'hdiutil detach', 'codesign'];

describe('stageUpdate', () => {
  it('happy path: download, attach, check, copy, detach, verify; keeps the folder', async () => {
    const e = stageEnv();
    const r = await stageUpdate(fromGh, '/Applications/CEO of Agents.app', { runner: e.runner, fsx: e.fsx });
    const dir = e.dirs[0];
    expect(r.ok).toBe(true);
    expect(e.verbs()).toEqual(['gh download', ...AFTER_DOWNLOAD]);
    expect(e.calls[0].args).toEqual(['release', 'download', 'v0.2.0', '--repo', 'ceo-of-agents/ceo-of-agents-desktop', '--pattern', 'CEO-of-Agents-0.2.0.dmg', '--dir', dir]);
    expect(e.removed).toEqual([]);
    if (r.ok) expect(r.staged).toEqual({ stagedApp: `${dir}/staged/CEO of Agents.app`, targetApp: '/Applications/CEO of Agents.app', tmpDir: dir });
  });
  it('downloads a directly read release over HTTPS, without gh', async () => {
    const e = stageEnv();
    const h = published();
    expect((await stageUpdate(fromDirect, '/A.app', { runner: e.runner, hop: h.hop, fsx: e.fsx })).ok).toBe(true);
    expect(h.asked).toEqual([dmgUrl('v0.2.0'), FILES]);
    expect(e.verbs()).toEqual(AFTER_DOWNLOAD);
    expect(fs.readFileSync(path.join(e.dirs[0], assetName('0.2.0')))).toEqual(DMG);
  });
  const other = Buffer.from(DMG);
  other[0] ^= 1;
  it.each<[string, Buffer]>([
    ['another hash', other],
    ['too few bytes', DMG.subarray(1)],
    ['too many bytes', Buffer.concat([DMG, DMG])],
  ])('a file with %s is never mounted, from either source', async (_name, bytes) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const source of [fromDirect, fromGh]) {
      const e = stageEnv({ bytes });
      expect((await stageUpdate(source, '/A.app', { runner: e.runner, hop: published('v0.2.0', bytes).hop, fsx: e.fsx })).ok).toBe(false);
      expect(e.verbs()).toEqual(source.source === 'gh' ? ['gh download'] : []);
      expect(e.removed).toEqual(e.dirs);
      expect(fs.existsSync(e.dirs[0])).toBe(false);
    }
    vi.restoreAllMocks();
  });
  it('refuses a redirect to a foreign host', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const e = stageEnv();
    const h = fakeHop({ [dmgUrl('v0.2.0')]: { status: 302, location: 'https://example.com/x.dmg' } });
    expect((await stageUpdate(fromDirect, '/A.app', { runner: e.runner, hop: h.hop, fsx: e.fsx })).ok).toBe(false);
    expect(h.asked).toEqual([dmgUrl('v0.2.0')]);
    expect(e.calls).toHaveLength(0);
    expect(e.removed).toHaveLength(1);
    vi.restoreAllMocks();
  });
  it('downloads with the exact tag from the check, even without a leading v', async () => {
    const e = stageEnv();
    await stageUpdate({ ...fromGh, tag: '0.2.0' }, '/A.app', { runner: e.runner, fsx: e.fsx });
    expect(e.calls[0].args.slice(0, 3)).toEqual(['release', 'download', '0.2.0']);
  });
  it('detaches and cleans up when ditto fails', async () => {
    const e = stageEnv({ fail: 'ditto' });
    const r = await stageUpdate(fromGh, '/A.app', { runner: e.runner, fsx: e.fsx });
    expect(r.ok).toBe(false);
    expect(e.verbs().filter((v) => v === 'hdiutil detach').length).toBeGreaterThanOrEqual(1);
    expect(e.verbs()).not.toContain('codesign');
    expect(e.removed).toHaveLength(1);
  });
  it('a different bundle id is an error, still detached and cleaned', async () => {
    const e = stageEnv({ bundleId: 'other.app' });
    const r = await stageUpdate(fromGh, '/A.app', { runner: e.runner, fsx: e.fsx });
    expect(r).toMatchObject({ ok: false });
    expect(e.verbs()).toContain('hdiutil detach');
    expect(e.verbs()).not.toContain('ditto');
    expect(e.removed).toHaveLength(1);
  });
  it('a different version is an error', async () => {
    const e = stageEnv({ version: '0.1.0' });
    expect((await stageUpdate(fromGh, '/A.app', { runner: e.runner, fsx: e.fsx })).ok).toBe(false);
    expect(e.verbs()).toContain('hdiutil detach');
  });
  it('download failure and a signature failure replace nothing', async () => {
    const d = stageEnv({ fail: 'gh' });
    expect((await stageUpdate(fromGh, '/A.app', { runner: d.runner, fsx: d.fsx })).ok).toBe(false);
    expect(d.verbs()).toEqual(['gh download']);
    expect(d.removed).toHaveLength(1);
    const s = stageEnv({ fail: 'codesign' });
    expect((await stageUpdate(fromGh, '/A.app', { runner: s.runner, fsx: s.fsx })).ok).toBe(false);
    expect(s.removed).toHaveLength(1);
  });
  it('retries the detach with -force', async () => {
    const e = stageEnv();
    const calls: string[] = [];
    const runner: Runner = async (cmd, args, o) => {
      calls.push([cmd, ...args].join(' '));
      if (cmd === 'hdiutil' && args[0] === 'detach' && args[1] !== '-force') return fail('busy');
      return e.runner(cmd, args, o);
    };
    await stageUpdate(fromGh, '/A.app', { runner, fsx: e.fsx });
    expect(calls.some((c) => c.startsWith('hdiutil detach -force'))).toBe(true);
  });
});

describe('AppUpdater', () => {
  // Without a direct connection: everything goes through gh, as it did before.
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());
  const make = (o: { packaged?: boolean; latest?: string; version?: string; tag?: string; quit?: () => Promise<boolean> } = {}) => {
    const events: AppUpdateStatus[] = [];
    const requestQuit = vi.fn(o.quit ?? (async () => true));
    const spawner = vi.fn();
    let now = 1000;
    const { runner, calls } = mockRunner((line, call) => {
      if (line.startsWith('gh release download')) ghWrites(call);
      return line.startsWith('plutil') ? ok(line.includes('CFBundleShortVersionString') ? `${o.latest ?? '0.2.0'}\n` : 'x.id\n') : line.startsWith('gh release view') ? ok(release(o.tag ?? `v${o.latest ?? '0.2.0'}`, [assetName(o.latest ?? '0.2.0')])) : ok();
    });
    const u = new AppUpdater({
      packaged: o.packaged ?? true,
      version: o.version ?? '0.1.0',
      execPath: '/Applications/X.app/Contents/MacOS/X',
      pid: 7,
      emit: (s) => events.push(s),
      requestQuit,
      runner,
      hop: noNetwork(),
      spawner,
      now: () => now,
      bundleFs: bfs(),
      stageFs: { mkdtemp: realTemp, readdir: () => ['X.app'], rm: () => undefined },
    });
    return { u, events, requestQuit, spawner, calls, tick: (ms: number) => (now += ms) };
  };
  it('dev builds never check or update', async () => {
    const m = make({ packaged: false });
    expect((await m.u.check()).state).toBe('dev');
    await m.u.update();
    expect(m.calls).toHaveLength(0);
    expect(m.requestQuit).not.toHaveBeenCalled();
  });
  it('offers a newer release, caches for an hour, force bypasses', async () => {
    const m = make();
    expect(await m.u.check()).toMatchObject({ state: 'available', latest: '0.2.0' });
    await m.u.check();
    expect(m.calls).toHaveLength(1);
    await m.u.check(true);
    expect(m.calls).toHaveLength(2);
    m.tick(3_600_001);
    await m.u.check();
    expect(m.calls).toHaveLength(3);
  });
  describe('checkNow', () => {
    it('says up to date or available, and always asks GitHub (skips the cache)', async () => {
      const a = make({ latest: '0.1.0' });
      expect(await a.u.checkNow()).toEqual({ kind: 'upToDate', current: '0.1.0' });
      expect(await a.u.checkNow()).toEqual({ kind: 'upToDate', current: '0.1.0' });
      expect(a.calls).toHaveLength(2);
      const b = make();
      await b.u.check();
      expect(await b.u.checkNow()).toEqual({ kind: 'available', current: '0.1.0', latest: '0.2.0' });
      expect(b.calls).toHaveLength(2);
      expect(b.u.status().state).toBe('available');
      expect(b.events.at(-1)?.state).toBe('available');
    });
    it('reports why a check failed', async () => {
      const mk = (r: ReturnType<typeof fail>) => new AppUpdater({ packaged: true, version: '0.1.0', execPath: '/A.app/x', pid: 1, emit: () => undefined, requestQuit: async () => true, runner: async () => r, hop: noNetwork() });
      for (const r of [{ code: null, stdout: '', stderr: '', error: 'spawn gh ENOENT' }, fail('run gh auth login'), fail('boom')]) {
        expect(await mk(r).checkNow()).toEqual({ kind: 'failed', reason: 'Check your internet connection and try again.' });
      }
      expect(await mk(ok('null')).checkNow()).toEqual({ kind: 'failed', reason: expect.stringContaining('no download for Mac') });
    });
    it('does nothing in a dev build and says busy while an update is staged', async () => {
      const d = make({ packaged: false });
      expect(await d.u.checkNow()).toEqual({ kind: 'dev' });
      expect(d.calls).toHaveLength(0);
      const m = make({ quit: async () => false });
      await m.u.check();
      await m.u.update();
      expect(m.u.status().state).toBe('ready');
      const before = m.calls.length;
      expect(await m.u.checkNow()).toEqual({ kind: 'busy' });
      expect(m.calls).toHaveLength(before);
    });
  });
  it('stays idle on the same or an older release', async () => {
    expect((await make({ latest: '0.1.0' }).u.check()).state).toBe('idle');
  });
  it('an install target that cannot be replaced offers the download page and downloads nothing', async () => {
    const m = make();
    await m.u.check();
    (m.u as unknown as { d: { execPath: string } }).d.execPath = '/usr/bin/node';
    await m.u.update();
    expect(m.u.status()).toMatchObject({ state: 'available', next: 'download' });
    expect(m.calls.filter((c) => c.cmd === 'gh')).toHaveLength(1);
    expect(m.requestQuit).not.toHaveBeenCalled();
  });
  it('downloads the exact tag the check saw (no leading v)', async () => {
    const m = make({ tag: '0.2.0' });
    await m.u.check();
    await m.u.update();
    expect(m.calls.find((c) => c.cmd === 'gh' && c.args[1] === 'download')?.args[2]).toBe('0.2.0');
  });
  describe('relaunch follows the quit', () => {
    const lastArgs = (spawner: ReturnType<typeof vi.fn>) => spawner.mock.calls.at(-1)?.[1] as string[] | undefined;
    it('a button quit that did not go through installs later without relaunch', async () => {
      const m = make({ quit: async () => false });
      await m.u.check();
      await m.u.update();
      expect(m.u.status().state).toBe('ready');
      m.u.installAtExit(false);
      expect(m.spawner).toHaveBeenCalledTimes(1);
      expect(lastArgs(m.spawner)?.[4]).toBe('0');
    });
    it('a button quit that goes through (installAtExit runs inside it) relaunches', async () => {
      const m: ReturnType<typeof make> = make({ quit: async () => { m.u.installAtExit(false); return true; } });
      await m.u.check();
      await m.u.update();
      expect(m.spawner).toHaveBeenCalledTimes(1);
      expect(lastArgs(m.spawner)?.[4]).toBe('1');
    });
  });

  describe('"Restart the app" (installAtExit with restart)', () => {
    const lastArgs = (spawner: ReturnType<typeof vi.fn>) => spawner.mock.calls.at(-1)?.[1] as string[] | undefined;
    it('a staged update installs and opens the app again', async () => {
      const m = make({ quit: async () => false });
      await m.u.check();
      await m.u.update();
      expect(m.u.installAtExit(false, true)).toBe(true);
      expect(lastArgs(m.spawner)?.[4]).toBe('1');
    });
    it('nothing staged, or the system going down: it says the app has to open itself', async () => {
      const m = make({ quit: async () => false });
      expect(m.u.installAtExit(false, true)).toBe(false);
      await m.u.check();
      await m.u.update();
      expect(m.u.installAtExit(true, true)).toBe(false);
      expect(m.spawner).not.toHaveBeenCalled();
    });
  });

  describe('without gh', () => {
    const updater = (hop = published().hop, o: { execPath?: string; writable?: boolean } = {}) => {
      const { runner, calls } = mockRunner((line, call) => {
        if (call.cmd === 'gh') return { code: null, stdout: '', stderr: '', error: 'spawn gh ENOENT' };
        return line.startsWith('plutil') ? ok(line.includes('CFBundleShortVersionString') ? '0.2.0\n' : 'x.id\n') : ok();
      });
      const events: AppUpdateStatus[] = [];
      const requestQuit = vi.fn(async () => false);
      const u = new AppUpdater({ packaged: true, version: '0.1.0', execPath: o.execPath ?? '/Applications/X.app/Contents/MacOS/X', pid: 7, emit: (s) => events.push(s), requestQuit, runner, hop, bundleFs: bfs(o), stageFs: { mkdtemp: realTemp, readdir: () => ['X.app'], rm: () => undefined } });
      return { u, calls, events, requestQuit };
    };
    it('finds the version, downloads it, checks it and stages it', async () => {
      const m = updater();
      expect(await m.u.check()).toMatchObject({ state: 'available', latest: '0.2.0' });
      expect(m.u.status().next).toBeUndefined();
      await m.u.update();
      expect(m.u.status().state).toBe('ready');
      expect(m.requestQuit).toHaveBeenCalledTimes(1);
      expect(m.calls.filter((c) => c.cmd === 'gh')).toHaveLength(0);
    });
    it('and without a network: the automatic check is quiet, the manual one offers Try again and the download', async () => {
      const m = updater(noNetwork());
      expect(await m.u.check()).toMatchObject({ state: 'idle', latest: null, error: null });
      expect(m.events).toEqual([]);
      const d = updateDialog(await m.u.checkNow());
      expect(d).toMatchObject({ message: 'Could not check for updates', detail: 'Check your internet connection and try again.' });
      expect(d.buttons).toEqual([{ label: 'Try again', action: 'retry' }, { label: 'Download the app', action: 'download' }, { label: 'Close', action: 'none' }]);
    });
    it.each<[string, { execPath?: string; writable?: boolean }]>([
      ['translocated', { execPath: '/private/var/folders/x/AppTranslocation/ID/d/X.app/Contents/MacOS/X' }],
      ['not writable', { writable: false }],
      ['not found', { execPath: '/usr/local/bin/node' }],
    ])('%s: the download is offered at the check, and a click downloads nothing', async (_name, o) => {
      const h = published();
      const m = updater(h.hop, o);
      expect(await m.u.check()).toMatchObject({ state: 'available', latest: '0.2.0', next: 'download', error: expect.stringContaining('drag the new one to Applications') });
      const d = updateDialog(await m.u.checkNow());
      expect(d.buttons).toEqual([{ label: 'Download the app', action: 'download' }, { label: 'Later', action: 'none' }]);
      expect(d.detail).toContain('drag the new one to Applications');
      await m.u.update();
      expect(h.asked.every((a) => a === API)).toBe(true);
      expect(m.u.status().state).toBe('available');
    });
    it('a release without a usable digest goes the download way', async () => {
      const body = apiDoc('v0.2.0', { assets: [{ name: assetName('0.2.0'), size: ASSET.size, digest: null }] });
      const h = fakeHop({ [API]: { body } });
      const m = updater(h.hop);
      expect(await m.u.check()).toMatchObject({ state: 'available', next: 'download' });
      await m.u.update();
      expect(h.asked).toEqual([API]);
      expect(m.calls).toHaveLength(0);
    });
    it('a wrong file keeps Try again and installs nothing', async () => {
      const m = updater(published('v0.2.0', Buffer.from('something else')).hop);
      await m.u.check();
      await m.u.update();
      expect(m.u.status()).toMatchObject({ state: 'error', error: 'The download failed. Check your internet connection and try again.' });
      expect(m.u.status().next).toBeUndefined();
      expect(m.calls).toHaveLength(0);
      expect(m.requestQuit).not.toHaveBeenCalled();
    });
  });
});

describe('updateDialog', () => {
  it('offers Update or Later when the app can install it', () => {
    expect(updateDialog({ kind: 'available', current: '0.1.0', latest: '0.2.0' }).buttons.map((b) => b.action)).toEqual(['update', 'none']);
  });
  it('has no buttons of its own when there is nothing to do', () => {
    for (const r of [{ kind: 'upToDate', current: '0.1.0' }, { kind: 'dev' }, { kind: 'busy' }] as const) expect(updateDialog(r).buttons).toEqual([]);
  });
  it('names no technical thing', () => {
    const table = en as Record<string, string>;
    for (const [key, text] of Object.entries(table)) if (key.startsWith('appUpdate.')) expect(text, key).not.toMatch(/\bgh\b|GitHub|disk image|signature|bundle/i);
  });
});
