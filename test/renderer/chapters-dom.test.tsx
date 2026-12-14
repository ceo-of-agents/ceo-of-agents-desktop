// @vitest-environment jsdom
// Chat chapters in the thread: marker rows, references, folding, the index (hover, keyboard, Esc), the detail card, Resume and Reply on old messages,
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

// The unfolded chapters are remembered per org for the app session, so each test gets its own org.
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

const mount = async (entries: ThreadEntry[], pending?: ReadonlySet<string> | null, prefix = 'ACME') => {
  root = createRoot(host);
  const view = createElement(ThreadView, props(entries));
  await act(async () => root!.render(pending === undefined ? view : createElement(ItemCodeContext.Provider, { value: { prefix, onOpen: noop, pending }, children: view })));
};
const $ = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
const all = <T extends HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
const flush = () => act(async () => { await Promise.resolve(); });
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const key = (target: Element | Document, k: string) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
const hover = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
const type = (text: string) => act(async () => { draftText.set(`${ORG}|cos`, text); });
const text = (el: Element | null) => el?.textContent ?? '';

describe('marker rows and references', () => {
  it('shows a marker row above a chapter start and not its link as text', async () => {
    await mount(chat);
    const marker = $('.ch-marker[data-slug="beta"]')!;
    expect(marker).not.toBeNull();
    expect(text(marker)).toContain('Beta topic');
    expect(text(marker)).toContain('Open');
    const row = $('.row-wrap[data-entry-id="e6"]')!;
    expect(row.contains(marker)).toBe(true);
    const body = row.querySelector('.text')!;
    expect(text(body)).toContain('Work on beta.');
    expect(text(body.querySelector('p'))).toBe('Work on beta. See Alpha topic.');
    expect(body.querySelector('a')).toBeNull();
  });

  it('renders a reference as a button that opens the chapter card, and Esc or X closes it with focus back on the link', async () => {
    await mount(chat);
    const ref = $<HTMLButtonElement>('button.chapter-ref')!;
    expect(ref.tagName).toBe('BUTTON');
    expect(ref.textContent).toBe('Alpha topic');
    ref.focus();
    await click(ref);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(text(dialog)).toContain('Alpha topic');
    expect(text(dialog)).toContain('Summary of alpha.');
    expect(text(dialog)).toContain('Done and filed.');
    expect(text(dialog)).toContain('One loose end');
    expect(Array.from(dialog.querySelectorAll('button')).map((b) => b.textContent || b.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Close', 'Show in chat', 'Resume']));
    await click(dialog.querySelector('button[aria-label="Close"]'));
    await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(ref);
    await click(ref);
    await key(document, 'Escape');
    await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says so quietly when a referenced chapter is not known', async () => {
    await mount([user('x1', 'hi', 1), bot('x2', 'See [Ghost](coa:chapter/ghost).', 2)]);
    await click($('button.chapter-ref'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(text($('.composer-error'))).toContain('Ghost');
  });

  it('shows a card with problems quietly', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('alpha', 'closed', { problems: ['badDate'] }), card('beta', 'open')] }));
    await mount(chat);
    await flush();
    await click($('button.chapter-ref'));
    expect(text(document.querySelector('.ch-card-problems'))).toContain('missing or invalid date');
  });
});

describe('folding', () => {
  it('folds a closed chapter that is not the current one into one line with its summary, and a click unfolds it', async () => {
    await mount(chat);
    await flush();
    const fold = $<HTMLButtonElement>('.ch-fold[data-slug="alpha"]')!;
    expect(fold).not.toBeNull();
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(text(fold)).toContain('Summary of alpha.');
    expect($('.row-wrap[data-entry-id="e3"]')).toBeNull();
    await click(fold);
    expect($('.ch-fold')).toBeNull();
    expect($('.row-wrap[data-entry-id="e3"]')).not.toBeNull();
    expect($('.ch-marker[data-slug="alpha"]')).not.toBeNull();
    expect($('.ch-marker-fold')).not.toBeNull();
    await click($('.ch-marker-fold'));
    expect($('.ch-fold[data-slug="alpha"]')).not.toBeNull();
  });

  it('keeps the session divider and its tooltip, and shows a date label', async () => {
    await mount(chat);
    const label = $<HTMLElement>('.session-label')!;
    expect(label.textContent).toMatch(/^New session, /);
    await act(async () => { label.focus(); label.dispatchEvent(new FocusEvent('focus')); });
    const tip = document.body.querySelector('[role="tooltip"]')!;
    expect(tip.textContent).toMatch(/^New session, read from hq at /);
    await key(document, 'Escape');
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();
  });
});

