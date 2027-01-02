// @vitest-environment jsdom
// The lines of the scheduled cards inside ThreadView: a long (virtual) chat, an empty one, and reading them out once.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatLine } from '../../src/renderer/chat-lines';
import { VIRTUAL_MIN_ROWS, ThreadView } from '../../src/renderer/ThreadView';
import { t } from '../../src/shared/strings';
import type { ThreadEntry, ThreadInfo } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  (window as unknown as { coa: unknown }).coa = new Proxy({ onEvent: () => () => undefined }, { get: (o: Record<string, unknown>, k: string) => o[k] ?? (async () => null) });
  // jsdom has no layout: a scroll box of a fixed size and rows of a fixed height.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 90 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
  HTMLElement.prototype.scrollTo = function () {} as typeof HTMLElement.prototype.scrollTo;
});
afterEach(() => {
  act(() => root.unmount());
  for (const k of ['offsetHeight', 'clientHeight'] as const) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  host.remove();
  vi.unstubAllGlobals();
});

const entries = (n: number): ThreadEntry[] => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, kind: 'user', author: 'You', text: `message ${i}`, time: '2026-01-05T10:00:00Z' }));
const line = (after: string | null, text = 'Not created: Morning brief'): ChatLine => ({ id: `line-${text}`, text, after, time: '2026-01-05T10:00:00Z' });
const noop = () => undefined;
const render = (es: ThreadEntry[], lines: ChatLine[], over: Record<string, unknown> = {}) =>
  act(async () =>
    root.render(
      createElement(ThreadView, {
        orgId: 'o1', threadId: 'cos' as const, title: 'Ada', thread: { entries: es, streaming: '', busy: false, speaker: 'Ada', title: 'Ada' } as unknown as ThreadInfo,
        speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: '', permissions: [], reply: null, focusNonce: 0,
        onClearReply: noop, onRestoreReply: noop, pendingWork: false, onHandOver: noop, onOpenSettings: noop, onSetSettings: noop, lines, ...over,
      }),
    ),
  );
const status = () => [...document.querySelectorAll('[role="status"]')].map((x) => x.textContent).filter((x) => x?.includes('Morning'));

describe('lines of the app in a chat', () => {
  it('are rows of a long chat too', async () => {
    await render(entries(VIRTUAL_MIN_ROWS + 20), [line(`e${VIRTUAL_MIN_ROWS + 19}`)]);
    expect(document.querySelector('.vrow [data-kind="line"]')!.textContent).toBe('Not created: Morning brief');
  });

  it('take the place of the suggestions of an empty chat', async () => {
    await render([], []);
    expect(document.body.textContent).toContain(t('thread.suggest.1'));
    await render([], [line(null, 'Added: Morning numbers')]);
    expect(document.body.textContent).not.toContain(t('thread.suggest.1'));
    expect(document.querySelector('.thread-content > [data-kind="line"]')).not.toBeNull();
  });

  it('are read once, and not while something covers the chat', async () => {
    const lines = [line(null, 'Added: Morning walk')];
    await render([], lines, { covered: true });
    expect(status()).toEqual([]);
    await render([], lines);
    expect(status()).toEqual(['Added: Morning walk']);
    act(() => root.unmount());
    root = createRoot(host);
    await render([], lines);
    expect(status()).toEqual([]);
  });
});
