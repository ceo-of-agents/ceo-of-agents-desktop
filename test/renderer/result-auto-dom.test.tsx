// @vitest-environment jsdom
// A result opening by itself beside the chat, in App: it opens once a turn ends with one result, each condition of `result-auto.ts`
// leaves only the card, a version opens once and a closed file never, and the focus stays where it was.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { draftContext } from '../../src/renderer/draft-context';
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
const view = (n: number, title: string, patch: Partial<ResultView> = {}): ResultView => ({ n, title, fileName: `${title}.md`, kind: 'document', state: 'ok', size: 100, changedAt: CHANGED, fileId: 'f1', opens: 'panel', canOpen: true, ...patch });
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
let gate: Promise<void> | null;
let storage: Map<string, string>;
let focused: boolean;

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
const tab = (name: string) => all<HTMLElement>('.ds-result-preview__tabs [role="tab"]').find((e) => e.textContent!.startsWith(name))!;
const action = (label: string) => q<HTMLButtonElement>(`.ds-result-preview__actions button[aria-label="${label}"]`);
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
  draftContext.delete('o1|cos');
  flag = true;
  gate = null;
  focused = true;
  entries = { o1: [at('q', 'user', 'Ready?')], o2: [at('q', 'user', 'Hello')] };
  results = [view(1, 'Launch plan')];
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
    getResults: async () => {
      await gate;
      return results;
    },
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
  const store = (storage = new Map<string, string>());
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() });
  (window as { innerWidth: number }).innerWidth = 1280;
  window.matchMedia = (() => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  // jsdom does no layout: the side area needs a box, or it counts as covered.
  const rect = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.classList.contains('ds-app-shell__side') ? ({ x: 900, y: 40, left: 900, top: 40, right: 1280, bottom: 800, width: 380, height: 760 } as DOMRect) : rect.call(this);
  });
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
  vi.restoreAllMocks();
});

