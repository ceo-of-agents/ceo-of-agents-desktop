// @vitest-environment jsdom
// A click anywhere on a pending card opens it, except on its controls, after a double click or with text selected in it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaitingItemCard } from '../../src/renderer/WaitingCard';
import { pendingStore } from '../../src/renderer/pending-send';
import type { CoaApi, WaitingItem } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ITEM: WaitingItem = {
  code: 'ACME-A2', kind: 'A', urgency: 'normal', title: 'Merge the login fix', text: 'Merge PR 4 on the [app repo](https://example.com/r)',
  since: null, escalate: false, action: 'ok',
};

let host: HTMLDivElement;
let root: Root;
let send: ReturnType<typeof vi.fn>;
const onOpen = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  send = vi.fn().mockResolvedValue(undefined);
  (window as unknown as { coa: Partial<CoaApi> }).coa = { send, openExternal: vi.fn() } as unknown as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  onOpen.mockReset();
  act(() =>
    root.render(<WaitingItemCard item={ITEM} orgId="o1" cosName="Ada" leaving={false} onAnswer={() => undefined} onOpen={onOpen} />),
  );
});
afterEach(() => {
  window.getSelection()?.removeAllRanges();
  act(() => root.unmount());
  host.remove();
  pendingStore.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const click = (el: Element, detail = 1) => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })));
const text = () => host.querySelector('.ds-waiting-card__body')!;

describe('a click on a pending card', () => {
  it('opens it from the body text', () => {
    click(text());
    expect(onOpen).toHaveBeenCalledWith('ACME-A2');
  });
  it('opens it from the title', () => {
    click(host.querySelector('.ds-waiting-card__title-button')!);
    expect(onOpen).toHaveBeenCalledWith('ACME-A2');
  });
  it('does not open it from a button, and the button still acts', () => {
    const approve = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Approve')!;
    click(approve);
    expect(onOpen).not.toHaveBeenCalled();
    expect(host.querySelector('.ds-waiting-card__pending')).not.toBeNull();
  });
  it('does not open it when text inside the card is selected', () => {
    window.getSelection()!.selectAllChildren(text());
    click(text());
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('the action buttons of a waiting card', () => {
  const kinds: WaitingItem['action'][] = ['ok', 'do', 'decide'];
  it.each(kinds)('no card (%s) renders a primary button', (action) => {
    act(() => root.render(<WaitingItemCard item={{ ...ITEM, action }} orgId="o1" cosName="Ada" leaving={false} onAnswer={() => undefined} />));
    expect(host.querySelectorAll('.ds-waiting-card button').length).toBeGreaterThan(0);
    expect(host.querySelector('.ds-button--primary')).toBeNull();
  });
});
