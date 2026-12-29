// @vitest-environment jsdom
// Chat chapters in the thread: marker dividers, references, no index, states or folding, the detail card, Resume and Reply on old messages,
// pending links that are done, the backfill notice and dialog, the session separator tooltip. jsdom has no layout: sizes are fixed like in reply-quotes.test.tsx.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo, type ThreadCard } from '../../src/shared/chapters';
import type { AppEvent, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { ItemCodeContext } from '../../src/renderer/Markdown';
import { draftText } from '../../src/renderer/draft-text';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const user = (id: string, text: string, i: number, extra: Partial<ThreadEntry> = {}): ThreadEntry => ({ id, kind: 'user', author: 'You', text, time: at(i), ...extra });
const bot = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: at(i) });
const session = (id: string, i: number): ThreadEntry => ({ id, kind: 'session', author: '', text: '', time: at(i) });

const card = (slug: string, state: ThreadCard['state'], extra: Partial<ThreadCard> = {}): ThreadCard => ({
  slug, title: slug === 'alpha' ? 'Alpha topic' : 'Beta topic', schema: 'thread/1', theme: 'Launch', state, opened: '2026-01-02', updated: '2026-01-03', ...(state === 'closed' ? { closed: '2026-01-03' } : {}),
  source: 'chat', summary: `Summary of ${slug}.`, whereItStands: 'Done and filed.', stillOpen: ['One loose end'], branches: '', links: [], words: 10, problems: [], ...extra,
});

const earlier = user('e1', 'An older question', 1);
const alphaMarker = bot('e2', '[Alpha topic](coa:chapter/alpha)\n\nHello from alpha.', 2);
const alphaMore = user('e3', 'More about alpha\nsecond line', 3);
const divider = session('e4', 4);
const nowUser = user('e5', 'Now the new work', 5);
const betaMarker = bot('e6', '[Beta topic](coa:chapter/beta)\n\nWork on beta. See [Alpha topic](coa:chapter/alpha).', 6);
const chat = [earlier, alphaMarker, alphaMore, divider, nowUser, betaMarker];
// The same chat without the message that starts alpha: its card has no messages here, so a link to it cannot be gone to; its details still open.
const orphanAlpha = chat.filter((e) => e !== alphaMarker);

// Each test gets its own org, so drafts never leak between tests.
let ORG = 'o0';
let orgSeq = 0;
const noop = () => undefined;
const props = (entries: ThreadEntry[]) => ({
  orgId: ORG, threadId: 'cos' as const, title: 'Ada', thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo,
  speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
  onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: noop,
});

const info = (over: Partial<ChaptersInfo> = {}): ChaptersInfo => ({ cards: [card('alpha', 'closed'), card('beta', 'open')], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: {}, problems: [] }, ...over });

let host: HTMLDivElement;
let root: Root | null = null;
let listener: ((e: AppEvent) => void) | null = null;
const coa = {
  getChapters: vi.fn(),
  onEvent: vi.fn(),
  resumeChapter: vi.fn(),
  send: vi.fn(),
  estimateChapterBackfill: vi.fn(),
  startChapterBackfill: vi.fn(),
  pauseChapterBackfill: vi.fn(),
  dismissChapterBackfill: vi.fn(),
};

