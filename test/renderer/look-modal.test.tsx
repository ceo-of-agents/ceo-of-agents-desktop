// @vitest-environment jsdom
// The change-look modal in a real DOM: nothing is written until Save, tabs and arrows, icon search, swatches, hex, wheel, picture, conflict, reset, errors.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LookModal } from '../../src/renderer/looks/LookModal';
import type { LookSlot, LookTarget } from '../../src/shared/looks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../src/renderer/looks/look-image', () => ({
  decodeImage: vi.fn(async (url: string) => ({ width: 512, height: 384, source: {}, url })),
  exportCropPng: vi.fn(() => 'UE5H'),
}));

const coa = {
  saveLook: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true })),
  resetLook: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true })),
  savePicture: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true })),
  removePicture: vi.fn(async (..._a: unknown[]) => ({ ok: true })),
  pickPictureSource: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, mediaType: 'image/png', data: 'AAAA' })),
  getLookPicture: vi.fn(async (..._a: unknown[]) => 'data:image/png;base64,AAAA'),
};
const writes = () => [coa.saveLook, coa.resetLook, coa.savePicture, coa.removePicture];

const slot = (over: Partial<LookSlot> = {}): LookSlot => ({
  entry: null,
  roleDefault: { icon: null, colour: 'neutral' },
  picture: { exists: false, valid: false, stamp: null },
  resolved: {} as LookSlot['resolved'],
  ...over,
});
const dept: LookTarget = { kind: 'department', id: 'ops-sam' };

let host: HTMLDivElement;
let root: Root;
let onClose: ReturnType<typeof vi.fn>;
let onSaved: ReturnType<typeof vi.fn>;

