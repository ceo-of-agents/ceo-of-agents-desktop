import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readUpdatePolicy, type PolicyDeps } from '../../src/main/system/claude-update-policy';
import { fail, mockRunner, ok } from './helpers';

let root: string;
let managedDir: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-policy-'));
  managedDir = path.join(root, 'managed');
  fs.mkdirSync(path.join(managedDir, 'managed-settings.d'), { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const user = (value: unknown) => write(path.join(root, '.claude', 'settings.json'), value);
const managed = (value: unknown, name?: string) => write(path.join(managedDir, name ? path.join('managed-settings.d', name) : 'managed-settings.json'), value);
const read = (extra: PolicyDeps = {}) => readUpdatePolicy({ platform: 'linux', env: {}, home: root, managedDir, ...extra });
const none = { disabled: false, channel: 'latest', minimumVersion: null, maximumVersion: null };

describe('readUpdatePolicy', () => {
  it('nothing to read sets no limit', async () => {
    expect(await read({ managedDir: path.join(root, 'absent') })).toEqual(none);
  });

  it('unreadable files set no limit', async () => {
    user('{ not json');
    managed('[1]');
    expect(await read()).toEqual(none);
  });

  it.each(['1', 'true', 'YES', 'On', true, 1])('DISABLE_UPDATES %s disables, from any source', async (v) => {
    user({ env: { DISABLE_UPDATES: v } });
    expect((await read()).disabled).toBe(true);
    user({});
    managed({ env: { DISABLE_UPDATES: v } });
    expect((await read()).disabled).toBe(true);
  });

  it('DISABLE_UPDATES of the app environment disables; other values and DISABLE_AUTOUPDATER do not', async () => {
    expect((await read({ env: { DISABLE_UPDATES: '1' } })).disabled).toBe(true);
    user({ env: { DISABLE_UPDATES: '0', DISABLE_AUTOUPDATER: '1' } });
    expect((await read({ env: { DISABLE_AUTOUPDATER: '1' } })).disabled).toBe(false);
  });

  it('follows CLAUDE_CONFIG_DIR', async () => {
    write(path.join(root, 'cfg', 'settings.json'), { autoUpdatesChannel: 'stable' });
    expect((await read({ env: { CLAUDE_CONFIG_DIR: path.join(root, 'cfg') } })).channel).toBe('stable');
  });

  it('the managed channel wins over the user one; a later drop-in wins; an invalid or hidden one is ignored', async () => {
    user({ autoUpdatesChannel: 'stable' });
    expect((await read()).channel).toBe('stable');
    managed({ autoUpdatesChannel: 'stable' });
    managed({ autoUpdatesChannel: 'latest' }, '20-b.json');
    managed({ autoUpdatesChannel: 'stable' }, '10-a.json');
    managed({ autoUpdatesChannel: 'nightly' }, '30-c.json');
    managed({ autoUpdatesChannel: 'stable' }, '.hidden.json');
    expect((await read()).channel).toBe('latest');
  });

  it('keeps the highest minimum and the lowest managed ceiling; a ceiling in the user file and invalid values are ignored', async () => {
    user({ minimumVersion: '2.1.100', requiredMaximumVersion: '2.1.1' });
    managed({ minimumVersion: '2.1.99', requiredMaximumVersion: '2.1.400' });
    managed({ requiredMaximumVersion: '2.1.350', minimumVersion: 'soon' }, 'a.json');
    managed({ requiredMaximumVersion: '2.1' }, 'b.json');
    expect(await read()).toEqual({ ...none, minimumVersion: '2.1.100', maximumVersion: '2.1.350' });
  });

  it('macOS: reads a managed preference plist through plutil, only when it exists', async () => {
    const plist = path.join(root, 'com.anthropic.claudecode.plist');
    write(plist, 'binary');
    const { runner, calls } = mockRunner(() => ok(JSON.stringify({ requiredMaximumVersion: '2.1.340', autoUpdatesChannel: 'stable' })));
    const r = await read({ platform: 'darwin', plists: [path.join(root, 'absent.plist'), plist], runner });
    expect(r).toMatchObject({ channel: 'stable', maximumVersion: '2.1.340' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ cmd: 'plutil', args: ['-convert', 'json', '-o', '-', plist] });
    expect(await read({ platform: 'darwin', plists: [plist], runner: mockRunner(() => fail('bad')).runner })).toEqual(none);
  });

  it('Windows: reads the policy value of the registry', async () => {
    const out = '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\ClaudeCode\r\n    Settings    REG_SZ    {"env":{"DISABLE_UPDATES":"1"}}\r\n\r\n';
    const { runner, calls } = mockRunner(() => ok(out));
    expect((await read({ platform: 'win32', runner })).disabled).toBe(true);
    expect(calls[0]).toMatchObject({ cmd: 'reg', args: ['query', 'HKLM\\SOFTWARE\\Policies\\ClaudeCode', '/v', 'Settings'] });
    expect(await read({ platform: 'win32', runner: mockRunner(() => fail('not found')).runner })).toEqual(none);
  });
});