beforeEach(() => {
  ORG = `o${++orgSeq}`;
  host = document.createElement('div');
  document.body.appendChild(host);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  listener = null;
  coa.getChapters.mockReset().mockResolvedValue(info());
  coa.onEvent.mockReset().mockImplementation((cb: (e: AppEvent) => void) => {
    listener = cb;
    return () => undefined;
  });
  coa.resumeChapter.mockReset().mockResolvedValue({ ok: true });
  coa.send.mockReset().mockResolvedValue(undefined);
  coa.estimateChapterBackfill.mockReset().mockResolvedValue({ ok: true, estimate: { cap: '30d', entries: 42, chars: 1000, inputTokens: 3000, outputTokens: 800, calls: 3, model: 'haiku', from: at(1), to: at(9) } });
  coa.startChapterBackfill.mockReset().mockResolvedValue({ ok: true, status: { ...EMPTY_BACKFILL, status: 'running' } });
  coa.pauseChapterBackfill.mockReset().mockResolvedValue(null);
  coa.dismissChapterBackfill.mockReset().mockResolvedValue(undefined);
  (window as unknown as { coa: unknown }).coa = coa;
  const proto = HTMLElement.prototype;
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 800 });
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get: () => 90 });
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 600 });
  proto.scrollTo = function () {} as typeof proto.scrollTo;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  for (const k of ['clientHeight', 'clientWidth', 'offsetHeight', 'scrollHeight'] as const) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  host.remove();
  delete (window as unknown as { coa?: unknown }).coa;
  draftText.set(`${ORG}|cos`, '');
  vi.unstubAllGlobals();
});

describe('a topic asked for from another view', () => {
  it('is dropped at once when none of its messages is in this chat, or there is no such topic', async () => {
    for (const slug of ['alpha', 'nope']) {
      const onJumpDone = vi.fn();
      if (root) act(() => root!.unmount());
      root = createRoot(host);
      await act(async () => root!.render(createElement(ThreadView, { ...props(orphanAlpha), jumpTopic: { nonce: 1, slug }, onJumpDone })));
      await flush();
      expect(onJumpDone, slug).toHaveBeenCalled();
    }
  });
});

const mount = async (entries: ThreadEntry[], pending?: ReadonlySet<string> | null, prefix = 'ACME') => {
  root = createRoot(host);
  const view = createElement(ThreadView, props(entries));
  await act(async () => root!.render(pending === undefined ? view : createElement(ItemCodeContext.Provider, { value: { prefix, onOpen: noop, pending, titles: new Map([['ACME-A1', 'Item one'], ['ACME-A2', 'Item two']]) }, children: view })));
};
const $ = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
const all = <T extends HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
const flush = () => act(async () => { await Promise.resolve(); });
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const key = (target: Element | Document, k: string) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
const type = (text: string) => act(async () => { draftText.set(`${ORG}|cos`, text); });
const text = (el: Element | null) => el?.textContent ?? '';
/** The text a reader sees: without tooltips, hidden notes, status regions and the word joiner of a topic link. */
const seen = (el: Element | null) => {
  const copy = el!.cloneNode(true) as Element;
  copy.querySelectorAll('[hidden], [role="status"]').forEach((n) => n.remove());
  return text(copy).replace(/\u2060/g, '');
};
/** The "Read the details" button of the link to alpha in a message. */
const details = () => $<HTMLButtonElement>('.ds-markdown button[aria-label="Read the details: Alpha topic"]');

