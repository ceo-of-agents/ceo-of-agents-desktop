// @vitest-environment jsdom
// A topic that starts inside a reply: the divider shows where its marker is, and Copy, Reply and sent quotes carry no marker line.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo, type ThreadCard } from '../../src/shared/chapters';
import type { ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { readMessageSelection } from '../../src/renderer/selection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(2026, 0, 5, 10, 0, i).toISOString();
const card = (slug: string, title: string): ThreadCard => ({
  slug, title, schema: 'thread/1', theme: 'Launch', state: 'open', opened: '2026-01-05', updated: '2026-01-05',
  source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 1, problems: [],
});
const PRICE = '[Price](coa:chapter/price)';
const LOGO = '[Logo](coa:chapter/logo)';
const reply = (id: string, blocks: string[], i = 2): ThreadEntry => {
  let body = '';
  const blockStarts = blocks.map((b) => {
    body += body ? '\n\n' : '';
    const start = body.length;
    body += b;
    return start;
  });
  return { id, kind: 'assistant', author: 'Ada', text: body, time: at(i), blockStarts };
};
const user = (id: string, body: string, i: number, extra: Partial<ThreadEntry> = {}): ThreadEntry => ({ id, kind: 'user', author: 'You', text: body, time: at(i), ...extra });
const clipboard = vi.fn(async (_t: string) => undefined);
// Each test gets its own org, so drafts never leak between tests.
let ORG = 'o0';
let orgSeq = 0;
const noop = () => undefined;
const props = (entries: ThreadEntry[]) => ({
  orgId: ORG, threadId: 'cos' as const, title: 'Ada', thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada (Chief of Staff)' } as unknown as ThreadInfo,
  speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
  onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: noop,
});

const info = (over: Partial<ChaptersInfo> = {}): ChaptersInfo => ({ cards: [card('price', 'Price'), card('logo', 'Logo')], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: {}, problems: [] }, ...over });

let host: HTMLDivElement;
let root: Root | null = null;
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
  coa.getChapters.mockReset().mockResolvedValue(info());
  coa.onEvent.mockReset().mockReturnValue(() => undefined);
  coa.resumeChapter.mockReset().mockResolvedValue({ ok: true });
  coa.send.mockReset().mockResolvedValue(undefined);
  coa.estimateChapterBackfill.mockReset().mockResolvedValue({ ok: true, estimate: { cap: '30d', entries: 42, chars: 1000, inputTokens: 3000, outputTokens: 800, calls: 3, model: 'haiku', from: at(1), to: at(9) } });
  coa.startChapterBackfill.mockReset().mockResolvedValue({ ok: true, status: { ...EMPTY_BACKFILL, status: 'running' } });
  coa.pauseChapterBackfill.mockReset().mockResolvedValue(null);
  coa.dismissChapterBackfill.mockReset().mockResolvedValue(undefined);
  (window as unknown as { coa: unknown }).coa = coa;
  clipboard.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clipboard } });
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

const mount = async (entries: ThreadEntry[]) => {
  root = createRoot(host);
  await act(async () => root!.render(createElement(ThreadView, props(entries))));
};
const $ = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
const all = <T extends HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
const flush = () => act(async () => { await Promise.resolve(); });
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const type = (text: string) => act(async () => { draftText.set(`${ORG}|cos`, text); });
const text = (el: Element | null) => el?.textContent ?? '';


/** What a message body draws, in order: dividers as `# title`, then each block's text. */
const drawn = (id: string): string[] => {
  const body = $(`[data-entry-id="${id}"] .ds-chat-message__body`)!;
  return Array.from(body.querySelectorAll('.ch-marker-title, p, li, pre'), (el) => (el.classList.contains('ch-marker-title') ? `# ${el.textContent}` : (el.textContent ?? '').trim()));
};
/** The dividers above the message of a row (outside its body). */
const above = (id: string): string[] => all(`[data-entry-id="${id}"] > .ch-marker .ch-marker-title`).map((el) => text(el));
const action = (id: string, name: RegExp) => all<HTMLButtonElement>(`[data-entry-id="${id}"] button`).find((b) => name.test(b.getAttribute('aria-label') ?? ''))!;
const copied = async (id: string) => {
  await click(action(id, /^Copy message/));
  return clipboard.mock.calls.at(-1)![0];
};

