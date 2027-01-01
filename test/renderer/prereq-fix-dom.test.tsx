// @vitest-environment jsdom
// Every problem with Claude Code or Git has a button as its main path, on the Get ready screen and on the banner of an open
// org: nothing there tells anyone to use a terminal or to read a guide.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prereqHelpUrl } from '../../src/main/system/prereq-fix';
import { App } from '../../src/renderer/App';
import { CreateOrgView } from '../../src/renderer/CreateOrgView';
import { PrereqBanner } from '../../src/renderer/PrereqBanner';
import { Prereqs } from '../../src/renderer/Prereqs';
import { requirementRows } from '../../src/renderer/requirements-logic';
import { t } from '../../src/shared/strings';
import en from '../../src/shared/strings/en.json';
import type { PrereqFixState, PrereqFixStates, PrereqStatus, SignInState } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MB = 1024 * 1024;
const range = '>=2.1.326 <2.2.0';
const signIn: SignInState = { running: false, error: null };
const plugin = { state: 'ok', installed: '1.0.0', latest: '1.0.0', updateAvailable: false, hqFrameworkVersion: null, orgUpdateAvailable: false, belowMinimum: false, minimum: '0.1.0', latestCheckFailed: false, dev: false, source: 'installed' } as unknown as NonNullable<PrereqStatus['plugin']>;
const good: PrereqStatus = { claude: { found: true, path: '/Users/me/.local/bin/claude', version: '2.1.330', supported: true, range }, signedIn: true, git: { found: true, version: '2.45', devToolsMissing: false }, plugin, checkedAt: 'now' };
const noClaude: PrereqStatus['claude'] = { found: false, path: null, version: null, supported: false, range };
const old: PrereqStatus['claude'] = { ...good.claude, version: '2.1.248', supported: false };
const noGit: PrereqStatus['git'] = { found: false, version: null, devToolsMissing: false, cause: 'missing' };
const emptyMac: PrereqStatus = { ...good, claude: noClaude, signedIn: null, git: { found: false, version: null, devToolsMissing: true, cause: 'devTools' }, plugin: null };
const emptyWindows: PrereqStatus = { ...good, claude: noClaude, signedIn: null, git: { found: false, version: null, devToolsMissing: false, gitForWindowsMissing: true }, plugin: null };