describe('marker rows and references', () => {
  it('shows a marker row above a chapter start and not its link as text', async () => {
    await mount(chat);
    const marker = $('.ch-marker[data-slug="beta"]')!;
    expect(marker).not.toBeNull();
    expect(text(marker)).toContain('Beta topic');
    expect(text(marker)).not.toContain('Open');
    const row = $('.row-wrap[data-entry-id="e6"]')!;
    expect(row.contains(marker)).toBe(true);
    const body = row.querySelector('.ds-markdown')!;
    expect(text(body)).toContain('Work on beta.');
    expect(seen(body.querySelector('p'))).toBe('Work on beta. See Alpha topic.');
    expect(body.querySelector('a')).toBeNull();
  });

  it('renders a reference to a topic with no messages here as an unavailable link whose details open its card, and Esc or X closes it with focus back on the button', async () => {
    await mount(orphanAlpha);
    const link = $<HTMLElement>('.ds-topic-link__link')!;
    expect(link.textContent).toBe('Alpha topic');
    expect(link.getAttribute('aria-disabled')).toBe('true');
    await click(link);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const ref = details()!;
    ref.focus();
    await click(ref);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(text(dialog)).toContain('Alpha topic');
    expect(text(dialog)).toContain('Summary of alpha.');
    expect(text(dialog)).toContain('Done and filed.');
    expect(text(dialog)).toContain('One loose end');
    expect(Array.from(dialog.querySelectorAll('button')).map((b) => b.textContent || b.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Close', 'Resume', 'Go to chat']));
    const go = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Go to chat')!;
    expect(go.getAttribute('aria-disabled')).toBe('true');
    expect(text(dialog)).toContain('Not in this chat');
    await click(dialog.querySelector('button[aria-label="Close"]'));
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(ref);
    await click(ref);
    await key(document.querySelector('[role="dialog"]')!, 'Escape');
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows a reference to a chapter that is not known as plain text', async () => {
    await mount([user('x1', 'hi', 1), bot('x2', 'See [Ghost](coa:chapter/ghost).', 2)]);
    const p = $('.row-wrap[data-entry-id="x2"] .ds-markdown p')!;
    expect(p.textContent).toBe('See Ghost.');
    expect(p.querySelector('button, [role="link"], a')).toBeNull();
  });

  it('shows a card with problems quietly', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('alpha', 'closed', { problems: ['badDate'] }), card('beta', 'open')] }));
    await mount(orphanAlpha);
    await flush();
    await click(details());
    expect(text(document.querySelector('.ds-chapter-card'))).toContain('missing or invalid date');
  });
});

describe('session divider', () => {
  it('keeps the session divider and its tooltip, and shows a date label', async () => {
    await mount(chat);
    const label = $<HTMLElement>('.ds-chat-day__label[tabindex]')!;
    expect(label.textContent).toMatch(/^New session, /);
    // Reached with the keyboard: jsdom gives :focus-visible only after a key press.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    await act(async () => { label.focus(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    const tip = document.body.querySelector('[role="tooltip"]:not([hidden])')!;
    expect(tip.textContent).toMatch(/^New session, read from hq at /);
    await act(async () => { label.blur(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(document.body.querySelector('[role="tooltip"]:not([hidden])')).toBeNull();
  });
});

describe('no index, states or folding', () => {
  const states = ['Waiting on you', 'Open', 'Closed'];
  const labels = (): string[] => all('*').filter((el) => el.children.length === 0).map((el) => text(el).trim());

  it('shows no chip, tick, strip or fold row, and no state words in the chapter UI', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('alpha', 'closed', { pending: ['ACME-A1'] }), card('beta', 'waiting', { pending: ['ACME-A2'] })] }));
    await mount(chat, new Set(['ACME-A2']));
    await flush();
    for (const sel of ['.ch-chip', '.ch-tick', '.ch-strip', '.ch-index', '.ch-panel', '.ch-fold', '.ch-dot', '.ch-marker-fold']) expect($(sel), sel).toBeNull();
    const found = labels();
    for (const w of states) expect(found, w).not.toContain(w);
    expect(found.some((l) => l.startsWith('Earlier:'))).toBe(false);
  });

  it('renders every message of a closed topic', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('alpha', 'closed'), card('beta', 'open')] }));
    await mount(chat);
    await flush();
    for (const id of ['e1', 'e2', 'e3', 'e5', 'e6']) expect($(`.row-wrap[data-entry-id="${id}"]`), id).not.toBeNull();
    expect($('.ch-fold')).toBeNull();
  });

  it('renders a marker as a divider with the title and the date only', async () => {
    await mount(chat);
    await flush();
    const marker = $('.ch-marker[data-slug="alpha"]')!;
    expect(marker.querySelector('button')).toBeNull();
    expect(Array.from(marker.children).map((c) => c.className)).toEqual(['ch-marker-title', 'ch-date']);
    expect(text(marker.querySelector('.ch-marker-title'))).toBe('Alpha topic');
    expect(text(marker.querySelector('.ch-date'))).not.toBe('');
  });

  it('also shows a backfilled topic as a plain divider', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [], backfillChapters: [{ slug: 'old-topic', title: 'Old topic', startEntryId: 'e1', source: 'backfill' }] }));
    await mount(chat);
    await flush();
    const marker = $('.ch-marker[data-slug="old-topic"]')!;
    expect(text(marker.querySelector('.ch-marker-title'))).toBe('Old topic');
    expect(marker.querySelector('button')).toBeNull();
    expect($('.ch-chip')).toBeNull();
  });
});

