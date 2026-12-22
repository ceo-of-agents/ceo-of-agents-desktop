// @vitest-environment jsdom
// jumpToRow: the listeners that hand the scroll back to the reader are removed when the jump ends, also when the row has left the DOM, and a jump
// with nothing to scroll settles at once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jumpToRow } from '../../src/renderer/jump-scroll';

let box: HTMLDivElement;
let row: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  box = document.createElement('div');
  row = document.createElement('div');
  row.dataset.entryId = 'e1';
  row.tabIndex = -1;
  box.append(row);
  document.body.append(box);
  box.scrollTo = vi.fn() as unknown as typeof box.scrollTo;
  Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 2000 });
  Object.defineProperty(box, 'clientHeight', { configurable: true, value: 600 });
});
afterEach(() => {
  box.remove();
  vi.useRealTimers();
});

describe('jumpToRow', () => {
  it('removes its listeners when the row is gone at settle time', () => {
    const remove = vi.spyOn(box, 'removeEventListener');
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 800 } as DOMRect);
    jumpToRow({ box, id: 'e1', lineShown: false });
    row.remove();
    vi.advanceTimersByTime(1600);
    const removed = remove.mock.calls.map((c) => c[0]);
    expect(removed).toEqual(expect.arrayContaining(['wheel', 'touchstart', 'keydown']));
  });
  it('settles at once when there is nothing to scroll', () => {
    const remove = vi.spyOn(box, 'removeEventListener');
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 24 } as DOMRect);
    jumpToRow({ box, id: 'e1', lineShown: false });
    expect(remove.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['wheel', 'touchstart', 'keydown']));
    expect(document.activeElement).toBe(row);
  });
  it('brings the divider of a topic that starts inside the message into view, and focuses the row', () => {
    row.innerHTML = '<div class="ds-chat-message__body"><div class="ch-marker inline" data-slug="price"></div></div>';
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect);
    vi.spyOn(row.querySelector('.ch-marker')!, 'getBoundingClientRect').mockReturnValue({ top: 500 } as DOMRect);
    jumpToRow({ box, id: 'e1', slug: 'price', lineShown: false });
    expect(vi.mocked(box.scrollTo).mock.calls[0][0]).toMatchObject({ top: 476 });
    expect(document.activeElement).toBe(row);
  });
});