const broken: Record<string, PrereqStatus> = {
  'empty Mac': emptyMac,
  'empty Windows PC': emptyWindows,
  'old npm script': { ...good, claude: { ...noClaude, shimOnly: true }, signedIn: null },
  'too old, native': { ...good, claude: old, signedIn: null },
  'too old, Homebrew': { ...good, claude: { ...old, path: '/opt/homebrew/bin/claude' }, signedIn: null },
  'too old, npm': { ...good, claude: { ...old, path: '/Users/me/.npm-global/bin/claude' }, signedIn: null },
  'too old, WinGet': { ...good, claude: { ...old, path: 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\claude.exe' }, signedIn: null },
  'version unreadable': { ...good, claude: { ...old, version: null }, signedIn: null },
  'too new': { ...good, claude: { ...old, version: '2.3.0' }, signedIn: null },
  'not signed in': { ...good, signedIn: false },
  'developer tools missing': { ...good, git: emptyMac.git },
  'Xcode licence': { ...good, git: { ...noGit, cause: 'license', detail: 'You have not agreed to the Xcode license' } },
  'Git failed': { ...good, git: { ...noGit, cause: 'failed', detail: 'fatal: boom' } },
  'Git missing': { ...good, git: noGit },
  'add-on missing': { ...good, plugin: { ...plugin, state: 'missing' } },
};

const idle: PrereqFixState = { phase: 'idle', canCancel: false };
const fixes = (patch: Partial<PrereqFixStates> = {}): PrereqFixStates => ({ claude: idle, git: idle, ...patch });
const FORBIDDEN = /terminal|command window|xcode-select|sudo|package manager|guide/i;

const calls = { startPrereqFix: vi.fn(), cancelPrereqFix: vi.fn(), openPrereqHelp: vi.fn(), openExternal: vi.fn(), updateClaude: vi.fn(), installPlugin: vi.fn() };
let known: Record<string, unknown>;
let host: HTMLDivElement;
let root: Root;

const system = (windows: boolean) => vi.stubGlobal('navigator', { platform: windows ? 'Win32' : 'MacIntel', userAgent: '', language: 'en', languages: ['en'] });

beforeEach(() => {
  for (const f of Object.values(calls)) f.mockReset().mockResolvedValue(undefined);
  calls.updateClaude.mockResolvedValue({ ok: true });
  known = { ...calls };
  (window as unknown as { coa: unknown }).coa = new Proxy({} as Record<string, unknown>, { get: (_, k: string) => known[k] ?? (k === 'onEvent' ? () => () => undefined : async () => null) });
  system(false);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const render = async (el: ReactElement) => {
  await act(async () => root.render(el));
};
const screen = (prereq: PrereqStatus, states = fixes()) => <Prereqs orgId="A" prereq={prereq} signIn={signIn} pluginAction={null} fixes={states} onRecheck={() => undefined} />;
const banner = (prereq: PrereqStatus, states = fixes()) => <PrereqBanner orgId="A" prereq={prereq} signIn={signIn} pluginAction={null} fixes={states} onRecheck={() => undefined} />;
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const click = async (label: string) => {
  expect(button(label), label).toBeTruthy();
  await act(async () => button(label)!.click());
};
const row = (id: 'claude' | 'git') => [...host.querySelectorAll('.ds-ready__row')][id === 'claude' ? 0 : 2] as HTMLElement;
const primaries = () => [...host.querySelectorAll('button.ds-button--primary')];
/** The visible words, without what is folded behind "Show details". */
const words = () => {
  const copy = host.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('details').forEach((d) => d.remove());
  // The one place that names a terminal: the help for a sign-in page that shows a code.
  copy.querySelectorAll('.signin-help').forEach((d) => d.remove());
  return copy.textContent ?? '';
};

describe('every broken state has a button, and no text sends anyone to a terminal or a guide', () => {
  it.each(Object.entries(broken))('%s', async (name, prereq) => {
    const windows = name.includes('Windows') || name.includes('WinGet');
    system(windows);
    const rows = requirementRows({ prereq, signIn, pluginAction: null, rechecking: false, windows });
    await render(screen(prereq));
    const drawn = [...host.querySelectorAll('.ds-ready__row')];
    rows.forEach((r, i) => {
      if (!r.optional && r.mark !== 'done' && !r.waitsOnClaude) expect(drawn[i].querySelector('.ds-ready__actions button'), `${name}: ${r.id}`).toBeTruthy();
    });
    expect(primaries()).toHaveLength(1);
    expect(words()).not.toMatch(FORBIDDEN);
    await render(banner(prereq));
    expect(host.textContent).not.toMatch(FORBIDDEN);
    const failing = rows.filter((r) => (r.id === 'claude' || r.id === 'git') && r.mark !== 'done');
    for (const r of failing) expect(button(r.fixKey ? t(r.fixKey) : r.canRun ? t('req.claude.updateForMe') : t('req.plugin.download')), `${name}: banner ${r.id}`).toBeTruthy();
  });

  it('the command of an update is only behind "Show details"', async () => {
    await render(screen(broken['too old, Homebrew']));
    expect(words()).not.toContain('brew upgrade');
    expect(row('claude').querySelector('details')?.textContent).toContain('brew upgrade claude-code');
  });
});

describe('installing from the screen and the banner', () => {
  it.each([['screen', screen], ['banner', banner]] as const)('%s: the click starts the right install', async (_, place) => {
    await render(place({ ...good, claude: noClaude, git: noGit }));
    await click(t('req.claude.install'));
    expect(calls.startPrereqFix).toHaveBeenLastCalledWith('claude');
    await click(t('req.git.install'));
    expect(calls.startPrereqFix).toHaveBeenLastCalledWith('git');
  });

  it.each([['screen', screen], ['banner', banner]] as const)('%s: a download says how much, and Cancel cancels', async (_, place) => {
    const states = fixes({ claude: { phase: 'downloading', received: 120 * MB, total: 324 * MB, canCancel: true } });
    await render(place({ ...good, claude: noClaude }, states));
    expect(host.textContent).toContain('Downloading Claude Code: 120 of 324 MB');
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(String(120 * MB));
    // Announced once per phase, not at every byte.
    expect([...host.querySelectorAll('[role="status"]')].map((e) => e.textContent)).toContain('Downloading Claude Code');
    expect(host.querySelector('button[aria-busy="true"]')).toBeTruthy();
    await click(t('prereq.cancel'));
    expect(calls.cancelPrereqFix).toHaveBeenCalledWith('claude');
  });

  it('Git waiting for Apple: says what to do in the window, and "Stop waiting"', async () => {
    await render(screen({ ...good, git: noGit }, fixes({ git: { phase: 'waiting', canCancel: true } })));
    expect(row('git').textContent).toContain(t('prereqFix.git.waitingMac'));
    expect(row('git').textContent).toContain(t('prereq.status.waitingForYou'));
    await click(t('prereqFix.stopWaiting'));
    expect(calls.cancelPrereqFix).toHaveBeenCalledWith('git');
  });

  it('Git waiting on Windows: the permission sentence and "Stop waiting"', async () => {
    system(true);
    await render(screen({ ...good, git: noGit }, fixes({ git: { phase: 'waiting', canCancel: true } })));
    expect(row('git').textContent).toContain(t('prereqFix.git.waitingWindows'));
    await click(t('prereqFix.stopWaiting'));
    expect(calls.cancelPrereqFix).toHaveBeenCalledWith('git');
  });

  it.each([['screen', screen], ['banner', banner]] as const)('%s: while Claude Code installs, the honest sentence and "Stop waiting"', async (_, place) => {
    await render(place({ ...good, claude: noClaude }, fixes({ claude: { phase: 'installing', canCancel: true } })));
    expect(host.textContent).toContain(t('prereqFix.claude.installing'));
    expect(button(t('prereq.cancel'))).toBeUndefined();
    await click(t('prereqFix.stopWaiting'));
    expect(calls.cancelPrereqFix).toHaveBeenCalledWith('claude');
  });

  const failed = (next?: PrereqFixState['next']): PrereqFixState => ({ phase: 'failed', canCancel: false, error: 'It did not work.', detail: 'exit 1', ...(next ? { next } : {}) });
  for (const [name, place] of [['screen', screen], ['banner', banner]] as const) {
    it(`${name}: each next step has its button`, async () => {
      const broke = { ...good, claude: noClaude, git: noGit };
      await render(place(broke, fixes({ git: failed('retry') })));
      expect([...host.querySelectorAll('[role="alert"]')].pop()?.textContent).toContain('It did not work.');
      expect(button(t('req.git.install'))).toBeUndefined();
      await click(t('prereqFix.tryAgain'));
      expect(calls.startPrereqFix).toHaveBeenLastCalledWith('git');

      await render(place(broke, fixes({ git: failed('openDownloadPage') })));
      await click(t('prereqFix.openDownloadPage'));
      expect(calls.openPrereqHelp).toHaveBeenLastCalledWith('gitDownloadPage');
      expect(button(t('prereqFix.tryAgain'))).toBeTruthy();

      await render(place({ ...broke, git: good.git }, fixes({ claude: failed('seeCountries') })));
      const alert = host.textContent ?? '';
      expect(alert.indexOf(t('prereqFix.tryAgain'))).toBeLessThan(alert.indexOf(t('prereqFix.seeCountries')));
      expect(button(t('prereqFix.openDownloadPage'))).toBeUndefined();
      await click(t('prereqFix.tryAgain'));
      expect(calls.startPrereqFix).toHaveBeenLastCalledWith('claude');
      await click(t('prereqFix.seeCountries'));
      expect(calls.openPrereqHelp).toHaveBeenLastCalledWith('claudeCountries');
      expect(host.innerHTML).not.toContain('code.claude.com');

      await render(place(broke, fixes({ git: failed('openSoftwareUpdate') })));
      await click(t('prereqFix.openSoftwareUpdate'));
      expect(calls.openPrereqHelp).toHaveBeenLastCalledWith('softwareUpdate');

      await render(place(broke, fixes({ claude: failed('updateApp') })));
      await click(t('req.plugin.download'));
      expect(calls.openExternal).toHaveBeenCalled();
    });

    it(`${name}: a failure with no next step only explains, and is gone once the row is done`, async () => {
      await render(place({ ...good, claude: noClaude }, fixes({ claude: failed() })));
      expect(host.textContent).toContain('It did not work.');
      expect(button(t('req.claude.install'))).toBeUndefined();
      expect(button(t('prereqFix.tryAgain'))).toBeUndefined();
      await render(place(good, fixes({ claude: failed('retry') })));
      expect(host.textContent).not.toContain('It did not work.');
    });
  }

  it('no target and no text of the two screens leads to the technical guide', async () => {
    const targets = ['claudeCountries', 'gitDownloadPage', 'softwareUpdate'].map((x) => prereqHelpUrl(x, 'darwin'));
    const texts = Object.entries(en as Record<string, string>).filter(([key]) => /^(prereq|prereqFix|req|signin)\./.test(key));
    expect(texts.length).toBeGreaterThan(20);
    for (const said of [...targets, ...texts.map(([, v]) => v)]) expect(said).not.toContain('code.claude.com');
    for (const prereq of Object.values(broken)) {
      for (const place of [screen, banner]) {
        await render(place(prereq));
        expect(host.innerHTML).not.toContain('code.claude.com');
      }
    }
  });

  it('two failures show both in the banner', async () => {
    await render(banner({ ...good, claude: noClaude, git: noGit }, fixes({ claude: failed('retry'), git: failed('retry') })));
    expect(host.textContent).toContain(t('prereqFix.claude.failed'));
    expect(host.textContent).toContain(t('prereqFix.git.failed'));
  });

  it('no "Update for me" while the install runs, and no install while claude update runs', async () => {
    await render(screen(broken['too old, native'], fixes({ claude: { phase: 'installing', canCancel: false } })));
    expect(button(t('req.claude.updateForMe'))).toBeUndefined();
    await render(<PrereqBanner orgId="A" prereq={broken['too old, Homebrew']} signIn={signIn} pluginAction={null} fixes={fixes()} updateRunning onRecheck={() => undefined} />);
    expect(button(t('req.claude.installLatest'))).toBeUndefined();
  });

  it('a failed add-on install of an open org also offers a fresh copy of the app', async () => {
    await render(<Prereqs orgId="A" prereq={broken['add-on missing']} signIn={signIn} pluginAction={{ running: false, action: 'install', error: 'boom' }} onRecheck={() => undefined} />);
    expect(button(t('req.plugin.download'))?.className).toContain('ds-button--ghost');
  });
});

describe('where the install state comes from', () => {
  it('the wizard checks again when an install ends, not when it fails', async () => {
    const checkPrereqs = vi.fn(async () => ({ ...good, claude: noClaude, signedIn: null, plugin: null }));
    known.checkPrereqs = checkPrereqs;
    known.setupData = async () => ({ error: 'x', code: 'claude' });
    const wizard = (claude: PrereqFixState) => <CreateOrgView open signIn={signIn} fixes={fixes({ claude })} onClose={() => undefined} onFinished={() => undefined} />;
    await render(wizard(idle));
    expect(checkPrereqs).toHaveBeenCalledTimes(1);
    await render(wizard({ phase: 'installing', canCancel: false }));
    await render(wizard(failed));
    expect(checkPrereqs).toHaveBeenCalledTimes(1);
    await render(wizard({ phase: 'installing', canCancel: false }));
    await render(wizard(idle));
    expect(checkPrereqs).toHaveBeenCalledTimes(2);
    // An installer that ends after "Stop waiting": nothing was running any more.
    await render(wizard({ ...idle, ended: 1 }));
    expect(checkPrereqs).toHaveBeenCalledTimes(3);
    await render(wizard({ ...idle, ended: 1 }));
    expect(checkPrereqs).toHaveBeenCalledTimes(3);
  });
  it('"Create a new org" takes an answer that comes after its own check (the Python one on Windows)', async () => {
    let send: (e: unknown) => void = () => undefined;
    known.onEvent = (cb: (e: unknown) => void) => {
      send = cb;
      return () => undefined;
    };
    known.checkPrereqs = async () => ({ ...good, claude: noClaude, signedIn: null, plugin: null });
    known.setupData = async () => ({ error: 'x', code: 'claude' });
    await render(<CreateOrgView open signIn={signIn} fixes={fixes()} onClose={() => undefined} onFinished={() => undefined} />);
    expect(document.body.textContent).not.toContain(t('req.python.damaged'));
    await act(async () => send({ type: 'prereq', orgId: null, status: { ...good, claude: noClaude, signedIn: null, plugin: null, python: { detail: 'why' } } }));
    expect(document.body.textContent).toContain(t('req.python.damaged'));
  });
  const failed: PrereqFixState = { phase: 'failed', canCancel: false, error: 'no', next: 'retry' };

  it('a reload reads the install that is running', async () => {
    const org = { id: 'o1', path: '/o1', name: 'o1', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
    known.listOrgs = async () => ({ orgs: [org], activeOrgId: 'o1' });
    known.activateOrg = async () => ({ org, departments: [], waiting: [], frameworkVersion: null, codePrefix: 'A', scheduledProblems: [], hasStreams: false });
    known.getThread = async () => ({ orgId: 'o1', threadId: 'cos', busy: false, handoffsWaiting: 0, title: '', speaker: '', entries: [], streaming: '' });
    known.listTabs = async () => [];
    known.getDispatches = async () => [];
    known.getOrgChart = () => new Promise(() => undefined);
    known.getStreams = () => new Promise(() => undefined);
    known.getChapters = () => new Promise(() => undefined);
    known.checkPrereqs = async () => ({ ...good, git: noGit });
    known.getPrereqFixes = async () => fixes({ git: { phase: 'waiting', canCancel: true } });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
    await render(<App />);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(host.textContent).toContain(t('prereqFix.git.waitingMac'));
  });
});
