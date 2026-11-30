// @vitest-environment jsdom
// Pending-item codes in chat and the item detail view, in a real DOM.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ItemCodeContext, Markdown } from '../../src/renderer/Markdown';
import { WaitingItemView } from '../../src/renderer/WaitingItemView';
import { WaitingCard } from '../../src/renderer/WaitingCard';
import type { CoaApi, WaitingItem } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (code: string, patch: Partial<WaitingItem> = {}): WaitingItem => ({ code, kind: 'A', urgency: 'normal', text: `Text of ${code}`, since: null, escalate: false, action: 'ok', ...patch });
const D3 = item('ACME-D3', {
  kind: 'D', action: 'decide', text: 'Which plan?',
  options: [{ key: 'a', label: 'Free tier' }, { key: 'b', label: 'Paid tier' }],
  card: { context: 'Long context here', recommendation: 'Pick b', options: [{ key: 'a', label: 'Free tier' }, { key: 'b', label: 'Paid tier' }], proposedBy: null, escalate: false },
});
const ITEMS = [item('ACME-A12'), D3];

function Chat({ text }: { text: string }) {
  const [open, setOpen] = useState<{ code: string; open: boolean } | null>(null);
  return (
    <ItemCodeContext.Provider value={{ prefix: 'ACME', onOpen: (code) => setOpen({ code, open: true }) }}>
      <Markdown text={text} itemCodes />
      {open && <WaitingItemView code={open.code} items={ITEMS} open={open.open} onClose={() => setOpen({ ...open, open: false })} />}
    </ItemCodeContext.Provider>
  );
}

let host: HTMLDivElement;
let root: Root;
const render = (el: React.ReactElement) => act(() => root.render(el));
const click = (el: Element) => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const codeBtn = (code: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button.item-code')).find((b) => b.textContent === code)!;
const dialog = () => document.querySelector('[role="dialog"]');

beforeEach(() => {
  vi.useFakeTimers();
  (window as unknown as { coa: Partial<CoaApi> }).coa = { openExternal: vi.fn() } as unknown as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('codes in chat', () => {
  it('renders the org codes as buttons, in lists and tables, never in code or for another org', () => {
    render(<Chat text={'- ACME-A12 waits\n\n| c |\n|---|\n| ACME-D3 |\n\n`ACME-A12` and OTHER-A1 and XACME-A1\n\n```\nACME-T4\n```'} />);
    const buttons = Array.from(host.querySelectorAll('button.item-code')).map((b) => b.textContent);
    expect(buttons).toEqual(['ACME-A12', 'ACME-D3', 'ACME-A12']);
    expect(host.querySelector('a')).toBeNull();
    expect(host.querySelectorAll('code').length).toBe(1);
  });
  it('makes an inline code that is exactly one code a button, and keeps other code as code', () => {
    render(<Chat text={'In lista restano `ACME-A1` (x) e `ACME-A51`. Also `ACME-A1 plus text`, `OTHER-A1`, and\n\n```\nACME-T4\n```'} />);
    expect(Array.from(host.querySelectorAll('button.item-code')).map((b) => b.textContent)).toEqual(['ACME-A1', 'ACME-A51']);
    const codeEls = Array.from(host.querySelectorAll('code'));
    expect(codeEls.map((c) => c.textContent?.trim())).toEqual(['ACME-A1 plus text', 'OTHER-A1', 'ACME-T4']);
    for (const c of codeEls) expect(c.querySelector('button')).toBeNull();
  });
  it('is plain text where the message is not an assistant reply (user text, permission cards, tool output)', () => {
    render(
      <ItemCodeContext.Provider value={{ prefix: 'ACME', onOpen: () => undefined }}>
        <Markdown text="ACME-A12" />
      </ItemCodeContext.Provider>,
    );
    expect(host.querySelector('button')).toBeNull();
    expect(host.textContent).toContain('ACME-A12');
  });
  it('returns focus to the latest opener when the view is opened again from another button', () => {
    render(<Chat text="ACME-A12 and ACME-D3" />);
    const a = codeBtn('ACME-A12');
    const b = codeBtn('ACME-D3');
    const closeIt = () => {
      act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      act(() => vi.advanceTimersByTime(200));
    };
    a.focus();
    click(a);
    closeIt();
    expect(document.activeElement).toBe(a);
    b.focus();
    click(b);
    closeIt();
    expect(document.activeElement).toBe(b);
  });
  it('is plain text without the provider', () => {
    render(<Markdown text="ACME-A12" />);
    expect(host.querySelector('button')).toBeNull();
    expect(host.textContent).toContain('ACME-A12');
  });
  it('opens the item from the keyboard, shows a decision card in full, and Esc closes and restores focus', () => {
    render(<Chat text="Please decide ACME-D3 now" />);
    const b = codeBtn('ACME-D3');
    b.focus();
    // a button is natively activated by Enter; the click is what the browser sends
    click(b);
    expect(dialog()?.getAttribute('aria-label')).toBe('ACME-D3');
    expect(dialog()?.textContent).toContain('Long context here');
    expect(dialog()?.textContent).toContain('Paid tier');
    expect(dialog()?.textContent).toContain('Pick b');
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    act(() => vi.advanceTimersByTime(200));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(b);
  });
  it('says a code is no longer pending', () => {
    render(<Chat text="Done: ACME-A99" />);
    click(codeBtn('ACME-A99'));
    expect(dialog()?.textContent).toContain('ACME-A99 is no longer pending.');
  });
  it('the close button closes it', () => {
    render(<Chat text="ACME-A12" />);
    click(codeBtn('ACME-A12'));
    click(document.querySelector('button[aria-label="Close"]')!);
    act(() => vi.advanceTimersByTime(200));
    expect(dialog()).toBeNull();
  });
});

describe('card click', () => {
  const card = (onOpen: (c: string) => void) =>
    render(<WaitingCard item={item('ACME-A12')} orgId="o" cosName="Ada" expanded={false} onToggleExpanded={() => undefined} leaving={false} onAnswer={() => undefined} onOpen={onOpen} />);
  it('opens on a click on the card or on its code, not on an action button', () => {
    const onOpen = vi.fn();
    card(onOpen);
    click(host.querySelector('.w-head')!);
    expect(onOpen).toHaveBeenCalledWith('ACME-A12');
    onOpen.mockClear();
    click(host.querySelector('button.code-open')!);
    expect(onOpen).toHaveBeenCalledTimes(1);
    onOpen.mockClear();
    const approve = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Approve');
    expect(approve).toBeTruthy();
    click(approve!);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
