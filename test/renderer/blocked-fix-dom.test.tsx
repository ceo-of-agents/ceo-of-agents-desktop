// @vitest-environment jsdom
// Where a person cannot go on, the button that fixes it is right there: above the composer while sending is paused, and in
// Scheduled and Skills while there is no sign-in.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { BlockedContext, type Blocked } from '../../src/renderer/blocked-context';
import { ScheduledAddDialog } from '../../src/renderer/ScheduledAddDialog';
import { ScheduledView } from '../../src/renderer/ScheduledView';
import { SignInNotice } from '../../src/renderer/SignInNotice';
import { fixOrgYamlMessage } from '../../src/renderer/logic';
import { SkillsView } from '../../src/renderer/skills/SkillsView';
import { buildItems } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { ScheduledViewData } from '../../src/shared/scheduled';
import { t } from '../../src/shared/strings';
import type { PrereqFixStates, PrereqStatus, SignInState } from '../../src/shared/types';
import { bySource, needsCheck, orgData, orgSkills, SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const range = '>=2.1.326 <2.2.0';
const idleSignIn: SignInState = { running: false, error: null };
const running: SignInState = { running: true, error: null };
const plugin = { state: 'ok', installed: '1.0.0', latest: '1.0.0', updateAvailable: false, hqFrameworkVersion: null, orgUpdateAvailable: false, belowMinimum: false, minimum: '0.1.0', latestCheckFailed: false, dev: false, source: 'installed' } as unknown as NonNullable<PrereqStatus['plugin']>;
const good: PrereqStatus = { claude: { found: true, path: '/Users/me/.local/bin/claude', version: '2.1.330', supported: true, range }, signedIn: true, git: { found: true, version: '2.45', devToolsMissing: false }, plugin, checkedAt: 'now' };
const signedOut: PrereqStatus = { ...good, signedIn: false };
const noClaude: PrereqStatus = { ...good, claude: { found: false, path: null, version: null, supported: false, range }, signedIn: null };
const noGit: PrereqStatus = { ...good, git: { found: false, version: null, devToolsMissing: false, cause: 'missing' } };
const oldClaude: PrereqStatus = { ...good, claude: { ...good.claude, version: '2.1.248', supported: false } };
const fixes: PrereqFixStates = { claude: { phase: 'idle', canCancel: false }, git: { phase: 'idle', canCancel: false } };

const calls = { signIn: vi.fn(), startPrereqFix: vi.fn(), send: vi.fn(), updateClaude: vi.fn(), checkPrereqs: vi.fn(), getScheduled: vi.fn(), readScheduledForAdd: vi.fn(), runSkillCheck: vi.fn(), getSkill: vi.fn(), getScheduledTask: vi.fn(), getScheduledStored: vi.fn() };
let known: Record<string, unknown>;
let host: HTMLDivElement;
let root: Root;
const listeners = new Set<(e: unknown) => void>();

beforeEach(() => {
  for (const f of Object.values(calls)) f.mockReset().mockResolvedValue(undefined);
  listeners.clear();
  known = { ...calls, getPrereqFixes: async () => fixes, onEvent: (cb: (e: unknown) => void) => (listeners.add(cb), () => void listeners.delete(cb)) };
  (window as unknown as { coa: unknown }).coa = new Proxy({} as Record<string, unknown>, { get: (_, k: string) => known[k] ?? (k === 'onEvent' ? () => () => undefined : async () => null) });
  vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: '', language: 'en', languages: ['en'] });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'coa.prereqPassed.o1' ? '1' : null), setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const render = async (el: ReactElement) => {
  await act(async () => root.render(el));
  await settle();
};
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const text = () => document.body.textContent ?? '';

const blocked = (patch: Partial<Blocked> = {}): Blocked => ({ orgId: 'o1', prereq: signedOut, signIn: idleSignIn, pluginAction: null, fixes, updateRunning: false, update: { updating: false, failure: null, run: () => undefined }, banner: false, cosName: 'Ada', askFixPending: false, askCos: () => undefined, ...patch });
const within = (b: Blocked, el: ReactElement) => <BlockedContext.Provider value={b}>{el}</BlockedContext.Provider>;

