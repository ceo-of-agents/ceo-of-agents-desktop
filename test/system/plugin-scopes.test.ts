import { describe, expect, it } from 'vitest';
import { describeFailure, entriesForFolder, isSshFailure, loadedEntry, parsePluginList, staleScopes, stderrTail } from '../../src/main/system/plugin-scopes';

const ID = 'ceo-of-agents@ceo-of-agents';
const row = (scope: string, version: string, projectPath?: string, over: Record<string, unknown> = {}) => ({ id: ID, version, scope, enabled: true, ...(projectPath ? { projectPath } : {}), ...over });
const HQ = '/work/hq';

describe('parsePluginList', () => {
  it('keeps enabled installs of the plugin only', () => {
    const list = [row('user', '0.20.0'), row('project', '0.23.0', HQ), { id: 'other@x', version: '1.0.0', scope: 'user', enabled: true }, row('local', '0.1.0', HQ, { enabled: false }), null, 'x'];
    expect(parsePluginList(list, ID)).toEqual([
      { scope: 'user', version: '0.20.0', projectPath: null },
      { scope: 'project', version: '0.23.0', projectPath: HQ },
    ]);
  });
  it('garbage gives nothing', () => {
    expect(parsePluginList({}, ID)).toEqual([]);
    expect(parsePluginList(null, ID)).toEqual([]);
  });
});

describe('loaded version and stale scopes', () => {
  const entries = parsePluginList([row('user', '0.20.0'), row('project', '0.23.0', HQ), row('project', '0.5.0', '/work/other'), row('local', '0.22.0', '/work/other')], ID);
  it('only installs for this folder count', () => {
    expect(entriesForFolder(entries, HQ).map((e) => e.scope)).toEqual(['user', 'project']);
  });
  it('project beats user whatever the list order', () => {
    expect(loadedEntry(entries, HQ)?.version).toBe('0.23.0');
    expect(loadedEntry([...entries].reverse(), HQ)?.version).toBe('0.23.0');
  });
  it('local beats project, managed beats both', () => {
    const more = parsePluginList([row('project', '0.2.0', HQ), row('local', '0.3.0', HQ), row('user', '0.1.0')], ID);
    expect(loadedEntry(more, HQ)?.scope).toBe('local');
    expect(loadedEntry([...more, { scope: 'managed', version: '0.9.0', projectPath: null }], HQ)?.scope).toBe('managed');
  });
  it('user only: the user scope loads; another folder only: nothing loads', () => {
    expect(loadedEntry(parsePluginList([row('user', '0.20.0')], ID), HQ)?.version).toBe('0.20.0');
    expect(loadedEntry(parsePluginList([row('project', '0.2.0', '/work/other')], ID), HQ)).toBeNull();
  });
  it('the stale scope is the user one', () => {
    expect(staleScopes(entries, HQ, '0.23.0')).toEqual(['user']);
  });
  it('a newer latest makes every scope of the folder stale', () => {
    expect(staleScopes(entries, HQ, '0.24.0')).toEqual(['user', 'project']);
  });
  it('without a latest, the highest installed version is the target', () => {
    expect(staleScopes(entries, HQ, null)).toEqual(['user']);
    expect(staleScopes([], HQ, null)).toEqual([]);
  });
  it('managed is never updated, null versions are skipped, all current gives nothing', () => {
    const m = [{ scope: 'managed', version: '0.1.0', projectPath: null }, { scope: 'user', version: null, projectPath: null }];
    expect(staleScopes(m, HQ, '0.23.0')).toEqual([]);
    expect(staleScopes(parsePluginList([row('user', '0.23.0'), row('project', '0.23.0', HQ)], ID), HQ, '0.23.0')).toEqual([]);
  });
});

describe('failure mapping', () => {
  it.each([
    'git@github.com: Permission denied (publickey).',
    'Host key verification failed.',
    'fatal: Could not read from remote repository.',
    'ssh: connect to host github.com port 22: Operation timed out',
  ])('classifies %s as SSH', (stderr) => {
    expect(isSshFailure(stderr)).toBe(true);
    const v = describeFailure({ step: 'marketplace', command: 'claude plugin marketplace update x', stderr });
    expect(v.error).toMatch(/setting on this computer/);
    expect(v.error).not.toMatch(/SSH|insteadOf|claude plugin/);
    // The command is there only with the details.
    expect(v.detail).toContain('claude plugin marketplace update x');
    expect(v.detail).toContain(stderr);
  });
  it('does not call a plain failure SSH', () => {
    expect(isSshFailure('Error: plugin not found in marketplace')).toBe(false);
    const v = describeFailure({ step: 'marketplace', command: 'claude plugin marketplace update x', stderr: 'Error: boom' }, 'darwin');
    expect(v.error).toBe('Refreshing the add-on source failed. To do it yourself, run `claude plugin marketplace update x` in Terminal.');
    expect(describeFailure({ step: 'marketplace', command: 'c', stderr: 'Error: boom' }, 'win32').error).toBe('Refreshing the add-on source failed. To do it yourself, run `c` in a command window.');
  });
  it('update step names the scope and the folder for project and local', () => {
    const user = describeFailure({ step: 'update', scope: 'user', command: 'c1', stderr: 'x' }, 'darwin');
    expect(user.error).toBe('Updating the add-on in the user scope failed. To do it yourself, run `c1` in Terminal.');
    expect(describeFailure({ step: 'update', scope: 'project', command: 'c2', stderr: 'x' }, 'darwin').error).toContain('in the org folder');
  });
  it('an SSH failure whose text also looks like a confirm prompt is classified as SSH', () => {
    const stderr = "Cloning into '/x'...\ngit@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\nPlease make sure you have the correct access rights. Confirm and accept the host key, or pass -y";
    const v = describeFailure({ step: 'marketplace', command: 'claude plugin marketplace update x', stderr, confirm: true });
    expect(v.error).toMatch(/setting on this computer/);
    expect(v.error).not.toMatch(/approve/);
  });
  it('list step, and confirmation', () => {
    expect(describeFailure({ step: 'list', command: 'c', stderr: '' }).error).toContain('installed plugins');
    const confirm = describeFailure({ step: 'update', scope: 'user', command: 'claude plugin update p', stderr: 'pass -y', confirm: true });
    expect(confirm.error).toMatch(/approve/);
    expect(confirm.error).not.toMatch(/Terminal|claude plugin/);
    expect(confirm.detail).toContain('claude plugin update p');
  });
  it('keeps a short tail of long stderr', () => {
    const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    expect(stderrTail(long).split('\n')).toHaveLength(6);
    expect(stderrTail(long).endsWith('line 29')).toBe(true);
    expect(stderrTail('x'.repeat(5000)).length).toBeLessThanOrEqual(801);
    expect(stderrTail('  \n ')).toBe('');
  });
});
