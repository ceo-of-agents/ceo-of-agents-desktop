import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUNDLED_PLUGIN_ENV, bundledPlugin, findBundledPlugin, findPluginDirOrBundled, initBundledPlugin, pluginCandidates } from '../../src/main/system/bundled-plugin';
import { mockRunner, ok } from './helpers';

let root: string;
const writePlugin = (dir: string, version: string | null) => {
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify(version === null ? { name: 'x' } : { name: 'x', version }));
};

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-bundled-')));
  initBundledPlugin(null);
});
afterEach(() => {
  delete process.env[BUNDLED_PLUGIN_ENV];
  initBundledPlugin(null);
  fs.rmSync(root, { recursive: true, force: true });
});

describe('findBundledPlugin', () => {
  it('uses the environment override', () => {
    writePlugin(path.join(root, 'p'), '0.28.0');
    expect(findBundledPlugin({ env: { [BUNDLED_PLUGIN_ENV]: path.join(root, 'p') }, app: null })).toEqual({ dir: path.join(root, 'p'), version: '0.28.0' });
  });
  it('finds the plugin in a macOS app bundle, whether or not Electron reports it packaged', () => {
    // Forward-slash paths: the bundle detection of a macOS build only sees those (fs accepts them on Windows too).
    const posixRoot = root.replaceAll('\\', '/');
    const resources = path.posix.join(posixRoot, 'CEO of Agents.app', 'Contents', 'Resources');
    const dir = path.join(resources, 'plugin', 'ceo-of-agents');
    writePlugin(dir, '0.28.0');
    const app = { execPath: path.posix.join(posixRoot, 'CEO of Agents.app', 'Contents', 'MacOS', 'CEO of Agents'), appPath: path.posix.join(resources, 'app'), resourcesPath: resources };
    expect(findBundledPlugin({ env: {}, app: { ...app, isPackaged: false } })).toEqual({ dir, version: '0.28.0' });
    expect(findBundledPlugin({ env: {}, app: { ...app, isPackaged: true } })).toEqual({ dir, version: '0.28.0' });
  });
  it('finds the plugin in a Windows install (the renamed exe makes Electron report packaged)', () => {
    const resources = path.join(root, 'CEO of Agents', 'resources');
    const dir = path.join(resources, 'plugin', 'ceo-of-agents');
    writePlugin(dir, '0.28.0');
    const app = { execPath: path.join(root, 'CEO of Agents', 'CEO of Agents.exe'), appPath: path.join(resources, 'app'), resourcesPath: resources, isPackaged: true };
    expect(findBundledPlugin({ env: {}, app })).toEqual({ dir, version: '0.28.0' });
  });
  it('finds nothing in a Windows development run (electron.exe, not packaged)', () => {
    const resources = path.join(root, 'CEO of Agents', 'resources');
    writePlugin(path.join(resources, 'plugin', 'ceo-of-agents'), '0.28.0');
    const app = { execPath: path.join(root, 'CEO of Agents', 'electron.exe'), appPath: path.join(resources, 'app'), resourcesPath: resources, isPackaged: false };
    expect(findBundledPlugin({ env: {}, app })).toBeNull();
  });
  it('finds nothing in an unpackaged run, or without a manifest version', () => {
    const resources = path.join(root, 'res');
    writePlugin(path.join(resources, 'plugin', 'ceo-of-agents'), '0.28.0');
    expect(findBundledPlugin({ env: {}, app: { execPath: '/x/electron', appPath: '/x/app', resourcesPath: resources, isPackaged: false } })).toBeNull();
    expect(findBundledPlugin({ env: {}, app: null })).toBeNull();
    writePlugin(path.join(root, 'nov'), null);
    expect(findBundledPlugin({ env: { [BUNDLED_PLUGIN_ENV]: path.join(root, 'nov') }, app: null })).toBeNull();
    expect(findBundledPlugin({ env: { [BUNDLED_PLUGIN_ENV]: path.join(root, 'missing') }, app: null })).toBeNull();
    // packaged (isPackaged true) but the build holds no plugin
    expect(findBundledPlugin({ env: {}, app: { execPath: '/x/app', appPath: '/x/app', resourcesPath: path.join(root, 'empty'), isPackaged: true } })).toBeNull();
  });
});

describe('bundledPlugin and findPluginDirOrBundled', () => {
  it('looks up once per run', () => {
    writePlugin(path.join(root, 'p'), '0.28.0');
    process.env[BUNDLED_PLUGIN_ENV] = path.join(root, 'p');
    expect(bundledPlugin()?.version).toBe('0.28.0');
    writePlugin(path.join(root, 'p'), '0.29.0');
    expect(bundledPlugin()?.version).toBe('0.28.0');
  });
  it('uses the bundled copy when none is installed or the installed one is older', async () => {
    writePlugin(path.join(root, 'bundled'), '0.28.0');
    process.env[BUNDLED_PLUGIN_ENV] = path.join(root, 'bundled');
    const none = mockRunner(() => ok('[]'));
    expect(await findPluginDirOrBundled('/c', none.runner)).toEqual({ dir: path.join(root, 'bundled'), version: '0.28.0' });
    const installed = path.join(root, 'installed');
    writePlugin(installed, '0.20.0');
    const old = mockRunner(() => ok(JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version: '0.20.0', installPath: installed }])));
    expect(await findPluginDirOrBundled('/c', old.runner)).toEqual({ dir: path.join(root, 'bundled'), version: '0.28.0' });
    writePlugin(installed, '0.28.0');
    const equal = mockRunner(() => ok(JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version: '0.28.0', installPath: installed }])));
    expect(await findPluginDirOrBundled('/c', equal.runner)).toEqual({ dir: installed, version: '0.28.0' });
  });
});

describe('pluginCandidates', () => {
  const at = (dir: string, version: string) => ({ dir, version });
  it('an older installed copy loses to a newer bundled one, which comes first', () => {
    expect(pluginCandidates(at('/i', '0.20.0'), at('/b', '0.28.0'))).toEqual([at('/b', '0.28.0'), at('/i', '0.20.0')]);
    expect(pluginCandidates(at('/i', ''), at('/b', '0.1.0'))[0].dir).toBe('/b');
  });
  it('an equal or newer installed copy comes first', () => {
    expect(pluginCandidates(at('/i', '0.28.0'), at('/b', '0.28.0')).map((c) => c.dir)).toEqual(['/i', '/b']);
    expect(pluginCandidates(at('/i', '0.30.0'), at('/b', '0.28.0')).map((c) => c.dir)).toEqual(['/i', '/b']);
  });
  it('lists a folder once', () => {
    expect(pluginCandidates(at('/x', '0.1.0'), at('/x', '0.2.0'))).toHaveLength(1);
  });
  it('the development folder stays first', () => {
    expect(pluginCandidates(at('/dev', '0.1.0'), at('/b', '0.28.0'), true).map((c) => c.dir)).toEqual(['/dev', '/b']);
  });
  it('null cases', () => {
    expect(pluginCandidates(null, null)).toEqual([]);
    expect(pluginCandidates(at('/i', '1.0.0'), null)).toEqual([at('/i', '1.0.0')]);
    expect(pluginCandidates(null, at('/b', '1.0.0'))).toEqual([at('/b', '1.0.0')]);
  });
});
