// @vitest-environment jsdom
// The side area beside the chat, in App: what opens it and where focus goes, the panel that is never remounted, hidden and shown,
// each org's own view, following the file, the messages, a document's safe rendering, an answer's picture, and that with the preview
// off the shell is told nothing new and a tile opens full screen. jsdom does no layout: the observer reports the shell body.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { draftText } from '../../src/renderer/draft-text';
import { resetPictures } from '../../src/renderer/picture-store';
import { resetResultContents } from '../../src/renderer/result-content-store';
import { holdHeading } from '../../src/renderer/result-reading';
import { seenResult } from '../../src/renderer/result-seen';
import { resetResults } from '../../src/renderer/result-store';
import { resetResultPictures } from '../../src/renderer/ResultSide';
import { timelineMode } from '../../src/renderer/timeline-logic';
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
const picture = (n: number, name: string, patch: Partial<PictureView> = {}): PictureView => ({ n, number: n, src: `${n}.png`, alt: `${name}, described`, title: name, name, block: true, status: 'ready', width: 40, height: 30, scalable: false, backing: null, hasFile: true, ...patch });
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
const meta = () => q('.ds-result-preview__meta')?.textContent ?? null;
const bodyText = () => q('.ds-result-preview__body')?.textContent ?? '';
const tab = (name: string) => all<HTMLElement>('.ds-result-preview__tabs [role="tab"]').find((e) => e.textContent!.startsWith(name))!;
const action = (label: string) => q<HTMLButtonElement>(`.ds-result-preview__actions button[aria-label="${label}"]`);
const actions = () => all('.ds-result-preview__actions button').map((b) => b.getAttribute('aria-label'));
const click = async (el: Element, detail = 1) => {
  await act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
  await settle();
};
const escape = async (el: Element) => {
  await act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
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
    getOrgChart: () => ({ ceo: { roleId: 'ceo', displayName: 'CEO' }, cos: { displayName: 'Ada', model: null }, departments: [], looks: { depts: {} }, workers: { rule: null, types: [] }, tiers: [], problems: [], error: null, staleError: null }),
    getThread: (orgId: string, threadId: string) => ({ orgId, threadId, busy: false, handoffsWaiting: 0, title: 'Ada', speaker: 'Ada', entries: entries[orgId], streaming: '' }),
    getResults: () => results,
    readResult: (_o: string, _t: string, _e: string, n: number) => contents[n],
    watchResult: () => true,
    openResultOutside: () => true,
    revealResult: () => true,
    getPictures: () => pictures,
    getPicture: () => PNG,
    saveAnswerPicture: () => ({ status: 'cancelled' }),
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

describe('opening a result', () => {
  it('wraps the panel without remounting it, and shows the header of a document', async () => {
    await start();
    const panel = q('.side-panel')!;
    expect(isPreview()).toBe(false);
    await click(cardButton(0));
    expect(q('.side-panel')).toBe(panel);
    expect(isPreview()).toBe(true);
    expect(title()).toBe('Launch plan');
    expect(meta()).toMatch(/^Document, by Ada, last changed on /);
    expect(tab('Panel').getAttribute('aria-label')).toBe('Panel, 1 waiting on you');
    expect(tab('Result').getAttribute('aria-selected')).toBe('true');
    expect(actions()).toEqual([t('pictures.enlarge'), t('result.openApp'), expect.stringMatching(/^Show in /), t('result.close')]);
    expect(bodyText()).toContain('We open in March.');
    expect(seenResult('o1', 'plan.md')).toBe(CHANGED);
    expect(all('[role="status"]').map((e) => e.textContent)).toContain('Result open: Launch plan');
    await click(action(t('result.close'))!);
    expect(isPreview()).toBe(false);
    expect(q('.side-panel')).toBe(panel);
    expect(named('unwatchResult')).not.toEqual([]);
  });

  it('offers the default app only when the file can be opened', async () => {
    results = [view(1, 'Launch plan', { canOpen: undefined }), view(2, 'Price list')];
    await open();
    expect(action(t('result.openApp'))).toBeNull();
  });

  it('replaces the result with another, and keeps its own width, half by default', async () => {
    await open();
    expect(aside().style.getPropertyValue('--ds-side-width')).toBe('564px');
    await click(cardButton(1));
    expect(title()).toBe('Price list');
    expect(bodyText()).toContain('Twelve products.');
    const handle = q('[role="separator"][aria-label="Result width"]')!;
    await act(async () => void handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    await settle(500);
    expect(Number(localStorage.getItem('coa.previewWidth'))).toBeGreaterThan(564);
    expect(localStorage.getItem('coa.sideWidth')).toBeNull();
    // Enter, like a double click, goes back to half.
    await act(async () => void handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await settle(500);
    expect(localStorage.getItem('coa.previewWidth')).toBeNull();
    expect(aside().style.getPropertyValue('--ds-side-width')).toBe('564px');
  });

  it('keeps the usual panel one tab away, and the result as it was', async () => {
    await open();
    await click(tab('Panel'));
    expect(tab('Panel').getAttribute('aria-selected')).toBe('true');
    expect(isPreview()).toBe(true);
    await click(tab('Result'));
    expect(bodyText()).toContain('We open in March.');
  });

  it('leaves focus where it is with the mouse, takes it to the title with the keyboard, and gives it back on Escape', async () => {
    await start();
    cardButton(0).focus();
    await click(cardButton(0), 1);
    expect(document.activeElement).toBe(cardButton(0));
    await click(cardButton(1), 0);
    expect(document.activeElement).toBe(q('.ds-result-preview__title'));
    await escape(document.activeElement!);
    expect(isPreview()).toBe(false);
    expect(document.activeElement).toBe(cardButton(1));
  });
});

describe('hidden and shown, and each org', () => {
  it('opens a hidden area and hides it again on close', async () => {
    await start();
    await click(panelToggle());
    expect(aside().hidden).toBe(true);
    await click(cardButton(0));
    expect(aside().hidden).toBe(false);
    await click(action(t('result.close'))!);
    expect(aside().hidden).toBe(true);
  });

  it('keeps the result while the top bar hides the area, and returns to the panel on close', async () => {
    await open();
    await click(panelToggle());
    expect(aside().hidden).toBe(true);
    await click(panelToggle());
    expect(aside().hidden).toBe(false);
    expect(title()).toBe('Launch plan');
    await click(action(t('result.close'))!);
    expect(aside().hidden).toBe(false);
  });

  it('shows each org its own view and stops following the file in between', async () => {
    await open();
    await click(orgTile('Bolt'));
    await settle(60);
    expect(isPreview()).toBe(false);
    expect(named('unwatchResult').length).toBeGreaterThan(0);
    await click(orgTile('Acme'));
    await settle(60);
    expect(title()).toBe('Launch plan');
    expect(bodyText()).toContain('We open in March.');
  });
});

describe('following the file', () => {
  it('watches it, reads it again on a change and keeps the old text until the new one is ready', async () => {
    await open();
    expect(named('watchResult')).toEqual([['watchResult', 'o1', 'cos', 'r', 1]]);
    let finish!: (c: ResultContent) => void;
    contents[1] = new Promise<ResultContent>((r) => (finish = r));
    await changed();
    expect(bodyText()).toContain('We open in March.');
    await act(async () => finish(doc('We open in April.')));
    expect(bodyText()).toContain('We open in April.');
  });

  it('ignores the answer of an earlier request', async () => {
    await open();
    let late!: (c: ResultContent) => void;
    contents[1] = new Promise<ResultContent>((r) => (late = r));
    await changed();
    contents[1] = doc('Newest.');
    await changed();
    await act(async () => late(doc('Older.')));
    expect(bodyText()).toContain('Newest.');
  });

  it('keeps the text of a file that is gone, under a banner', async () => {
    await open();
    results = [view(1, 'Launch plan', { state: 'missing', opens: 'none', changedAt: null })];
    await changed();
    expect(q('.ds-result-preview .ds-banner')!.textContent).toContain(t('result.error.missing'));
    expect(bodyText()).toContain('We open in March.');
    expect(actions()).toEqual([t('pictures.enlarge'), t('result.close')]);
  });

  it('keeps what it shows when the chat is closed, never "not found"', async () => {
    await open();
    results = [];
    contents[1] = { kind: 'none', state: 'missing' };
    await changed();
    expect(bodyText()).toContain('We open in March.');
    expect(q('.ds-result-preview .ds-banner')).toBeNull();
  });
});

describe('the messages', () => {
  const after = async (patch: Partial<ResultView>) => {
    await start();
    results = [view(1, 'Launch plan', patch), view(2, 'Price list')];
    // The card still says what it read before.
    await click(cardButton(0));
  };

  it('not found: asks the chief of staff in the composer, without sending', async () => {
    await after({ state: 'missing', opens: 'none', changedAt: null });
    expect(bodyText()).toContain(t('result.error.missing'));
    await click(all<HTMLButtonElement>('.ds-empty button')[0]);
    expect(q<HTMLTextAreaElement>('.ds-composer__input')!.value).toBe('I cannot find the file "Launch plan" any more. Can you find it?');
    expect(named('send')).toEqual([]);
  });

  it('too large, with its size and the default app when allowed', async () => {
    await after({ state: 'tooLarge', opens: 'app', size: 3 * 1024 * 1024 });
    expect(bodyText()).toContain('This file is 3 MB, too large to show here.');
    await click(all<HTMLButtonElement>('.ds-empty button')[0]);
    expect(named('openResultOutside')).toHaveLength(1);
  });

  it.each(['unreadable', 'empty', 'outside'] as const)('%s', async (state) => {
    await after({ state, canOpen: undefined });
    expect(bodyText()).toContain(t(`result.error.${state}`));
    expect(all('.ds-empty button')).toEqual([]);
  });

  it('shows a skeleton while the file is read', async () => {
    contents[1] = new Promise<ResultContent>(() => undefined);
    await open();
    expect(q('.ds-result-preview__loading')).not.toBeNull();
    expect(title()).toBe('Launch plan');
  });
});

describe('a reading that fails', () => {
  const unreadable = () => expect(bodyText()).toContain(t('result.error.unreadable'));

  it.each([
    ['rejects', () => Promise.reject(new Error('no'))],
    ['returns nothing', () => null],
  ])('says the file cannot be read when reading it %s', async (_name, fail) => {
    answers.readResult = fail;
    await open();
    unreadable();
    expect(q('.ds-result-preview__loading')).toBeNull();
  });

  it('says so when the results cannot be listed', async () => {
    await start();
    answers.getResults = () => Promise.reject(new Error('no'));
    await click(cardButton(0));
    unreadable();
  });

  it('keeps what is shown when a later reading fails', async () => {
    await open();
    answers.readResult = () => Promise.reject(new Error('no'));
    await changed();
    answers.getResults = () => Promise.reject(new Error('no'));
    await changed();
    expect(bodyText()).toContain('We open in March.');
  });
});

describe('Escape', () => {
  const inside = () => q<HTMLElement>('.ds-result-preview__title')!;

  it('closes only the result, not the org chart behind it', async () => {
    await open();
    await click(q(`[aria-label="${t('orgchart.open')}"]`)!);
    expect(q('.ds-org-chart')).not.toBeNull();
    await escape(inside());
    expect(isPreview()).toBe(false);
    expect(q('.ds-org-chart')).not.toBeNull();
    // The next Escape reaches the chart.
    await escape(document.body);
    expect(q('.ds-org-chart')).toBeNull();
  });

  it('closes only the result, not the timeline', async () => {
    await open();
    await click(q('[aria-label^="Open the timeline"]')!);
    expect(q('[aria-label^="Close the timeline"]')).not.toBeNull();
    await escape(inside());
    expect(isPreview()).toBe(false);
    expect(q('[aria-label^="Close the timeline"]')).not.toBeNull();
  });

  it('closes a menu open over the area first', async () => {
    pictures = [picture(1, 'Green sign')];
    entries.o1 = [at('r', 'assistant', '![Green sign, described](1.png "Green sign")', { pictures: true })];
    results = [];
    await start();
    await click(q('button.ds-picture__stage')!);
    await click(action(t('pictures.more', { name: '1. Green sign' }))!);
    await escape(q('[role="menuitem"]')!);
    await settle(500);
    expect(q('[role="menuitem"]')).toBeNull();
    expect(isPreview()).toBe(true);
    await escape(inside());
    expect(isPreview()).toBe(false);
  });
});

describe('closing the chat of a result', () => {
  it('keeps its content', async () => {
    const tabInfo = { tabId: 'd', orgId: 'o1', agent: 'max', persona: 'Max', role: 'Design', status: 'open', openedAt: CHANGED, closedAt: null, notePath: null, pendingWork: false };
    answers.listTabs = () => [tabInfo];
    entries.o1 = [at('r', 'assistant', 'Ready: [Launch plan](coa:result/plan.md).')];
    await start();
    await click(all('[role="tab"]').find((e) => e.textContent!.includes('Max'))!);
    await click(cardButton(0));
    expect(title()).toBe('Launch plan');
    results = [];
    contents[1] = { kind: 'none', state: 'missing' };
    await emit({ type: 'tabs', orgId: 'o1', tabs: [] });
    expect(all('[role="tab"]').some((e) => e.textContent!.includes('Max'))).toBe(false);
    await changed('tab:d');
    expect(named('readResult').at(-1)).toEqual(['readResult', 'o1', 'tab:d', 'r', 1]);
    expect(title()).toBe('Launch plan');
    expect(bodyText()).toContain('We open in March.');
  });
});

describe('a document', () => {
  it('has https links only, no raw HTML, and only the pictures that came with it', async () => {
    contents[1] = doc('[web](https://example.com) [file](notes.md) <img src="x.png"> <b>raw</b>\n\n![The front](my front.png) ![A map](https://example.com/map.png)\n\n![Sketch](<my sketch.png>)', [
      { src: 'my sketch.png', dataUrl: PNG },
      { src: 'https://example.com/map.png', dataUrl: null },
    ]);
    await open();
    const body = q('.ds-result-preview__body')!;
    expect([...body.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['web']);
    expect(body.querySelector('b')).toBeNull();
    expect([...body.querySelectorAll('img')].map((i) => [i.getAttribute('src'), i.alt])).toEqual([[PNG, 'Sketch']]);
    expect(body.textContent).toContain('A map');
  });

  it('keeps the heading above the reader where it is when the text changes', () => {
    const box = document.createElement('div');
    const rect = (y: number) => () => ({ top: y - box.scrollTop }) as DOMRect;
    const fill = (tops: number[]) => {
      box.replaceChildren(...tops.map((y, i) => Object.assign(document.createElement('h2'), { textContent: `H${i}`, getBoundingClientRect: rect(y) })));
    };
    box.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    fill([0, 100, 300]);
    box.scrollTop = 130;
    const restore = holdHeading(box);
    fill([0, 250, 450]);
    restore();
    expect(box.scrollTop).toBe(280);
  });

  it('docks the timeline beside a result only in a wide window', () => {
    expect([timelineMode(1440, true), timelineMode(1440, true, true), timelineMode(1552, true, true)]).toEqual(['docked', 'overlay', 'docked']);
  });
});

describe('an answer’s pictures', () => {
  beforeEach(() => {
    pictures = [picture(1, 'Green sign'), picture(2, 'Blue sign', { backing: 'light' })];
    entries.o1 = [at('r', 'assistant', '![Green sign, described](1.png "Green sign")\n\n![Blue sign, described](2.png "Blue sign")', { pictures: true })];
    results = [];
  });
  const tiles = () => all<HTMLButtonElement>('button.ds-picture__stage');
  const shownImage = () => q<HTMLImageElement>('.result-picture img');

  it('opens beside the chat with its description and a pager, and marks its tile', async () => {
    await start();
    await click(tiles()[0]);
    expect(isPreview()).toBe(true);
    expect(q('.ds-lightbox')).toBeNull();
    expect(title()).toBe('1. Green sign');
    expect(meta()).toBe('Picture, by Ada');
    expect(q('.result-picture figcaption')!.textContent).toBe('Green sign, described');
    expect(shownImage()!.getAttribute('width')).toBe('40');
    expect(shownImage()!.closest('button')).toBeNull();
    expect(q('.ds-picture--shown')!.textContent).toContain('Green sign');
    expect(q('.ds-result-preview__position')!.textContent).toBe('1 of 2');
    await click(q(`.ds-result-preview__pager button[aria-label="${t('images.lightbox.next')}"]`)!);
    expect(title()).toBe('2. Blue sign');
    expect(q('.result-picture--light')).not.toBeNull();
    await click(action(t('pictures.onDark'))!);
    expect(q('.result-picture--dark')).not.toBeNull();
    await click(action(t('pictures.more', { name: '2. Blue sign' }))!);
    expect(all('[role="menuitem"]').map((e) => e.textContent)).toEqual([t('pictures.save'), expect.stringMatching(/^Show in /)]);
  });

  it('opens from its name in a sentence too, and takes focus to the title from the keyboard', async () => {
    entries.o1 = [at('r', 'assistant', 'See the ![Green sign, described](1.png "Green sign") here.\n\n![Blue sign, described](2.png "Blue sign")', { pictures: true })];
    await start();
    await click(q('button[data-picture="1"], .ds-markdown p button')!, 0);
    expect(title()).toBe('1. Green sign');
    expect(document.activeElement).toBe(q('.ds-result-preview__title'));
    await escape(document.activeElement!);
    expect(isPreview()).toBe(false);
  });

  it('opens full screen from Enlarge and gives focus back to it', async () => {
    await start();
    await click(tiles()[0]);
    const enlarge = action(t('pictures.enlarge'))!;
    enlarge.focus();
    await click(enlarge);
    expect(q('.ds-lightbox')).not.toBeNull();
    await escape(document.activeElement!);
    await settle(500);
    expect(q('.ds-lightbox')).toBeNull();
    expect(document.activeElement).toBe(enlarge);
    expect(isPreview()).toBe(true);
  });

  it('keeps the picture when its chat no longer answers', async () => {
    await start();
    await click(tiles()[0]);
    pictures = [];
    await emit({ type: 'pictures-changed', orgId: 'o1', threadId: 'cos', entryId: 'r' } as AppEvent);
    expect(shownImage()).not.toBeNull();
  });

  it('with the preview off opens full screen as before, and the shell is told nothing new', async () => {
    flag = false;
    await start();
    expect(all('.ds-picture__mark svg').length).toBe(2);
    await click(tiles()[0]);
    expect(q('.ds-lightbox')).not.toBeNull();
    expect(isPreview()).toBe(false);
    expect(aside().classList.contains('ds-app-shell__side--resizable')).toBe(true);
    expect(q('[role="separator"][aria-label="Side panel width"]')).not.toBeNull();
    expect(q('.ds-result-preview__head')).toBeNull();
    expect(q('[role="separator"][aria-label="Result width"]')).toBeNull();
    expect(named('watchResult')).toEqual([]);
  });

  it('with the preview off the side slot holds the bare panel', async () => {
    flag = false;
    await start();
    expect(q('.ds-result-preview')).toBeNull();
    expect(q('.side-panel')!.closest('.ds-app-shell__side')).toBe(aside());
  });

  it('gives focus back to the tile when the element pressed is gone', async () => {
    await start();
    const pressed = tiles()[1];
    pressed.focus();
    await click(pressed);
    await click(orgTile('Bolt'));
    await settle(60);
    await click(orgTile('Acme'));
    await settle(60);
    expect(pressed.isConnected).toBe(false);
    await click(action(t('result.close'))!);
    await settle(60);
    expect(document.activeElement).toBe(tiles()[1]);
  });

  it('a coa:result picture can be enlarged too', async () => {
    entries.o1 = [at('r', 'assistant', '[Shop front](coa:result/front.png)')];
    results = [view(1, 'Shop front', { kind: 'picture' })];
    contents[1] = { kind: 'picture', dataUrl: PNG, width: 40, height: 30, version: '1' };
    await open();
    expect(shownImage()!.getAttribute('src')).toBe(PNG);
    expect(action(t('result.openApp'))).toBeNull();
    await click(action(t('pictures.enlarge'))!);
    expect(q('.ds-lightbox')).not.toBeNull();
  });
});

describe('a page beside the chat', () => {
  const page: ResultContent = { kind: 'page', fileName: 'site.html', size: 10, changedAt: CHANGED, version: 'v1' };
  const PAGE_STOPPED = () => t('result.pageStopped');
  const note = () => q('.result-page-note');
  const line = () => q('.ds-page-line')?.textContent ?? null;
  const address = { orgId: 'o1', threadId: 'cos' as const, entryId: 'r', n: 1 };
  const names = (name: string) => named(name).map((c) => c.slice(1));
  const places = () => named('placePage').map((c) => c[5]);
  const key = async (el: Element, k: string) => {
    await act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
    await settle();
  };

  beforeEach(() => {
    results = [view(1, 'Site', { kind: 'page', fileName: 'site.html', canOpen: undefined }), view(2, 'Price list')];
    contents = { 1: page, 2: doc('Twelve products.') };
    answers.getAbout = () => ({ resultPreview: true, resultPages: true });
    answers.openPage = () => ({ state: 'ok', id: 1, version: 'v1', blocked: false });
    answers.updatePage = () => ({ state: 'ok', id: 2, version: 'v2', blocked: false });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const on = this.classList.contains('result-page');
      return { x: on ? 700 : 0, y: on ? 120 : 0, width: on ? 500 : 0, height: on ? 600 : 0, left: on ? 700 : 0, top: on ? 120 : 0, right: on ? 1200 : 0, bottom: on ? 720 : 0 } as DOMRect;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('opens by address, says it is isolated, is placed, and has no default app', async () => {
    await open();
    expect(names('openPage')).toEqual([['o1', 'cos', 'r', 1]]);
    expect(line()).toBe(t('result.isolated'));
    expect(note()).toBeNull();
    expect(actions()).toEqual([t('pictures.enlarge'), expect.stringMatching(/^Show in /), t('result.close')]);
    expect(q('.ds-result-preview__body--fill .result-page')).not.toBeNull();
    expect(places().at(-1)).toEqual({ x: 700, y: 120, width: 500, height: 600 });
    await click(action(t('result.close'))!);
    expect(names('closePage')).toEqual([['o1', 'cos', 'r', 1]]);
  });

  it('hides it for the panel tab and a dialog, without loading it again', async () => {
    await open();
    await click(tab('Panel'));
    expect(places().at(-1)).toBeNull();
    await click(tab('Result'));
    expect(places().at(-1)).not.toBeNull();
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    await act(async () => void document.body.appendChild(dialog));
    await settle();
    expect(places().at(-1)).toBeNull();
    await act(async () => dialog.remove());
    await settle();
    expect(places().at(-1)).not.toBeNull();
    expect(names('openPage')).toHaveLength(1);
  });

  it('closes it with another result and with another org', async () => {
    await open();
    await click(cardButton(1));
    expect(names('closePage')).toEqual([['o1', 'cos', 'r', 1]]);
    await click(cardButton(0));
    await click(orgTile('Bolt'));
    expect(names('closePage')).toHaveLength(2);
  });

  it('shows the note about the internet once', async () => {
    answers.openPage = () => ({ state: 'ok', id: 1, version: 'v1', blocked: true });
    await open();
    await emit({ type: 'page-blocked', ...address });
    expect(all('.result-page-note').map((e) => e.textContent)).toEqual([t('result.error.blocked')]);
  });

  it('says there is a new version and loads it only on Update', async () => {
    await open();
    contents[1] = { ...page, version: 'v2' };
    await changed();
    expect(line()).toContain(t('result.newVersion'));
    expect(names('updatePage')).toEqual([]);
    await click(all<HTMLButtonElement>('.ds-page-line button')[0]);
    expect(names('updatePage')).toEqual([['o1', 'cos', 'r', 1]]);
    expect(line()).toBe(t('result.isolated'));
    expect(names('openPage')).toHaveLength(1);
  });

  it('keeps the page and says the file is gone', async () => {
    await open();
    results = [view(1, 'Site', { kind: 'page', state: 'missing' })];
    await changed();
    expect(bodyText()).not.toContain(t('result.error.missing'));
    expect(q('.result-page')).not.toBeNull();
    expect(q('.ds-result-preview__notice')!.textContent).toContain(t('result.error.missing'));
    expect(names('closePage')).toEqual([]);
  });

  it('says it stopped, gives the button the keyboard it had, and opens it again', async () => {
    await open();
    await emit({ type: 'page-stopped', ...address, reason: 'frozen', hadFocus: true });
    expect(bodyText()).toContain(PAGE_STOPPED());
    expect(line()).toBe(t('result.isolated'));
    const again = q<HTMLButtonElement>('.ds-result-preview__body button')!;
    expect(again.textContent).toBe(t('result.pageReopen'));
    expect(document.activeElement).toBe(again);
    await click(again);
    expect(names('openPage')).toHaveLength(2);
    expect(bodyText()).not.toContain(PAGE_STOPPED());
  });

  it('gives the existing message for a file too large to load', async () => {
    answers.openPage = () => ({ state: 'tooLarge' });
    await open();
    expect(bodyText()).toContain('too large to show here');
    expect(line()).toBe(t('result.isolated'));
  });

  it('moves the keyboard with F6 and closes with Escape from the page', async () => {
    await open(0, 0);
    const card = cardButton(0);
    expect(document.activeElement).toBe(q('.ds-result-preview__title'));
    const show = all<HTMLButtonElement>('.ds-result-preview__actions button')[0];
    show.focus();
    await key(show, 'F6');
    expect(names('focusPage')).toEqual([['o1', 'cos', 'r', 1]]);
    q<HTMLElement>('.ds-result-preview__title')!.focus();
    await emit({ type: 'page-key', ...address, key: 'F6' });
    expect(document.activeElement).toBe(show);
    await emit({ type: 'page-key', ...address, key: 'Escape' });
    await settle(60);
    expect(isPreview()).toBe(false);
    expect(document.activeElement).toBe(card);
  });

  it('does not open where pages are not shown, nor with the preview off', async () => {
    answers.getAbout = () => ({ resultPreview: true, resultPages: false });
    await open();
    expect(isPreview()).toBe(false);
    expect(named('revealResult')).toHaveLength(1);
    expect(named('openPage')).toEqual([]);
  });

  it('asks for no page with the preview off', async () => {
    flag = false;
    answers.getAbout = () => ({});
    await start();
    expect(cardButton(0)).toBeUndefined();
    expect(named('openPage')).toEqual([]);
  });
});