describe('the chat, while sending is paused', () => {
  const org = { id: 'o1', path: '/o1', name: 'o1', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
  const notice = () => document.querySelector<HTMLElement>('.ds-composer__notice .pause-notice');
  const box = () => document.querySelector<HTMLTextAreaElement>('textarea')!;

  async function app(prereq: PrereqStatus, entries: unknown[] = []) {
    Object.assign(known, {
      listOrgs: async () => ({ orgs: [org], activeOrgId: 'o1' }),
      activateOrg: async () => ({ org, departments: [], waiting: [], frameworkVersion: null, codePrefix: 'A', scheduledProblems: [], hasStreams: false }),
      getThread: async () => ({ orgId: 'o1', threadId: 'cos', busy: false, handoffsWaiting: 0, title: '', speaker: '', entries, streaming: '' }),
      listTabs: async () => [],
      getDispatches: async () => [],
      getOrgChart: () => new Promise(() => undefined),
      getStreams: () => new Promise(() => undefined),
      getChapters: () => new Promise(() => undefined),
    });
    calls.checkPrereqs.mockResolvedValue(prereq);
    await render(<App />);
  }
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), value);
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });
  const enter = () => act(async () => void box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  const event = async (e: unknown) => {
    await act(async () => listeners.forEach((fn) => fn(e)));
    await settle();
  };

  it('signed out: "Sign in" above the composer, the draft stays and Enter sends nothing; signed in, it goes', async () => {
    await app(signedOut);
    expect(notice()?.textContent).toContain(t('req.signin.no.noButton'));
    expect(notice()?.querySelector('[role="status"]')).toBeTruthy();
    expect(notice()?.querySelector('[role="alert"]')).toBeNull();
    await type('hello');
    await enter();
    expect(calls.send).not.toHaveBeenCalled();
    await click(button(t('prereq.signIn'), notice()!));
    expect(calls.signIn).toHaveBeenCalledTimes(1);
    await event({ type: 'sign-in', state: running });
    expect(notice()?.textContent).toContain(t('prereq.signIn.signingIn'));
    // The help is drawn once, in the top banner.
    expect(all('.signin-help')).toHaveLength(1);
    expect(notice()?.querySelector('.signin-help')).toBeNull();
    await event({ type: 'sign-in', state: idleSignIn });
    await event({ type: 'prereq', orgId: 'o1', status: good });
    expect(notice()).toBeNull();
    expect(box().value).toBe('hello');
    await enter();
    expect(calls.send).toHaveBeenCalledTimes(1);
  });

  it('no Claude Code: "Install Claude Code", and it says the install runs', async () => {
    await app(noClaude);
    await click(button(t('req.claude.install'), notice()!));
    expect(calls.startPrereqFix).toHaveBeenCalledWith('claude');
    await event({ type: 'prereq-fix', states: { ...fixes, claude: { phase: 'installing', canCancel: false } } });
    expect(notice()?.textContent).toContain(t('prereq.status.installing'));
  });

  it('Git missing and a version too old have their button too', async () => {
    await app(noGit);
    await click(button(t('req.git.install'), notice()!));
    expect(calls.startPrereqFix).toHaveBeenCalledWith('git');
    await event({ type: 'prereq', orgId: 'o1', status: oldClaude });
    calls.updateClaude.mockResolvedValue({ ok: true });
    await click(button(t('req.claude.updateForMe'), notice()!));
    expect(calls.updateClaude).toHaveBeenCalledTimes(1);
  });

  const refused = { id: 'e1', kind: 'error', author: '', text: t('signin.required'), time: new Date().toISOString(), signIn: true };
  const row = () => document.querySelector<HTMLElement>('.signin-notice');

  it('a turn refused while Claude Code says signed in: "Sign in" under it, and the help while it runs', async () => {
    await app(good, [{ id: 'e0', kind: 'user', author: 'You', text: 'hello', time: refused.time }, refused]);
    await click(button(t('prereq.signIn'), row()!));
    expect(calls.signIn).toHaveBeenCalledTimes(1);
    await event({ type: 'sign-in', state: running });
    expect(row()?.querySelector('.signin-help')).toBeTruthy();
    calls.checkPrereqs.mockResolvedValue(good);
    await event({ type: 'sign-in', state: idleSignIn });
    expect(row()).toBeNull();
    expect(button(t('activity.retry'))).toBeTruthy();
  });

  it('a refused turn with a message after it offers no "Sign in"', async () => {
    await app(good, [refused, { id: 'e2', kind: 'user', author: 'You', text: 'again', time: new Date().toISOString() }]);
    expect(row()).toBeNull();
  });

  const failed = { id: 'c1', kind: 'error', author: '', text: t('thread.connectorFailed', { name: 'drive' }), time: new Date().toISOString(), openConnectors: true };
  const openLabel = () => t('thread.openConnectors', { section: t('settings.section.connectors') });

  it('a connector that could not start: its button opens Settings on Connectors, where an org file can be sent to be fixed', async () => {
    Object.assign(known, {
      getSettings: async () => null,
      getConnectors: async () => ({ departments: [], forbidden: [], forbiddenLocal: [], forbiddenProblems: [], forbiddenWarnings: [], available: [], notGrantable: [], local: [], error: 'bad line 3', session: { started: false, loaded: [], keptOut: [], claudeAiOff: false, claudeAiTurnedOff: [], forbiddenRules: [], mcpLocked: false } }),
    });
    await app(good, [failed]);
    await click(button(openLabel()));
    expect(text()).toContain(t('settings.connectors.readError', { reason: 'bad line 3' }));
    await click(button(t('settings.askFix', { cosName: 'Ada' })));
    expect(calls.send).toHaveBeenCalledWith('o1', 'cos', fixOrgYamlMessage('bad line 3'));
    await act(async () => void (await new Promise((r) => setTimeout(r, 200))));
    expect(document.querySelector('.settings-view')).toBeNull();
  });

  it('an entry saved before the field has no such button', async () => {
    const { openConnectors: _, ...old } = failed;
    await app(good, [old]);
    expect(text()).toContain(old.text);
    expect(button(openLabel())).toBeUndefined();
  });

  it('the notice of an unexpected error has "Restart the app", and it restarts', async () => {
    const restartApp = vi.fn(async () => undefined);
    Object.assign(known, { restartApp });
    await app(good);
    await event({ type: 'notice', orgId: null, text: t('unexpected.notice'), restart: true });
    expect(restartApp).not.toHaveBeenCalled();
    await click(button(t('unexpected.restart')));
    expect(restartApp).toHaveBeenCalledTimes(1);
    // The quit can still be cancelled: the notice and its button stay, and work again.
    await click(button(t('unexpected.restart')));
    expect(restartApp).toHaveBeenCalledTimes(2);
  });

  it('a Python problem alone pauses nothing and shows no notice', async () => {
    await app({ ...good, python: { detail: 'why' } });
    expect(text()).toContain(t('req.python.damaged'));
    expect(notice()).toBeNull();
    await type('hello');
    await enter();
    expect(calls.send).toHaveBeenCalledTimes(1);
  });
});

