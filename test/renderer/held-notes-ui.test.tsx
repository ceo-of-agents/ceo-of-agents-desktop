// @vitest-environment jsdom
// The line "Set aside for later" in the chief of staff's chat and the dialog it opens, inside the real ThreadView.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo } from '../../src/shared/chapters';
import type { AppEvent, HeldNoteAskResult, HeldNoteInfo, HeldNoteText, OrgSummary, TabInfo, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { App } from '../../src/renderer/App';
import { mergeHeld } from '../../src/renderer/HeldNotes';
import { HIDDEN_KEPT, hiddenHeld, hiddenKey, hideHeld } from '../../src/renderer/held-hidden';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { ItemCodeContext } from '../../src/renderer/Markdown';
import { IDLE_FIXES } from '../../src/renderer/prereq-fix-view';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (id: string, over: Partial<HeldNoteInfo> = {}): HeldNoteInfo => ({ id, title: `Title ${id}`, from: 'Max (Engineering)', since: '2020-12-12', version: 'v1', ...over });

let ORG = 'h0';
let seq = 0;
let host: HTMLDivElement;
let root: Root;
const coa = {
  getChapters: vi.fn(async (): Promise<ChaptersInfo> => ({ cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: true, periods: { summaries: {}, problems: [] } })),
  onEvent: vi.fn(() => () => undefined),
  send: vi.fn(async (..._a: unknown[]) => undefined),
  askInbox: vi.fn(),
  setReplySelectionAvailable: vi.fn(async () => undefined),
  readHeldNote: vi.fn(async (_org: string, id: string): Promise<HeldNoteText> => ({ kind: 'ready', text: `Body of ${id}` })),
  askHeldNote: vi.fn(async (..._a: unknown[]): Promise<HeldNoteAskResult> => ({ ok: true })),
};

beforeEach(() => {
  ORG = `h${++seq}`;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  for (const f of [coa.send, coa.readHeldNote, coa.askHeldNote]) f.mockClear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  (window as unknown as { coa: unknown }).coa = coa;
  HTMLElement.prototype.scrollTo = function () {} as typeof HTMLElement.prototype.scrollTo;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const view = (held: HeldNoteInfo[], over: Record<string, unknown> = {}, entries: ThreadEntry[] = [], waiting = 0) =>
  createElement(ThreadView, {
    orgId: ORG, threadId: 'cos' as const, title: 'Ada',
    thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada', inboxHeld: held, inbox: Array.from({ length: waiting }, (_, i) => ({ path: `inbox/w${i}.md`, name: 'Max', stamp: '1' })) } as unknown as ThreadInfo,
    speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
    onClearReply: () => undefined, onRestoreReply: () => undefined, pendingWork: false, onHandOver: () => undefined, onOpenSettings: () => undefined, onSetSettings: () => undefined, ...over,
  });
const tick = () => act(async () => new Promise((r) => setTimeout(r, 5)));
const mount = async (...args: Parameters<typeof view>) => {
  await act(async () => root.render(view(...args)));
  await tick();
};
const line = () => document.querySelector<HTMLButtonElement>('.ds-inbox-held button');
const dialog = () => document.querySelector<HTMLElement>('.ds-held-notes');
const rows = () => Array.from(document.querySelectorAll<HTMLDetailsElement>('.ds-held-notes__row'));
const button = (name: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === name);
const askName = () => t('cos.held.ask', { cosName: 'Ada' });
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await tick();
};

describe('the line', () => {
  it('names one note, counts three and is not there with none', async () => {
    await mount([note('a')]);
    expect(line()!.textContent).toBe('Set aside for later: Title a');
    await mount([note('a'), note('b'), note('c')]);
    expect(line()!.textContent).toBe('Set aside for later: 3 notes');
    await mount([]);
    expect(line()).toBeNull();
  });

  it('shows under the banner of the notes that wait', async () => {
    await mount([note('a')], {}, [], 1);
    const banner = document.querySelector('.ds-banner')!;
    expect(banner.textContent).toContain('1 handoff note waiting');
    expect(banner.compareDocumentPosition(line()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says "Note from" for a note with no title, and shows no code', async () => {
    await mount([note('a', { title: null, from: null })]);
    expect(line()!.textContent).toContain('Note from unknown sender');
    const codes = { prefix: 'ACME', onOpen: () => undefined, titles: new Map([['ACME-A7', 'the lease']]) };
    await act(async () => root.render(createElement(ItemCodeContext.Provider, { value: codes }, view([note('a', { title: 'About ACME-A7' })]))));
    expect(line()!.textContent).toBe('Set aside for later: About the lease');
  });
});

describe('the dialog', () => {
  it('opens one note already open, with its sender, day and text', async () => {
    await mount([note('a')]);
    await click(line());
    expect(dialog()!.textContent).toContain(t('cos.held.intro', { cosName: 'Ada', section: t('waiting.title') }));
    expect(rows()[0].open).toBe(true);
    expect(rows()[0].textContent).toContain('From Max (Engineering), since 12 December 2020');
    expect(rows()[0].textContent).toContain('Body of a');
    expect(coa.readHeldNote).toHaveBeenCalledWith(ORG, 'a');
    expect(dialog()!.textContent).not.toContain('inbox/');
  });

  it('keeps several closed and reads none', async () => {
    await mount([note('a'), note('b', { since: null, from: null }), note('c')]);
    await click(line());
    expect(rows().map((r) => r.open)).toEqual([false, false, false]);
    expect(rows()[1].textContent).toContain('From unknown sender');
    expect(coa.readHeldNote).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'unreadable' }, 'cos.held.unreadable'],
    [{ kind: 'empty' }, 'cos.held.empty'],
    [{ kind: 'ready', text: 'start', cut: true }, 'cos.held.cut'],
  ] as const)('says what is wrong with a text (%o)', async (result, key) => {
    coa.readHeldNote.mockResolvedValueOnce(result);
    await mount([note('a')]);
    await click(line());
    expect(rows()[0].textContent).toContain(t(key));
    expect(button(askName())).toBeTruthy();
  });

  it('reads an unreadable note again on request', async () => {
    coa.readHeldNote.mockResolvedValueOnce({ kind: 'unreadable' });
    await mount([note('a')]);
    await click(line());
    await click(button(t('activity.retry')));
    expect(rows()[0].textContent).toContain('Body of a');
  });

  it('keeps the row and its text when a note leaves, and adds a new one at the end', async () => {
    await mount([note('a')]);
    await click(line());
    await mount([note('b')]);
    expect(rows()).toHaveLength(2);
    expect(rows()[0].textContent).toContain(t('cos.held.gone'));
    expect(rows()[0].textContent).toContain('Body of a');
    expect(rows()[0].textContent).not.toContain(askName());
    expect(rows()[1].textContent).toContain('Title b');
  });

  it('marks a note gone when the reading says so', async () => {
    coa.readHeldNote.mockResolvedValueOnce({ kind: 'gone' });
    await mount([note('a')]);
    await click(line());
    expect(rows()[0].textContent).toContain(t('cos.held.gone'));
    expect(button(askName())).toBeUndefined();
  });

  it('drops an answer that comes after the dialog was closed and opened again', async () => {
    let late!: (v: HeldNoteText) => void;
    coa.readHeldNote.mockImplementationOnce(() => new Promise((r) => (late = r))).mockImplementationOnce(() => new Promise(() => undefined));
    await mount([note('a')]);
    await click(line());
    await click(document.querySelector('.ds-dialog__close'));
    await click(line());
    await act(async () => late({ kind: 'ready', text: 'old answer' }));
    expect(document.body.textContent).not.toContain('old answer');
  });

  it('asks once and leaves the message being written', async () => {
    await mount([note('a')]);
    await act(async () => draftText.set(`${ORG}|cos`, 'half a sentence'));
    await click(line());
    await click(button(askName()));
    expect(coa.askHeldNote).toHaveBeenCalledTimes(1);
    expect(coa.askHeldNote).toHaveBeenCalledWith(ORG, 'a');
    expect(coa.send).not.toHaveBeenCalled();
    // The dialog fades out before it leaves the page.
    await act(async () => new Promise((r) => setTimeout(r, 600)));
    expect(dialog()).toBeNull();
    expect(document.querySelector('textarea')!.value).toBe('half a sentence');
    expect(document.activeElement).toBe(document.querySelector('textarea'));
  });

  it('says so when the note left before the question went', async () => {
    coa.askHeldNote.mockResolvedValueOnce({ ok: false, reason: 'gone' });
    await mount([note('a')]);
    await click(line());
    await click(button(askName()));
    expect(document.body.textContent).toContain(t('cos.held.gone'));
  });

  it('gives the reason when a message cannot be sent', async () => {
    await mount([note('a')], { sendPaused: true });
    await click(line());
    const ask = button(askName())!;
    expect(ask.getAttribute('aria-disabled')).toBe('true');
    expect(dialog()!.textContent).toContain(t('prereq.banner.title'));
    await click(ask);
    expect(coa.askHeldNote).not.toHaveBeenCalled();
  });

  it('has no question in a closed org', async () => {
    await mount([note('a')], { closed: true });
    await click(line());
    expect(rows()[0].textContent).toContain('Body of a');
    expect(button(askName())).toBeUndefined();
  });
});

describe('Try again on the question', () => {
  it('asks through the same path, not with the shown text alone', async () => {
    const entries: ThreadEntry[] = [
      { id: 'u', kind: 'user', author: 'You', text: 'Where does “Title a” stand?', time: '2026-01-05T10:00:00Z', heldNote: 'a' },
      { id: 'e', kind: 'error', author: '', text: 'It failed.', time: '2026-01-05T10:00:01Z' },
    ];
    await mount([note('a')], {}, entries);
    await click(button(t('activity.retry')));
    expect(coa.askHeldNote).toHaveBeenCalledWith(ORG, 'a');
    expect(coa.send).not.toHaveBeenCalled();
  });
});

describe('mergeHeld', () => {
  it('brings back a note that is on hold again', () => {
    const rows = mergeHeld([{ info: note('a'), gone: true }], [note('a')]);
    expect(rows).toEqual([{ info: note('a'), gone: false }]);
  });
});

describe('closing the line', () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: () => undefined };
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal('localStorage', store);
  });
  const hideButton = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${t('cos.held.hide')}"]`);
  const box = () => document.querySelector('textarea');
  const remount = async (held: HeldNoteInfo[], over: Record<string, unknown> = {}) => {
    act(() => root.unmount());
    root = createRoot(host);
    await mount(held, over);
  };

  it('has a named button in the Tab order, which hides the line, calls no main and gives the box the focus', async () => {
    const onToast = vi.fn();
    await mount([note('a'), note('b')], { onToast });
    expect(hideButton()!.tabIndex).toBe(0);
    await click(hideButton());
    expect(line()).toBeNull();
    expect(hideButton()).toBeNull();
    expect(document.activeElement).toBe(box());
    expect(onToast.mock.calls).toEqual([[{ text: 'Hidden. Find the notes in the Chat menu, under “Set Aside for Later…”.' }]]);
    for (const f of [coa.readHeldNote, coa.askHeldNote, coa.send]) expect(f).not.toHaveBeenCalled();
    expect(JSON.parse(kept.get(`coa.heldHidden.${ORG}`)!)).toEqual(['a v1', 'b v1']);
  });

  it('stays closed after a new mount, and comes back for a new or a changed note only', async () => {
    await mount([note('a')]);
    await click(hideButton());
    await remount([note('a')]);
    expect(line()).toBeNull();
    await mount([note('a'), note('b')]);
    expect(line()!.textContent).toBe('Set aside for later: Title b');
    await mount([note('a', { version: 'v2' })]);
    expect(line()!.textContent).toBe('Set aside for later: Title a');
    await mount([note('a')]);
    expect(line()).toBeNull();
  });

  it('is closed by what is stored', async () => {
    kept.set(`coa.heldHidden.${ORG}`, JSON.stringify(['a v1']));
    await mount([note('a')]);
    expect(line()).toBeNull();
  });

  it('opens the dialog with every note when the menu asks, also with the line closed, and gives the focus back to the box', async () => {
    const onShowHeldDone = vi.fn();
    await mount([note('a'), note('b')]);
    await click(hideButton());
    (document.activeElement as HTMLElement).blur();
    await mount([note('a'), note('b')], { showHeld: { nonce: 1 }, onShowHeldDone });
    expect(rows()).toHaveLength(2);
    expect(onShowHeldDone).toHaveBeenCalledTimes(1);
    await click(document.querySelector('.ds-dialog__close'));
    await act(async () => new Promise((r) => setTimeout(r, 600)));
    expect(document.activeElement).toBe(box());
  });

  it('hides until the app closes with a blocked store, and reads a broken one as empty', async () => {
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => undefined };
    vi.stubGlobal('localStorage', blocked);
    await mount([note('a')]);
    await click(hideButton());
    expect(line()).toBeNull();
    await remount([note('a')]);
    expect(line()).toBeNull();
    kept.set('coa.heldHidden.broken', '{nonsense');
    expect(hiddenHeld('broken', store).size).toBe(0);
  });

  it('keeps a limited number of versions', () => {
    const many = Array.from({ length: HIDDEN_KEPT + 3 }, (_, i) => note(`n${i}`));
    const set = hideHeld('capped', many, store);
    expect(set.size).toBe(HIDDEN_KEPT);
    expect(set.has(hiddenKey(many[0]))).toBe(false);
  });
});

