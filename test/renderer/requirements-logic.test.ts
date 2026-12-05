import { describe, expect, it } from 'vitest';
import en from '../../src/shared/strings/en.json';
import type { PrereqStatus, SignInState } from '../../src/shared/types';
import { CLAUDE_INSTALL_URL, GIT_WINDOWS_URL, requirementRows, requirementsLeft, requirementsMet, type RequirementInput } from '../../src/renderer/requirements-logic';

const table = en as Record<string, string>;
const idle: SignInState = { running: false, url: null, error: null };
const plugin = { state: 'ok', installed: '1.0.0', latest: '1.0.0', updateAvailable: false, hqFrameworkVersion: null, orgUpdateAvailable: false, belowMinimum: false, minimum: '0.1.0', latestCheckFailed: false, dev: false, source: 'installed' } as unknown as NonNullable<PrereqStatus['plugin']>;
const good: PrereqStatus = { claude: { found: true, path: '/c', version: '2.1.330', supported: true, range: '>=2.1.326 <2.2.0' }, signedIn: true, git: { found: true, version: '2.45', devToolsMissing: false }, plugin, checkedAt: 'now' };
const input = (p: Partial<PrereqStatus>, o: Partial<RequirementInput> = {}): RequirementInput => ({ prereq: { ...good, ...p }, signIn: idle, pluginAction: null, rechecking: false, windows: false, ...o });
const byId = (i: RequirementInput) => Object.fromEntries(requirementRows(i).map((r) => [r.id, r]));

describe('requirement rows', () => {
  it('shows every requirement at once, in order, GitHub last and optional', () => {
    const rows = requirementRows(input({}));
    expect(rows.map((r) => r.id)).toEqual(['claude', 'signin', 'git', 'plugin', 'github']);
    expect(rows.filter((r) => r.optional).map((r) => r.id)).toEqual(['github']);
    expect(rows[4].mark).toBe('optional');
  });
  it('every row has a purpose line and a text in en.json', () => {
    const bad: Partial<PrereqStatus> = { claude: { found: false, path: null, version: null, supported: false, range: '' }, signedIn: null, git: { found: false, version: null, devToolsMissing: false, gitForWindowsMissing: true }, plugin: null };
    for (const i of [input({}), input(bad), input(bad, { windows: true })]) {
      for (const r of requirementRows(i)) {
        expect(table[r.purposeKey], r.purposeKey).toBeTruthy();
        expect(table[r.textKey], r.textKey).toBeTruthy();
        if (r.link) expect(table[r.link.labelKey], r.link.labelKey).toBeTruthy();
      }
    }
  });
  it('all requirements met: nothing left, GitHub does not count', () => {
    const rows = requirementRows(input({}));
    expect(requirementsMet(rows)).toBe(true);
    expect(requirementsLeft(rows)).toEqual([]);
  });
  it('reports all the failures together, not one at a time', () => {
    const rows = requirementRows(input({ claude: { ...good.claude, found: false, supported: false }, signedIn: null, git: { found: false, version: null, devToolsMissing: false }, plugin: null }));
    expect(requirementsMet(rows)).toBe(false);
    expect(requirementsLeft(rows).map((r) => r.id)).toEqual(['claude', 'signin', 'git', 'plugin']);
  });
  it('Claude Code missing: the Windows text and install guide; the npm shim case has its own text', () => {
    const missing = { claude: { found: false, path: null, version: null, supported: false, range: '' } };
    const win = byId(input(missing, { windows: true })).claude;
    expect(win.textKey).toBe('req.claude.missing.windows');
    expect(win.link?.url).toBe(CLAUDE_INSTALL_URL);
    expect(byId(input(missing)).claude.textKey).toBe('req.claude.missing');
    const shim = { claude: { ...missing.claude, shimOnly: true } };
    expect(byId(input(shim, { windows: true })).claude.textKey).toBe('req.claude.shim.windows');
    expect(byId(input(shim)).claude.textKey).toBe('req.claude.shim');
  });
  it('Git missing on Windows: a download link and "defaults are fine"; on a Mac without developer tools: that hint', () => {
    const none = { git: { found: false, version: null, devToolsMissing: false, gitForWindowsMissing: true } };
    const row = byId(input(none, { windows: true })).git;
    expect(row.link?.url).toBe(GIT_WINDOWS_URL);
    expect(table[row.textKey]).toMatch(/defaults are fine/);
    expect(byId(input({ git: { found: false, version: null, devToolsMissing: true } })).git.textKey).toBe('git.devToolsMissing');
  });
  it('no Windows text says Terminal or SSH', () => {
    const win = ['req.claude.missing.windows', 'req.claude.shim.windows', 'req.git.missing.windows', 'signin.pasteCodeHintWindows', 'prereq.signIn.openTerminalWindows', 'createOrg.terminalWindows'];
    for (const k of win) expect(table[k], k).not.toMatch(/terminal|ssh/i);
  });
  it('sign-in: not signed in is an action; a failed sign-in is a failure', () => {
    expect(byId(input({ signedIn: false })).signin.mark).toBe('action');
    expect(byId(input({ signedIn: false }, { signIn: { ...idle, error: 'timed out' } })).signin.mark).toBe('failed');
    expect(byId(input({ signedIn: false }, { signIn: { running: true, url: null, error: null } })).signin.mark).toBe('checking');
  });
  it('plugin of an open org: missing is an action; a failed install is a failure', () => {
    const missing = { plugin: { ...plugin, state: 'missing' as const } };
    expect(byId(input(missing)).plugin.mark).toBe('action');
    expect(byId(input(missing, { pluginAction: { running: false, action: 'install', error: 'x' } })).plugin.mark).toBe('failed');
  });
  it('plugin before any org exists: judged by the catalog read', () => {
    expect(byId(input({ plugin: null }, { pluginReady: { ok: true, error: null } })).plugin.mark).toBe('done');
    expect(byId(input({ plugin: null }, { pluginReady: { ok: false, error: 'x' } })).plugin.mark).toBe('failed');
    expect(byId(input({ plugin: null }, { pluginReady: null })).plugin.mark).toBe('checking');
    const noClaude = { claude: { found: false, path: null, version: null, supported: false, range: '' }, plugin: null };
    expect(byId(input(noClaude, { pluginReady: { ok: false, error: 'x' } })).plugin.mark).toBe('waiting');
  });
  it('a recheck shows Checking on rows that are not done', () => {
    expect(byId(input({ signedIn: false }, { rechecking: true })).signin.mark).toBe('checking');
    expect(byId(input({}, { rechecking: true })).claude.mark).toBe('done');
  });
});
