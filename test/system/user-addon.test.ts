import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanupUserScopeAddon, fileUserAddonRecord, hasUserScopeCopy, USER_ADDON_RECORD_FILE } from '../../src/main/system/user-addon';
import { fail, mockRunner, ok } from './helpers';

const ID = 'ceo-of-agents@ceo-of-agents';
let root: string;
let hq: string;
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-user-addon-')));
  hq = path.join(root, 'org');
  fs.mkdirSync(hq);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const user = { id: ID, version: '0.30.0', scope: 'user', enabled: true };
const project = () => ({ id: ID, version: '0.30.0', scope: 'project', enabled: true, projectPath: hq });

/** A list that answers with `entries`, and an uninstall that answers with `uninstall()`. */
const runnerFor = (entries: () => unknown[], uninstall: () => ReturnType<typeof ok> = () => ok()) =>
  mockRunner((line) => (line.includes('plugin list') ? ok(JSON.stringify(entries())) : line.includes('plugin uninstall') ? uninstall() : undefined));
const uninstalls = (calls: Array<{ args: string[] }>) => calls.filter((c) => c.args[1] === 'uninstall').map((c) => c.args.join(' '));

describe('fileUserAddonRecord', () => {
  it('keeps the record in a file of the data folder, and clears it', () => {
    const rec = fileUserAddonRecord(path.join(root, 'data'), () => new Date('2026-01-02T03:04:05Z'));
    expect(rec.has()).toBe(false);
    rec.set();
    expect(rec.has()).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'data', USER_ADDON_RECORD_FILE), 'utf8'))).toEqual({ installedAt: '2026-01-02T03:04:05.000Z' });
    rec.clear();
    expect(rec.has()).toBe(false);
    rec.clear(); // clearing nothing is fine
  });
});

describe('hasUserScopeCopy', () => {
  it('true, false, and null when the list cannot be read', async () => {
    expect(await hasUserScopeCopy('c', hq, runnerFor(() => [user]).runner)).toBe(true);
    expect(await hasUserScopeCopy('c', hq, runnerFor(() => [project()]).runner)).toBe(false);
    expect(await hasUserScopeCopy('c', hq, mockRunner(() => fail('boom')).runner)).toBeNull();
  });
});

describe('cleanupUserScopeAddon', () => {
  it('removes the user-scope copy once the org has the project copy, and clears the record', async () => {
    const rec = fileUserAddonRecord(root);
    rec.set();
    const { runner, calls } = runnerFor(() => [user, project()]);
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner })).toBe('removed');
    expect(uninstalls(calls)).toEqual([`plugin uninstall ${ID} --scope user`]);
    expect(rec.has()).toBe(false);
  });

  it('waits while the org has no project copy: nothing is uninstalled, the record stays', async () => {
    const rec = fileUserAddonRecord(root);
    rec.set();
    const other = { ...project(), projectPath: path.join(root, 'elsewhere') };
    const { runner, calls } = runnerFor(() => [user, other]);
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner })).toBe('waiting');
    expect(uninstalls(calls)).toEqual([]);
    expect(rec.has()).toBe(true);
  });

  it('without a record (a copy the user already had) runs nothing at all', async () => {
    const rec = fileUserAddonRecord(root);
    const { runner, calls } = runnerFor(() => [user, project()]);
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner })).toBe('no-record');
    expect(calls).toEqual([]);
    expect(rec.has()).toBe(false);
  });

  it('a failed cleanup keeps the record and logs; a later run retries and succeeds', async () => {
    const rec = fileUserAddonRecord(root);
    rec.set();
    const lines: string[] = [];
    let healthy = false;
    const { runner, calls } = runnerFor(
      () => [user, project()],
      () => (healthy ? ok() : fail('permission denied')),
    );
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner, log: (l) => lines.push(l) })).toBe('failed');
    expect(rec.has()).toBe(true);
    expect(lines.join('\n')).toContain('permission denied');
    healthy = true; // the next app start
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner, log: (l) => lines.push(l) })).toBe('removed');
    expect(rec.has()).toBe(false);
    expect(uninstalls(calls)).toHaveLength(2);
  });

  it('never throws: an unreadable list or a throwing runner is a failure that keeps the record', async () => {
    const rec = fileUserAddonRecord(root);
    rec.set();
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner: mockRunner(() => fail('no')).runner })).toBe('failed');
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner: () => Promise.reject(new Error('spawn')) })).toBe('failed');
    expect(rec.has()).toBe(true);
  });

  it('clears the record when the user-scope copy is already gone', async () => {
    const rec = fileUserAddonRecord(root);
    rec.set();
    const { runner, calls } = runnerFor(() => [project()]);
    expect(await cleanupUserScopeAddon('claude', hq, { record: rec, runner })).toBe('removed');
    expect(uninstalls(calls)).toEqual([]);
    expect(rec.has()).toBe(false);
  });
});
