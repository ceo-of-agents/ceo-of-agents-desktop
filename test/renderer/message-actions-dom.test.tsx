// @vitest-environment jsdom
// Copy and Reply on messages, the one reply context of the composer, and Reply on a selected passage.
// jsdom has no layout: element sizes and the boxes of a range are stubbed.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo } from '../../src/shared/chapters';
import type { AppEvent, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftContext } from '../../src/renderer/draft-context';
import { draftText } from '../../src/renderer/draft-text';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const user = (id: string, text: string, i: number, extra: Partial<ThreadEntry> = {}): ThreadEntry => ({ id, kind: 'user', author: 'You', text, time: at(i), ...extra });
const bot = (id: string, text: string, i: number): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: at(i) });
const chat = [user('e1', 'First question', 1), bot('e2', 'First answer.\n\nSecond paragraph.', 2), user('e3', '', 3), bot('e4', 'Another answer', 4)];

let ORG = 'q0';
let seq = 0;
let host: HTMLDivElement;
let root: Root;
let events: Array<(e: AppEvent) => void> = [];
const coa = {
  getChapters: vi.fn(async (): Promise<ChaptersInfo> => ({ cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: true, periods: { summaries: {}, problems: [] } })),
  onEvent: vi.fn((cb: (e: AppEvent) => void) => {
    events.push(cb);
    return () => void (events = events.filter((x) => x !== cb));
  }),
  send: vi.fn(async (..._a: unknown[]) => undefined),
  resumeChapter: vi.fn(async (..._a: unknown[]) => ({ ok: true })),
  setReplySelectionAvailable: vi.fn(async (_v: boolean) => undefined),
  withdrawQueued: vi.fn(),
};
const onClearReply = vi.fn();
const clipboard = vi.fn(async (_t: string) => undefined);

beforeEach(() => {
  ORG = `q${++seq}`;
  events = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  for (const f of [coa.send, coa.resumeChapter, coa.setReplySelectionAvailable, onClearReply, clipboard]) f.mockClear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clipboard } });
  (window as unknown as { coa: unknown }).coa = coa;
  HTMLElement.prototype.scrollTo = function () {} as typeof HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [{ top: 100, left: 100, right: 200, bottom: 120 }] as unknown as DOMRectList;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.getSelection()?.removeAllRanges();
  vi.unstubAllGlobals();
});

const view = (over: Record<string, unknown> = {}, entries: ThreadEntry[] = chat) =>
  createElement(ThreadView, {
    orgId: ORG, threadId: 'cos' as const, title: 'Ada', thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada' } as unknown as ThreadInfo,
    speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
    onClearReply, onRestoreReply: () => undefined, pendingWork: false, onHandOver: () => undefined, onOpenSettings: () => undefined, onSetSettings: () => undefined, ...over,
  });
const mount = (over: Record<string, unknown> = {}, entries?: ThreadEntry[]) => act(async () => root.render(view(over, entries)));
const tick = () => act(async () => new Promise((r) => setTimeout(r, 5)));
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const button = (id: string, name: RegExp) => Array.from(host.querySelectorAll<HTMLButtonElement>(`[data-entry-id="${id}"] button`)).find((b) => name.test(b.getAttribute('aria-label') ?? '')) ?? null;
const click = (el: Element | null) => act(async () => (el as HTMLElement).click());
const quoteChip = () => $('.ds-composer__chip--quote');
const announced = () => Array.from(host.querySelectorAll('.ds-composer-wrap > [role="status"]'), (n) => n.textContent?.replace(/\u00a0/g, '')).join('');
const input = () => host.querySelector('textarea')!;
const key = (target: EventTarget, k: string) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
const type = (text: string) => act(async () => draftText.set(`${ORG}|cos`, text));
const body = (id: string) => host.querySelector(`[data-entry-id="${id}"] .ds-chat-message__body`)!;
const textNode = (id: string, has: string): Text => {
  const walk = document.createTreeWalker(body(id), NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walk.nextNode())) if (n.textContent!.includes(has)) return n as Text;
  throw new Error(has);
};
const select = async (from: Text, a: number, to: Text, b: number) => {
  await act(async () => {
    window.getSelection()!.setBaseAndExtent(from, a, to, b);
    document.dispatchEvent(new Event('selectionchange'));
  });
};
const bar = () => $('.ds-selection-action:not(.is-leaving)');