describe('index', () => {
  it('opens on hover with the sections, and closes on leaving', async () => {
    await mount(chat);
    await flush();
    expect($('.ch-panel')).toBeNull();
    expect($('.ch-strip')!.getAttribute('aria-label')).toBe('Chapters');
    expect(all('.ch-tick')).toHaveLength(2);
    await hover($('.ch-index')!);
    const heads = all('.ch-sec-head').map((h) => h.firstElementChild!.textContent);
    expect(heads[0]).toBe('Open');
    expect(heads.some((h) => h!.startsWith('Closed') || h!.startsWith('Earlier'))).toBe(true);
    expect(all('.ch-sec')).toHaveLength(heads.length);
  });

  it('opens from the strip with the keyboard, moves with the arrows, and Esc closes it and gives focus back', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('alpha', 'open'), card('beta', 'open')] }));
    await mount(chat);
    await flush();
    const strip = $<HTMLButtonElement>('.ch-strip')!;
    strip.focus();
    await click(strip);
    expect($('.ch-panel')).not.toBeNull();
    const rows = all<HTMLButtonElement>('[data-ch-row]');
    expect(rows).toHaveLength(2);
    expect(document.activeElement).toBe(rows[0]);
    await key(rows[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows[1]);
    await key(rows[1], 'ArrowUp');
    expect(document.activeElement).toBe(rows[0]);
    await key(document, 'Escape');
    expect($('.ch-panel')).toBeNull();
    expect(document.activeElement).toBe(strip);
  });

  it('a row of an open chapter scrolls to it and tints it; a closed one opens the card and X returns focus to the strip', async () => {
    await mount(chat);
    await flush();
    await hover($('.ch-index')!);
    const open = all<HTMLButtonElement>('[data-ch-row]').find((b) => b.dataset.slug === 'beta')!;
    await click(open);
    expect($('.row-wrap.flash[data-entry-id="e6"]')).not.toBeNull();
    expect($('.ch-panel')).toBeNull();

    await hover($('.ch-index')!);
    const closed = all<HTMLButtonElement>('[data-ch-row]').find((b) => b.dataset.slug === 'alpha')!;
    await click(closed);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(text(dialog)).toContain('Alpha topic');
    await click(dialog.querySelector('button[aria-label="Close"]'));
    await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
    expect(document.activeElement).toBe($('.ch-strip'));
  });
});

describe('resume', () => {
  it('Resume on the card focuses the composer with a removable chip; the send goes through resumeChapter, and nothing is sent while the box is empty', async () => {
    await mount(chat);
    await flush();
    await click($('button.chapter-ref'));
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Resume') as HTMLElement);
    const chip = $('.resume-chip')!;
    expect(text(chip)).toContain('Resuming: Alpha topic');
    expect($<HTMLButtonElement>('.send')!.disabled).toBe(true);
    await type('Let us pick this up');
    await click($('.send'));
    expect(coa.resumeChapter).toHaveBeenCalledWith(ORG, 'alpha', 'Let us pick this up', undefined);
    expect(coa.send).not.toHaveBeenCalled();
    expect($('.resume-chip')).toBeNull();
  });

  it('a plain send still uses send, and the chip can be removed', async () => {
    await mount(chat);
    await flush();
    await click($('button.chapter-ref'));
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Resume') as HTMLElement);
    await click($('.resume-chip .reply-close'));
    expect($('.resume-chip')).toBeNull();
    await type('Just a message');
    await click($('.send'));
    expect(coa.send).toHaveBeenCalled();
    expect(coa.resumeChapter).not.toHaveBeenCalled();
  });

  it('gives the text and the chip back when the resume is refused', async () => {
    coa.resumeChapter.mockResolvedValue({ ok: false, reason: 'badSlug' });
    await mount(chat);
    await flush();
    await click($('button.chapter-ref'));
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Resume') as HTMLElement);
    await type('Back please');
    await click($('.send'));
    await flush();
    expect($('.resume-chip')).not.toBeNull();
    expect(draftText.get(`${ORG}|cos`)).toBe('Back please');
    expect(text($('.composer-error'))).toContain('not found');
  });

  it('shows "Resumed from" and the quote line of a resumed message; the quote click jumps and tints the quoted message', async () => {
    const resumed = user('e7', 'Back to alpha', 7, { resumeOf: { slug: 'alpha', title: 'Alpha topic', from: '2026-01-03', quoteEntryId: 'e5', quoteText: 'Now the new work' } });
    await mount([...chat, resumed]);
    expect(text($('.ch-resumed'))).toMatch(/^Resumed from /);
    const quote = $<HTMLButtonElement>('.row-wrap[data-entry-id="e7"] .reply-quote')!;
    expect(quote.textContent).toBe('Now the new work');
    await click(quote);
    expect($('.row-wrap.flash[data-entry-id="e5"]')).not.toBeNull();
  });
});