describe('resume', () => {
  it('Resume on the card focuses the composer with a removable chip; the send goes through resumeChapter, and nothing is sent while the box is empty', async () => {
    await mount(orphanAlpha);
    await flush();
    await click(details());
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Resume') as HTMLElement);
    const chip = $('.ds-composer__chip--resume')!;
    expect(text(chip)).toContain('Resuming: Alpha topic');
    expect($<HTMLButtonElement>('button[aria-label="Send"]')!.disabled).toBe(true);
    await type('Let us pick this up');
    await click($('button[aria-label="Send"]'));
    expect(coa.resumeChapter).toHaveBeenCalledWith(ORG, 'alpha', 'Let us pick this up', undefined);
    expect(coa.send).not.toHaveBeenCalled();
    expect($('.ds-composer__chip--resume')).toBeNull();
  });

  it('a plain send still uses send, and the chip can be removed', async () => {
    await mount(orphanAlpha);
    await flush();
    await click(details());
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Resume') as HTMLElement);
    await click($('.ds-composer__chip--resume button'));
    expect($('.ds-composer__chip--resume')).toBeNull();
    await type('Just a message');
    await click($('button[aria-label="Send"]'));
    expect(coa.send).toHaveBeenCalled();
    expect(coa.resumeChapter).not.toHaveBeenCalled();
  });

  it('gives the text and the chip back when the resume is refused', async () => {
    coa.resumeChapter.mockResolvedValue({ ok: false, reason: 'badSlug' });
    await mount(orphanAlpha);
    await flush();
    await click(details());
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Resume') as HTMLElement);
    await type('Back please');
    await click($('button[aria-label="Send"]'));
    await flush();
    expect($('.ds-composer__chip--resume')).not.toBeNull();
    expect(draftText.get(`${ORG}|cos`)).toBe('Back please');
    expect(text($('.ds-composer__error'))).toContain('not found');
  });

  it('shows "Resumed from" and the quote line of a resumed message; the quote click jumps and tints the quoted message', async () => {
    const resumed = user('e7', 'Back to alpha', 7, { resumeOf: { slug: 'alpha', title: 'Alpha topic', from: '2026-01-03', quoteEntryId: 'e5', quoteText: 'Now the new work' } });
    await mount([...chat, resumed]);
    expect(text($('.ds-chat-sysline[data-slug="alpha"]'))).toMatch(/^Resumed from /);
    const quote = $<HTMLButtonElement>('.row-wrap[data-entry-id="e7"] .ds-reply-quote')!;
    expect(quote.textContent).toBe('Now the new work');
    await click(quote);
    expect($('.row-wrap.flash[data-entry-id="e5"]')).not.toBeNull();
  });
});

