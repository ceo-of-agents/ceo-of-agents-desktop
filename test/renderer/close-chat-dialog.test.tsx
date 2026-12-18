// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloseChatDialog } from '../../src/renderer/CloseChatDialog';
import type { CloseChoice } from '../../src/renderer/logic';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

const props = { persona: 'Max', cosName: 'Ada' };
const show = (onChoose: (c: CloseChoice) => void, busy = false) => act(() => root.render(<CloseChatDialog open {...props} busy={busy} onChoose={onChoose} />));
const dialog = (): HTMLElement => document.querySelector('[role="alertdialog"]') as HTMLElement;
const buttons = (): HTMLButtonElement[] => Array.from(dialog().querySelectorAll('button'));

describe('CloseChatDialog', () => {
  it('offers Hand over (first, so it takes the focus), Close without handover and Cancel', () => {
    show(vi.fn());
    expect(buttons().map((b) => b.textContent)).toEqual(['Hand over to Ada', 'Close without handover', 'Cancel']);
  });

  it('each button reports its own choice', () => {
    const onChoose = vi.fn();
    show(onChoose);
    buttons().forEach((b) => act(() => b.click()));
    expect(onChoose.mock.calls.map((c) => c[0])).toEqual(['handover', 'close', 'cancel']);
  });

  it('Escape cancels', () => {
    const onChoose = vi.fn();
    show(onChoose);
    act(() => {
      dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onChoose).toHaveBeenCalledWith('cancel');
  });

  it('names the persona and the chief of staff, and says the reply stops only when busy', () => {
    show(vi.fn());
    expect(dialog().textContent).toContain('Close the chat with Max?');
    expect(dialog().textContent).toContain('Max has not handed over to Ada. Without a handover, the work in this chat is lost.');
    expect(dialog().textContent).not.toContain('current reply');
    show(vi.fn(), true);
    expect(dialog().textContent).toContain('Its current reply will be stopped.');
  });
});
