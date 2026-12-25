// @vitest-environment jsdom
// The change-look dialog (the design system's ChangeLookModal fed by the app) in a real DOM: nothing is written until Save, tabs, icon search, swatches, hex, wheel, picture, conflict, reset, errors.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialTab, LookModal } from '../../src/renderer/looks/LookModal';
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
let onClose: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;
let onSaved: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>;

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
const tabs = () => all('[role="tab"]');
const selectedTab = () => tabs().find((t) => t.getAttribute('aria-selected') === 'true')!.textContent;
const save = () => byText('Save');
const cells = () => all('.ds-look__cell').map((c) => c.getAttribute('aria-label'));
const goTab = (name: string) => click(tabs().find((t) => t.textContent === name)!);
const icon = (name: string) => q(`.ds-look__cell[aria-label="${name}"]`)!;
const hexField = () => q<HTMLInputElement>('input.ds-look__hex')!;
const frame = () => q('.ds-look__crop');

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
  it('has the title, the previews at the real sizes and the sample line, and writes nothing', async () => {
    await open();
    expect(q('[role="dialog"]')).not.toBeNull();
    expect(q('h2')?.textContent).toBe('Change look: Sam');
    expect(all('.ds-look__preview .ds-avatar').map((e) => e.getAttribute('style') ?? e.className).length).toBe(5);
    expect(q('.ds-look__sample')?.textContent).toContain('This is how your messages look.');
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
  });
  it('Escape, Close and Cancel close without writing', async () => {
    await open();
    await key(q('[role="dialog"]')!, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await click(byText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(2);
    await click(q('[aria-label="Close"]')!);
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();
  });
  it('Cancel after edits still writes nothing', async () => {
    await open();
    await click(icon('users'));
    await click(byText('Cancel'));
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
  });
  it('Save is disabled until something changed', async () => {
    await open();
    expect(save().disabled).toBe(true);
    await click(icon('users'));
    expect(save().disabled).toBe(false);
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
    expect(initialTab(null)).toBe('icon');
  });
  it('is a tablist with Icon, Colour and Picture', async () => {
    await open();
    expect(q('[role="tablist"]')).not.toBeNull();
    expect(tabs().map((t) => t.textContent)).toEqual(['Icon', 'Colour', 'Picture']);
    expect(selectedTab()).toBe('Icon');
    await goTab('Picture');
    expect(selectedTab()).toBe('Picture');
  });
});

describe('icon tab', () => {
  it('shows the suggested row with the role default first and a grid of the whole set', async () => {
    await open(slot({ roleDefault: { icon: 'scale', colour: 'steel' } }));
    const suggested = all('[role="radiogroup"][aria-label="Suggested"] [role="radio"]').map((c) => c.getAttribute('aria-label'));
    expect(suggested[0]).toBe('scale');
    expect(suggested).toHaveLength(16);
    expect(all('[role="radiogroup"][aria-label="All icons"] [role="radio"]').length).toBeGreaterThan(100);
  });
  it('cells have the icon name as name and tooltip', async () => {
    await open();
    const c = q('.ds-look__cell')!;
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
    expect(q('.ds-look__note')?.textContent).toBe('No icon matches "sparkle". Try another word.');
  });
  it('a click or an arrow picks an icon', async () => {
    await open();
    await click(icon('users'));
    expect(icon('users').getAttribute('aria-checked')).toBe('true');
    const grid = q('[role="radiogroup"][aria-label="Suggested"]')!;
    const first = grid.querySelectorAll<HTMLElement>('[role="radio"]')[0];
    await click(first);
    await key(first, 'ArrowRight');
    expect(grid.querySelectorAll('[role="radio"]')[1].getAttribute('aria-checked')).toBe('true');
  });
  it('choosing an icon while the picture is on turns the picture off in the saved entry', async () => {
    await open(slot({ entry: { icon: 'code', colour: 'blue', picture: true }, picture: { exists: true, valid: true, stamp: '1-1' } }));
    await goTab('Icon');
    await click(icon('users'));
    await click(save());
    expect(coa.saveLook).toHaveBeenCalledTimes(1);
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ icon: 'users', colour: 'blue' });
    expect(coa.removePicture).not.toHaveBeenCalled();
  });
});

