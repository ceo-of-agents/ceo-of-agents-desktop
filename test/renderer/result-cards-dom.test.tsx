// @vitest-environment jsdom
// The results of answers in the chat: the cards and their states, "Show n more", the link in the text, opening beside the chat, when the
// list is asked again, and that with the preview off nothing is asked and nothing changes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { isWindows } from '../../src/renderer/platform';
import { resetPictures } from '../../src/renderer/picture-store';
import { ResultPanelContext, type ResultAddress, type ResultOpenOptions } from '../../src/renderer/result-panel';
import { markResultSeen, seenResult } from '../../src/renderer/result-seen';
import { resetResults } from '../../src/renderer/result-store';
import { resultRefs } from '../../src/shared/results';
import { t } from '../../src/shared/strings';
import type { AppEvent, ResultView, ThreadEntry, ThreadInfo } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const THUMB = 'data:image/png;base64,dGh1bWI=';
const CHANGED = '2026-01-05T09:00:00Z';

let host: HTMLDivElement;
let root: Root;
let lists: Record<string, ResultView[]>;
let listeners: Array<(e: AppEvent) => void>;
let calls: unknown[][];
let opened: Array<[ResultAddress, ResultOpenOptions]>;
let current: ResultAddress | null;

/** What the main process lists for the links of a text; `patch` by number. */
function listOf(text: string, patch: Record<number, Partial<ResultView>> = {}): ResultView[] {
  return resultRefs(text).map((r) => ({
    n: r.n,
    title: r.title,
    fileName: r.src.split('/').pop()!,
    kind: 'document',
    state: 'ok',
    size: 2048,
    changedAt: CHANGED,
    opens: 'panel',
    canOpen: true,
    excerpt: `First sentence of ${r.title}.`,
    ...patch[r.n],
  }));
}