const composer = () => q<HTMLTextAreaElement>('.thread textarea')!;
const state = (busy: boolean, orgId = 'o1') => emit({ type: 'thread-state', state: { orgId, threadId: 'cos', busy, handoffsWaiting: 0 } });
const entry = (e: ThreadEntry, orgId = 'o1') => {
  entries[orgId].push(e);
  return emit({ type: 'thread-entry', orgId, threadId: 'cos', entry: e });
};
let seq = 0;
const plan = 'Ready: [Launch plan](coa:result/plan.md).';
/** One turn of the chief of staff: the answer's entries, then it ends. */
const turn = async (texts: Array<string | Partial<ThreadEntry>> = [plan]) => {
  await state(true);
  for (const text of texts) await entry(at(`a${++seq}`, 'assistant', '', typeof text === 'string' ? { text } : text));
  await state(false);
  await settle(60);
};
const type = async (text: string) => {
  await act(async () => {
    draftText.set('o1|cos', text);
    composer().dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const ready = async () => {
  await start();
  composer().focus();
};
const close = () => click(action(t('result.close'))!);
const tile = (patch: Partial<PictureView> = {}) => picture(1, 'Shop sign', { fileId: 'f-pic', changedAt: CHANGED, size: 10, ...patch });
const pictureText = '![Shop sign, described](1.png "Shop sign")';

describe('opens by itself', () => {
  it('the only result of the turn that ended, leaving focus and caret in the composer', async () => {
    await ready();
    await type('');
    await turn();
    expect(isPreview()).toBe(true);
    expect(title()).toBe('Launch plan');
    expect(document.activeElement).toBe(composer());
    expect(composer().selectionStart).toBe(0);
    expect(all('[role="status"]').map((e) => e.textContent)).toContain('Result open: Launch plan');
  });

  it('from the body, and gives focus to the card on close', async () => {
    await start();
    await turn();
    expect(isPreview()).toBe(true);
    expect(document.activeElement).toBe(document.body);
    await close();
    expect(document.activeElement).toBe(cardButton(0));
  });

  it('a page, which is never given the keyboard', async () => {
    results = [view(1, 'Sign up', { kind: 'page', fileName: 'index.html', canOpen: undefined })];
    contents = { 1: { kind: 'page', fileName: 'index.html', size: 10, changedAt: CHANGED, version: 'v1' } };
    answers.getAbout = () => ({ resultPreview: true, resultPages: true });
    answers.openPage = () => ({ state: 'ok', id: 1, version: 'v1', blocked: false });
    await ready();
    await turn(['[Sign up](coa:result/index.html)']);
    expect(title()).toBe('Sign up');
    expect(named('openPage')).toHaveLength(1);
    expect(named('focusPage')).toEqual([]);
    expect(document.activeElement).toBe(composer());
  });

  it('the same file named twice in the turn', async () => {
    await ready();
    await turn([plan, plan]);
    expect(isPreview()).toBe(true);
  });

  it('after Send clicked with the mouse, the focus staying where it was', async () => {
    answers.send = () => ({ ok: true });
    await ready();
    await type('Go');
    const send = q<HTMLButtonElement>('.thread button[aria-label="Send"]')!;
    send.focus();
    await click(send);
    expect(named('send')).toHaveLength(1);
    expect(document.activeElement).toBe(send);
    await turn();
    expect(isPreview()).toBe(true);
    expect(document.activeElement).toBe(send);
  });

  it('from the tab of another chat or a plain button outside the side area', async () => {
    answers.listTabs = () => [{ tabId: 't1', persona: 'Nina', role: 'Research', department: 'research', agent: 'research', status: 'open', title: null, pendingWork: false }];
    await ready();
    const chip = all<HTMLElement>('.chat-tabs [role="tab"]')[1];
    for (const el of [chip, panelToggle()]) {
      el.focus();
      expect(el.closest('.ds-app-shell__side')).toBeNull();
    }
    chip.focus();
    await turn();
    expect(isPreview()).toBe(true);
    expect(document.activeElement).toBe(chip);
  });

  it('a picture alone', async () => {
    pictures = [tile()];
    await ready();
    await turn([{ text: pictureText, pictures: true }]);
    expect(isPreview()).toBe(true);
    expect(title()).toContain('Shop sign');
    expect(document.activeElement).toBe(composer());
  });

  it('a picture still being made, once it is ready', async () => {
    pictures = [tile({ status: 'making' })];
    await ready();
    await turn([{ text: pictureText, pictures: true }]);
    expect(isPreview()).toBe(false);
    pictures = [tile()];
    await emit({ type: 'pictures-changed', orgId: 'o1', threadId: 'cos', entryId: `a${seq}` });
    await settle(60);
    expect(isPreview()).toBe(true);
  });

  it('a document beside a picture with a problem, which does not count', async () => {
    pictures = [tile({ status: 'problem', problem: 'missing' })];
    await ready();
    await turn([{ text: `${plan}\n\n${pictureText}`, pictures: true }]);
    expect(title()).toBe('Launch plan');
  });
});

describe('only the card', () => {
  const stays = async (setup: () => unknown, texts?: Array<string | Partial<ThreadEntry>>) => {
    await ready();
    await setup();
    await turn(texts);
    expect(isPreview()).toBe(false);
    expect(all('.ds-result-card').length).toBeGreaterThan(0);
  };

  it('two results', async () => {
    results = [view(1, 'Launch plan'), view(2, 'Price list', { fileId: 'f2' })];
    await stays(() => undefined, ['[Launch plan](coa:result/plan.md) [Price list](coa:result/prices.md)']);
  });

  it('a document and a picture', async () => {
    pictures = [tile()];
    await stays(() => undefined, [{ text: `${plan}\n\n${pictureText}`, pictures: true }]);
  });

  it('a result the panel cannot show', async () => {
    results = [view(1, 'Launch plan', { opens: 'app', kind: 'pdf' })];
    await stays(() => undefined);
  });

  it('a missing file', async () => {
    results = [view(1, 'Launch plan', { state: 'missing', opens: 'none', fileId: undefined, changedAt: null, size: null })];
    await stays(() => undefined);
  });

  it('a file of no known version', async () => {
    results = [view(1, 'Launch plan', { fileId: undefined })];
    await stays(() => undefined);
  });

  it('a window that is not active', () => stays(() => (focused = false)));
  it('a window below 1280', () => stays(() => (window as { innerWidth: number }).innerWidth = 1279));
  it('a hidden panel', () => stays(() => click(panelToggle())));
  it('text in the composer, spaces too', () => stays(() => type('  ')));
  it('a quote chip', () => stays(() => act(async () => draftContext.set('o1|cos', { kind: 'quote', quote: { entryId: 'q', author: 'You', time: '2026-01-05T10:00:00Z', text: 'Ready?', own: true } }))));
  it('focus in the side area', () =>
    stays(() => {
      const inside = q<HTMLElement>('.ds-app-shell__side button')!;
      inside.focus();
      expect(document.activeElement).toBe(inside);
    }));

  it('focus in a field of a question card', () =>
    stays(async () => {
      const input = { questions: [{ question: 'Which shop?', header: 'Shop', multiSelect: false, options: [{ label: 'North', description: '' }, { label: 'South', description: '' }] }] };
      await emit({ type: 'permission', request: { requestId: 'r1', orgId: 'o1', threadId: 'cos', toolName: 'AskUserQuestion', input, summary: 'Which shop?', rule: '' } });
      const field = q<HTMLInputElement>('.thread input[type="text"]')!;
      field.focus();
      expect(document.activeElement).toBe(field);
    }));

  it('leaving a chat while its turn runs, for one that ended with a result', async () => {
    answers.listTabs = () => [{ tabId: 't1', persona: 'Nina', role: 'Research', department: 'research', agent: 'research', status: 'open', title: null, pendingWork: false }];
    const old = answers.getThread as (orgId: string, threadId: string) => object;
    entries['o1:t1'] = [at('n', 'assistant', plan, { author: 'Nina' })];
    answers.getThread = (orgId: string, threadId: string) => (threadId === 'cos' ? old(orgId, threadId) : { ...old(orgId, threadId), threadId, title: 'Nina', speaker: 'Nina', entries: entries['o1:t1'] });
    await ready();
    await state(true);
    await click(all('.chat-tabs [role="tab"]').find((e) => e.textContent!.includes('Nina'))!);
    await settle(60);
    expect(all('.ds-result-card')).toHaveLength(1);
    expect(isPreview()).toBe(false);
    // And back to the one still working.
    await click(all('.chat-tabs [role="tab"]')[0]);
    await settle(60);
    expect(isPreview()).toBe(false);
  });
  it('an input method composing', () => stays(() => act(async () => void composer().dispatchEvent(new Event('compositionstart', { bubbles: true })))));

  it('the pointer in the side area', async () => {
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, sel: string) {
      return sel === ':hover' ? this.classList.contains('ds-app-shell__side') : matches.call(this, sel);
    });
    await stays(() => undefined);
  });

  it('a chat read above its end', () =>
    stays(async () => {
      const body = q('.thread-body')!;
      let top = 1500;
      Object.defineProperties(body, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 }, scrollTop: { get: () => top, set: (v: number) => void (top = v) } });
      await act(async () => void body.dispatchEvent(new Event('scroll', { bubbles: true })));
      top = 100;
      await act(async () => void body.dispatchEvent(new Event('scroll', { bubbles: true })));
      await settle();
    }));

  it('a dialog over the app', () =>
    stays(() => {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
    }));

  it('a result already open', async () => {
    await ready();
    await turn();
    results = [view(1, 'Price list', { fileId: 'f2' })];
    await turn(['[Price list](coa:result/prices.md)']);
    expect(title()).toBe('Launch plan');
  });

  it('a result open behind the Panel tab', async () => {
    await ready();
    await turn();
    await click(tab('Panel'));
    composer().focus();
    results = [view(1, 'Price list', { fileId: 'f2' })];
    await turn(['[Price list](coa:result/prices.md)']);
    expect(tab('Panel').getAttribute('aria-selected')).toBe('true');
    await click(tab('Result'));
    expect(title()).toBe('Launch plan');
  });

  it('a turn that said an error', async () => {
    await ready();
    await state(true);
    await entry(at('a-err', 'assistant', plan));
    await entry(at('e', 'error', 'It stopped.'));
    await state(false);
    await settle(60);
    expect(isPreview()).toBe(false);
  });

  it('typing while the views are read, even when the text is taken back', async () => {
    let release = () => undefined as void;
    await ready();
    gate = new Promise((r) => (release = r));
    await turn();
    await type('wait');
    await type('');
    await act(async () => release());
    await settle(60);
    expect(isPreview()).toBe(false);
  });

  it('a new turn while the views are read', async () => {
    let release = () => undefined as void;
    await ready();
    gate = new Promise((r) => (release = r));
    await turn();
    await state(true);
    await act(async () => release());
    await settle(60);
    expect(isPreview()).toBe(false);
  });

  it('a turn that ended while another org was on screen', async () => {
    await ready();
    await state(true);
    await click(orgTile('Bolt'));
    await settle(60);
    await entry(at('away', 'assistant', plan));
    await state(false);
    await click(orgTile('Acme'));
    await settle(60);
    expect(all('.ds-result-card').length).toBe(1);
    expect(isPreview()).toBe(false);
  });

  it('messages that are already there', async () => {
    entries.o1.push(at('old', 'assistant', plan));
    await ready();
    await settle(60);
    expect(all('.ds-result-card').length).toBe(1);
    expect(isPreview()).toBe(false);
  });

  it('storage that cannot be written', async () => {
    await ready();
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: () => { throw new Error('full'); }, removeItem: () => undefined, clear: () => undefined });
    await turn();
    expect(isPreview()).toBe(false);
  });

  it('the preview off: nothing is stored or asked', async () => {
    flag = false;
    await ready();
    await turn();
    expect(isPreview()).toBe(false);
    expect([...storage.keys()].filter((k) => /result/i.test(k))).toEqual([]);
    expect(named('getResults')).toEqual([]);
  });
});

