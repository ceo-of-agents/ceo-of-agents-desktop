// @vitest-environment jsdom
// A document or a page over the whole window, in App (preview flag): Enlarge, the same page moved without loading it again, the keys,
// what closes it first and what waits for it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { draftText } from '../../src/renderer/draft-text';
import { resetPictures } from '../../src/renderer/picture-store';
import { resetResultContents } from '../../src/renderer/result-content-store';
import { resetResults } from '../../src/renderer/result-store';
import { resetResultPictures } from '../../src/renderer/ResultSide';
import { t } from '../../src/shared/strings';
import type { AppEvent, OrgSummary, OrgView, PictureView, ResultContent, ResultView, ThreadEntry } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string, name: string): OrgSummary => ({ id, path: `/${id}`, name, cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null });
const orgs = [summary('o1', 'Acme'), summary('o2', 'Bolt')];
const waiting = [{ code: 'ACM-A1', kind: 'A', urgency: 'normal', action: 'ok', text: 'Approve the plan', title: 'Approve the plan', since: null, due: null, options: [] }];
const viewOf = (id: string): OrgView => ({ org: orgs.find((o) => o.id === id)!, departments: [], waiting: waiting as never, scheduledProblems: [], frameworkVersion: null, codePrefix: 'ACM' });

const PNG = 'data:image/png;base64,cGlj';
const CHANGED = '2026-01-05T09:00:00Z';
const view = (n: number, title: string, patch: Partial<ResultView> = {}): ResultView => ({ n, title, fileName: `${title}.md`, kind: 'document', state: 'ok', size: 100, changedAt: CHANGED, opens: 'panel', canOpen: true, ...patch });
const doc = (text: string, pictures: Array<{ src: string; dataUrl: string | null }> = []): ResultContent => ({ kind: 'document', text, version: text, pictures });
const at = (id: string, kind: ThreadEntry['kind'], text: string, patch: Partial<ThreadEntry> = {}): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time: '2026-01-05T10:00:00Z', ...patch });

let flag: boolean;
let answers: Record<string, (...a: never[]) => unknown>;
let entries: Record<string, ThreadEntry[]>;
let results: ResultView[];
let contents: Record<number, ResultContent | Promise<ResultContent>>;
let pictures: PictureView[];
let calls: unknown[][];
let listeners: Array<(e: AppEvent) => void>;

