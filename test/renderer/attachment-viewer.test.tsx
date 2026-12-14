// @vitest-environment jsdom
// Sent attachments: an image opens in a full-screen viewer (Escape, the close button or a click outside the image close it,
// focus is trapped and goes back to the thumbnail); any other file opens in the system's default app.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageFiles } from '../../src/renderer/ComposerFiles';
import { MessageImages } from '../../src/renderer/ComposerImages';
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
const thumb = () => host.querySelector<HTMLButtonElement>('button.msg-image-btn')!;
const mount = () => render(<MessageImages orgId="o1" images={[{ id: 'img1x', mediaType: 'image/png' }]} />);

describe('image viewer', () => {
  it('a thumbnail is a labelled button; a click opens an accessible dialog and moves focus into it', async () => {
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
  });

  it('Escape closes it and focus returns to the thumbnail', async () => {
    await mount();
    thumb().focus();
    click(thumb());
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(thumb());
  });

  it('a click on the backdrop closes it, a click on the image does not, the close button does', async () => {
    await mount();
    click(thumb());
    click(dialog()!.querySelector('img')!);
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect(dialog()).not.toBeNull();
    click(document.querySelector('.image-viewer')!);
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect(dialog()).toBeNull();
    click(thumb());
    click(document.querySelector(`button[aria-label="${t('images.viewer.close')}"]`)!);
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect(dialog()).toBeNull();
  });

  it('Tab stays inside the dialog', async () => {
    await mount();
    click(thumb());
    const closeBtn = document.querySelector<HTMLButtonElement>(`button[aria-label="${t('images.viewer.close')}"]`)!;
    closeBtn.focus();
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
    expect(dialog()!.contains(document.activeElement)).toBe(true);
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
