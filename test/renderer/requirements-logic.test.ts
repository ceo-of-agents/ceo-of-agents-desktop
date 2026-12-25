import { describe, expect, it } from 'vitest';
import en from '../../src/shared/strings/en.json';
import type { PrereqStatus, SignInState } from '../../src/shared/types';
import { gitFixCommand } from '../../src/renderer/git-fix';
import { CLAUDE_INSTALL_URL, CLAUDE_UPDATE_URL, GIT_WINDOWS_URL, requirementRows, requirementsLeft, requirementsMet, type RequirementInput } from '../../src/renderer/requirements-logic';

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
    // Sign-in and the add-on only wait for Claude Code: one fix clears them, so they are not counted.
    expect(requirementsLeft(rows).map((r) => r.id)).toEqual(['claude', 'git']);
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

  describe('Claude Code outside the supported range, with the add-on read before any org exists', () => {
    const old = { claude: { found: true, path: '/Users/me/.local/bin/claude', version: '2.1.248', supported: false, range: '>=2.1.326 <2.2.0' }, plugin: null };
    const unreachable = { ok: false, error: 'The ceo-of-agents plugin is not installed on this computer yet.' };

    it('too old: says update with the plain minimum, shows the command and the update guide', () => {
      const r = byId(input(old, { pluginReady: unreachable })).claude;
      expect(r.textKey).toBe('claude.unsupported');
      expect(r.textVars).toEqual({ version: '2.1.248', minimum: '2.1.326', check: 'Check again' });
      expect(r.update).toEqual({ command: 'claude update', native: true, method: 'native' });
      expect(r.canRun).toBe(true);
      expect(r.link).toEqual({ url: CLAUDE_UPDATE_URL, labelKey: 'req.claude.updateLink' });
      expect(table['claude.unsupported']).not.toMatch(/<|>=/);
    });
    it('too old: the add-on waits, with no failure or internet text, and one thing is left', () => {
      const rows = requirementRows(input(old, { pluginReady: unreachable }));
      const addon = rows.find((x) => x.id === 'plugin')!;
      expect(addon.mark).toBe('waiting');
      expect(addon.textKey).toBe('req.plugin.waitingUpdate');
      expect(addon.statusKey).toBe('req.plugin.waitsForClaude');
      expect(table[addon.textKey]).toMatch(/updated/);
      expect(`${table[addon.textKey]} ${table[addon.statusKey!]}`).not.toMatch(/internet|not installed/i);
      expect(requirementsLeft(rows).map((x) => x.id)).toEqual(['claude']);
      expect(requirementsMet(rows)).toBe(false);
    });
    it('Homebrew and npm installs get their own command and cannot be updated by the app', () => {
      const brew = byId(input({ claude: { ...old.claude, path: '/opt/homebrew/bin/claude' } })).claude;
      expect(brew.update).toEqual({ command: 'brew upgrade claude-code', native: false, method: 'brew', cask: 'claude-code' });
      expect(brew.canRun).toBe(false);
    });
    it('too new: the app is behind; no update command and no install link', () => {
      const r = byId(input({ ...old, claude: { ...old.claude, version: '2.3.0' } }, { pluginReady: unreachable })).claude;
      expect(r.textKey).toBe('claude.tooNew');
      expect(r.update).toBeUndefined();
      expect(r.link).toBeNull();
      expect(table['claude.tooNew']).toMatch(/Update this app/);
    });
    it('unreadable version: asks for an update too', () => {
      const r = byId(input({ claude: { ...old.claude, version: null } })).claude;
      // The update refuses a version it cannot read: the command only.
      expect(r.canRun).toBeFalsy();
      expect(r.textKey).toBe('claude.unreadable');
      expect(r.update?.command).toBe('claude update');
    });
  });
  it('Claude Code missing: install text, the add-on waits (not failed), one thing left', () => {
    const missing = { claude: { found: false, path: null, version: null, supported: false, range: '>=2.1.326 <2.2.0' }, signedIn: null, plugin: null };
    const rows = requirementRows(input(missing, { pluginReady: { ok: false, error: 'Claude Code is not installed yet.' } }));
    const addon = rows.find((x) => x.id === 'plugin')!;
    expect(rows.find((x) => x.id === 'claude')!.textKey).toBe('req.claude.missing');
    expect(addon.mark).toBe('waiting');
    expect(addon.textKey).toBe('prereq.plugin.waiting');
    expect(table[addon.textKey]).toBe('Checked once Claude Code is installed.');
    expect(requirementsLeft(rows).map((x) => x.id)).toEqual(['claude']);
    expect(requirementsMet(rows)).toBe(false);
  });
  it('sign-in row: unknown status names the missing step (install when missing, update when out of date)', () => {
    const missing = byId(input({ claude: { found: false, path: null, version: null, supported: false, range: '>=2.1.326 <2.2.0' }, signedIn: null })).signin;
    expect(table[missing.textKey]).toBe('Sign-in status is unknown until Claude Code is installed.');
    const old = byId(input({ claude: { found: true, path: '/c', version: '2.1.300', supported: false, range: '>=2.1.326 <2.2.0' }, signedIn: null })).signin;
    expect(table[old.textKey]).toBe('Sign-in status is unknown until Claude Code is updated.');
    const unreadable = byId(input({ claude: { found: true, path: '/c', version: null, supported: false, range: '>=2.1.326 <2.2.0' }, signedIn: null })).signin;
    expect(table[unreadable.textKey]).toBe('Sign-in status is unknown until Claude Code is updated.');
    const tooNew = byId(input({ claude: { found: true, path: '/c', version: '2.2.5', supported: false, range: '>=2.1.326 <2.2.0' }, signedIn: null })).signin;
    expect(table[tooNew.textKey]).toBe('Sign-in status is unknown until Claude Code is updated.');
  });
  describe('the add-on cannot be read (Claude Code fine)', () => {
    const causes: Array<[string, 'missing' | 'unreadable' | 'check' | 'installFailed' | undefined, string]> = [
      ['missing', 'missing', 'req.plugin.installFailed'],
      ['install failed', 'installFailed', 'req.plugin.installFailed'],
      ['unreadable', 'unreadable', 'req.plugin.unreadable'],
      ['check failed', 'check', 'req.plugin.check'],
      ['no code', undefined, 'req.plugin.unreadable'],
    ];
    for (const [name, code, key] of causes) {
      it(`${name}: own text, Try again, details, counts, no internet hint`, () => {
        const rows = requirementRows(input({ plugin: null }, { pluginReady: { ok: false, error: 'raw reason', ...(code ? { code } : {}) } }));
        const addon = rows.find((x) => x.id === 'plugin')!;
        expect(addon.mark).toBe('failed');
        expect(addon.textKey).toBe(key);
        expect(table[key]).toBeTruthy();
        expect(addon.retry).toBe(true);
        expect(addon.detail).toBe('raw reason');
        expect(addon.waitsOnClaude).toBeUndefined();
        expect(table[key]).not.toMatch(/fix it/i);
        expect(table[key]).not.toMatch(/internet|connection/i);
        expect(requirementsLeft(rows).map((x) => x.id)).toEqual(['plugin']);
      });
    }
    it('only a failed install offers Download the app', () => {
      const dl = (code: 'missing' | 'unreadable' | 'check' | 'installFailed' | 'offline') => byId(input({ plugin: null }, { pluginReady: { ok: false, error: 'x', code } })).plugin.download;
      expect([dl('missing'), dl('installFailed')]).toEqual([true, true]);
      expect([dl('unreadable'), dl('check'), dl('offline')]).toEqual([undefined, undefined, undefined]);
      expect(table['req.plugin.download']).toBe('Download the app');
    });
    it('no error text: no details', () => {
      const addon = byId(input({ plugin: null }, { pluginReady: { ok: false, error: null, code: 'missing' } })).plugin;
      expect(addon.detail).toBeNull();
      expect(addon.retry).toBe(true);
    });
    it('Claude Code not ready still waits, whatever the cause', () => {
      const noClaude = { claude: { found: false, path: null, version: null, supported: false, range: '' }, plugin: null };
      for (const code of ['missing', 'unreadable', 'check', 'claude'] as const) {
        const addon = byId(input(noClaude, { pluginReady: { ok: false, error: 'x', code } })).plugin;
        expect(addon.mark).toBe('waiting');
        expect(addon.waitsOnClaude).toBe(true);
        expect(addon.retry).toBeUndefined();
      }
    });
  });
  it('installing: a neutral checking row without error, retry or details', () => {
    const addon = byId(input({ plugin: null }, { pluginReady: { ok: false, error: null, installing: true } })).plugin;
    expect(addon).toMatchObject({ mark: 'checking', textKey: 'req.plugin.installing' });
    expect(addon.retry).toBeUndefined();
    expect(addon.detail).toBeUndefined();
    expect(table['req.plugin.installing']).toBe('Getting the add-on ready…');
  });
  it('offline: Try again, no details, no download, says the connection', () => {
    const addon = byId(input({ plugin: null }, { pluginReady: { ok: false, error: 'raw', code: 'offline' } })).plugin;
    expect(addon).toMatchObject({ mark: 'failed', textKey: 'req.plugin.offline', retry: true, detail: null });
    expect(addon.download).toBeUndefined();
    expect(table['req.plugin.offline']).toMatch(/internet/);
  });
  it('the generic "what to do" lines do not say Fix without a step', () => {
    for (const k of ['createOrg.prereqText', 'prereq.subtitle', 'req.plugin.installFailed', 'req.plugin.offline', 'req.plugin.installing', 'req.plugin.unreadable', 'req.plugin.check', 'req.plugin.purpose', 'req.plugin.ready']) expect(table[k], k).not.toMatch(/\bfix\b/i);
    expect(table['req.plugin.failed']).toBeUndefined();
  });
});