describe('Copy and Reply', () => {
  it('are on every message with text, of both authors, in that order, named for their own message; none on a message without text', async () => {
    await mount();
    for (const id of ['e1', 'e2', 'e4']) {
      const names = Array.from(host.querySelectorAll(`[data-entry-id="${id}"] .ds-chat-message__tools button`), (b) => b.getAttribute('aria-label'));
      expect(names, id).toHaveLength(2);
      expect(names[0]).toMatch(id === 'e1' ? /^Copy your message, / : /^Copy message from Ada, /);
      expect(names[1]).toMatch(id === 'e1' ? /^Reply to your message, / : /^Reply to Ada, /);
    }
    expect(host.querySelector('[data-entry-id="e3"] .ds-chat-message__tools')).toBeNull();
  });

  it('are there in a department chat too, and not on the reply still streaming', async () => {
    await act(async () => root.render(view({ isCos: false, threadId: 'tab:x', thread: { entries: chat, streaming: 'Half a re', busy: true, speaker: 'Max' } })));
    expect(button('e1', /^Reply/)).not.toBeNull();
    expect(host.querySelector('.live-row .ds-chat-message__tools')).toBeNull();
  });

  it('Copy writes the text and shows the check; a refused clipboard shows the failure, never the check', async () => {
    await mount();
    await click(button('e1', /^Copy/));
    expect(clipboard).toHaveBeenCalledWith('First question');
    expect(button('e1', /^Copied$/)).not.toBeNull();
    clipboard.mockRejectedValueOnce(new Error('denied'));
    await click(button('e2', /^Copy/));
    expect(button('e2', /^Could not copy$/)).not.toBeNull();
    expect(button('e2', /^Copied$/)).toBeNull();
  });

  it('Reply is blocked while handing over and Copy still works', async () => {
    await mount({ tabStatus: 'handing-over' });
    const reply = button('e2', /^Reply to/)!;
    expect(reply.getAttribute('aria-disabled')).toBe('true');
    await click(reply);
    expect(quoteChip()).toBeNull();
    await click(button('e2', /^Copy/));
    expect(clipboard).toHaveBeenCalled();
  });
});