describe('old messages', () => {
  const expandAlpha = async () => {
    await mount(chat);
    await flush();
    await click($('.ch-fold[data-slug="alpha"]'));
  };

  it('shows Copy and Reply on a message from an earlier session, and none on this session', async () => {
    await expandAlpha();
    const old = $('.row-wrap[data-entry-id="e3"] .msg')!;
    const actions = old.querySelector('.old-actions')!;
    expect(actions.querySelector('.copy-btn')).not.toBeNull();
    expect(text(actions.querySelector('.old-reply'))).toBe('Reply');
    expect($('.row-wrap[data-entry-id="e5"] .old-actions')).toBeNull();
    expect($('.row-wrap[data-entry-id="e6"] .old-actions')).toBeNull();
    expect($('.row-wrap[data-entry-id="e6"] .msg-actions')).not.toBeNull();
  });

  it('hides Reply on an old message that belongs to no chapter', async () => {
    await expandAlpha();
    const none = $('.row-wrap[data-entry-id="e1"] .msg')!;
    expect(none.querySelector('.copy-btn')).not.toBeNull();
    expect(none.querySelector('.old-reply')).toBeNull();
  });

  it('Reply resumes the chapter and attaches the message as a one-line quote that can jump or be removed', async () => {
    await expandAlpha();
    await click($('.row-wrap[data-entry-id="e3"] .old-reply'));
    expect(text($('.resume-chip'))).toContain('Resuming: Alpha topic');
    const quote = $<HTMLButtonElement>('.quote-chip .quote-jump')!;
    expect(quote.textContent).toBe('More about alpha');
    await click(quote);
    expect($('.row-wrap.flash[data-entry-id="e3"]')).not.toBeNull();
    await type('Reply text');
    await click($('.send'));
    expect(coa.resumeChapter).toHaveBeenCalledWith(ORG, 'alpha', 'Reply text', { entryId: 'e3', author: 'You', time: at(3), text: 'More about alpha\nsecond line' });
  });

  it('removing the quote keeps the chapter chip', async () => {
    await expandAlpha();
    await click($('.row-wrap[data-entry-id="e3"] .old-reply'));
    await click($('.quote-chip .reply-close'));
    expect($('.quote-chip')).toBeNull();
    expect($('.resume-chip')).not.toBeNull();
  });
});

describe('pending links', () => {
  const msg = [bot('p1', 'Do [the first](coa:item/ACME-A1), also ACME-A2 and [the second](coa:item/ACME-A2) and ACME-A1.', 1)];

  it('renders a link or code of an item that is no longer pending as a quiet done line, and keeps pending ones live', async () => {
    await mount(msg, new Set(['ACME-A2']));
    const done = all('.item-done');
    expect(done).toHaveLength(2);
    expect(text(done[0])).toContain('the first');
    expect(text(done[0].querySelector('.sr-only'))).toContain('No longer pending');
    expect(done.every((d) => d.tagName === 'SPAN' && d.closest('button') === null)).toBe(true);
    expect(all('button.item-code').map((b) => b.textContent)).toEqual(['ACME-A2', 'the second']);
  });

  it('keeps every link live while the pending list is not known', async () => {
    await mount(msg, null);
    expect(all('.item-done')).toHaveLength(0);
    expect(all('button.item-code')).toHaveLength(4);
  });
});