describe('git causes', () => {
  const git = (g: Partial<PrereqStatus['git']>): Partial<PrereqStatus> => ({ git: { found: false, version: null, devToolsMissing: false, ...g } });
  it('license row and fix command', () => {
    const g = git({ cause: 'license', detail: 'x' });
    expect(byId(input(g)).git.textKey).toBe('req.git.license');
    expect(gitFixCommand(g.git as PrereqStatus['git'])).toBe('sudo xcodebuild -license accept');
  });
  it('failed row carries the detail', () => {
    const row = byId(input(git({ cause: 'failed', detail: 'fatal: boom' }))).git;
    expect(row.textKey).toBe('req.git.failed');
    expect(row.textVars).toEqual({ detail: 'fatal: boom', check: 'Check again' });
    expect(table[row.textKey]).toContain('{detail}');
    expect(byId(input(git({ cause: 'failed', detail: null }))).git.textKey).toBe('req.git.failed.noDetail');
  });
  it('gitFixCommand', () => {
    expect(gitFixCommand({ found: false, version: null, devToolsMissing: true, cause: 'devTools' })).toBe('xcode-select --install');
    expect(gitFixCommand({ found: false, version: null, devToolsMissing: true })).toBe('xcode-select --install');
    expect(gitFixCommand({ found: false, version: null, devToolsMissing: false, cause: 'failed', detail: 'x' })).toBeNull();
    expect(gitFixCommand({ found: false, version: null, devToolsMissing: false, cause: 'missing' })).toBeNull();
    expect(gitFixCommand({ found: true, version: '2', devToolsMissing: false })).toBeNull();
  });
});