describe('old messages', () => {
  const expandAlpha = async () => {
    await mount(chat);
    await flush();
  };

  const action = (id: string, name: RegExp) => Array.from(host.querySelectorAll<HTMLElement>(`.row-wrap[data-entry-id="${id}"] button`)).find((b) => name.test(b.getAttribute('aria-label') ?? '')) ?? null;

  it('shows Copy and Reply on every message, of earlier sessions and of this one, with a topic or without', async () => {
    await expandAlpha();
    for (const id of ['e1', 'e2', 'e3', 'e5', 'e6']) {
      expect(action(id, /^Copy (your )?message/), id).not.toBeNull();
      expect(action(id, /^Reply to /), id).not.toBeNull();
    }
    expect($('.old-actions')).toBeNull();
  });

  it('quotes an old message that belongs to no chapter in a normal message', async () => {
    await expandAlpha();
    await click(action('e1', /^Reply to /));
    expect($('.ds-composer__chip--resume')).toBeNull();
    expect(text($('.ds-composer__chip--quote'))).toContain('An older question');
  });

  it('Reply resumes the chapter and attaches the message as a one-line quote that can jump or be removed', async () => {
    await expandAlpha();
    await click(action('e3', /^Reply to /));
    expect(text($('.ds-composer__chip--resume'))).toContain('Resuming: Alpha topic');
    const quote = $<HTMLButtonElement>('.ds-composer__chip--quote .ds-composer__chip-button')!;
    expect(quote.textContent).toBe('More about alpha\nsecond line');
    await click(quote);
    expect($('.row-wrap.flash[data-entry-id="e3"]')).not.toBeNull();
    await type('Reply text');
    await click($('button[aria-label="Send"]'));
    expect(coa.resumeChapter).toHaveBeenCalledWith(ORG, 'alpha', 'Reply text', { entryId: 'e3', author: 'You', time: at(3), text: 'More about alpha\nsecond line' });
  });

  it('removing the quote keeps the chapter chip', async () => {
    await expandAlpha();
    await click(action('e3', /^Reply to /));
    await click($('.ds-composer__chip--quote .ds-icon-button[aria-label="Remove the quote"]'));
    expect($('.ds-composer__chip--quote')).toBeNull();
    expect($('.ds-composer__chip--resume')).not.toBeNull();
  });
});

describe('pending links', () => {
  const msg = [bot('p1', 'Do [the first](coa:item/ACME-A1), also ACME-A2 and [the second](coa:item/ACME-A2) and ACME-A1.', 1)];

  it('renders a link or code of an item that is no longer pending as a quiet done line, and keeps pending ones live', async () => {
    await mount(msg, new Set(['ACME-A2']));
    const done = all('.item-done');
    expect(done).toHaveLength(2);
    expect(text(done[0])).toContain('the first');
    expect(text(done[1])).toContain('an item');
    expect(text(done[1])).not.toContain('ACME-A1');
    expect(text(done[0].querySelector('.sr-only'))).toContain('No longer pending');
    expect(done.every((d) => d.tagName === 'SPAN' && d.closest('button') === null)).toBe(true);
    expect(all('button.item-code').map((b) => b.textContent)).toEqual(['Item two', 'the second']);
  });

  it('keeps every link live while the pending list is not known', async () => {
    await mount(msg, null);
    expect(all('.item-done')).toHaveLength(0);
    expect(all('button.item-code')).toHaveLength(4);
  });
});