describe('once per version of a file', () => {
  const remount = async () => {
    await act(async () => root.unmount());
    resetResults();
    resetResultContents();
    resetResultPictures();
    root = createRoot(host);
    await ready();
  };

  it('not when the same version is named again, also after a restart of the window', async () => {
    await ready();
    await turn();
    expect(isPreview()).toBe(true);
    await remount();
    expect(isPreview()).toBe(false);
    await turn();
    expect(isPreview()).toBe(false);
  });

  it('not when a card has shown that version before', async () => {
    entries.o1.push(at('old', 'assistant', plan));
    await ready();
    await settle(60);
    await turn();
    expect(isPreview()).toBe(false);
  });

  it('a new version opens, unless the file was closed once, also by Escape and after a restart', async () => {
    await ready();
    await turn();
    // Replaced or hidden is not closed: only Close and Escape are.
    await remount();
    results = [view(1, 'Launch plan', { changedAt: '2026-01-06T09:00:00Z' })];
    await turn();
    expect(isPreview()).toBe(true);
    await escape(q('.ds-result-preview__title')!);
    expect(isPreview()).toBe(false);
    await remount();
    composer().focus();
    results = [view(1, 'Launch plan', { changedAt: '2026-01-07T09:00:00Z', size: 101 })];
    await turn();
    expect(isPreview()).toBe(false);
  });

  it('a picture closed once stays closed', async () => {
    pictures = [tile()];
    await ready();
    await turn([{ text: pictureText, pictures: true }]);
    await close();
    composer().focus();
    pictures = [tile({ changedAt: '2026-01-07T09:00:00Z' })];
    await turn([{ text: pictureText, pictures: true }]);
    expect(isPreview()).toBe(false);
  });
});
