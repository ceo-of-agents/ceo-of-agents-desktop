// @vitest-environment jsdom
// The line "Set aside for later" in the chief of staff's chat and the dialog it opens, inside the real ThreadView.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo } from '../../src/shared/chapters';
import type { HeldNoteAskResult, HeldNoteInfo, HeldNoteText, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { mergeHeld } from '../../src/renderer/HeldNotes';
import { ThreadView } from '../../src/renderer/ThreadView';
import { draftText } from '../../src/renderer/draft-text';
import { ItemCodeContext } from '../../src/renderer/Markdown';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (id: string, over: Partial<HeldNoteInfo> = {}): HeldNoteInfo => ({ id, title: `Title ${id}`, from: 'Max (Engineering)', since: '2020-12-12', ...over });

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
