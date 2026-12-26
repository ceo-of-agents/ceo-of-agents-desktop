// @vitest-environment jsdom
// When the app draws something over the isolated page's place. jsdom does no layout: each element's box is given.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isCovered, watchOverlays } from '../../src/renderer/overlay-watch';

const boxes = new Map<Element, [number, number, number, number]>();
const box = <T extends Element>(el: T, x: number, y: number, w: number, h: number): T => (boxes.set(el, [x, y, w, h]), el);
const add = (parent: Element, html: string) => {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const el = holder.firstElementChild!;
  parent.appendChild(el);
  return el;
};

let app: Element;
let slot: Element;

beforeEach(() => {
  boxes.clear();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x, y, width, height] = boxes.get(this) ?? [0, 0, 0, 0];
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height } as DOMRect;
  });
  document.body.innerHTML = '';
  app = add(document.body, '<div id="root"></div>');
  slot = box(add(add(app, '<aside class="ds-app-shell__side"></aside>'), '<div></div>'), 700, 100, 500, 600);
});
afterEach(() => {
  delete (document as unknown as { elementsFromPoint?: unknown }).elementsFromPoint;
  vi.restoreAllMocks();
});

describe('what covers the page', () => {
  it('nothing, on a calm window', () => {
    box(add(app, '<div role="tooltip">tip</div>'), 100, 100, 200, 30);
    expect(isCovered(slot)).toBe(false);
  });

  it('a modal dialog, wherever it is', () => {
    for (const html of ['<div role="dialog" aria-modal="true"></div>', '<dialog open></dialog>', '<div class="modal-backdrop"></div>', '<div class="ds-resize-shield"></div>']) {
      const el = add(app, html);
      expect(isCovered(slot), html).toBe(true);
      el.remove();
    }
  });

  it('what floats over it, also when the pointer goes through, and not what is hidden', () => {
    for (const html of ['<div role="tooltip" style="pointer-events: none"></div>', '<div role="menu"></div>', '<div popover="manual" style="display: block"></div>', '<div class="popover" role="dialog"></div>', '<div class="ds-toast-stack"><div></div></div>']) {
      const el = add(app, html);
      box(el.firstElementChild ?? el, 900, 650, 200, 40);
      expect(isCovered(slot), html).toBe(true);
      (el as HTMLElement).hidden = true;
      expect(isCovered(slot), html).toBe(false);
      el.remove();
    }
  });

  it('anything portalled to the body over it', () => {
    const portal = add(document.body, '<div><div></div></div>');
    expect(isCovered(slot)).toBe(false);
    box(portal.firstElementChild!, 650, 90, 100, 100);
    expect(isCovered(slot)).toBe(true);
  });

  it('what is painted over its points', () => {
    const over = add(app, '<div></div>');
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [slot, slot.parentElement, app, document.body];
    expect(isCovered(slot)).toBe(false);
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [over, slot, app];
    expect(isCovered(slot)).toBe(true);
  });

  it('not what belongs to the place, such as the resize handle over its edge', () => {
    const wrap = add(app, '<div><div class="ds-resize-handle"><div></div></div></div>');
    const handle = wrap.firstElementChild!;
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [handle.firstElementChild, wrap, handle, slot];
    expect(isCovered(slot)).toBe(true);
    expect(isCovered(slot, false, '.ds-resize-handle')).toBe(false);
  });

  it('a slot that is not on show, moving, empty, or a drag', () => {
    const aside = slot.closest('aside')!;
    aside.hidden = true;
    expect(isCovered(slot)).toBe(true);
    aside.hidden = false;
    aside.setAttribute('data-glide', '');
    expect(isCovered(slot)).toBe(true);
    aside.removeAttribute('data-glide');
    (slot.parentElement as HTMLElement).style.visibility = 'hidden';
    expect(isCovered(slot)).toBe(true);
    (slot.parentElement as HTMLElement).style.visibility = '';
    expect(isCovered(slot, true)).toBe(true);
    box(slot, 700, 100, 0, 600);
    expect(isCovered(slot)).toBe(true);
  });

  it('is told in the same task as the change, and again when it goes', async () => {
    const report = vi.fn();
    const stop = watchOverlays(slot, report);
    expect(report).toHaveBeenLastCalledWith(false);
    const dialog = add(app, '<div role="dialog" aria-modal="true"></div>');
    await Promise.resolve();
    expect(report).toHaveBeenLastCalledWith(true);
    dialog.remove();
    await Promise.resolve();
    expect(report).toHaveBeenLastCalledWith(false);
    window.dispatchEvent(new Event('dragenter'));
    expect(report).toHaveBeenLastCalledWith(true);
    window.dispatchEvent(new Event('drop'));
    expect(report).toHaveBeenLastCalledWith(false);
    stop();
  });
});

describe('a slot inside a modal layer (full screen)', () => {
  let layer: HTMLElement;
  let own: Element;
  beforeEach(() => {
    layer = add(document.body, '<div role="dialog" aria-modal="true" style="z-index: 30"></div>') as HTMLElement;
    own = box(add(layer, '<div></div>'), 0, 92, 1280, 700);
    app.setAttribute('inert', '');
  });

  it('is not covered by its layer, nor by what lies inert under it, however large the app is', () => {
    box(layer, 0, 0, 1280, 800);
    box(app, 0, 0, 1280, 800);
    for (let i = 0; i < 450; i++) box(add(app, '<span></span>'), 10, 100, 20, 20);
    box(add(app, '<div role="dialog" aria-modal="true"></div>'), 0, 0, 1280, 800);
    box(add(app, '<div role="menu"></div>'), 100, 100, 200, 200);
    expect(isCovered(own)).toBe(false);
    // The panel's own place under the layer is covered.
    expect(isCovered(slot)).toBe(true);
  });

  it('is covered by what is stacked above the layer, even from under it', () => {
    box(add(app, '<div role="tooltip" style="z-index: 90"></div>'), 900, 80, 100, 30);
    expect(isCovered(own)).toBe(true);
  });

  it('is covered by a dialog, a menu, a tooltip over it, a toast or anything portalled on top', () => {
    for (const html of ['<div role="dialog" aria-modal="true"></div>', '<div role="menu"></div>', '<div role="tooltip"></div>', '<div class="ds-toast-stack"><div></div></div>', '<div><div></div></div>']) {
      const el = add(document.body, html);
      box(el, 900, 650, 200, 40);
      expect(isCovered(own), html).toBe(true);
      el.remove();
    }
  });

  it('is covered once a later layer makes it inert, or once it closes', () => {
    layer.setAttribute('inert', '');
    expect(isCovered(own)).toBe(true);
    layer.removeAttribute('inert');
    expect(isCovered(own)).toBe(false);
  });

  it('is covered by a drag', () => {
    expect(isCovered(own, true)).toBe(true);
  });
});