describe('colour tab', () => {
  const swatches = () => all('[role="radiogroup"][aria-label="Colour"] [role="radio"]');
  const checked = () => swatches().filter((s) => s.getAttribute('aria-checked') === 'true').map((s) => s.getAttribute('aria-label'));
  it('has ten swatches as a radio group with names, the selected one checked', async () => {
    await open(slot({ entry: { colour: 'blue' } }));
    expect(swatches().map((s) => s.getAttribute('aria-label'))).toEqual(['Neutral', 'Steel', 'Silver', 'Blue', 'Navy', 'Pink', 'Fuchsia', 'Plum', 'Lime', 'Moss']);
    expect(checked()).toEqual(['Blue']);
  });
  it('a click or an arrow selects; the swatch name is saved', async () => {
    await open(slot({ entry: { colour: 'blue' } }));
    await act(async () => swatches()[3].focus());
    await key(swatches()[3], 'ArrowLeft');
    expect(checked()).toEqual(['Silver']);
    await click(save());
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ colour: 'silver' });
  });
  it('shows the icon contrast, and a hue hint only near an app colour', async () => {
    await open(slot({ entry: { colour: 'blue' } }));
    const notes = () => all('.ds-look__note').map((n) => n.textContent);
    expect(notes()).toContain('Icon contrast 7.0:1');
    expect(notes().some((n) => n?.startsWith('Close to a colour'))).toBe(false);
    await type(hexField(), '#22C55E');
    expect(notes()).toContain('Close to a colour the app uses for status. It may be confusing.');
  });
  it.each([
    ['#60a5fa', '#60A5FA'],
    ['60A5FA', '#60A5FA'],
    ['#6af', '#66AAFF'],
  ])('hex %s is normalised to %s and saved', async (typed, stored) => {
    await open(slot({ entry: { colour: 'steel' } }));
    await type(hexField(), typed);
    expect(save().disabled).toBe(false);
    await click(save());
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ colour: stored });
  });
  it('an invalid hex shows the message, marks the field and disables Save until fixed', async () => {
    await open(slot({ entry: { colour: 'steel' } }));
    await type(hexField(), '#12');
    expect(save().disabled).toBe(true);
    expect(q('.ds-field__error')?.textContent).toBe('Use a colour code like #60A5FA.');
    expect(hexField().getAttribute('aria-invalid')).toBe('true');
    await type(hexField(), '#123456');
    expect(save().disabled).toBe(false);
    expect(q('.ds-field__error')).toBeNull();
  });
  it('the wheel: arrows change the hue, Shift+arrows the saturation, and the code follows', async () => {
    await open(slot({ entry: { colour: '#FF0000' } }));
    const wheel = q('[role="slider"][aria-label="Hue and saturation"]')!;
    expect(wheel.getAttribute('aria-valuetext')).toBe('#FF0000');
    await key(wheel, 'ArrowRight');
    const turned = wheel.getAttribute('aria-valuetext');
    expect(turned).toMatch(/^#[0-9A-F]{6}$/);
    expect(turned).not.toBe('#FF0000');
    expect(hexField().value).toBe(turned);
    await key(wheel, 'ArrowDown', { shiftKey: true });
    expect(hexField().value).not.toBe(turned);
    expect(q('[aria-label="Lightness"]')).not.toBeNull();
    await click(save());
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ colour: hexField().value });
  });
  it('picking a swatch moves the code field', async () => {
    await open(slot({ entry: { colour: 'steel' } }));
    await click(swatches()[3]);
    expect(hexField().value).toBe('#60A5FA');
  });
  it('a named colour shows the colour it is drawn in (the design system tint) in the code field, and typing it again is no change', async () => {
    document.documentElement.style.setProperty('--color-look-blue-bg', '#95BAEA');
    try {
      await open(slot({ entry: { colour: 'blue' } }));
      expect(hexField().value).toBe('#95BAEA');
      await type(hexField(), '#95BAEA');
      expect(save().disabled).toBe(true);
    } finally {
      document.documentElement.style.removeProperty('--color-look-blue-bg');
    }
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
  const choose = async () => {
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
  };
  it('always shows the privacy notice, with a choose button and a drop zone', async () => {
    await open();
    await goTab('Picture');
    expect(q('[role="status"]')?.textContent).toContain('anyone with access to the org\'s repository can see it');
    expect(byText('Choose a picture')).toBeTruthy();
    expect(q('.ds-look__drop')).not.toBeNull();
    expect(byText('Remove picture')).toBeUndefined();
  });
  it('choose -> crop view with a zoom slider; Save writes the picture first, then the entry with expected', async () => {
    const entry = { icon: 'code' };
    await open(slot({ entry }));
    await choose();
    expect(coa.pickPictureSource).toHaveBeenCalledWith('o');
    expect(frame()).not.toBeNull();
    const zoom = q<HTMLInputElement>('input[type="range"][aria-label="Zoom"]')!;
    expect(zoom.min).toBe('1');
    expect(zoom.max).toBe('4');
    expect(all('.ds-look__note').some((n) => n.textContent === 'Small picture: it may look blurry.')).toBe(false);
    await click(save());
    expect(coa.savePicture).toHaveBeenCalledWith('o', dept, 'UE5H');
    expect(coa.saveLook).toHaveBeenCalledWith('o', dept, { icon: 'code', picture: true }, { expected: entry, force: false });
    expect(coa.savePicture.mock.invocationCallOrder[0]).toBeLessThan(coa.saveLook.mock.invocationCallOrder[0]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('the exported crop follows the frame: a key zoom reaches the PNG export', async () => {
    const { exportCropPng } = await import('../../src/renderer/looks/look-image');
    await open();
    await choose();
    await key(frame()!, '+');
    const zoom = q<HTMLInputElement>('input[type="range"][aria-label="Zoom"]')!;
    expect(Number(zoom.value)).toBeGreaterThan(1);
    await click(save());
    const crop = vi.mocked(exportCropPng).mock.calls.at(-1)![1];
    expect(crop.zoom).toBeGreaterThan(1);
    expect(crop.x).toBeCloseTo(0.5, 5);
  });
  it('keyboard in the crop frame writes nothing', async () => {
    await open();
    await choose();
    await key(frame()!, 'ArrowRight');
    await key(frame()!, '-');
    expect(writes().every((f) => f.mock.calls.length === 0)).toBe(true);
  });
  it('shows the small-picture note for a short side under 256', async () => {
    const { decodeImage } = await import('../../src/renderer/looks/look-image');
    vi.mocked(decodeImage).mockResolvedValueOnce({ width: 200, height: 300, source: {} as CanvasImageSource, url: 'data:' });
    await open();
    await choose();
    expect(all('.ds-look__note').some((n) => n.textContent === 'Small picture: it may look blurry.')).toBe(true);
  });
  it.each([
    ['notAFile', 'This is not a picture file.'],
    ['tooLarge', 'This picture is over 10 MB. Choose a smaller one.'],
    ['unsupported', 'Use a PNG, JPEG or WebP picture.'],
  ])('shows %s in place', async (error, text) => {
    coa.pickPictureSource.mockResolvedValueOnce({ ok: false, error });
    await open();
    await choose();
    expect(q('.ds-look__error')?.textContent?.trim()).toBe(text);
  });
  it('a picture that cannot be decoded shows the decode error', async () => {
    const { decodeImage } = await import('../../src/renderer/looks/look-image');
    vi.mocked(decodeImage).mockRejectedValueOnce(new Error('decode'));
    await open();
    await choose();
    expect(q('.ds-look__error')?.textContent?.trim()).toBe('This picture could not be opened.');
  });
  it('a dropped file is checked in the renderer: wrong type and too large are refused, a PNG opens the crop', async () => {
    await open();
    await goTab('Picture');
    const drop = async (file: File) => {
      const ev = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
      ev.dataTransfer = { files: [file], items: [] };
      await act(async () => { q('.ds-look__drop')!.dispatchEvent(ev); await new Promise((r) => setTimeout(r, 10)); });
    };
    const mk = (bytes: number[], name: string) => {
      const f = new File([new Uint8Array(bytes)], name);
      Object.defineProperty(f, 'arrayBuffer', { value: async () => new Uint8Array(bytes).buffer });
      return f;
    };
    await drop(mk([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'x.txt'));
    expect(q('.ds-look__error')?.textContent?.trim()).toBe('Use a PNG, JPEG or WebP picture.');
    const big = mk([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'big.png');
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await drop(big);
    expect(q('.ds-look__error')?.textContent?.trim()).toBe('This picture is over 10 MB. Choose a smaller one.');
    await drop(mk([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0], 'ok.png'));
    expect(frame()).not.toBeNull();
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
  it('Use this picture turns a stored but unused picture back on', async () => {
    await open(slot({ entry: { icon: 'code' }, picture: { exists: true, valid: true, stamp: '1-1' } }));
    await goTab('Picture');
    await click(byText('Use this picture'));
    await click(save());
    expect(coa.saveLook.mock.calls[0][2]).toEqual({ icon: 'code', picture: true });
  });
  it('the circle mask is on for the chief of staff, off for a department', async () => {
    await open(slot(), { kind: 'cos' }, 'Ada');
    await choose();
    expect(frame()?.className).toContain('is-circle');
    await act(async () => root.unmount());
    root = createRoot(host);
    await open();
    await choose();
    expect(frame()?.className).not.toContain('is-circle');
  });
});

describe('saving', () => {
  it('sends the entry with expected = the stored entry, then reports and closes', async () => {
    const entry = { icon: 'code', colour: 'blue' };
    await open(slot({ entry }));
    await click(icon('users'));
    await click(save());
    expect(coa.saveLook).toHaveBeenCalledWith('o', dept, { icon: 'users', colour: 'blue' }, { expected: entry, force: false });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('on a conflict shows the question; Keep mine saves again with force', async () => {
    coa.saveLook.mockResolvedValueOnce({ ok: false, error: 'conflict', current: { icon: 'wrench' } });
    await open();
    await click(icon('users'));
    await click(save());
    expect(q('[role="alert"]')?.textContent).toContain('This look was changed elsewhere');
    expect(q('[role="alert"]')?.textContent).toContain('Keep yours or use the new one?');
    expect(onClose).not.toHaveBeenCalled();
    await click(byText('Keep mine'));
    expect(coa.saveLook).toHaveBeenCalledTimes(2);
    expect(coa.saveLook.mock.calls[1][3]).toEqual({ expected: null, force: true });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
  it('on a conflict, Use the new one reloads the draft from the current entry and writes nothing more', async () => {
    coa.saveLook.mockResolvedValueOnce({ ok: false, error: 'conflict', current: { icon: 'wrench', colour: 'plum' } });
    await open();
    await click(icon('users'));
    await click(save());
    await click(byText('Use the new one'));
    expect(byText('Keep mine')).toBeUndefined();
    expect(coa.saveLook).toHaveBeenCalledTimes(1);
    expect(icon('wrench').getAttribute('aria-checked')).toBe('true');
    expect(save().disabled).toBe(true);
    await click(all('[role="radiogroup"][aria-label="Suggested"] [aria-label="users"]')[0]);
    await click(save());
    expect(coa.saveLook.mock.calls[1][3]).toEqual({ expected: { icon: 'wrench', colour: 'plum' }, force: false });
  });
  it('Reset sets the default, shows the picture line, and Save calls resetLook (no saveLook)', async () => {
    const entry = { icon: 'code', picture: true };
    await open(slot({ entry, picture: { exists: true, valid: true, stamp: '1-1' }, roleDefault: { icon: 'scale', colour: 'steel' } }));
    expect(all('.ds-look__note').some((n) => n.textContent === 'The picture is deleted too.')).toBe(true);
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
    expect(all('.ds-look__note').some((n) => n.textContent === 'The picture is deleted too.')).toBe(false);
  });
  it('a failed picture write keeps the dialog open and the draft, with the message in place', async () => {
    coa.savePicture.mockResolvedValueOnce({ ok: false, error: 'writeFailed' });
    await open();
    await goTab('Picture');
    await click(byText('Choose a picture'));
    await settle();
    await click(save());
    expect(all('[role="alert"]').map((a) => a.textContent).join(' ')).toContain('Could not save in the org folder. Check that it is not read-only and try again.');
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(coa.saveLook).not.toHaveBeenCalled();
    expect(frame()).not.toBeNull();
    expect(save().disabled).toBe(false);
  });
  it('a failed entry write keeps the dialog open too', async () => {
    coa.saveLook.mockResolvedValueOnce({ ok: false, error: 'fileProblem' });
    await open();
    await click(icon('users'));
    await click(save());
    expect(all('[role="alert"]').map((a) => a.textContent).join(' ')).toContain('Ask the chief of staff to fix');
    expect(onClose).not.toHaveBeenCalled();
  });
});