const observers = new Set<FakeObserver>();
class FakeObserver {
  targets = new Set<Element>();
  constructor(private callback: ResizeObserverCallback) {
    observers.add(this);
  }
  observe(target: Element) {
    this.targets.add(target);
    if (target.classList.contains('ds-app-shell__body')) this.callback([{ target, contentRect: { width: window.innerWidth - 72 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
    observers.delete(this);
  }
}

let host: HTMLDivElement;
let root: Root;
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const aside = () => q('.ds-app-shell__side')!;
const isPreview = () => aside().classList.contains('ds-app-shell__side--preview');
const title = () => q('.ds-result-preview__title')?.textContent ?? null;
const action = (label: string) => q<HTMLButtonElement>(`.ds-result-preview__actions button[aria-label="${label}"]`);
const actions = () => all('.ds-result-preview__actions button').map((b) => b.getAttribute('aria-label'));
const click = async (el: Element, detail = 1) => {
  await act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
  await settle();
};
const cardButton = (i: number) => all<HTMLButtonElement>('button.ds-result-card__open')[i];
const panelToggle = () => q<HTMLButtonElement>('button[aria-controls="side-panel"][aria-expanded]')!;
const orgTile = (name: string) => q<HTMLButtonElement>(`.ds-org-rail__orgs [aria-label^="${name}"]`)!;
const emit = async (e: AppEvent) => {
  await act(async () => listeners.forEach((l) => l(e)));
  await settle();
};
const changed = (threadId: 'cos' | 'tab:d' = 'cos') => emit({ type: 'result-changed', orgId: 'o1', threadId, entryId: 'r', n: 1, state: 'ok' });
const named = (name: string) => calls.filter((c) => c[0] === name);
const start = async () => {
  await act(async () => root.render(<App />));
  await settle(60);
};

beforeEach(() => {
  resetPictures();
  resetResults();
  resetResultContents();
  resetResultPictures();
  draftText.delete('o1|cos');
  flag = true;
  const two = 'Ready: [Launch plan](coa:result/plan.md) and [Price list](coa:result/prices.md).';
  entries = { o1: [at('q', 'user', 'Ready?'), at('r', 'assistant', two)], o2: [at('q', 'user', 'Hello'), at('r', 'assistant', 'Hello.')] };
  results = [view(1, 'Launch plan'), view(2, 'Price list')];
  contents = { 1: doc('# Launch\n\nWe open in March.'), 2: doc('Twelve products.') };
  pictures = [];
  calls = [];
  listeners = [];
  answers = {
    listOrgs: () => ({ orgs, activeOrgId: 'o1' }),
    activateOrg: (id: string) => viewOf(id),
    getSettings: () => ({ timelineOpen: false }),
    listTabs: () => [],
    getDispatches: () => [],
    getAbout: () => (flag ? { resultPreview: true, resultPages: false } : {}),
    getOrgChart: () => ({ chart: { ceo: { roleId: 'ceo', displayName: 'CEO' }, cos: { displayName: 'Ada', model: null }, departments: [], workers: { rule: null, types: [] }, tiers: [], problems: [], error: null, staleError: null } }),
    getThread: (orgId: string, threadId: string) => ({ orgId, threadId, busy: false, handoffsWaiting: 0, title: 'Ada', speaker: 'Ada', entries: entries[orgId], streaming: '' }),
    getResults: () => results,
    readResult: (_o: string, _t: string, _e: string, n: number) => contents[n],
    watchResult: () => true,
    openResultOutside: () => true,
    revealResult: () => true,
    getPictures: () => pictures,
    getPicture: () => PNG,
    saveAnswerPicture: () => ({ status: 'cancelled' }),
    getModels: () => ({ models: null, loading: false, reason: null }),
  };
  (window as unknown as { coa: unknown }).coa = new Proxy({} as Record<string, unknown>, {
    get: (_t, name: string) => {
      if (name === 'onEvent') return (l: (e: AppEvent) => void) => (listeners.push(l), () => void listeners.splice(listeners.indexOf(l), 1));
      return async (...args: unknown[]) => {
        calls.push([name, ...args]);
        return (answers[name] as ((...a: unknown[]) => unknown) | undefined)?.(...args) ?? null;
      };
    },
  });
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() });
  (window as { innerWidth: number }).innerWidth = 1280;
  window.matchMedia = (() => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  vi.stubGlobal('ResizeObserver', FakeObserver);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  observers.clear();
  vi.unstubAllGlobals();
});

const open = async (i = 0, detail = 1) => {
  await start();
  await click(cardButton(i), detail);
};


const address = { orgId: 'o1', threadId: 'cos' as const, entryId: 'r', n: 1 };
const PAGE: ResultContent = { kind: 'page', fileName: 'site.html', size: 10, changedAt: CHANGED, version: 'v1' };
const full = () => q('.ds-result-full-view:not(.is-leaving)');
const layer = () => q('.ds-result-full-view');
const fullButtons = () => all('.ds-result-full-view button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
const fullButton = (label: string) => all<HTMLButtonElement>('.ds-result-full-view button').find((b) => (b.getAttribute('aria-label') ?? b.textContent) === label)!;
const enlarge = () => action(t('pictures.enlarge'));
/** Past the fade in and the fade out. React applies what the timers changed when an `act` ends, so more than one. */
const faded = async () => {
  await settle(450);
  await settle(60);
  await settle(60);
};
const goFull = async () => {
  await click(enlarge()!);
  await faded();
};
const press = async (el: EventTarget, key: string, more: KeyboardEventInit = {}) => {
  await act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })));
  await settle();
};
const menu = async (command: 'close-tab' | 'org-chart' | 'settings' | 'new-session' | 'focus-waiting' | 'toggle-timeline') => {
  await emit({ type: 'menu', command });
  await faded();
};
const places = () => named('placePage').map((c) => c[5]);
const PANEL = { x: 700, y: 120, width: 500, height: 600 };
const WHOLE = { x: 0, y: 92, width: 1280, height: 708 };
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height }) as DOMRect;
const pageBoxes = () =>
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (!this.classList.contains('result-page')) return box(0, 0, 0, 0);
    return this.closest('.ds-result-full-view') ? box(0, 92, 1280, 708) : box(700, 120, 500, 600);
  });