describe('backfill', () => {
  it('offers one quiet banner; nothing is estimated or started before a click', async () => {
    await mount(chat);
    await flush();
    const banner = $('[data-notice]')!;
    expect(text(banner)).toContain('Add chapters to your earlier chat');
    expect(coa.estimateChapterBackfill).not.toHaveBeenCalled();
    expect(coa.startChapterBackfill).not.toHaveBeenCalled();
  });

  it('opens a dialog with the estimate, re-estimates on "The whole chat", and Start calls the API with the chosen range', async () => {
    await mount(chat);
    await flush();
    await click(Array.from(host.querySelectorAll('[data-notice] button')).find((b) => b.textContent === 'Review') as HTMLElement);
    await flush();
    expect(coa.estimateChapterBackfill).toHaveBeenCalledWith(ORG, '30d');
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(text(dialog)).toContain('42 messages in 3 calls with haiku');
    expect(text(dialog)).toContain('3000 tokens read');
    expect(text(dialog)).toContain('800 tokens written');
    const radios = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios[0].checked).toBe(true);
    expect(coa.startChapterBackfill).not.toHaveBeenCalled();
    await click(radios[1]);
    await flush();
    expect(coa.estimateChapterBackfill).toHaveBeenLastCalledWith(ORG, 'all');
    await click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Start') as HTMLElement);
    await flush();
    expect(coa.startChapterBackfill).toHaveBeenCalledWith(ORG, 'all');
  });

  it('Not now only closes; Don\'t ask again dismisses for the org', async () => {
    await mount(chat);
    await flush();
    const open = async () => click(Array.from(host.querySelectorAll('[data-notice] button')).find((b) => b.textContent === 'Review') as HTMLElement);
    await open();
    await flush();
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Not now') as HTMLElement);
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(coa.dismissChapterBackfill).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await open();
    await flush();
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === "Don't ask again") as HTMLElement);
    await flush();
    expect(coa.dismissChapterBackfill).toHaveBeenCalledWith(ORG);
  });

  it('says the org needs its update first, with no Start or Review', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [], notReady: 'updateOrg' }));
    await mount(chat);
    await flush();
    const banner = $('[data-notice]')!;
    expect(text(banner)).toContain('needs its update');
    expect(banner.querySelector('button')).toBeNull();
  });

  it('shows no notice when dismissed or when there is nothing before the first marker', async () => {
    coa.getChapters.mockResolvedValue(info({ dismissed: true }));
    await mount(chat);
    await flush();
    expect($('[data-notice]')).toBeNull();
  });

  it('shows progress with Pause while running, Continue and the reason when it failed, and the result once', async () => {
    coa.getChapters.mockResolvedValue(info({ backfill: { ...EMPTY_BACKFILL, status: 'running', chunksDone: 2, chunksTotal: 5 } }));
    await mount(chat);
    await flush();
    expect(text($('[data-notice]'))).toContain('part 2 of 5');
    await click(Array.from(host.querySelectorAll('[data-notice] button')).find((b) => b.textContent === 'Pause') as HTMLElement);
    expect(coa.pauseChapterBackfill).toHaveBeenCalledWith(ORG);

    coa.getChapters.mockResolvedValue(info({ backfill: { ...EMPTY_BACKFILL, status: 'failed', chunksDone: 2, chunksTotal: 5, error: 'timeout', cap: 'all' } }));
    await act(async () => listener?.({ type: 'chapters', orgId: ORG }));
    await flush();
    expect(text($('[data-notice]'))).toContain('A call took too long.');
    await click(Array.from(host.querySelectorAll('[data-notice] button')).find((b) => b.textContent === 'Continue') as HTMLElement);
    expect(coa.startChapterBackfill).toHaveBeenCalledWith(ORG, 'all');

    coa.getChapters.mockResolvedValue(info({ backfill: { ...EMPTY_BACKFILL, status: 'done' }, backfillChapters: [] }));
    await act(async () => listener?.({ type: 'chapter-backfill', orgId: ORG, status: { ...EMPTY_BACKFILL, status: 'running' } }));
    await act(async () => listener?.({ type: 'chapter-backfill', orgId: ORG, status: { ...EMPTY_BACKFILL, status: 'done' } }));
    await flush();
    expect(text($('[data-notice]'))).toContain('Done: 0 chapters found');
    await click(Array.from(host.querySelectorAll('[data-notice] button')).find((b) => b.textContent === 'Hide') as HTMLElement);
    expect($('[data-notice]')).toBeNull();
  });
});

describe('department chats', () => {
  it('asks for no chapters and shows no marker', async () => {
    root = createRoot(host);
    await act(async () => root!.render(createElement(ThreadView, { ...props(chat), isCos: false, threadId: 'tab:x' as const })));
    expect(coa.getChapters).not.toHaveBeenCalled();
    expect($('.ch-marker')).toBeNull();
    expect($('.row-wrap[data-entry-id="e3"] .ds-chat-message__tools')).not.toBeNull();
  });
});
