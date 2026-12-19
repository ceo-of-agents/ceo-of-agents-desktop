// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SidePanel } from '../../src/renderer/SidePanel';
import { WaitingFocus } from '../../src/renderer/WaitingFocus';
import { pendingStore } from '../../src/renderer/pending-send';
import type { WaitingItem } from '../../src/shared/types';
import { heldOf } from './held';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const noop = () => undefined;
const item = (code: string, patch: Partial<WaitingItem> = {}): WaitingItem => ({
  code, kind: 'A', urgency: 'normal', text: `Text of ${code}`, since: '2026-11-10', escalate: false, action: 'ok', ...patch,
});
const decide = item('D-1', {
  kind: 'D', action: 'decide', urgency: 'high', text: 'Which plan?',
  options: [{ key: 'a', label: 'Free tier' }, { key: 'b', label: 'Paid tier now, with a long label that must show in full without any cut at all' }],
  card: {
    context: 'Context line.\n\n- bullet one\n- bullet two', recommendation: '(b), because it scales. See https://github.com/acme/app/pull/7',
    options: [{ key: 'a', label: 'Free tier' }, { key: 'b', label: 'Paid tier now, with a long label that must show in full without any cut at all' }],
    proposedBy: 'Max', escalate: true,
  },
});
let host: HTMLDivElement;
let root: Root;
const render = (items: WaitingItem[], open = true) => act(() => root.render(<WaitingFocus open={open} orgId="o1" items={items} onClose={noop} onReply={noop} />));
// The sheet is drawn in a portal on the body: read it from there.
const html = (items: WaitingItem[], open = true): string => {
  render(items, open);
  return document.body.innerHTML;
};

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2026-11-19T10:00:00Z'));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pendingStore.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('WaitingFocus', () => {
  it('renders nothing when closed', () => {
    expect(html([item('A-1')], false)).not.toContain('role="dialog"');
  });

  it('is a modal dialog with the slide region labelled "i of n: title", the position and the hint', () => {
    const h = html([item('A-1'), item('A-2', { since: '2026-11-12' })]);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('aria-modal="true"');
    expect(h).toContain('aria-label="Waiting on you, focus view"');
    expect(h).toContain('aria-roledescription="slide"');
    expect(h).toContain('aria-label="1 of 2: Text of A-1"');
    expect(h).toContain('1 of 2');
    expect(h).toContain('Left and right arrows to move, Esc to close');
    expect(h).toContain('Waiting since 10 Nov, 9 d');
  });

  it('disables Previous on the first item and Next on the last', () => {
    html([item('A-1')]);
    const btn = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    expect(btn('Previous item').disabled).toBe(true);
    expect(btn('Next item').disabled).toBe(true);
    html([item('A-1'), item('A-2', { since: '2026-11-12' })]);
    expect(btn('Previous item').disabled).toBe(true);
    expect(btn('Next item').disabled).toBe(false);
  });

  it('an {ok} item: Approve, Decline, Reply and the kind chip; text is not clamped; no item code on screen', () => {
    const h = html([item('A-1', { urgency: 'high', title: 'Merge it', text: 'x'.repeat(600) })]);
    expect(h).toContain('Approve');
    expect(h).toContain('High');
    for (const label of ['Approve', 'Decline', 'Reply']) expect(h).toContain(`>${label}</button>`);
    expect(h).not.toContain('Show more');
    expect(h).toContain('x'.repeat(600));
    expect(document.querySelector('.ds-focus-view')?.textContent).not.toContain('A-1');
  });

  it('a decide item with options: Context, all options with full labels, Recommended on the named one, Recommendation, proposed by, Holding; footer has Reply only', () => {
    const h = html([decide]);
    expect(h).toContain('>Context<');
    expect(h).toContain('>Options<');
    expect(h).toContain('>Recommendation<');
    expect(h).toContain('<li>bullet one</li>');
    expect(h).toContain('Paid tier now, with a long label that must show in full without any cut at all');
    expect(document.querySelectorAll('.ds-focus-view__recommended')).toHaveLength(1);
    expect(h).toContain('Proposed by Max');
    expect(h).toContain('Holding');
    expect(h).toContain('>Reply</button>');
    expect(h).not.toContain('>Answer</button>');
  });

  it('a decide item with fewer than two options: Answer and Reply; with no card: the "not in the decision queue" line', () => {
    const one = html([item('D-2', { kind: 'D', action: 'decide', card: { context: 'c', options: [{ key: 'a', label: 'Only' }], recommendation: '', proposedBy: null, escalate: false } })]);
    expect(one).toContain('>Answer</button>');
    expect(one).toContain('>Reply</button>');
    const none = html([item('D-3', { kind: 'D', action: 'decide', title: 'Pick a plan' })]);
    expect(none).toContain('The decision card for Pick a plan is not in the decision queue.');
    expect(none).toContain('>Answer</button>');
  });

  it('{do} has Done and Reply; a todo item shows its status; an untagged item has Reply and the hint', () => {
    const d = html([item('A-2', { action: 'do' })]);
    expect(d).toContain('>Done</button>');
    expect(d).toContain('To do');
    const todo = html([item('T-1', { kind: 'T', action: 'do', status: 'waiting for the vendor' })]);
    expect(todo).toContain('Your task');
    expect(todo).toContain('Status: waiting for the vendor');
    const u = html([item('A-3', { action: null })]);
    expect(u).toContain('>Reply</button>');
    expect(u).not.toContain('>Approve</button>');
    expect(u).toContain('older format');
  });

  it('link chips: Issue and PR labels and hosts, as buttons', () => {
    const h = html([item('A-1', { text: 'See https://github.com/acme/app/issues/94 and [doc](https://example.com/d) and https://github.com/acme/app/pull/12' })]);
    expect(h).toContain('Issue #94');
    expect(h).toContain('PR #12');
    expect(h).toContain('example.com');
    expect(h).not.toContain('href="http://');
  });

  it('empty deck: the empty state and a Close button, no position and no hint', () => {
    const h = html([]);
    expect(h).toContain('Nothing waiting on you');
    expect(h).toContain('>Close</button>');
    expect(h).not.toContain('Left and right');
  });

  it('an item in its undo window is out of the deck once it is sent', () => {
    pendingStore.start('o1', 'A-1', 'approve', undefined, () => undefined);
    // During the window the item is still there with the sheet's own strip; after it the item leaves.
    expect(html([item('A-1'), item('A-2', { since: '2026-11-12' })])).toContain('1 of 2');
    act(() => void vi.advanceTimersByTime(4100));
    expect(document.body.innerHTML).toContain('aria-label="1 of 1: Text of A-2"');
  });
});

describe('the Waiting header button', () => {
  const panel = (waiting: WaitingItem[], onOpenFocus?: () => void) => {
    act(() =>
      root.render(
        <SidePanel
          orgId="o1" cosName="Ada" waiting={waiting} departments={[]} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null}
          onAnswer={noop} onChat={noop} onOpenChart={noop} held={heldOf('o1', [])} revealWaiting={0} onOpenFocus={onOpenFocus}
        />,
      ),
    );
    return host.innerHTML;
  };
  it('is shown only when something waits', () => {
    expect(panel([item('A-1')], noop)).toContain('aria-label="Open focus view"');
    expect(panel([], noop)).not.toContain('Open focus view');
  });
});