const asPage = () => {
  results = [view(1, 'Site', { kind: 'page', fileName: 'site.html', canOpen: undefined, fileId: 'f1' }), view(2, 'Price list')];
  contents = { 1: PAGE, 2: doc('Twelve products.') };
  answers.getAbout = () => ({ resultPreview: true, resultPages: true });
  answers.openPage = () => ({ state: 'ok', id: 1, version: 'v1', blocked: false });
  answers.updatePage = () => ({ state: 'ok', id: 2, version: 'v2', blocked: false });
  pageBoxes();
};
vi.setConfig({ testTimeout: 15_000 });
const openFull = async () => {
  await open();
  enlarge()!.focus();
  await goFull();
};
afterEach(() => vi.restoreAllMocks());

describe('Enlarge', () => {
  it('is the first button of the header, for a document and for a page', async () => {
    await open();
    expect(actions()[0]).toBe(t('pictures.enlarge'));
  });

  it('is not there while the file is read, or for one that cannot be shown', async () => {
    contents = { 1: new Promise(() => undefined), 2: doc('x') };
    await open();
    expect(enlarge()).toBeNull();
  });

  it.each(['missing', 'tooLarge', 'unreadable', 'empty'] as const)('is not there for a file %s', async (state) => {
    contents = { 1: { kind: 'none', state } as ResultContent, 2: doc('x') };
    await open();
    expect(q('.ds-result-preview__body')!.textContent).not.toBe('');
    expect(enlarge()).toBeNull();
  });

  it('is not there for a page that stopped or was refused', async () => {
    asPage();
    await open();
    expect(actions()[0]).toBe(t('pictures.enlarge'));
    await emit({ type: 'page-stopped', ...address, reason: 'frozen', hadFocus: false });
    expect(enlarge()).toBeNull();
    answers.openPage = () => ({ state: 'tooLarge' });
    await click(q<HTMLButtonElement>('.ds-result-preview__body button')!);
    expect(enlarge()).toBeNull();
  });
});

describe('a document in full screen', () => {
  it('has its title, meta and actions, a Close that shows its key, and the focus on the text', async () => {
    await openFull();
    expect(full()!.getAttribute('aria-modal')).toBe('true');
    expect(q('.ds-result-full-view__title')!.textContent).toBe('Launch plan');
    expect(q('.ds-result-full-view__meta')!.textContent).toContain('Document');
    expect(fullButtons()).toEqual([t('result.openApp'), expect.stringMatching(/^Show in /), t('images.lightbox.close')]);
    expect(document.activeElement).toBe(q('.ds-result-full-view__scroll'));
    expect(q('.ds-result-full-view__column .ds-markdown--wide-tables, .ds-result-full-view__column [class*="wide"]')).not.toBeNull();
    expect(q('.ds-result-full-view__head')!.className).not.toContain('has-window-inset');
    await click(fullButton(t('result.openApp')));
    expect(named('openResultOutside')).toHaveLength(1);
    expect(q('.ds-app-shell')!.closest('[inert]')).not.toBeNull();
  });

  it('keeps the window buttons free on the Mac', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    await openFull();
    expect(q('.ds-result-full-view__head')!.className).toContain('has-window-inset');
  });

  it.each(['Escape in the view', 'Close', 'Escape with the focus on the body'] as const)('closes on %s: the result stays open, focus on Enlarge, the file not marked closed', async (how) => {
    await openFull();
    if (how === 'Close') await click(fullButton(t('images.lightbox.close')));
    else {
      if (how !== 'Escape in the view') (document.activeElement as HTMLElement).blur();
      await press(how === 'Escape in the view' ? document.activeElement! : document.body, 'Escape');
    }
    await faded();
    expect(layer()).toBeNull();
    expect(isPreview()).toBe(true);
    expect(title()).toBe('Launch plan');
    expect(document.activeElement).toBe(enlarge());
    expect(q('.ds-app-shell')!.closest('[inert]')).toBeNull();
    expect(localStorage.getItem('coa.resultClosed.o1')).toBeNull();
  });

  it('changes in place with no line about a new version, keeping the heading at the top', async () => {
    contents[1] = doc('# Launch\n\nWe open in March.\n\n## Prices\n\nSoon.');
    await openFull();
    contents[1] = doc('# Launch\n\nWe open in April.\n\n## Prices\n\nSoon.');
    await changed();
    expect(q('.ds-result-full-view__column')!.textContent).toContain('April');
    expect(full()!.textContent).not.toContain(t('result.newVersion'));
    expect(named('readResult').length).toBeGreaterThan(1);
  });

  it('shows the same heading at the top going in and coming back', async () => {
    contents[1] = doc('# One\n\na\n\n## Two\n\nb\n\n## Three\n\nc');
    // The heading "Two" is at the top of each box once it is scrolled there; each box lays the headings out in its own way.
    const at = { panel: [0, 200, 400], full: [0, 320, 640] };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const box_ = this.closest('.ds-result-full-view__scroll, .ds-result-preview__body') as HTMLElement | null;
      if (!box_ || this === box_) return box(0, 100, 100, 100);
      const i = [...box_.querySelectorAll('h1, h2')].indexOf(this);
      if (i < 0) return box(0, 0, 0, 0);
      return box(0, 100 + at[box_.classList.contains('ds-result-full-view__scroll') ? 'full' : 'panel'][i] - box_.scrollTop, 100, 20);
    });
    await open();
    const panel = q('.ds-result-preview__body')!;
    panel.scrollTop = 210;
    await goFull();
    const whole = q('.ds-result-full-view__scroll')!;
    expect(whole.scrollTop).toBe(330);
    whole.scrollTop = 645;
    await press(whole, 'Escape');
    expect(panel.scrollTop).toBe(405);
  });
});