describe('a topic that starts inside a reply', () => {
  it('shows the divider where the marker is, in one message', async () => {
    await mount([user('u', 'hi', 1), reply('r', ['Looking.', `${PRICE}\n\nA flat price.`])]);
    expect(above('r')).toEqual([]);
    expect(drawn('r')).toEqual(['Looking.', '# Price', 'A flat price.']);
    expect(all('[data-entry-id="r"] .ds-chat-message')).toHaveLength(1);
    expect($('[data-entry-id="r"] .ds-topic-link')).toBeNull();
  });

  it('keeps a marker at the start above the message and places a second topic in the text', async () => {
    await mount([reply('r', [`${PRICE}\n\nOne.`, `${LOGO}\n\nTwo.`])]);
    expect(above('r')).toEqual(['Price']);
    expect(drawn('r')).toEqual(['One.', '# Logo', 'Two.']);
  });

  it('draws one divider each for two markers in a row and for a marker that ends the reply', async () => {
    await mount([reply('r', ['Before.', PRICE, LOGO])]);
    expect(drawn('r')).toEqual(['Before.', '# Price', '# Logo']);
  });

  it('shows only the divider for a reply that is only a marker', async () => {
    await mount([reply('r', [PRICE])]);
    expect(above('r')).toEqual(['Price']);
    expect($('[data-entry-id="r"] .ds-markdown')).toBeNull();
  });

  it('keeps link definitions and numbering across the split', async () => {
    await mount([reply('r', ['1. first [doc][d]', `${PRICE}\n\n2. second\n\n[d]: https://example.com/doc`])]);
    expect($('[data-entry-id="r"] a')?.getAttribute('href')).toBe('https://example.com/doc');
    expect(all<HTMLOListElement>('[data-entry-id="r"] ol')[1].getAttribute('start')).toBe('2');
  });

  it('places the quote of an answered message in the part that answers it', async () => {
    await mount([
      user('u1', 'first question', 1), user('u2', 'second question', 2),
      { ...reply('r', ['[one](coa:quote/1)\nAnswer one.', `${PRICE}\n\n[two](coa:quote/2)\nAnswer two.`], 3), answers: ['u1', 'u2'] },
    ]);
    const order = all('[data-entry-id="r"] .ds-chat-message__body .ds-reply-quote, [data-entry-id="r"] .ds-chat-message__body .ch-marker-title, [data-entry-id="r"] .ds-chat-message__body p').map(text);
    expect(order).toEqual(['first question', 'Answer one.', 'Price', 'second question', 'Answer two.']);
    expect(all('[data-entry-id="r"] .ds-reply-quote')).toHaveLength(2);
    expect(await copied('r')).toBe('> first question\n\nAnswer one.\n\n> second question\n\nAnswer two.');
  });

  it('copies and quotes the reply without the marker lines, keeping references', async () => {
    await mount([reply('r', ['See [Logo](coa:chapter/logo).', `${PRICE}\n\nA flat price.`])]);
    const clean = 'See [Logo](coa:chapter/logo).\n\nA flat price.';
    expect(await copied('r')).toBe(clean);
    await click(action('r', /^Reply to /));
    await type('ok');
    await click($('button[aria-label="Send"]'));
    expect(coa.send.mock.calls[0][5]).toMatchObject({ entryId: 'r', text: clean });
  });

  it('reads a quote stored with the marker line in it without the raw link', async () => {
    const source = reply('r', ['Looking.', `${PRICE}\n\nA flat price.`]);
    await mount([source, user('u', 'ok', 3, { quote: { entryId: 'r', author: 'Ada', time: at(2), text: source.text } })]);
    expect($('[data-entry-id="u"] .ds-reply-quote')!.textContent).toBe('Looking.');
    expect(all('[data-entry-id="u"] .ds-reply-quote')[0].parentElement!.textContent).not.toContain('coa:chapter');
  });

  it('on an old reply, splits at a later paragraph only when the hq card confirms the topic', async () => {
    coa.getChapters.mockResolvedValue(info({ cards: [card('price', 'Price')] }));
    const old: ThreadEntry = { id: 'r', kind: 'assistant', author: 'Ada', text: `Old.\n\n${PRICE}\n\nRest.\n\n${LOGO}\n\nEnd.`, time: at(1) };
    await mount([old]);
    await flush();
    expect(drawn('r')).toEqual(['Old.', '# Price', 'Rest.', 'Logo', 'End.']);
    expect(await copied('r')).toBe(`Old.\n\nRest.\n\n${LOGO}\n\nEnd.`);
  });

  it('draws no divider in a department chat', async () => {
    root = createRoot(host);
    await act(async () => root!.render(createElement(ThreadView, { ...props([reply('r', ['Looking.', `${PRICE}\n\nFlat.`])]), isCos: false })));
    expect($('.ch-marker')).toBeNull();
    expect(drawn('r')).toEqual(['Looking.', 'Price', 'Flat.']);
  });

  it('leaves the divider out of a passage selected across it', async () => {
    await mount([reply('r', ['Looking.', `${PRICE}\n\nA flat price.`])]);
    const body = $('[data-entry-id="r"] .ds-chat-message__body')!;
    const range = document.createRange();
    range.selectNodeContents(body);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    const selected = readMessageSelection(host)!.text;
    expect(selected).toContain('Looking.');
    expect(selected).toContain('A flat price.');
    expect(selected).not.toContain('Price');
    document.getSelection()!.removeAllRanges();
  });
});
