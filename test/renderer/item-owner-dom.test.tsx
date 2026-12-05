// @vitest-environment jsdom
// The owner avatar on a pending card and on a focus slide: shown only with a reliable owner.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaitingCard } from '../../src/renderer/WaitingCard';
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
    root.render(<WaitingCard item={item} orgId="o1" cosName="Ada" expanded={false} onToggleExpanded={() => undefined} leaving={false} onAnswer={() => undefined} onOpen={() => undefined} owner={ownerOf(item)} />),
  );

describe('WaitingCard owner avatar', () => {
  it('shows the department for a decision it proposed, first in the header', () => {
    card(decision('engineering'));
    const av = host.querySelector('.w-head .look-avatar.s20')!;
    expect(av.getAttribute('aria-label')).toBe('Max');
    expect(host.querySelector('.w-head')!.firstElementChild).toBe(host.querySelector('.w-head .look-avatar'));
    expect(host.querySelector('button.look-avatar')).toBeNull();
  });
  it('shows the chief of staff for cos', () => {
    card(decision('cos'));
    expect(host.querySelector('.w-head [aria-label="Ada"]')).not.toBeNull();
    expect(host.querySelector('.w-head .look-avatar.ci')).not.toBeNull();
  });
  it('shows none for an action item, an unknown id or an agent name', () => {
    card(decision('engineering', 'A'));
    expect(host.querySelector('.look-avatar')).toBeNull();
    card(decision('finance'));
    expect(host.querySelector('.look-avatar')).toBeNull();
    card(decision('max'));
    expect(host.querySelector('.look-avatar')).toBeNull();
  });
});

describe('WaitingFocus owner avatar', () => {
  it('shows it in the meta row of the slide, and none without an owner', () => {
    act(() => root.render(<WaitingFocus open orgId="owner-1" items={[decision('engineering')]} onClose={() => undefined} onReply={() => undefined} ownerOf={ownerOf} />));
    expect(host.querySelector('.fv-meta .look-avatar.s20')).not.toBeNull();
    expect(host.querySelector('.fv-meta [aria-label="Max"]')).not.toBeNull();
    act(() => root.render(<WaitingFocus open orgId="owner-2" items={[decision('finance')]} onClose={() => undefined} onReply={() => undefined} ownerOf={ownerOf} />));
    expect(host.querySelector('.fv-meta .look-avatar')).toBeNull();
  });
});