describe('a page in full screen', () => {
  it('is the same view: hidden at once, placed at its final size only once the layer is there, and back once it is gone', async () => {
    asPage();
    await open();
    expect(places().at(-1)).toEqual(PANEL);
    calls.length = 0;
    enlarge()!.focus();
    await click(enlarge()!);
    // Still fading in: hidden, never a size on the way.
    expect(places()).toEqual([null]);
    expect(document.activeElement).toBe(fullButton(t('images.lightbox.close')));
    await faded();
    expect(places()).toEqual([null, WHOLE]);
    calls.length = 0;
    await act(async () => void fullButton(t('images.lightbox.close')).click());
    expect(places()).toEqual([null]);
    expect(layer()).not.toBeNull();
    await faded();
    expect(places().at(-1)).toEqual(PANEL);
    expect(places().filter(Boolean)).toEqual([PANEL]);
    expect(named('openPage')).toEqual([]);
    expect(named('closePage')).toEqual([]);
  });

  it('says it is isolated in the page line, has no default app and not the note about the internet', async () => {
    asPage();
    answers.openPage = () => ({ state: 'ok', id: 1, version: 'v1', blocked: true });
    await openFull();
    expect(q('.ds-result-full-view .ds-page-line')!.textContent).toBe(t('result.isolated'));
    expect(fullButtons()).toEqual([expect.stringMatching(/^Show in /), t('images.lightbox.close')]);
    expect(full()!.textContent).not.toContain(t('result.error.blocked'));
  });

  it('shows the new version in the line; Update stays in full screen with the focus on Close', async () => {
    asPage();
    await openFull();
    contents[1] = { ...PAGE, version: 'v2' } as ResultContent;
    await changed();
    expect(q('.ds-result-full-view .ds-page-line')!.textContent).toContain(t('result.newVersion'));
    expect(named('updatePage')).toEqual([]);
    await click(fullButton(t('result.update')));
    await settle();
    expect(named('updatePage')).toHaveLength(1);
    expect(full()).not.toBeNull();
    expect(document.activeElement).toBe(fullButton(t('images.lightbox.close')));
    expect(q('.ds-result-full-view .ds-page-line')!.textContent).toBe(t('result.isolated'));
    expect(places().at(-1)).toEqual(WHOLE);
    expect(named('openPage')).toHaveLength(1);
  });

  it('says it stopped, gives the button the keyboard the page had, stays in full screen, and Escape still works', async () => {
    asPage();
    await openFull();
    await emit({ type: 'page-stopped', ...address, reason: 'frozen', hadFocus: true });
    expect(q('.ds-result-full-view__message')!.textContent).toContain(t('result.pageStopped'));
    expect(document.activeElement).toBe(fullButton(t('result.pageReopen')));
    await click(fullButton(t('result.pageReopen')));
    expect(named('openPage')).toHaveLength(2);
    expect(places().at(-1)).toEqual(WHOLE);
    await emit({ type: 'page-stopped', ...address, reason: 'memory', hadFocus: true });
    await press(document.activeElement!, 'Escape');
    await faded();
    expect(layer()).toBeNull();
    expect(title()).toBe('Site');
  });

  it('closes only full screen on Escape from the page', async () => {
    asPage();
    await openFull();
    await emit({ type: 'page-key', ...address, key: 'Escape' });
    await faded();
    expect(layer()).toBeNull();
    expect(isPreview()).toBe(true);
    expect(document.activeElement).toBe(enlarge());
  });

  it('moves with F6 between the header and the page, and Tab into its box passes the keyboard on', async () => {
    asPage();
    await openFull();
    const show = fullButton(t('skills.reveal.mac')) ?? fullButton(t('skills.reveal.win'));
    show.focus();
    await press(show, 'F6');
    expect(named('focusPage')).toHaveLength(1);
    fullButton(t('images.lightbox.close')).focus();
    await emit({ type: 'page-key', ...address, key: 'F6' });
    expect(document.activeElement).toBe(show);
    await act(async () => q<HTMLElement>('.ds-result-full-view__page')!.focus());
    expect(named('focusPage')).toHaveLength(2);
    // F6 with the keyboard on the page's box, or fallen on the body: back to the header afterwards.
    await press(q('.ds-result-full-view__page')!, 'F6');
    await emit({ type: 'page-key', ...address, key: 'F6' });
    expect(document.activeElement).toBe(fullButton(t('images.lightbox.close')));
    (document.activeElement as HTMLElement).blur();
    await press(document.body, 'F6');
    expect(named('focusPage')).toHaveLength(4);
  });

  it('is hidden under "Waiting on you" and under a dialog, and comes back to full screen as it was', async () => {
    asPage();
    await openFull();
    await menu('focus-waiting');
    expect(q('.ds-focus-view-layer')).not.toBeNull();
    expect(places().at(-1)).toBeNull();
    // Escape closes only what is on top.
    await press(document.activeElement!, 'Escape');
    await faded();
    expect(q('.ds-focus-view-layer')).toBeNull();
    expect(full()).not.toBeNull();
    expect(places().at(-1)).toEqual(WHOLE);
    for (const html of ['menu', 'dialog']) {
      const over = document.createElement('div');
      over.setAttribute('role', html);
      vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
        if (this === over) return box(100, 100, 200, 200);
        if (!this.classList.contains('result-page')) return box(0, 0, 0, 0);
        return this.closest('.ds-result-full-view') ? box(0, 92, 1280, 708) : box(700, 120, 500, 600);
      });
      await act(async () => void document.body.appendChild(over));
      await settle();
      expect(places().at(-1), html).toBeNull();
      await act(async () => over.remove());
      await settle();
      expect(places().at(-1), html).toEqual(WHOLE);
    }
    expect(named('openPage')).toHaveLength(1);
    expect(named('closePage')).toEqual([]);
  });
});

