// @vitest-environment jsdom
// The owner avatar on a pending card and on a focus slide: shown only with a reliable owner.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaitingItemCard } from '../../src/renderer/WaitingCard';
import { WaitingFocus } from '../../src/renderer/WaitingFocus';
import { itemOwnerView } from '../../src/renderer/item-owner';
import { pendingStore } from '../../src/renderer/pending-send';
import type { CoaApi, OrgChart, WaitingItem } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chart = {
  departments: [{ id: 'engineering', displayName: 'Max', look: undefined }],
  looks: { cos: { resolved: undefined } },
} as unknown as OrgChart;
const decision = (proposedBy: string | null, kind: WaitingItem['kind'] = 'D'): WaitingItem => ({
  code: 'ACME-D1', kind, urgency: 'normal', title: 'Pick one', text: 'Which?', since: null, escalate: false, action: 'decide',
  card: { context: 'c', options: [], recommendation: '', proposedBy, escalate: false },
});
const ownerOf = (i: WaitingItem) => itemOwnerView(i, chart, 'Ada');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  (window as unknown as { coa: Partial<CoaApi> }).coa = { send: vi.fn().mockResolvedValue(undefined), openExternal: vi.fn() } as unknown as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pendingStore.clear();
  vi.unstubAllGlobals();
});

const card = (item: WaitingItem) =>
  act(() =>
    root.render(<WaitingItemCard item={item} orgId="o1" cosName="Ada" leaving={false} onAnswer={() => undefined} onOpen={() => undefined} owner={ownerOf(item)} />),
  );

const avatarOf = (root: ParentNode, scope: string) => root.querySelector(`${scope} .ds-avatar`);

describe('WaitingItemCard owner avatar', () => {
  it('shows the department for a decision it proposed, first in the header', () => {
    card(decision('engineering'));
    const head = host.querySelector('.ds-waiting-card__head')!;
    expect(head.firstElementChild).toBe(avatarOf(host, '.ds-waiting-card__head'));
    expect(head.firstElementChild?.className).toContain('department');
    expect(head.querySelector('button.ds-avatar')).toBeNull();
  });
  it('shows the chief of staff for cos', () => {
    card(decision('cos'));
    expect(avatarOf(host, '.ds-waiting-card__head')?.className).toContain('cos');
  });
  it('falls back to the chief of staff, who holds the list, for an action item, an unknown id or an agent name', () => {
    for (const d of [decision('engineering', 'A'), decision('finance'), decision('max')]) {
      card(d);
      expect(avatarOf(host, '.ds-waiting-card__head')?.className).toContain('cos');
    }
  });
});

describe('WaitingFocus owner avatar', () => {
  it('shows it in the meta row of the slide', () => {
    act(() => root.render(<WaitingFocus open orgId="owner-1" items={[decision('engineering')]} onClose={() => undefined} onReply={() => undefined} ownerOf={ownerOf} />));
    expect(avatarOf(document, '.ds-focus-view__meta')?.className).toContain('department');
    act(() => root.render(<WaitingFocus open orgId="owner-2" items={[decision('finance')]} onClose={() => undefined} onReply={() => undefined} ownerOf={ownerOf} />));
    expect(avatarOf(document, '.ds-focus-view__meta')?.className).toContain('cos');
  });
  it('renders no primary button for any action (Approve, Done, Answer)', () => {
    const approve: WaitingItem = { ...decision('engineering'), code: 'ACME-A1', kind: 'A', action: 'ok' };
    const task: WaitingItem = { ...decision('engineering'), code: 'ACME-A2', kind: 'A', action: 'do' };
    for (const [i, item] of [approve, task, decision('engineering')].entries()) {
      act(() => root.render(<WaitingFocus open orgId={`prim-${i}`} items={[item]} onClose={() => undefined} onReply={() => undefined} ownerOf={ownerOf} />));
      expect(document.querySelectorAll('.ds-focus-view__actions button').length).toBeGreaterThan(0);
      expect(document.querySelectorAll('.ds-button--primary')).toHaveLength(0);
    }
  });
});
