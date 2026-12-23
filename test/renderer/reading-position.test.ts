// @vitest-environment jsdom
// Where reading starts in the chat: under the sticky topic line when the view shows one.
import { describe, expect, it } from 'vitest';
import { readingEdge } from '../../src/renderer/reading-position';

const place = (el: Element, top: number, bottom: number) => {
  el.getBoundingClientRect = () => ({ top, bottom }) as DOMRect;
};

describe('readingEdge', () => {
  const scroll = document.createElement('div');
  const box = scroll.appendChild(document.createElement('div'));
  place(box, 100, 700);

  it('is the top of the box without a topic line (a department chat)', () => {
    expect(readingEdge(box)).toBe(100);
  });
  it('is the bottom of the topic line over the box, while it is there', () => {
    const line = scroll.insertBefore(document.createElement('div'), box);
    line.className = 'thread-topic';
    place(line, 100, 140);
    expect(readingEdge(box)).toBe(140);
    line.remove();
    expect(readingEdge(box)).toBe(100);
  });
});