describe('a file that goes away or turns unfit', () => {
  it('keeps the content under a banner; asking closes full screen and writes in the composer', async () => {
    await openFull();
    results = [view(1, 'Launch plan', { state: 'missing' }), view(2, 'Price list')];
    await changed();
    expect(q('.ds-result-full-view__banner .ds-banner--warning')!.textContent).toContain(t('result.error.missing'));
    expect(q('.ds-result-full-view__column')!.textContent).toContain('We open in March.');
    await click(fullButton(t('result.askFind', { cosName: 'Ada' })));
    await faded();
    expect(layer()).toBeNull();
    const composer = q<HTMLTextAreaElement>('.thread textarea')!;
    expect(composer.value).toBe(t('result.askFindMessage', { title: 'Launch plan' }));
    expect(document.activeElement).toBe(composer);
  });

  it.each(['tooLarge', 'unreadable', 'empty'] as const)('shows the panel’s message for a file that turns %s', async (state) => {
    await openFull();
    results = [view(1, 'Launch plan', { state }), view(2, 'Price list')];
    await changed();
    await settle();
    expect(q('.ds-result-full-view__message')!.textContent).toBe(q('.ds-result-preview__body')!.textContent);
    expect(q('.ds-result-full-view__column')).toBeNull();
  });

  it('shows the panel’s message for a page refused after Update', async () => {
    asPage();
    answers.updatePage = () => ({ state: 'tooLarge' });
    await openFull();
    contents[1] = { ...PAGE, version: 'v2' } as ResultContent;
    await changed();
    await click(fullButton(t('result.update')));
    expect(q('.ds-result-full-view__message')!.textContent).toContain('too large to show here');
  });
});