describe('the composer quote', () => {
  it('holds one quote, the newest, keeps the typed text, takes the focus and announces itself', async () => {
    await mount();
    await type('my draft');
    await click(button('e1', /^Reply to/));
    expect(announced()).toBe('Quoting your message');
    await click(button('e2', /^Reply to/));
    expect(host.querySelectorAll('.ds-composer__chip--quote')).toHaveLength(1);
    expect(quoteChip()!.textContent).toContain('Reply to Ada');
    expect(quoteChip()!.textContent).toContain('First answer.');
    expect(input().value).toBe('my draft');
    expect(document.activeElement).toBe(input());
    expect(announced()).toBe('Quote replaced');
    await key(input(), 'Escape');
    expect(quoteChip()).toBeNull();
    expect(input().value).toBe('my draft');
    expect(announced()).toBe('Quote removed');
  });

  it('a whole reply quoted shows as plain text in the composer and above the sent message; what is sent keeps the source', async () => {
    const source = 'A **flat** price.\n\n- one `__init__` plan';
    await mount({}, [bot('md', source, 1)]);
    await click(button('md', /^Reply to/));
    expect(quoteChip()!.textContent).toContain('A flat price.\none __init__ plan');
    expect(quoteChip()!.textContent).not.toContain('**');
    await type('ok');
    await click($('button[aria-label="Send"]'));
    expect((coa.send.mock.calls[0][5] as { text: string }).text).toBe(source);
    const quote = { entryId: 'md', author: 'Ada', time: at(1), text: source };
    await mount({}, [bot('md', source, 1), user('mine', 'ok', 2, { quote })]);
    expect($('[data-entry-id="mine"] .ds-reply-quotes')!.textContent).not.toContain('**');
    // A passage, or the user's own words, show as they are.
    const passage = { entryId: 'md', author: 'Ada', time: at(1), text: 'a ** b ** c' };
    const own = { entryId: 'u', author: 'You', time: at(1), text: 'keep **this**' };
    await mount({}, [bot('md', source, 1), user('u', own.text, 2), user('p', 'ok', 3, { quote: passage }), user('o', 'ok', 4, { quote: own })]);
    expect($('[data-entry-id="p"] .ds-reply-quotes')!.textContent).toBe('a ** b ** c');
    expect($('[data-entry-id="o"] .ds-reply-quotes')!.textContent).toBe('keep **this**');
  });

  it('cuts a long message at 2,000 characters and says so', async () => {
    await mount({}, [bot('long', 'word '.repeat(600), 1)]);
    await click(button('long', /^Reply to/));
    expect(quoteChip()!.querySelector('.ds-composer__chip-label')!.textContent).toBe('Reply to Ada, first 2,000 characters');
    await type('ok');
    await click($('button[aria-label="Send"]'));
    const quote = coa.send.mock.calls[0][5] as { text: string; cut?: boolean };
    expect(quote.cut).toBe(true);
    expect(quote.text.length).toBeLessThanOrEqual(2000);
  });

  it('survives leaving the chat, never shows in another chat or org, and is cleared by sending', async () => {
    await mount();
    await click(button('e2', /^Reply to/));
    await act(async () => root.render(view({ key: 'other', threadId: 'tab:x', isCos: false })));
    expect(quoteChip()).toBeNull();
    await act(async () => root.render(view({ key: 'org', orgId: `${ORG}-b` })));
    expect(quoteChip()).toBeNull();
    await act(async () => root.render(view({ key: 'back' })));
    expect(quoteChip()).not.toBeNull();
    await type('Yes');
    await click($('button[aria-label="Send"]'));
    expect(coa.send).toHaveBeenCalledWith(ORG, 'cos', 'Yes', undefined, undefined, { entryId: 'e2', author: 'Ada', time: at(2), text: 'First answer.\n\nSecond paragraph.' });
    expect(quoteChip()).toBeNull();
    expect(draftContext.get(`${ORG}|cos`)).toBeNull();
  });

  it('a quote replaces the "Replying to" item', async () => {
    await mount({ reply: { code: 'A1', text: 'Do it' } });
    await click(button('e2', /^Reply to/));
    expect(onClearReply).toHaveBeenCalled();
  });

  it('a sent message shows the quote above the answer, jumping only while the source is there', async () => {
    const quote = { entryId: 'e2', author: 'Ada', time: at(2), text: 'First answer.' };
    await mount({}, [...chat, user('e5', 'My answer', 5, { quote }), user('e6', 'Other', 6, { quote: { ...quote, entryId: 'gone' } })]);
    expect($('[data-entry-id="e5"] button.ds-reply-quote')!.textContent).toBe('First answer.');
    expect($('[data-entry-id="e6"] button.ds-reply-quote')).toBeNull();
    expect($('[data-entry-id="e6"] .ds-reply-quotes')!.textContent).toBe('First answer.');
  });

  it('"Try again" sends the message with its quote', async () => {
    const quote = { entryId: 'e2', author: 'Ada', time: at(2), text: 'First answer.' };
    await mount({}, [...chat, user('e5', 'My answer', 5, { quote }), { id: 'x', kind: 'error', author: '', text: 'boom', time: at(6) }]);
    await click(Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Try again')!);
    expect(coa.send).toHaveBeenCalledWith(ORG, 'cos', 'My answer', undefined, undefined, quote);
  });

  it('"Stop and replace" gives the message back with its quote', async () => {
    const quote = { entryId: 'e2', author: 'Ada', time: at(2), text: 'First answer.' };
    coa.withdrawQueued.mockResolvedValue({ withdrawn: [{ id: 'e5', text: 'My answer', quote }] });
    await mount({ thread: { entries: [...chat, user('e5', 'My answer', 5, { quote })], streaming: '', busy: true, speaker: 'Ada', canWithdraw: true, ticks: { e5: 'queued' } } });
    await click(Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Stop and replace')!);
    await click(Array.from(host.querySelectorAll('[role="alertdialog"] button')).find((b) => b.textContent === t('thread.withdraw.yes'))!);
    expect(input().value).toBe('My answer');
    expect(quoteChip()!.textContent).toContain('First answer.');
  });
});

describe('Reply on a selection', () => {
  it('shows the bar for a selection in one message and quotes the passage', async () => {
    await mount();
    const second = textNode('e2', 'Second');
    await select(second, 0, second, 6);
    expect(bar()!.querySelector('button')!.textContent).toBe('Reply');
    expect(coa.setReplySelectionAvailable).toHaveBeenLastCalledWith(true);
    await click(bar()!.querySelector('button'));
    expect(quoteChip()!.querySelector('.ds-composer__chip-text')!.textContent).toBe('Second');
    await type('why?');
    await click($('button[aria-label="Send"]'));
    expect(coa.send.mock.calls[0][5]).toMatchObject({ entryId: 'e2', text: 'Second', selection: true });
  });

  it('shows the sentence across two messages, nothing for white space, and hides when cleared', async () => {
    await mount();
    await select(textNode('e1', 'First'), 2, textNode('e2', 'First'), 5);
    expect(bar()!.textContent).toBe('Select text in one message to reply');
    expect(bar()!.querySelector('button')).toBeNull();
    expect(coa.setReplySelectionAvailable).not.toHaveBeenCalledWith(true);
    // A triple click that reaches the next message selects nothing of it.
    await select(textNode('e1', 'First'), 0, textNode('e2', 'First'), 0);
    expect(bar()!.querySelector('button')!.textContent).toBe('Reply');
    await act(async () => {
      window.getSelection()!.removeAllRanges();
      document.dispatchEvent(new Event('selectionchange'));
    });
    await tick();
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(bar()).toBeNull();
  });

  it('waits for the pointer to be released, and Esc hides the bar keeping the selection', async () => {
    await mount();
    const n = textNode('e4', 'Another');
    await act(async () => void document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })));
    await select(n, 0, n, 7);
    expect(bar()).toBeNull();
    await act(async () => void document.body.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 })));
    await tick();
    expect(bar()).not.toBeNull();
    await key(document, 'Escape');
    expect(bar()).toBeNull();
    expect(window.getSelection()!.toString()).toBe('Another');
  });

  it('ignores a selection outside the chat messages, and the reply still streaming', async () => {
    await act(async () => root.render(view({ thread: { entries: chat, streaming: 'Half a reply', busy: true, speaker: 'Ada' } })));
    const live = host.querySelector('.live-row .ds-markdown p')!.firstChild as Text;
    await select(live, 0, live, 4);
    expect(bar()).toBeNull();
    const outside = document.body.appendChild(document.createElement('p'));
    outside.textContent = 'side panel';
    await select(outside.firstChild as Text, 0, outside.firstChild as Text, 4);
    expect(bar()).toBeNull();
    outside.remove();
  });

  it('lets go of a selection whose row was removed without a selectionchange (virtual list)', async () => {
    await mount();
    const n = textNode('e4', 'Another');
    await select(n, 0, n, 7);
    expect(coa.setReplySelectionAvailable).toHaveBeenLastCalledWith(true);
    await act(async () => {
      body('e4').replaceChildren();
    });
    await tick();
    expect(coa.setReplySelectionAvailable).toHaveBeenLastCalledWith(false);
  });

  it('the menu command replies to the selection', async () => {
    await mount();
    const n = textNode('e4', 'Another');
    await select(n, 0, n, 7);
    await act(async () => events.forEach((cb) => cb({ type: 'menu', command: 'reply-to-selection' })));
    expect(quoteChip()!.textContent).toContain('Another');
    await tick();
    expect(coa.setReplySelectionAvailable).toHaveBeenLastCalledWith(false);
  });

  it('an older message with a topic resumes the topic with the passage', async () => {
    const entries = [bot('o1', '[Alpha](coa:chapter/alpha)\n\nOld words here', 1), { id: 's', kind: 'session', author: '', text: '', time: at(2) } as ThreadEntry, user('n1', 'Now', 3)];
    await mount({}, entries);
    const n = textNode('o1', 'Old words');
    await select(n, 4, n, 9);
    await click(bar()!.querySelector('button'));
    expect($('.ds-composer__chip--resume')!.textContent).toContain('Alpha');
    await type('go on');
    await click($('button[aria-label="Send"]'));
    expect(coa.resumeChapter.mock.calls[0]).toMatchObject([ORG, 'alpha', 'go on', { entryId: 'o1', text: 'words', selection: true }]);
  });
});