describe('the shared notice', () => {
  const notice = (b: Blocked, done = vi.fn()) => within(b, <SignInNotice text="Nothing here yet" onSignedIn={done} />);

  it('calls back once after a sign-in that worked, even when the app believed it was signed in', async () => {
    const done = vi.fn();
    calls.checkPrereqs.mockResolvedValue(good);
    await render(notice(blocked({ prereq: good }), done));
    await render(notice(blocked({ prereq: good, signIn: running }), done));
    expect(document.querySelector('.signin-help')).toBeTruthy();
    await render(notice(blocked({ prereq: good }), done));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('a check that answers late is no sign-in; a change from signed out to signed in is one', async () => {
    const done = vi.fn();
    await render(notice(blocked({ prereq: null }), done));
    await render(notice(blocked({ prereq: good }), done));
    expect(done).not.toHaveBeenCalled();
    expect(button(t('prereq.signIn'))).toBeTruthy();
    await render(notice(blocked({ prereq: signedOut }), done));
    await render(notice(blocked({ prereq: null }), done));
    await render(notice(blocked({ prereq: good }), done));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('does not call back after a sign-in that was cancelled, even when the app believes it is signed in', async () => {
    const done = vi.fn();
    calls.checkPrereqs.mockResolvedValue(good);
    await render(notice(blocked({ prereq: good }), done));
    await render(notice(blocked({ prereq: good, signIn: running }), done));
    await render(notice(blocked({ prereq: good, signIn: { running: false, error: null, cancelled: true } }), done));
    expect(done).not.toHaveBeenCalled();
  });

  it('does not call back after a sign-in that failed, and shows why', async () => {
    const done = vi.fn();
    await render(notice(blocked(), done));
    await render(notice(blocked({ signIn: running }), done));
    await render(notice(blocked({ signIn: { running: false, error: 'It stopped.' } }), done));
    expect(text()).toContain('It stopped.');
    expect(button(t('prereq.signIn.again'))).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
  });

  it('leaves the help to the top banner when that shows it', async () => {
    await render(notice(blocked({ signIn: running, banner: true })));
    expect(document.querySelector('.signin-help')).toBeNull();
  });

  it('offers the install when there is no Claude Code to sign in with', async () => {
    await render(notice(blocked({ prereq: noClaude })));
    expect(button(t('prereq.signIn'))).toBeUndefined();
    await click(button(t('req.claude.install')));
    expect(calls.startPrereqFix).toHaveBeenCalledWith('claude');
    expect(calls.signIn).not.toHaveBeenCalled();
  });
});

/** The view as the app has it: signed out, then a sign-in that runs and ends well. */
async function signInThrough(screen: (b: Blocked) => ReactElement, label = t('prereq.signIn')) {
  calls.checkPrereqs.mockResolvedValue(good);
  await click(button(label));
  expect(calls.signIn).toHaveBeenCalledTimes(1);
  await render(screen(blocked({ signIn: running })));
  expect(document.querySelector('.signin-help')).toBeTruthy();
  await render(screen(blocked()));
}

const data = (patch: Partial<ScheduledViewData> = {}): ScheduledViewData => ({
  account: null, own: [], others: null, readAt: null, reason: 'notSignedIn', unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], unrecorded: { count: 0, busy: false }, canChange: true, ...patch,
});

describe('Scheduled, signed out', () => {
  it('the list: "Sign in", and it reads again after it', async () => {
    calls.getScheduled.mockResolvedValue(data());
    const screen = (b: Blocked) => within(b, <ScheduledView orgId="o1" cosName="Ada" chart={null} onBack={() => undefined} onAddCard={() => undefined} />);
    await render(screen(blocked()));
    await signInThrough(screen);
    expect(calls.getScheduled).toHaveBeenLastCalledWith('o1', true);
    expect(calls.getScheduled).toHaveBeenCalledTimes(2);
  });

  it('the detail: "Sign in", and the task is read again after it', async () => {
    const readAt = new Date().toISOString();
    calls.getScheduled.mockResolvedValue(data({ reason: null, readAt, others: [], own: [{ id: 'a', name: 'Morning numbers', owner: 'cos', readAt, cron: '0 9 * * *', enabled: true }] }));
    calls.getScheduledTask.mockResolvedValue({ ok: false, reason: 'notSignedIn' });
    const screen = (b: Blocked) => within(b, <ScheduledView orgId="o1" cosName="Ada" chart={null} onBack={() => undefined} onAddCard={() => undefined} />);
    await render(screen(blocked()));
    await click(document.querySelector('.ds-scheduled-row__main'));
    expect(all('.ds-button--primary').map((x) => x.textContent)).toEqual([t('prereq.signIn')]);
    await signInThrough(screen);
    expect(calls.getScheduledTask).toHaveBeenCalledTimes(2);
  });

  it('the add dialog: "Sign in" is the main button, and the link is read again after it', async () => {
    calls.readScheduledForAdd.mockResolvedValue({ kind: 'failed', reason: 'notSignedIn' });
    const screen = (b: Blocked) => within(b, <ScheduledAddDialog orgId="o1" open onClose={() => undefined} onOwn={() => undefined} onCard={() => undefined} />);
    await render(screen(blocked()));
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'https://claude.ai/code/routines/trig_1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button(t('scheduled.add.read')));
    expect(all('.ds-button--primary').map((b) => b.textContent)).toEqual([t('prereq.signIn')]);
    await signInThrough(screen);
    expect(calls.readScheduledForAdd).toHaveBeenCalledTimes(2);
  });
});

describe('Skills, signed out', () => {
  const skills = (account: SkillsData['account']): SkillsData => {
    const orgs = [orgData('ACME', 'ACME', orgSkills('ACME'))];
    const by = bySource(...SOURCES.map((s): [string, ReturnType<typeof view>[]] => [s.id, s.id === 'computer' ? [view('computer', 'pdf-tools', { check: needsCheck, hasScripts: true })] : []]));
    return { sources: SOURCES, bySource: by, orgs, items: buildItems(SOURCES, by, orgs), attention: 0, account, reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: vi.fn() };
  };
  const screen = (d: SkillsData) => (b: Blocked) => within(b, <SkillsView open data={d} onClose={() => undefined} onNotify={() => undefined} onCreateOrg={() => undefined} />);

  it('the account banner has "Sign in", and everything is read again after it', async () => {
    const d = skills({ ok: false, reason: 'not-signed-in' });
    await render(screen(d)(blocked()));
    expect(text()).toContain(t('skills.account.not-signed-in'));
    vi.mocked(d.reload).mockClear();
    await signInThrough(screen(d));
    expect(d.reload).toHaveBeenCalledTimes(1);
  });

  it('a check that found no sign-in has the button too', async () => {
    const d = skills({ ok: true, email: 'me@example.com' });
    calls.getSkill.mockResolvedValue({ skill: view('computer', 'pdf-tools', { check: needsCheck, hasScripts: true }), body: '# Body', bodyTruncated: false, frontmatter: [] });
    calls.runSkillCheck.mockResolvedValue({ ok: false, reason: 'notSignedIn' });
    known.getRequiredPlugins = async () => [];
    await render(screen(d)(blocked()));
    await click(document.querySelector('.ds-skills-row__main'));
    await click(button(t('skills.check.run')) ?? button(t('skills.check.runAgain')));
    expect(text()).toContain(t('skills.check.error', { reason: t('skills.checkErr.notSignedIn') }));
    vi.mocked(d.reload).mockClear();
    await signInThrough(screen(d));
    expect(d.reload).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain(t('skills.checkErr.notSignedIn'));
  });
});