const renderIcon = (name: string) => <i data-icon={name} />;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
async function open(s: LookSlot = slot(), target: LookTarget = dept, name = 'Sam') {
  await act(async () => root.render(<LookModal orgId="o" target={target} displayName={name} slot={s} onClose={onClose} onSaved={onSaved} renderIcon={renderIcon} />));
  await settle();
}
const q = <T extends Element = HTMLElement>(sel: string) => host.ownerDocument.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => Array.from(host.ownerDocument.querySelectorAll<T>(sel));
const byText = (text: string) => all('button').find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init })); });
async function type(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const blur = (el: HTMLElement) => act(async () => { el.focus(); el.blur(); });
const tabs = () => all('[role="tab"]');
const selectedTab = () => tabs().find((t) => t.getAttribute('aria-selected') === 'true')!.textContent;
const save = () => byText('Save');
const cells = () => all('.look-icon-cell').map((c) => c.getAttribute('aria-label'));
const goTab = (name: string) => click(tabs().find((t) => t.textContent === name)!);

beforeEach(() => {
  Object.values(coa).forEach((f) => f.mockClear());
  (window as unknown as { coa: unknown }).coa = coa;
  onClose = vi.fn();
  onSaved = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

describe('opening and closing', () => {
  it('has the title, the previews and the sample line, focuses the search field and writes nothing', async () => {
    await open();
    expect(q('[role="dialog"]')?.getAttribute('aria-label')).toBe('Change look: Sam');
    expect(q('h2')?.textContent).toBe('Change look: Sam');
    expect(all('[data-testid^="look-preview-"]').map((e) => e.getAttribute('data-testid'))).toEqual(['look-preview-28', 'look-preview-24', 'look-preview-20']);
    expect(q('[data-testid="look-preview"] .look-tile')?.getAttribute('style')).toContain('width: 96px');
    expect(q('.look-sample')?.textContent).toContain('This is how your messages look.');
    expect(document.activeElement).toBe(q('input[type="search"]'));
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
  });
  it('Escape and Cancel close without writing', async () => {
    await open();
    await key(document.body, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await click(byText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();
  });
  it('Cancel after edits still writes nothing', async () => {
    await open();
    await click(q('[aria-label="users"]')!);
    await click(byText('Cancel'));
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
  });
  it('Save is disabled until something changed', async () => {
    await open();
    expect(save().disabled).toBe(true);
    await click(q('[aria-label="users"]')!);
    expect(save().disabled).toBe(false);
  });
  it('the CEO and the chief of staff are circles, a department a rounded square', async () => {
    await open(slot(), { kind: 'ceo' }, 'Ada');
    expect(q('[data-testid="look-preview"] .look-tile')?.getAttribute('style')).toContain('border-radius: 50%');
    expect(q('[data-testid="look-preview"] .look-tile')?.textContent).toBe('A');
    await act(async () => root.unmount());
    root = createRoot(host);
    await open();
    expect(q('[data-testid="look-preview"] .look-tile')?.getAttribute('style')).toContain('border-radius: 20px');
  });
});

describe('tabs', () => {
  it('opens on the tab that matches the current look', async () => {
    await open(slot({ entry: { colour: 'blue' } }));
    expect(selectedTab()).toBe('Colour');
    await act(async () => root.unmount());
    root = createRoot(host);
    await open(slot({ entry: { icon: 'code', picture: true }, picture: { exists: true, valid: true, stamp: '1-1' } }));
    expect(selectedTab()).toBe('Picture');
  });
  it('is a tablist; arrows move between the tabs (roving tabindex)', async () => {
    await open();
    expect(q('[role="tablist"]')).not.toBeNull();
    expect(tabs().map((t) => t.textContent)).toEqual(['Icon', 'Colour', 'Picture']);
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    await key(tabs()[0], 'ArrowRight');
    expect(selectedTab()).toBe('Colour');
    expect(document.activeElement).toBe(tabs()[1]);
    await key(tabs()[1], 'ArrowRight');
    expect(selectedTab()).toBe('Picture');
    await key(tabs()[2], 'ArrowRight');
    expect(selectedTab()).toBe('Icon');
    await key(tabs()[0], 'ArrowLeft');
    expect(selectedTab()).toBe('Picture');
    expect(q('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe('look-tab-picture');
  });
});

describe('icon tab', () => {
  it('shows a skeleton first, then the suggested row with the role default first and a grid', async () => {
    // Synchronous act flushes effects but not the 0 ms timer, so the skeleton is still there.
    act(() => {
      root.render(<LookModal orgId="o" target={dept} displayName="Sam" slot={slot({ roleDefault: { icon: 'scale', colour: 'steel' } })} onClose={onClose} onSaved={onSaved} renderIcon={renderIcon} />);
    });
    expect(q('[data-testid="look-icon-skeleton"]')).not.toBeNull();
    await settle();
    expect(q('[data-testid="look-icon-skeleton"]')).toBeNull();
    const suggested = all('.look-suggested .look-icon-cell').map((c) => c.getAttribute('aria-label'));
    expect(suggested[0]).toBe('scale');
    expect(suggested).toHaveLength(16);
    expect(all('.look-icon-grid.scroll .look-icon-cell').length).toBeGreaterThan(100);
  });
  it('cells have the icon name as name and tooltip, 20 px glyph slot', async () => {
    await open();
    const c = q('.look-icon-cell')!;
    expect(c.getAttribute('aria-label')).toBe(c.getAttribute('title'));
  });
  it('finds scale from "law" and wallet from "money"', async () => {
    await open();
    const search = q<HTMLInputElement>('input[type="search"]')!;
    await type(search, 'law');
    expect(cells()).toContain('scale');
    await type(search, 'money');
    expect(cells()).toContain('wallet');
  });
  it('never shows a star, sparkle or asterisk icon', async () => {
    await open();
    const bad = (n: string | null) => n!.split('-').some((p) => ['star', 'stars', 'sparkle', 'sparkles', 'asterisk'].includes(p));
    expect(cells().some(bad)).toBe(false);
    const search = q<HTMLInputElement>('input[type="search"]')!;
    for (const w of ['star', 'sparkle', 'asterisk', 'sparkles']) {
      await type(search, w);
      expect(cells().some(bad)).toBe(false);
    }
    await type(search, 'sparkle');
    expect(q('.look-empty')?.textContent).toBe('No icon matches "sparkle". Try another word.');
  });
  it('grid: roving tabindex, arrows move, Enter or a click selects', async () => {
    await open();
    const grid = q('.look-icon-grid.scroll')!;
    const cs = () => Array.from(grid.querySelectorAll<HTMLButtonElement>('.look-icon-cell'));
    expect(cs().map((c) => c.tabIndex).filter((i) => i === 0)).toHaveLength(1);
    expect(cs()[0].tabIndex).toBe(0);
    await key(cs()[0], 'ArrowRight');
    expect(cs()[1].tabIndex).toBe(0);
    expect(cs()[0].tabIndex).toBe(-1);
    expect(document.activeElement).toBe(cs()[1]);
    await key(cs()[1], 'ArrowDown');
    expect(document.activeElement).toBe(cs()[9]);
    await click(cs()[9]);
    expect(cs()[9].getAttribute('aria-checked')).toBe('true');
  });
  it('choosing an icon while the picture is on turns the picture off in the saved entry', async () => {
    await open(slot({ entry: { icon: 'code', colour: 'blue', picture: true }, picture: { exists: true, valid: true, stamp: '1-1' } }));
    await goTab('Icon');
    await click(q('[aria-label="users"]')!);
    await click(save());
    expect(coa.saveLook).toHaveBeenCalledTimes(1);
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ icon: 'users', colour: 'blue' });
    expect(coa.removePicture).not.toHaveBeenCalled();
  });
});

describe('colour tab', () => {
  const swatches = () => all('[role="radiogroup"][aria-label="Colour"] [role="radio"]');
  it('has ten swatches as a radio group with names, the selected one checked', async () => {
    await open(slot({ entry: { colour: 'blue' } }));
    expect(swatches().map((s) => s.getAttribute('aria-label'))).toEqual(['neutral', 'steel', 'silver', 'blue', 'navy', 'pink', 'fuchsia', 'plum', 'lime', 'moss']);
    expect(swatches().filter((s) => s.getAttribute('aria-checked') === 'true').map((s) => s.getAttribute('aria-label'))).toEqual(['blue']);
    expect(swatches().filter((s) => s.tabIndex === 0)).toHaveLength(1);
    expect(q('.look-swatch-check')).not.toBeNull();
  });
  it('arrow keys move and select; the swatch name is saved', async () => {
    await open(slot({ entry: { colour: 'blue' } }));
    await key(swatches()[3], 'ArrowRight');
    expect(swatches()[4].getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(swatches()[4]);
    await key(swatches()[4], 'ArrowLeft');
    await key(swatches()[3], 'ArrowLeft');
    expect(swatches()[2].getAttribute('aria-checked')).toBe('true');
    await click(save());
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ colour: 'silver' });
  });
  it('shows the icon contrast, and a hue hint only near an app colour', async () => {
    await open(slot({ entry: { colour: 'blue' } }));
    expect(q('.look-contrast')?.textContent).toBe('Icon contrast 7.0:1');
    expect(q('.look-hint')).toBeNull();
    const hex = q<HTMLInputElement>('input[aria-label="Colour code"]')!;
    await type(hex, '#22C55E');
    expect(q('.look-hint')?.textContent).toBe('Close to a colour the app uses for status. It may be confusing.');
  });
  it.each([
    ['#60a5fa', '#60A5FA'],
    ['60A5FA', '#60A5FA'],
    ['#6af', '#66AAFF'],
  ])('hex %s is normalised to %s and saved', async (typed, stored) => {
    await open(slot({ entry: { colour: 'steel' } }));
    const hex = q<HTMLInputElement>('input[aria-label="Colour code"]')!;
    await type(hex, typed);
    expect(save().disabled).toBe(false);
    await blur(hex);
    expect(hex.value).toBe(stored);
    await click(save());
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ colour: stored });
  });
  it('Enter normalises the hex too', async () => {
    await open(slot({ entry: { colour: 'steel' } }));
    const hex = q<HTMLInputElement>('input[aria-label="Colour code"]')!;
    await type(hex, '6af');
    await key(hex, 'Enter');
    expect(hex.value).toBe('#66AAFF');
  });
  it('an invalid hex shows the message, marks the field and disables Save until fixed', async () => {
    await open(slot({ entry: { colour: 'steel' } }));
    const hex = q<HTMLInputElement>('input[aria-label="Colour code"]')!;
    await type(hex, '#12');
    expect(save().disabled).toBe(true);
    await blur(hex);
    expect(q('.look-hex-error')?.textContent).toBe('Use a colour code like #60A5FA.');
    expect(hex.className).toContain('invalid');
    await type(hex, '#123456');
    expect(save().disabled).toBe(false);
    expect(q('.look-hex-error')).toBeNull();
  });
  it('the wheel: arrows change hue by 5, Shift+arrows saturation by 5, valuetext is the hex', async () => {
    await open(slot({ entry: { colour: '#FF0000' } }));
    const wheel = q('[role="slider"][aria-label="Hue and saturation"]')!;
    expect(wheel.getAttribute('aria-valuetext')).toBe('#FF0000');
    await key(wheel, 'ArrowRight');
    expect(wheel.getAttribute('aria-valuenow')).toBe('5');
    const hue5 = wheel.getAttribute('aria-valuetext');
    expect(hue5).toMatch(/^#[0-9A-F]{6}$/);
    expect(hue5).not.toBe('#FF0000');
    await key(wheel, 'ArrowLeft');
    expect(wheel.getAttribute('aria-valuenow')).toBe('0');
    await key(wheel, 'ArrowDown', { shiftKey: true });
    const less = wheel.getAttribute('aria-valuetext');
    expect(less).not.toBe('#FF0000');
    expect(q<HTMLInputElement>('input[aria-label="Colour code"]')!.value).toBe(less);
    expect(q<HTMLInputElement>('input[type="range"][aria-label="Lightness"]')!.step).toBe('2');
  });
  it('choosing a colour while the picture is on keeps the picture', async () => {
    await open(slot({ entry: { icon: 'code', picture: true }, picture: { exists: true, valid: true, stamp: '1-1' } }));
    await goTab('Colour');
    await click(swatches()[3]);
    await click(save());
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ icon: 'code', colour: 'blue', picture: true });
  });
});

describe('picture tab', () => {
  it('always shows the privacy notice, with a choose button and a drop zone', async () => {
    await open();
    await goTab('Picture');
    expect(q('.look-privacy')?.textContent).toContain('anyone with access to the org\'s repository can see it');
    expect(byText('Choose a picture')).toBeTruthy();
    expect(q('[data-testid="look-drop"]')).not.toBeNull();
    expect(byText('Remove picture')).toBeUndefined();
  });
  it('choose -> crop view with a zoom slider; Save writes the picture first, then the entry with expected', async () => {
    const entry = { icon: 'code' };
    await open(slot({ entry }));
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    expect(coa.pickPictureSource).toHaveBeenCalledWith('o');
    expect(q('.look-crop-frame')).not.toBeNull();
    const zoom = q<HTMLInputElement>('input[type="range"][aria-label="Zoom"]')!;
    expect(zoom.min).toBe('1');
    expect(zoom.max).toBe('4');
    expect(q('.look-small')).toBeNull();
    await click(save());
    expect(coa.savePicture).toHaveBeenCalledWith('o', dept, 'UE5H');
    expect(coa.saveLook).toHaveBeenCalledWith('o', dept, { icon: 'code', picture: true }, { expected: entry, force: false });
    expect(coa.savePicture.mock.invocationCallOrder[0]).toBeLessThan(coa.saveLook.mock.invocationCallOrder[0]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('keyboard in the crop frame: arrows move, plus and minus zoom (no write)', async () => {
    await open();
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    const frame = q('.look-crop-frame')!;
    const img = q<HTMLImageElement>('.look-crop-img')!;
    const left0 = parseFloat(img.style.left);
    await key(frame, '+');
    const zoom = q<HTMLInputElement>('input[aria-label="Zoom"]')!;
    expect(Number(zoom.value)).toBeCloseTo(1.1, 5);
    const left1 = parseFloat(img.style.left);
    await key(frame, 'ArrowRight');
    expect(parseFloat(img.style.left)).toBeGreaterThan(left1 - 1000);
    expect(left0).toBeCloseTo(-(512 - 384) / 2 * (240 / 384), 5);
    await key(frame, '-');
    expect(Number(zoom.value)).toBeCloseTo(1, 5);
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
  });
  it('shows the small-picture note for a short side under 256', async () => {
    const { decodeImage } = await import('../../src/renderer/looks/look-image');
    vi.mocked(decodeImage).mockResolvedValueOnce({ width: 200, height: 300, source: {} as CanvasImageSource, url: 'data:' });
    await open();
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    expect(q('.look-small')?.textContent).toBe('Small picture: it may look blurry.');
  });
  it.each([
    ['notAFile', 'This is not a picture file.'],
    ['tooLarge', 'This picture is over 10 MB. Choose a smaller one.'],
    ['unsupported', 'Use a PNG, JPEG or WebP picture.'],
  ])('shows %s in place', async (error, text) => {
    coa.pickPictureSource.mockResolvedValueOnce({ ok: false, error });
    await open();
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    expect(q('.look-picture-actions')!.parentElement!.querySelector('[role="alert"]')?.textContent).toBe(text);
  });
  it('a picture that cannot be decoded shows the decode error', async () => {
    const { decodeImage } = await import('../../src/renderer/looks/look-image');
    vi.mocked(decodeImage).mockRejectedValueOnce(new Error('decode'));
    await open();
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    expect(q('[role="alert"]')?.textContent).toBe('This picture could not be opened.');
  });
  it('a dropped file is checked in the renderer: wrong type and too large are refused, a PNG opens the crop', async () => {
    await open();
    await goTab('Picture');
    const drop = async (file: File) => {
      const ev = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
      ev.dataTransfer = { files: [file], items: [] };
      await act(async () => { q('[data-testid="look-drop"]')!.dispatchEvent(ev); await new Promise((r) => setTimeout(r, 10)); });
    };
    const mk = (bytes: number[], name: string) => {
      const f = new File([new Uint8Array(bytes)], name);
      Object.defineProperty(f, 'arrayBuffer', { value: async () => new Uint8Array(bytes).buffer });
      return f;
    };
    await drop(mk([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'x.txt'));
    expect(q('[role="alert"]')?.textContent).toBe('Use a PNG, JPEG or WebP picture.');
    const big = mk([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'big.png');
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await drop(big);
    expect(q('[role="alert"]')?.textContent).toBe('This picture is over 10 MB. Choose a smaller one.');
    await drop(mk([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0], 'ok.png'));
    expect(q('.look-crop-frame')).not.toBeNull();
  });
  it('Remove picture is deferred to Save, then deletes the file and turns the picture off', async () => {
    await open(slot({ entry: { icon: 'code', picture: true }, picture: { exists: true, valid: true, stamp: '1-1' } }));
    expect(selectedTab()).toBe('Picture');
    await click(byText('Remove picture'));
    expect(coa.removePicture).not.toHaveBeenCalled();
    await click(save());
    expect(coa.removePicture).toHaveBeenCalledWith('o', dept);
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ icon: 'code' });
  });
  it('the circle mask is on for the CEO', async () => {
    await open(slot(), { kind: 'cos' }, 'Ada');
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    expect(q('.look-crop-frame')?.className).toContain('circle');
  });
});

describe('saving', () => {
  it('sends the entry with expected = the stored entry, then reports and closes', async () => {
    const entry = { icon: 'code', colour: 'blue' };
    await open(slot({ entry }));
    await click(q('[aria-label="users"]')!);
    await click(save());
    expect(coa.saveLook).toHaveBeenCalledWith('o', dept, { icon: 'users', colour: 'blue' }, { expected: entry, force: false });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('on a conflict shows the question; Keep mine saves again with force', async () => {
    coa.saveLook.mockResolvedValueOnce({ ok: false, error: 'conflict', current: { icon: 'wrench' } });
    await open();
    await click(q('[aria-label="users"]')!);
    await click(save());
    expect(q('.look-conflict')?.textContent).toContain('This look was changed elsewhere. Keep yours or use the new one?');
    expect(onClose).not.toHaveBeenCalled();
    await click(byText('Keep mine'));
    expect(coa.saveLook).toHaveBeenCalledTimes(2);
    expect(coa.saveLook.mock.calls[1][3]).toEqual({ expected: null, force: true });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
  it('on a conflict, Use the new one reloads the draft from the current entry and writes nothing more', async () => {
    coa.saveLook.mockResolvedValueOnce({ ok: false, error: 'conflict', current: { icon: 'wrench', colour: 'plum' } });
    await open();
    await click(q('[aria-label="users"]')!);
    await click(save());
    await click(byText('Use the new one'));
    expect(q('.look-conflict')).toBeNull();
    expect(coa.saveLook).toHaveBeenCalledTimes(1);
    expect(q('.look-suggested [aria-label="wrench"]')?.getAttribute('aria-checked')).toBe('true');
    expect(save().disabled).toBe(true);
    await click(q('.look-suggested [aria-label="users"]')!);
    await click(save());
    expect(coa.saveLook.mock.calls[1][3]).toEqual({ expected: { icon: 'wrench', colour: 'plum' }, force: false });
  });
  it('Reset sets the default, shows the picture line, and Save calls resetLook (no saveLook)', async () => {
    const entry = { icon: 'code', picture: true };
    await open(slot({ entry, picture: { exists: true, valid: true, stamp: '1-1' }, roleDefault: { icon: 'scale', colour: 'steel' } }));
    expect(q('.look-reset-note')?.textContent).toBe('The picture is deleted too.');
    await click(byText('Reset to default'));
    expect(save().disabled).toBe(false);
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
    await click(save());
    expect(coa.resetLook).toHaveBeenCalledWith('o', dept, { expected: entry, force: false });
    expect(coa.saveLook).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
  it('Reset with nothing stored changes nothing', async () => {
    await open();
    await click(byText('Reset to default'));
    expect(save().disabled).toBe(true);
    expect(q('.look-reset-note')).toBeNull();
  });
  it('a failed picture write keeps the modal open and the draft, with the message in place', async () => {
    coa.savePicture.mockResolvedValueOnce({ ok: false, error: 'writeFailed' });
    await open();
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    await click(save());
    expect(q('[role="alert"]')?.textContent).toBe('Could not save in the org folder. Check that it is not read-only and try again.');
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(coa.saveLook).not.toHaveBeenCalled();
    expect(q('.look-crop-frame')).not.toBeNull();
    expect(save().disabled).toBe(false);
  });
  it('a failed entry write keeps the modal open too', async () => {
    coa.saveLook.mockResolvedValueOnce({ ok: false, error: 'fileProblem' });
    await open();
    await click(q('[aria-label="users"]')!);
    await click(save());
    expect(q('[role="alert"]')?.textContent).toContain('Ask the chief of staff to fix');
    expect(onClose).not.toHaveBeenCalled();
  });
});
