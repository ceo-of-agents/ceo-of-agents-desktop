// @vitest-environment jsdom
// The chat's line for a model that needs a newer Claude Code: what it says for each state of the update (#192).
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_BACKFILL, type ChaptersInfo } from '../../src/shared/chapters';
import type { ClaudeUpdateStatus, ThreadEntry, ThreadInfo } from '../../src/shared/types';
import { ThreadView } from '../../src/renderer/ThreadView';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const ask: ThreadEntry = { id: 'u1', kind: 'user', author: 'You', text: 'Plan the launch', time: at(1) };
const MODEL = 'Opus 5.5';
const need = (over: Partial<NonNullable<ThreadEntry['modelUpdate']>> = {}): ThreadEntry => ({ id: 'x1', kind: 'error', author: '', time: at(2), noRetry: true, text: 'Stored words', modelUpdate: { model: MODEL, required: '2.1.400', had: '2.1.354', ...over } });
const status = (patch: Partial<ClaudeUpdateStatus> = {}): ClaudeUpdateStatus => ({ state: 'available', current: '2.1.354', latest: '2.1.400', native: true, command: 'claude update', checking: false, error: null, ...patch });
const brew = { native: false, command: 'brew upgrade claude-code' };

const coa = {
  getChapters: vi.fn(async (): Promise<ChaptersInfo> => ({ cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: true, periods: { summaries: {}, problems: [] } })),
  onEvent: vi.fn(() => () => undefined),
  send: vi.fn(async (..._a: unknown[]) => undefined),
  updateClaude: vi.fn(async () => ({ ok: true as const })),
  getClaudeUpdate: vi.fn(async (_force?: boolean) => status(brew)),
  openTerminal: vi.fn(),
  startPrereqFix: vi.fn(async (_id: string) => undefined),
  setReplySelectionAvailable: vi.fn(async (_v: boolean) => undefined),
};
let host: HTMLDivElement;
let root: Root;
let seq = 0;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  for (const f of [coa.send, coa.updateClaude, coa.getClaudeUpdate, coa.startPrereqFix]) f.mockClear();
  seq++;
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  (window as unknown as { coa: unknown }).coa = coa;
  HTMLElement.prototype.scrollTo = function () {} as typeof HTMLElement.prototype.scrollTo;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (claudeUpdate: ClaudeUpdateStatus | null, entries: ThreadEntry[] = [ask, need()], over: Record<string, unknown> = {}) =>
  act(async () =>
    root.render(
      createElement(ThreadView, {
        orgId: `m${seq}`, threadId: 'cos' as const, title: 'Ada', thread: { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada' } as unknown as ThreadInfo,
        speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
        onClearReply: () => undefined, onRestoreReply: () => undefined, pendingWork: false, onHandOver: () => undefined, onOpenSettings: () => undefined, onSetSettings: () => undefined,
        claudeUpdate, ...over,
      }),
    ),
  );
const plate = () => host.querySelector<HTMLElement>('[data-entry-id="x1"] .ds-error-plate')!;
const words = () => plate().querySelector('.ds-banner__text')!.textContent;
const buttons = () => [...plate().querySelectorAll<HTMLButtonElement>('.ds-banner__actions button')];
const labels = () => buttons().map((b) => b.textContent);
const click = () => act(async () => buttons()[0].click());
const command = () => plate().querySelector('.ds-command-box')?.textContent ?? '';
const have = t('model.needsUpdate.have', { model: MODEL, current: '2.1.354' });
const short = t('model.needsUpdate.short', { model: MODEL });

describe('a model that needs a newer Claude Code', () => {
  it('offers the update on a native install, and one click runs it', async () => {
    await show(status());
    expect(words()).toBe(have);
    expect(labels()).toEqual([t('claudeUpdate.action')]);
    await click();
    expect(coa.updateClaude).toHaveBeenCalledTimes(1);
    expect(coa.send).not.toHaveBeenCalled();
  });

  it('offers it too when the required version is unknown', async () => {
    await show(status(), [ask, need({ required: undefined })]);
    expect(words()).toBe(have);
    expect(labels()).toEqual([t('claudeUpdate.action')]);
  });

  it('keeps the focus on the same button while it runs and after it, and never resends by itself', async () => {
    await show(status());
    const button = buttons()[0];
    button.focus();
    await show(status({ state: 'updating' }));
    expect(words()).toBe(t('claudeUpdate.running'));
    expect(buttons()[0]).toBe(button);
    expect(button.getAttribute('aria-busy')).toBe('true');
    await click();
    expect(coa.updateClaude).not.toHaveBeenCalled();
    await show(status({ state: 'upToDate', current: '2.1.400' }));
    expect(words()).toBe(t('model.needsUpdate.updated', { version: '2.1.400' }));
    expect(labels()).toEqual([t('activity.retry')]);
    expect(document.activeElement).toBe(button);
    expect(coa.send).not.toHaveBeenCalled();
    await click();
    expect(coa.send).toHaveBeenCalledTimes(1);
    expect(coa.send.mock.calls[0][2]).toBe('Plan the launch');
  });

  it('Try again keeps the quote of the message', async () => {
    const quote = { entryId: 'b1', author: 'Ada', time: at(0), text: 'words' };
    await show(status({ state: 'upToDate', current: '2.1.401' }), [{ ...ask, quote }, need()]);
    await click();
    expect(coa.send.mock.calls[0][5]).toEqual(quote);
  });

  it('with no required version, compares with the version that failed', async () => {
    const entries = [ask, need({ required: undefined })];
    await show(status({ state: 'upToDate', current: '2.1.354' }), entries);
    expect(labels()).toEqual([]);
    await show(status({ state: 'upToDate', current: '2.1.360' }), entries);
    expect(labels()).toEqual([t('activity.retry')]);
  });

  it('a failed update says why and offers to run the update again, not the message', async () => {
    await show(status({ state: 'failed', error: 'no network' }));
    expect(words()).toBe(`${t('claudeUpdate.failedReason', { reason: 'no network' })}.`);
    expect(labels()).toEqual([t('model.needsUpdate.retryUpdate')]);
    expect(t('model.needsUpdate.retryUpdate')).not.toBe(t('activity.retry'));
    await click();
    expect(coa.updateClaude).toHaveBeenCalledTimes(1);
    expect(coa.send).not.toHaveBeenCalled();
  });

  it('an install the app cannot update gets one button that installs the latest version', async () => {
    await show(status(brew));
    expect(words()).toBe(have);
    expect(labels()).toContain(t('req.claude.installLatest'));
    await click();
    expect(coa.startPrereqFix).toHaveBeenCalledWith('claude');
    expect(coa.updateClaude).not.toHaveBeenCalled();
    // The command for that copy is only behind "Show details".
    expect(words()).not.toContain('brew upgrade');
  });

  it('never offers an update that will not help', async () => {
    for (const s of [status({ latest: '2.1.399' }), status({ latest: '2.1.399', state: 'failed', error: 'x' }), status({ state: 'upToDate', latest: '2.1.354' })]) {
      await show(s);
      expect(words(), s.state).toBe(t('model.needsUpdate.none', { model: MODEL }));
      expect(labels()).toEqual([]);
      expect(command()).toBe('');
    }
  });

  it('a version beyond what the app supports: choose another model', async () => {
    const unsupported = t('model.needsUpdate.unsupported', { model: MODEL });
    await show(status(), [ask, need({ required: '2.2.0' })]);
    expect(words()).toBe(unsupported);
    expect(labels()).toEqual([]);
    await show(status({ state: 'unsupported', latest: '2.2.1' }));
    expect(words()).toBe(unsupported);
    expect(labels()).toEqual([]);
  });

  it('limited, turned off and a failed check are said truthfully', async () => {
    await show(status({ state: 'limited' }));
    expect(words()).toBe(`${short} ${t('claudeUpdate.limited', { latest: '2.1.400' })}.`);
    expect(labels()).toEqual([]);
    await show(status({ state: 'disabled' }));
    expect(words()).toBe(`${short} ${t('claudeUpdate.disabled')}.`);
    expect(labels()).toEqual([]);
    await show(status({ state: 'checkFailed', latest: null }));
    expect(words()).toBe(`${short} ${t('claudeUpdate.checkFailed')}.`);
    expect(labels()).toEqual([t('claudeUpdate.checkAgain')]);
    await click();
    expect(coa.getClaudeUpdate).toHaveBeenCalledWith(true);
  });

  it('with no status yet, the stored words and no button', async () => {
    for (const s of [null, status({ state: 'unknown', current: null, latest: null })]) {
      await show(s);
      expect(words()).toBe('Stored words.');
      expect(labels()).toEqual([]);
    }
  });

  it('only the last entry of the chat has an action', async () => {
    await show(status(), [ask, need(), { ...ask, id: 'u2', time: at(3) }]);
    expect(words()).toBe('Stored words.');
    expect(labels()).toEqual([]);
  });

  it('other errors look as before, whatever the update state', async () => {
    const other = (over: Partial<ThreadEntry>): ThreadEntry => ({ id: 'x1', kind: 'error', author: '', time: at(2), text: 'API Error: 500', ...over });
    await show(status(), [ask, other({})]);
    expect(words()).toBe('API Error: 500.');
    expect(labels()).toEqual([t('activity.retry')]);
    await show(status({ state: 'upToDate', current: '2.1.400' }), [ask, other({ noRetry: true })]);
    expect(labels()).toEqual([]);
  });
});

describe('an error of a turn Claude Code started by itself', () => {
  const reply: ThreadEntry = { id: 'a1', kind: 'assistant', author: 'Ada', time: at(1), text: 'Done' };
  const own = (over: Partial<ThreadEntry> = {}): ThreadEntry => ({ id: 'x1', kind: 'error', author: '', time: at(2), text: 'API Error: 500', ownTurn: true, ...over });

  it('shows the error with no "Try again": the message before it was answered', async () => {
    await show(status(), [ask, reply, own()]);
    expect(words()).toBe('API Error: 500.');
    expect(labels()).toEqual([]);
  });

  it('keeps the update button for a too old Claude Code', async () => {
    await show(status(), [ask, reply, { ...need(), noRetry: undefined, ownTurn: true }]);
    expect(labels()).toEqual([t('claudeUpdate.action')]);
  });

  it('after the update, offers no "Try again"', async () => {
    await show(status({ state: 'upToDate', current: '2.1.400' }), [ask, reply, { ...need(), noRetry: undefined, ownTurn: true }]);
    expect(words()).toBe(t('model.needsUpdate.updated', { version: '2.1.400' }));
    expect(labels()).toEqual([]);
  });
});
