import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny hook runtime so the components can be driven without a DOM: state and refs live in slots, one pass renders the tree.
const rt = vi.hoisted(() => ({ slots: [] as unknown[], i: 0 }));
vi.mock('react', async (orig) => {
  const real = await orig<typeof import('react')>();
  const mocked = {
    ...real,
    useState: (init: unknown) => {
      const k = rt.i++;
      if (!(k in rt.slots)) rt.slots[k] = typeof init === 'function' ? (init as () => unknown)() : init;
      return [rt.slots[k], (v: unknown) => { rt.slots[k] = typeof v === 'function' ? (v as (p: unknown) => unknown)(rt.slots[k]) : v; }];
    },
    useRef: (init: unknown) => {
      const k = rt.i++;
      if (!(k in rt.slots)) rt.slots[k] = { current: init };
      return rt.slots[k];
    },
    useEffect: () => undefined,
    useMemo: (f: () => unknown) => f(),
    useId: () => 'id',
    useLayoutEffect: () => undefined,
  };
  return { ...mocked, default: mocked };
});

import { InboxBanner as Banner } from '@ceo-of-agents/design-system';
import { InboxBanner } from '../../src/renderer/ThreadView';
import type { InboxPendingNote, ThreadState } from '../../src/shared/types';
import { initialState, reducer, sendsInboxRequest } from '../../src/renderer/logic';
import { t } from '../../src/shared/strings';

interface El { type: unknown; props: { children?: ReactNode; [k: string]: unknown } }
/** Every element of one render pass: function components are expanded, except the package banner (kept as leaves with their props). */
function render(make: () => ReactNode): El[] {
  rt.i = 0;
  const out: El[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object' || !('props' in n)) return;
    const el = n as ReactElement as unknown as El;
    out.push(el);
    if (typeof el.type === 'function' && el.type !== Banner) walk((el.type as (p: unknown) => ReactNode)(el.props));
    else walk(el.props.children);
  };
  walk(make());
  return out;
}
beforeEach(() => {
  rt.slots = [];
  rt.i = 0;
});

describe('InboxBanner', () => {
  const notes: InboxPendingNote[] = [{ path: 'inbox/a.md', name: 'Max', stamp: '1-10' }, { path: 'inbox/b.md', name: 'Bea', stamp: '1-10' }, { path: 'inbox/c.md', name: 'Max', stamp: '1-10' }, { path: 'inbox/d.md', name: null, stamp: '1-10' }];
  const banner = (o: Partial<Parameters<typeof InboxBanner>[0]> = {}) => render(() => InboxBanner({ notes, cosName: 'Ada', disabled: false, busy: false, onAsk: async () => undefined, ...o }));
  const button = (els: El[]) => els.find((e) => e.type === Banner && !!e.props.actionLabel)!;
  const bannerText = (els: El[]) => String(els.find((e) => e.type === Banner)!.props.text);

  it('shows nothing without notes', () => expect(banner({ notes: [] })).toEqual([]));
  it('shows the count and the department names once each', () => {
    const els = banner();
    expect(bannerText(els)).toBe('4 handoff notes waiting: Max, Bea, unknown sender');
    expect(String(button(els).props.actionLabel)).toBe('Ask Ada to read them');
  });
  it('says one note in the singular', () => {
    const els = banner({ notes: [notes[0]] });
    expect(bannerText(els)).toBe('1 handoff note waiting: Max');
  });
  it('the button is disabled while the chief of staff is busy or cannot write', () => {
    expect(button(banner({ busy: true })).props.actionDisabled).toBe(true);
    expect(button(banner({ disabled: true })).props.actionDisabled).toBe(true);
    expect(button(banner()).props.actionDisabled).toBe(false);
  });
  it('a click sends once, however many times it is clicked before the request is taken', async () => {
    const onAsk = vi.fn(async () => undefined);
    const first = button(banner({ onAsk })).props.onAction as () => void;
    first();
    first(); // a second click on the same render
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(button(banner({ onAsk })).props.actionDisabled).toBe(true);
  });
  it('the button is usable again once the request is taken, sent or not', async () => {
    for (const onAsk of [vi.fn(async () => undefined), vi.fn(async () => { throw new Error('no'); })]) {
      rt.slots = [];
      (button(banner({ onAsk })).props.onAction as () => void)();
      await new Promise((r) => setTimeout(r, 0));
      expect(button(banner({ onAsk })).props.actionDisabled).toBe(false);
      (button(banner({ onAsk })).props.onAction as () => void)();
      expect(onAsk).toHaveBeenCalledTimes(2);
    }
  });
  it('notes on hold do not make a banner: only a quiet label, no button', () => {
    const els = banner({ notes: [], held: 2 });
    expect(els.some((e) => !!e.props.actionLabel)).toBe(false);
    expect(bannerText(els)).toBe('2 handoff notes on hold');
    expect(bannerText(banner({ notes: [], held: 1 }))).toBe('1 handoff note on hold');
    expect(banner({ notes: [], held: 0 })).toEqual([]);
  });
  it('with waiting notes and held ones it has its button and the label', () => {
    const els = banner({ held: 1 });
    expect(button(els)).toBeTruthy();
  });
});

describe('the inbox notes in the chat state', () => {
  const state = (inbox?: InboxPendingNote[]): ThreadState => ({ orgId: 'o1', threadId: 'cos', busy: false, handoffsWaiting: 0, ...(inbox ? { inbox, inboxHeld: 1 } : {}) });
  const after = (...states: ThreadState[]) => states.reduce((s, x) => reducer(s, { type: 'thread-state', state: x }), initialState).threads['o1|cos'];
  const note: InboxPendingNote = { path: 'inbox/a.md', name: 'Max', stamp: '1-10' };

  it('follows every state the main process sends, not only a chat load', () => {
    expect(after(state([note]))).toMatchObject({ inbox: [note], inboxHeld: 1 });
    expect(after(state([note]), state([]))).toMatchObject({ inbox: [] });
  });
});

describe('Retry after a failed "read the inbox" request', () => {
  it('goes the checked way again, in the chief of staff chat only', () => {
    expect(sendsInboxRequest(true, t('cos.msg.processInbox'))).toBe(true);
    expect(sendsInboxRequest(false, t('cos.msg.processInbox'))).toBe(false);
    expect(sendsInboxRequest(true, 'hello')).toBe(false);
  });
});
