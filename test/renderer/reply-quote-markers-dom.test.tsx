// @vitest-environment jsdom
// Quote markers in a reply: each quote sits above the part that answers it; see quote-markers.test.ts for the parsing rules.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThreadEntry } from '../../src/shared/types';
import { Entry } from '../../src/renderer/ThreadView';
import type { AnsweredMessage } from '../../src/renderer/thread-logic';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const quotes: AnsweredMessage[] = [
  { id: 'u1', n: 1, line: 'Plan the launch', full: 'Plan the launch' },
  { id: 'u2', n: 2, line: 'Check the budget', full: 'Check the budget' },
];
const entry = (text: string): ThreadEntry => ({ id: 'a1', kind: 'assistant', author: 'Ada', text, time: new Date(Date.UTC(2026, 0, 5, 10)).toISOString(), answers: ['u1', 'u2'] });

let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => {
  host.remove();
  vi.unstubAllGlobals();
});

const mount = async (text: string, onGo: (id: string) => void = () => undefined) => {
  const root = createRoot(host);
  await act(async () => root.render(createElement(Entry, { entry: entry(text), orgId: 'o1', speaker: 'Ada', first: true, fresh: false, action: null, quotes, onGo, onRetry: () => undefined, onStart: () => undefined, onAskNote: () => undefined })));
  return root;
};
const msg = () => host.querySelector<HTMLElement>('.msg')!;
/** The reply's blocks in order: a quote becomes "Q:<text>", a text block "T:<text>". */
const blocks = () =>
  Array.from(msg().children)
    .filter((c) => c.matches('.reply-quotes, .text'))
    .flatMap((c) => (c.matches('.reply-quotes') ? Array.from(c.querySelectorAll('.reply-quote')).map((x) => `Q:${x.textContent}`) : [`T:${c.textContent}`]));

describe('quote markers in a reply', () => {
  it('puts each quote above its part, empties the top stack and goes to the message on a click', async () => {
    const go = vi.fn();
    const root = await mount('[the plan](coa:quote/1) The plan is ready.\n\n[the budget](coa:quote/2) The budget is fine.', go);
    expect(blocks()).toEqual(['Q:Plan the launch', 'T:The plan is ready.', 'Q:Check the budget', 'T:The budget is fine.']);
    const inline = host.querySelectorAll<HTMLButtonElement>('button.reply-quote');
    expect(inline).toHaveLength(2);
    act(() => inline[1].click());
    expect(go).toHaveBeenCalledWith('u2');
    act(() => root.unmount());
  });

  it('without a marker lists both quotes at the top and the text as one block', async () => {
    const root = await mount('One answer.\n\nTwo parts.');
    expect(blocks()).toEqual(['Q:Plan the launch', 'Q:Check the budget', 'T:One answer.\nTwo parts.']);
    expect(host.querySelectorAll('.reply-quotes-inline')).toHaveLength(0);
    act(() => root.unmount());
  });

  it('shows an unknown number as a static label and keeps both quotes at the top', async () => {
    const root = await mount('Lead.\n[something else](coa:quote/5) Extra.');
    expect(blocks()).toEqual(['Q:Plan the launch', 'Q:Check the budget', 'T:Lead.', 'Q:something else', 'T:Extra.']);
    const label = Array.from(host.querySelectorAll('.reply-quote')).find((x) => x.textContent === 'something else')!;
    expect(label.tagName).toBe('DIV');
    expect(label.classList.contains('reply-quote-static')).toBe(true);
    expect(host.querySelectorAll('button.reply-quote')).toHaveLength(2);
    act(() => root.unmount());
  });

  it('keeps an unmarked quote at the top', async () => {
    const root = await mount('[the budget](coa:quote/2) Budget text.');
    expect(blocks()).toEqual(['Q:Plan the launch', 'Q:Check the budget', 'T:Budget text.']);
    expect(host.querySelector('.reply-quotes-inline button')).not.toBeNull();
    expect(host.querySelector('.reply-quotes:not(.reply-quotes-inline)')!.textContent).toBe('Plan the launch');
    act(() => root.unmount());
  });
});