describe('Chat > Set Aside for Later', () => {
  const org: OrgSummary = { id: 'menu-org', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
  const dept: TabInfo = { tabId: 't1', orgId: org.id, agent: 'max', persona: 'Max', role: 'Engineering', status: 'idle' as TabInfo['status'], openedAt: '2026-01-05T10:00:00Z', closedAt: null, notePath: null, pendingWork: false };
  // The whole app with one note on hold in the chief of staff's chat; `emit` clicks a menu command.
  const startApp = async (tabs: TabInfo[] = []) => {
    const listeners = new Set<(e: AppEvent) => void>();
    const available = vi.fn(async (_on: boolean) => undefined);
    const known: Record<string, unknown> = {
      ...coa,
      listOrgs: async () => ({ orgs: [org], activeOrgId: org.id }),
      activateOrg: async () => ({ org, departments: [], waiting: [], frameworkVersion: null, codePrefix: 'ACM', scheduledProblems: [] }),
      getOrgView: async () => ({ org, departments: [], waiting: [], frameworkVersion: null, codePrefix: 'ACM', scheduledProblems: [] }),
      getOrgChart: () => new Promise(() => undefined),
      getThread: async () => ({ orgId: org.id, threadId: 'cos', busy: false, handoffsWaiting: 0, title: '', speaker: 'Ada', entries: [], streaming: '', inbox: [], inboxHeld: [note('a')] }),
      listTabs: async () => tabs,
      getDispatches: async () => [],
      getTips: async () => null,
      getAbout: async () => ({ scheduledSection: false, scheduledCreate: false }),
      setHeldNotesAvailable: available,
      getPrereqFixes: async () => IDLE_FIXES,
      onEvent: (fn: (e: AppEvent) => void) => (listeners.add(fn), () => listeners.delete(fn)),
    };
    (window as unknown as { coa: unknown }).coa = new Proxy(known, { get: (o, k: string) => o[k] ?? (async () => null) });
    window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
    globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
    await act(async () => root.render(createElement(App)));
    await tick();
    expect(available).toHaveBeenLastCalledWith(true);
    const emit = async (command: 'org-chart' | 'held-notes') => {
      await act(async () => listeners.forEach((fn) => fn({ type: 'menu', command })));
      await tick();
    };
    return { available, emit };
  };
  const expectDialogInCos = () => {
    expect(line()).not.toBeNull();
    expect(rows()[0].textContent).toContain('Title a');
    expect(document.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toContain('Ada');
  };
  it('is enabled with notes on hold, and opens their dialog on the chief of staff chat from the Org chart view', async () => {
    const { available, emit } = await startApp();
    expect(available).toHaveBeenLastCalledWith(true);
    await emit('org-chart');
    expect(line()).toBeNull();
    await emit('held-notes');
    expectDialogInCos();
    await click(document.querySelector('.ds-dialog__close'));
    await act(async () => new Promise((r) => setTimeout(r, 600)));
    await emit('org-chart');
    await emit('org-chart');
    // One request, one opening.
    expect(dialog()).toBeNull();
  });
  it('opens the dialog on the chief of staff chat from a department tab', async () => {
    const { emit } = await startApp([dept]);
    await click(Array.from(document.querySelectorAll('[role="tab"]')).find((el) => el.textContent!.includes('Max')));
    expect(line()).toBeNull();
    await emit('held-notes');
    expectDialogInCos();
  });
  it('is unavailable and does nothing while Create a new org is open', async () => {
    const { available, emit } = await startApp();
    await click(document.querySelector(`[aria-label="${t('sidebar.addOrg')}"]`));
    await click(Array.from(document.querySelectorAll('button, [role="menuitem"]')).find((el) => el.textContent!.includes(t('addOrg.create'))));
    expect(available).toHaveBeenLastCalledWith(false);
    await emit('held-notes');
    expect(dialog()).toBeNull();
  });
});