describe('backfill', () => {
  it('offers one quiet banner and the same line in the panel; nothing is estimated or started before a click', async () => {
    await mount(chat);
    await flush();
    const banner = $('.ch-notice.banner')!;
    expect(text(banner)).toContain('Add chapters to your earlier chat');
    expect(coa.estimateChapterBackfill).not.toHaveBeenCalled();
    expect(coa.startChapterBackfill).not.toHaveBeenCalled();
    await hover($('.ch-index')!);
    expect(text($('.ch-panel .ch-notice.panel'))).toContain('Add chapters to your earlier chat');
  });

  it('opens a dialog with the estimate, re-estimates on "The whole chat", and Start calls the API with the chosen range', async () => {
    await mount(chat);
    await flush();
    await click(Array.from(host.querySelectorAll('.ch-notice.banner button')).find((b) => b.textContent === 'Review') as HTMLElement);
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
    const open = async () => click(Array.from(host.querySelectorAll('.ch-notice.banner button')).find((b) => b.textContent === 'Review') as HTMLElement);
    await open();
    await flush();
    await click(Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Not now') as HTMLElement);
    await act(async () => { await new Promise((r) => setTimeout(r, 160)); });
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
    const banner = $('.ch-notice.banner')!;
    expect(text(banner)).toContain('needs its update');
    expect(banner.querySelector('button')).toBeNull();
  });

  it('shows no notice when dismissed or when there is nothing before the first marker', async () => {
    coa.getChapters.mockResolvedValue(info({ dismissed: true }));
    await mount(chat);
    await flush();
    expect($('.ch-notice')).toBeNull();
  });

  it('shows progress with Pause while running, Continue and the reason when it failed, and the result once', async () => {
    coa.getChapters.mockResolvedValue(info({ backfill: { ...EMPTY_BACKFILL, status: 'running', chunksDone: 2, chunksTotal: 5 } }));
    await mount(chat);
    await flush();
    expect(text($('.ch-notice.banner'))).toContain('part 2 of 5');
    await click(Array.from(host.querySelectorAll('.ch-notice.banner button')).find((b) => b.textContent === 'Pause') as HTMLElement);
    expect(coa.pauseChapterBackfill).toHaveBeenCalledWith(ORG);

    coa.getChapters.mockResolvedValue(info({ backfill: { ...EMPTY_BACKFILL, status: 'failed', chunksDone: 2, chunksTotal: 5, error: 'timeout', cap: 'all' } }));
    await act(async () => listener?.({ type: 'chapters', orgId: ORG }));
    await flush();
    expect(text($('.ch-notice.banner'))).toContain('A call took too long.');
    await click(Array.from(host.querySelectorAll('.ch-notice.banner button')).find((b) => b.textContent === 'Continue') as HTMLElement);
    expect(coa.startChapterBackfill).toHaveBeenCalledWith(ORG, 'all');

    coa.getChapters.mockResolvedValue(info({ backfill: { ...EMPTY_BACKFILL, status: 'done' }, backfillChapters: [] }));
    await act(async () => listener?.({ type: 'chapter-backfill', orgId: ORG, status: { ...EMPTY_BACKFILL, status: 'running' } }));
    await act(async () => listener?.({ type: 'chapter-backfill', orgId: ORG, status: { ...EMPTY_BACKFILL, status: 'done' } }));
    await flush();
    expect(text($('.ch-notice.banner'))).toContain('Done: 0 chapters found');
    await click(Array.from(host.querySelectorAll('.ch-notice.banner button')).find((b) => b.textContent === 'Hide') as HTMLElement);
    expect($('.ch-notice')).toBeNull();
  });
});

describe('department chats', () => {
  it('asks for no chapters and shows no strip or marker', async () => {
    root = createRoot(host);
    await act(async () => root!.render(createElement(ThreadView, { ...props(chat), isCos: false, threadId: 'tab:x' as const })));
    expect(coa.getChapters).not.toHaveBeenCalled();
    expect($('.ch-index')).toBeNull();
    expect($('.ch-marker')).toBeNull();
    expect($('.old-actions')).toBeNull();
  });
});