describe('what closes full screen, and what waits for it', () => {
  const gone = () => {
    expect(layer()).toBeNull();
    expect(q('.ds-app-shell')!.closest('[inert]')).toBeNull();
  };

  it('Close tab closes it and leaves the chat tab', async () => {
    answers.listTabs = () => [{ tabId: 't1', persona: 'Nina', role: 'Research', department: 'research', agent: 'research', status: 'open', title: null, pendingWork: false }];
    const thread = answers.getThread as (o: string, id: string) => object;
    answers.getThread = (orgId: string, threadId: string) => (threadId === 'cos' ? thread(orgId, threadId) : { ...thread(orgId, threadId), threadId, entries: [at('n', 'assistant', 'Here: [Launch plan](coa:result/plan.md).', { author: 'Nina' })] });
    await start();
    await click(all('.chat-tabs [role="tab"]')[1]);
    await click(cardButton(0));
    await goFull();
    await menu('close-tab');
    gone();
    expect(named('closeTab')).toEqual([]);
    expect(all('.chat-tabs [role="tab"]')).toHaveLength(2);
    expect(isPreview()).toBe(true);
  });

  it.each(['settings', 'org-chart', 'new-session', 'toggle-timeline'] as const)('the %s command closes it and then runs', async (command) => {
    await openFull();
    await menu(command);
    await settle(60);
    gone();
    if (command === 'settings') expect(q('.ds-settings, [class*="settings"]')).not.toBeNull();
    if (command === 'org-chart') expect(q('[class*="org-chart"], [class*="ds-org-chart"]')).not.toBeNull();
    if (command === 'new-session') expect(named('newSession').map((c) => c.slice(1))).toEqual([['o1']]);
    if (command === 'toggle-timeline') expect(named('setSettings').map((c) => c[2])).toContainEqual({ timelineOpen: true });
  });

  it('the panel shortcut does nothing', async () => {
    await openFull();
    await press(window, 's', { code: 'KeyS', metaKey: true, altKey: true });
    await press(window, 'b', { ctrlKey: true, shiftKey: true });
    await press(full()!, 'Escape');
    await faded();
    expect(panelToggle().getAttribute('aria-expanded')).toBe('true');
  });

  it('another org closes it first, and coming back shows the panel', async () => {
    await openFull();
    await click(orgTile('Bolt'));
    await faded();
    gone();
    await click(orgTile('Acme'));
    await faded();
    expect(layer()).toBeNull();
    expect(title()).toBe('Launch plan');
  });

  it('another org with "Waiting on you" over it leaves nothing inert', async () => {
    await openFull();
    await menu('focus-waiting');
    await click(orgTile('Bolt'));
    await faded();
    expect(q('.ds-focus-view-layer')).toBeNull();
    gone();
  });

  it('another result closes it first', async () => {
    await openFull();
    await click(cardButton(1));
    await faded();
    gone();
    expect(title()).toBe('Price list');
  });

  it('is not there again after a restart of the window', async () => {
    await openFull();
    await act(async () => root.unmount());
    resetResults();
    resetResultContents();
    root = createRoot(host);
    await start();
    expect(layer()).toBeNull();
    expect(isPreview()).toBe(false);
  });

  it('a reply from "Waiting on you" over it closes it and reaches the composer', async () => {
    await openFull();
    await menu('focus-waiting');
    const reply = all<HTMLButtonElement>('.ds-focus-view-layer button').find((b) => b.textContent === t('waiting.reply') || b.textContent === t('waiting.answer'))!;
    await click(reply);
    await faded();
    await faded();
    gone();
    expect(document.activeElement).toBe(q('.thread textarea'));
  });

  it('toasts wait until it closes', async () => {
    await openFull();
    await emit({ type: 'dispatch-ended', orgId: 'o1', dispatch: { id: 'd1', name: 'Nina', description: 'the plan', state: 'done' } as never });
    expect(all('.ds-toast')).toEqual([]);
    await press(full()!, 'Escape');
    await faded();
    expect(all('.ds-toast').map((e) => e.textContent)).toEqual([expect.stringContaining('Nina')]);
  });
});