beforeEach(() => {
  Element.prototype.scrollTo = () => undefined;
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  resetPictures();
  resetResults();
  draftText.delete('o1|tab:1');
  lists = {};
  listeners = [];
  calls = [];
  opened = [];
  current = null;
  const answer: Record<string, (...a: unknown[]) => unknown> = {
    getResults: (_o, _t, id) => lists[id as string] ?? [],
    getPictures: () => [],
    openResultOutside: () => true,
    revealResult: () => true,
  };
  window.coa = new Proxy({} as typeof window.coa, {
    get: (_target, name: string) => {
      if (name === 'onEvent') return (l: (e: AppEvent) => void) => (listeners.push(l), () => undefined);
      return (...args: unknown[]) => {
        calls.push([name, ...args]);
        return Promise.resolve(answer[name]?.(...args) ?? null);
      };
    },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const entry = (id: string, text: string, patch: Partial<ThreadEntry> = {}): ThreadEntry => ({ id, kind: 'assistant', author: 'Max', text, time: '2026-01-05T10:00:00Z', ...patch });
const link = (name: string, file = `docs/${name.toLowerCase().replace(/ /g, '-')}.md`) => `[${name}](coa:result/${file})`;
const tick = () => act(async () => new Promise((r) => setTimeout(r, 0)));

async function show(entries: ThreadEntry[], results: { pages: boolean } | null = { pages: false }, patch: Partial<ThreadInfo> = {}) {
  const thread = { entries, streaming: '', busy: false, speaker: 'Max', title: 'Max', ...patch } as unknown as ThreadInfo;
  await act(async () =>
    root.render(
      <ResultPanelContext.Provider value={{ open: (a, o) => opened.push([a, o]), current }}>
        <ThreadView
          orgId="o1" threadId="tab:1" title="Max" thread={thread} speakerFallback="Max" isCos={false} cosName="Ada" tabStatus="open" persona="Max"
          permissions={[]} reply={null} focusNonce={0} onClearReply={() => undefined} onRestoreReply={() => undefined}
          pendingWork={false} onHandOver={() => undefined} onOpenSettings={() => undefined} onSetSettings={() => undefined} results={results}
        />
      </ResultPanelContext.Provider>,
    ),
  );
  await tick();
}

const cards = () => [...document.querySelectorAll<HTMLElement>('.ds-result-card')];
const titles = () => cards().map((c) => c.querySelector('.ds-result-card__title')!.textContent);
const line = (i: number, part: 'meta' | 'note' | 'excerpt') => cards()[i].querySelector(`.ds-result-card__${part}`)?.textContent ?? null;
const opener = (i: number) => cards()[i].querySelector<HTMLButtonElement>('button.ds-result-card__open');
const textLink = (name: string) => [...document.querySelectorAll<HTMLAnchorElement>('.ds-markdown a')].find((b) => b.textContent === name);
const byText = (label: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => b.textContent === label)!;
const press = async (el: HTMLElement, detail = 1) => act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
const menuOf = async (i: number) => {
  await press(cards()[i].querySelector<HTMLButtonElement>('.ds-result-card__more button')!);
  return [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent);
};
const asked = () => calls.filter((c) => c[0] === 'getResults').length;

describe('with the preview off', () => {
  it('asks for nothing, draws no card and shows a result link as today', async () => {
    const text = `Done: ${link('Launch plan')}.`;
    lists.e1 = listOf(text);
    await show([entry('e1', text)], null);
    expect(calls.filter((c) => String(c[0]).includes('Result'))).toEqual([]);
    expect(cards()).toEqual([]);
    expect(document.querySelector('.result-cards')).toBeNull();
    expect(textLink('Launch plan')).toBeUndefined();
    expect(document.querySelector('.ds-markdown')!.textContent).toBe('Done: Launch plan.');
  });
});

describe('the cards', () => {
  it('shows a card under the text of an assistant entry, with kind, maker and first sentence', async () => {
    const text = `Done: ${link('Launch plan')}.`;
    lists.e1 = listOf(text);
    await show([entry('u1', link('Mine'), { kind: 'user', author: 'You' }), entry('e1', text)]);
    expect(titles()).toEqual(['Launch plan']);
    expect(line(0, 'meta')).toBe('Document, by Max');
    expect(line(0, 'excerpt')).toBe('First sentence of Launch plan.');
    expect(opener(0)!.getAttribute('aria-label')).toBe(`Launch plan: ${t('result.open')}`);
    // Asked by org, chat and entry, never by path, and only for the assistant's answer.
    expect(calls.filter((c) => c[0] === 'getResults')).toEqual([['getResults', 'o1', 'tab:1', 'e1']]);
  });

  it('holds the place of each card until the answer is in', async () => {
    const text = link('Launch plan');
    window.coa = new Proxy({} as typeof window.coa, { get: (_t, name: string) => (name === 'onEvent' ? () => () => undefined : () => (name === 'getResults' ? new Promise(() => undefined) : Promise.resolve(null))) });
    await show([entry('e1', text)]);
    expect(titles()).toEqual(['Launch plan']);
    expect(line(0, 'meta')).toBe('Document, by Max');
    expect(opener(0)).toBeNull();
  });

  it('shows the first three, then the rest with focus on the first new one', async () => {
    const text = ['One', 'Two', 'Three', 'Four', 'Five'].map((n) => link(n)).join(' ');
    lists.e1 = listOf(text);
    await show([entry('e1', text)]);
    expect(titles()).toEqual(['One', 'Two', 'Three']);
    await press(byText('Show 2 more'));
    expect(titles()).toEqual(['One', 'Two', 'Three', 'Four', 'Five']);
    expect(document.activeElement).toBe(opener(3));
    expect(byText('Show 2 more')).toBeUndefined();
  });

  it('shows the thumbnail of a picture, and no card for one already shown as a tile', async () => {
    const text = `![A chart](pictures/chart.png)\n\n${link('Chart', 'pictures/chart.png')} ${link('Logo', 'design/logo.png')}`;
    lists.e1 = listOf(text, { 1: { kind: 'picture', excerpt: undefined }, 2: { kind: 'picture', thumbnail: THUMB, excerpt: undefined } });
    await show([entry('e1', text, { pictures: true })]);
    expect(titles()).toEqual(['Logo']);
    expect(cards()[0].querySelector('img')!.getAttribute('src')).toBe(THUMB);
    // The link of the picture that is a tile still does what a card would.
    await press(textLink('Chart')!);
    expect(opened[0][0].n).toBe(1);
  });

  it('says what is wrong with a file, and offers only what can be done', async () => {
    const text = ['Gone', 'Away', 'Big'].map((n) => link(n)).join(' ');
    lists.e1 = listOf(text, {
      1: { state: 'missing', opens: 'none', size: null, changedAt: null, canOpen: undefined, excerpt: undefined },
      2: { state: 'outside', opens: 'none', size: null, changedAt: null, canOpen: undefined, excerpt: undefined },
      3: { state: 'tooLarge', opens: 'app', size: 3 * 1024 * 1024, excerpt: undefined },
    });
    await show([entry('e1', `${text}`)]);
    expect([0, 1, 2].map((i) => line(i, 'note'))).toEqual([t('result.error.missing'), t('result.error.outside'), 'This file is 3 MB, too large to show here.']);
    expect([0, 1].map(opener)).toEqual([null, null]);
    expect(cards()[1].querySelector('.ds-result-card__more')).toBeNull();
    // A refused link is plain text.
    expect(textLink('Gone')).toBeUndefined();
    expect(textLink('Away')).toBeUndefined();
    expect(textLink('Big')).toBeDefined();
    await press(opener(2)!);
    expect(calls).toContainEqual(['openResultOutside', 'o1', 'tab:1', 'e1', 3]);
    await press(cards()[0].querySelector<HTMLButtonElement>('.ds-result-card__more button')!);
    await press(byText('Ask Ada to find it'));
    expect(draftText.get('o1|tab:1')).toBe('I cannot find the file "Gone" any more. Can you find it?');
  });

  it('says the file cannot be read, or is empty', async () => {
    const text = `${link('Bad')} ${link('Blank')}`;
    lists.e1 = listOf(text, { 1: { state: 'unreadable', opens: 'folder', canOpen: undefined }, 2: { state: 'empty', opens: 'app' } });
    await show([entry('e1', text)]);
    expect([line(0, 'note'), line(1, 'note')]).toEqual([t('result.error.unreadable'), t('result.error.empty')]);
  });

  it('hands a type without a preview to the default app, and only shows in its folder what cannot be opened', async () => {
    const text = `${link('Report', 'r.pdf')} ${link('Archive', 'a.zip')}`;
    lists.e1 = listOf(text, { 1: { kind: 'pdf', opens: 'app', excerpt: undefined }, 2: { kind: 'other', opens: 'folder', canOpen: undefined, excerpt: undefined } });
    await show([entry('e1', text)]);
    expect([line(0, 'note'), line(1, 'note')]).toEqual([t('result.opensOutside'), t(isWindows() ? 'skills.reveal.win' : 'skills.reveal.mac')]);
    expect(line(1, 'meta')).toBe('File, by Max');
    await press(opener(0)!);
    await press(opener(1)!);
    expect(calls).toContainEqual(['openResultOutside', 'o1', 'tab:1', 'e1', 1]);
    expect(calls).toContainEqual(['revealResult', 'o1', 'tab:1', 'e1', 2]);
    expect(opened).toEqual([]);
  });

  it('never offers to open a page in the default app, and shows it in its folder until pages can be shown', async () => {
    const text = link('Signup page', 'design/index.html');
    lists.e1 = listOf(text, { 1: { kind: 'page', canOpen: undefined, excerpt: undefined } });
    await show([entry('e1', text)]);
    const reveal = opener(0)!.getAttribute('aria-label')!.replace('Signup page: ', '');
    expect(await menuOf(0)).toEqual([reveal]);
    await press(opener(0)!);
    expect(opened).toEqual([]);
    expect(calls).toContainEqual(['revealResult', 'o1', 'tab:1', 'e1', 1]);
    await show([entry('e1', text)], { pages: true });
    await press(opener(0)!);
    expect(opened).toHaveLength(1);
  });

  it('offers the default app and the folder for a document', async () => {
    const text = link('Launch plan');
    lists.e1 = listOf(text);
    await show([entry('e1', text)]);
    const items = await menuOf(0);
    expect(items).toHaveLength(2);
    expect(items[0]).toBe(t('result.openApp'));
  });
});

describe('opening beside the chat', () => {
  it('opens from the card and from the link, telling the keyboard from the mouse', async () => {
    const text = `Done: ${link('Launch plan')}.`;
    lists.e1 = listOf(text);
    await show([entry('e1', text)]);
    await press(opener(0)!, 1);
    await press(opener(0)!, 0);
    await press(textLink('Launch plan')!, 0);
    const address = { orgId: 'o1', threadId: 'tab:1', entryId: 'e1', n: 1 };
    expect(opened.map(([a]) => a)).toEqual([address, address, address]);
    expect(opened.map(([, o]) => o.fromKeyboard)).toEqual([false, true, true]);
    expect(opened[0][1].origin).toBe(opener(0));
    expect(opened[2][1].origin).toBe(textLink('Launch plan'));
  });

  it('marks the card shown now, and records that version as seen', async () => {
    const text = link('Launch plan');
    lists.e1 = listOf(text);
    current = { orgId: 'o1', threadId: 'tab:1', entryId: 'e1', n: 1 };
    await show([entry('e1', text)]);
    expect(line(0, 'note')).toBe(t('result.isOpen'));
    expect(opener(0)!.getAttribute('aria-current')).toBe('true');
    expect(seenResult('o1', 'docs/launch-plan.md')).toBe(CHANGED);
  });

  it('says when a file changed since it was last looked at', async () => {
    const text = link('Launch plan');
    markResultSeen('o1', './docs/launch-plan.md', '2026-01-01T00:00:00Z');
    lists.e1 = listOf(text);
    await show([entry('e1', text)]);
    expect(line(0, 'note')).toMatch(/^Last changed on /);
    expect(seenResult('o1', 'docs/launch-plan.md')).toBe('2026-01-01T00:00:00Z');
  });
});

describe('when the list is asked again', () => {
  it('asks when a turn ends, on window focus and on result-changed, and never by itself', async () => {
    const text = link('Launch plan');
    lists.e1 = listOf(text);
    await show([entry('e1', text)]);
    expect(asked()).toBe(1);
    await show([entry('e1', text)], { pages: false }, { busy: true });
    expect(asked()).toBe(1);
    await show([entry('e1', text)]);
    expect(asked()).toBe(2);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(asked()).toBe(3);
    lists.e1 = listOf(text, { 1: { state: 'missing', opens: 'none' } });
    await act(async () => listeners.forEach((l) => l({ type: 'result-changed', orgId: 'o1', threadId: 'tab:1', entryId: 'e1', n: 1, state: 'missing' })));
    await tick();
    expect(asked()).toBe(4);
    expect(line(0, 'note')).toBe(t('result.error.missing'));
  });
});
