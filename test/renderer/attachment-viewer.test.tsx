// @vitest-environment jsdom
// Attachments: an image, in the composer or in a sent message, opens in the shared lightbox (gallery keys and buttons, Escape, the close
// button or a click on the backdrop close it, focus is trapped and goes back to the preview); any other file opens in the system's default app.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageFiles } from '../../src/renderer/ComposerFiles';
import { ComposerThumbs, MessageImages } from '../../src/renderer/ComposerImages';
import { t } from '../../src/shared/strings';
import type { CoaApi } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const URL1 = 'data:image/png;base64,AAAA';
let host: HTMLDivElement;
let root: Root;
let openFile: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  openFile = vi.fn(() => Promise.resolve(true));
  (window as unknown as { coa: Partial<CoaApi> }).coa = { getImage: () => Promise.resolve(URL1), openFile };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const render = async (node: React.ReactElement) => {
  await act(async () => root.render(node));
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
};
const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const thumb = (i = 0) => host.querySelectorAll<HTMLButtonElement>('button.msg-image-btn')[i];
const ref = (id: string) => ({ id, mediaType: 'image/png' });
const mount = (n = 1) => render(<MessageImages orgId="o1" images={Array.from({ length: n }, (_, i) => ref(`img${i}x`))} />);
const closeBtn = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${t('images.lightbox.close')}"]`)!;
const nav = (which: 'previous' | 'next') => document.querySelector<HTMLButtonElement>(`button[aria-label="${t(`images.lightbox.${which}`)}"]`);
const counter = () => document.querySelector('.lightbox-count')?.textContent;
const key = (k: string) => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(300)));

describe('lightbox from a sent message', () => {
  it('a preview is a labelled button; a click opens an accessible dialog and moves focus into it', async () => {
    await mount();
    expect(thumb().getAttribute('aria-label')).toBe(t('images.open', { name: t('images.attached', { n: 1 }) }));
    expect(dialog()).toBeNull();
    thumb().focus();
    click(thumb());
    const d = dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.getAttribute('aria-label')).toBe(t('images.attached', { n: 1 }));
    expect(d.contains(document.activeElement)).toBe(true);
    expect(d.querySelector('img')?.getAttribute('src')).toBe(URL1);
    expect(host.contains(d)).toBe(false); // portal to the body
  });

  it('a single image has no arrows and no counter', async () => {
    await mount(1);
    click(thumb());
    expect(nav('previous')).toBeNull();
    expect(nav('next')).toBeNull();
    expect(counter()).toBeUndefined();
  });

  it('several images: arrow buttons and Left/Right keys move through them, the counter follows, the ends stop', async () => {
    await mount(3);
    click(thumb(1));
    expect(counter()).toBe(t('images.lightbox.counter', { n: 2, total: 3 }));
    expect(dialog()!.getAttribute('aria-label')).toBe(t('images.attached', { n: 2 }));
    click(nav('next')!);
    expect(counter()).toBe('3 of 3');
    expect(nav('next')!.getAttribute('aria-disabled')).toBe('true');
    click(nav('next')!);
    key('ArrowRight');
    expect(counter()).toBe('3 of 3');
    click(nav('previous')!);
    expect(counter()).toBe('2 of 3');
    key('ArrowLeft');
    expect(counter()).toBe('1 of 3');
    expect(nav('previous')!.getAttribute('aria-disabled')).toBe('true');
    key('ArrowLeft');
    expect(counter()).toBe('1 of 3');
    expect(dialog()).not.toBeNull();
  });

  it('Escape closes it and focus returns to the preview that opened it', async () => {
    await mount(2);
    thumb(1).focus();
    click(thumb(1));
    key('Escape');
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(thumb(1));
  });

  it('a click on the backdrop closes it, a click on the image does not, the close button does', async () => {
    await mount();
    click(thumb());
    click(dialog()!.querySelector('img')!);
    await settle();
    expect(dialog()).not.toBeNull();
    click(document.querySelector('.lightbox')!);
    await settle();
    expect(dialog()).toBeNull();
    click(thumb());
    click(closeBtn());
    await settle();
    expect(dialog()).toBeNull();
  });

  it('Tab stays inside the dialog', async () => {
    await mount(2);
    click(thumb());
    closeBtn().focus();
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, shiftKey: true })));
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    const last = nav('next')!;
    last.focus();
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
    expect(dialog()!.contains(document.activeElement)).toBe(true);
  });
});

describe('lightbox from the composer', () => {
  const imgs = [1, 2, 3].map((n) => ({ key: `k${n}`, attachment: { mediaType: 'image/png' as const, data: `AAA${n}` } }));
  const mountComposer = (onRemove = vi.fn()) => render(<ComposerThumbs images={imgs} onRemove={onRemove} />);
  const open = (i = 0) => host.querySelectorAll<HTMLButtonElement>('button.thumb-open')[i];

  it('a click on a preview opens the gallery at that image; arrows, keys and the counter work; focus returns on close', async () => {
    await mountComposer();
    open(1).focus();
    click(open(1));
    expect(counter()).toBe('2 of 3');
    expect(dialog()!.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAA2');
    click(nav('next')!);
    expect(counter()).toBe('3 of 3');
    key('ArrowLeft');
    key('ArrowLeft');
    expect(counter()).toBe('1 of 3');
    click(closeBtn());
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(open(1));
  });

  it('the remove button is a sibling of the preview button and only removes: no lightbox', async () => {
    const onRemove = vi.fn();
    await mountComposer(onRemove);
    const x = host.querySelectorAll<HTMLButtonElement>('button.thumb-x')[1];
    expect(x.closest('button.thumb-open')).toBeNull();
    expect(x.parentElement).toBe(open(1).parentElement);
    click(x);
    expect(onRemove).toHaveBeenCalledWith('k2');
    expect(dialog()).toBeNull();
  });

  it('a single draft image opens without arrows or counter', async () => {
    await render(<ComposerThumbs images={[imgs[0]]} onRemove={() => undefined} />);
    click(open());
    expect(dialog()).not.toBeNull();
    expect(nav('next')).toBeNull();
    expect(counter()).toBeUndefined();
  });
});

describe('opening a sent file', () => {
  it('a click asks the main process to open the stored copy by id and name', async () => {
    await render(<MessageFiles orgId="o1" files={[{ id: 'a'.repeat(64), name: 'notes.docx', size: 10, kind: 'other' }]} />);
    const b = host.querySelector<HTMLButtonElement>('button.file-chip-open')!;
    expect(b.getAttribute('aria-label')).toBe(t('files.open', { name: 'notes.docx' }));
    click(b);
    expect(openFile).toHaveBeenCalledWith('o1', { id: 'a'.repeat(64), name: 'notes.docx' });
  });
});
