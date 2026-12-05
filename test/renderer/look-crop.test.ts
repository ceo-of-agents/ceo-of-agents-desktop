import { describe, expect, it, vi } from 'vitest';
import { handleOffset, hexToHsl, hslToHex, wheelPoint } from '../../src/renderer/looks/colour-math';
import {
  base64ByteLength, checkPictureBytes, clampCrop, cropRect, dataUrlToBase64, displayRect, exportFits, FRAME_PX, initialCrop, isSmallPicture, MAX_STORED_BYTES, MAX_ZOOM, panBy, PICTURE_SIZE, visibleSide, zoomTo,
} from '../../src/renderer/looks/crop';
import { exportCropPng, type DecodedImage } from '../../src/renderer/looks/look-image';
import { saveLookChange, type LookApi } from '../../src/renderer/looks/save-look';

describe('crop geometry', () => {
  it('starts centred on the short side (cover)', () => {
    const c = initialCrop(800, 400);
    expect(cropRect(800, 400, c)).toEqual({ sx: 200, sy: 0, side: 400 });
    expect(cropRect(300, 600, initialCrop(300, 600))).toEqual({ sx: 0, sy: 150, side: 300 });
  });

  it('zoom shrinks the visible square and keeps it inside the image', () => {
    expect(visibleSide(800, 400, 2)).toBe(200);
    expect(visibleSide(800, 400, 99)).toBe(400 / MAX_ZOOM);
    const r = cropRect(800, 400, { zoom: 4, cx: 0, cy: 0 });
    expect(r).toEqual({ sx: 0, sy: 0, side: 100 });
    expect(clampCrop(800, 400, { zoom: 1, cx: 5000, cy: -5 })).toEqual({ zoom: 1, cx: 600, cy: 200 });
  });

  it('dragging moves the picture with the pointer, and stops at the edges', () => {
    const start = zoomTo(1000, 1000, initialCrop(1000, 1000), 2);
    const moved = panBy(1000, 1000, start, 30, 0);
    // 30 screen px of a 240 px frame showing 500 source px: the centre moves left by 62.5.
    expect(moved.cx).toBeCloseTo(500 - 30 * (500 / FRAME_PX), 6);
    expect(panBy(1000, 1000, start, 100000, 100000)).toMatchObject({ cx: 250, cy: 250 });
    expect(panBy(1000, 1000, initialCrop(1000, 1000), 50, 50)).toMatchObject({ cx: 500, cy: 500 });
  });

  it('the display rect fills the frame with the crop square', () => {
    const d = displayRect(800, 400, { zoom: 2, cx: 400, cy: 200 });
    expect(d.width / 800).toBeCloseTo(FRAME_PX / 200, 6);
    expect(d.left).toBeCloseTo(-(400 - 100) * (FRAME_PX / 200), 6);
    expect(d.top).toBeCloseTo(-(200 - 100) * (FRAME_PX / 200), 6);
  });

  it('a short side under 256 is small', () => {
    expect(isSmallPicture(255, 900)).toBe(true);
    expect(isSmallPicture(256, 256)).toBe(false);
  });
});

describe('source checks', () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
  it('accepts PNG, JPEG and WebP by their first bytes', () => {
    expect(checkPictureBytes(png)).toEqual({ ok: true, mediaType: 'image/png' });
    expect(checkPictureBytes(jpg)).toEqual({ ok: true, mediaType: 'image/jpeg' });
    expect(checkPictureBytes(webp)).toEqual({ ok: true, mediaType: 'image/webp' });
  });
  it('refuses other content and files over 10 MB', () => {
    expect(checkPictureBytes(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toEqual({ ok: false, error: 'unsupported' });
    expect(checkPictureBytes(png, 10 * 1024 * 1024 + 1)).toEqual({ ok: false, error: 'tooLarge' });
    expect(checkPictureBytes(png, 10 * 1024 * 1024)).toMatchObject({ ok: true });
  });
  it('sizes a stored PNG from its base64', () => {
    expect(base64ByteLength('AAAA')).toBe(3);
    expect(base64ByteLength('AAA=')).toBe(2);
    expect(exportFits('AAAA')).toBe(true);
    expect(exportFits('A'.repeat(Math.ceil((MAX_STORED_BYTES * 4) / 3) + 8))).toBe(false);
    expect(dataUrlToBase64('data:image/png;base64,QUJD')).toBe('QUJD');
    expect(dataUrlToBase64('nope')).toBeNull();
  });
});

describe('export', () => {
  it('draws the crop square on a 256 x 256 canvas and returns the PNG base64', () => {
    const drawImage = vi.fn();
    const ctx = { drawImage, imageSmoothingEnabled: false, imageSmoothingQuality: 'low' };
    const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: vi.fn(() => 'data:image/png;base64,QUJD') } as unknown as HTMLCanvasElement;
    const image: DecodedImage = { width: 800, height: 400, source: {} as CanvasImageSource, url: 'data:' };
    const out = exportCropPng(image, { zoom: 2, cx: 400, cy: 200 }, () => canvas);
    expect(out).toBe('QUJD');
    expect(canvas.width).toBe(PICTURE_SIZE);
    expect(canvas.height).toBe(PICTURE_SIZE);
    expect(drawImage).toHaveBeenCalledWith(image.source, 300, 100, 200, 200, 0, 0, 256, 256);
    expect(canvas.toDataURL).toHaveBeenCalledWith('image/png');
  });
  it('throws when there is no canvas or the PNG is over 1 MB', () => {
    const image: DecodedImage = { width: 300, height: 300, source: {} as CanvasImageSource, url: 'data:' };
    expect(() => exportCropPng(image, initialCrop(300, 300), () => ({ width: 0, height: 0, getContext: () => null }) as unknown as HTMLCanvasElement)).toThrow();
    const big = 'A'.repeat(Math.ceil((MAX_STORED_BYTES * 4) / 3) + 8);
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toDataURL: () => `data:image/png;base64,${big}` } as unknown as HTMLCanvasElement;
    expect(() => exportCropPng(image, initialCrop(300, 300), () => canvas)).toThrow();
  });
});

describe('colour maths', () => {
  it('round-trips hex and HSL', () => {
    for (const hex of ['#60A5FA', '#1E293B', '#E879F9', '#000000', '#FFFFFF', '#808080']) expect(hslToHex(hexToHsl(hex))).toBe(hex);
    expect(hslToHex({ h: 0, s: 100, l: 50 })).toBe('#FF0000');
    expect(hslToHex({ h: 365, s: 100, l: 50 })).toBe(hslToHex({ h: 5, s: 100, l: 50 }));
  });
  it('maps wheel points to hue (0 at the top, clockwise) and saturation', () => {
    expect(wheelPoint(0, -50, 100)).toMatchObject({ h: 0, s: 50 });
    expect(wheelPoint(100, 0, 100)).toMatchObject({ h: 90, s: 100 });
    expect(wheelPoint(0, 500, 100)).toMatchObject({ h: 180, s: 100 });
    const o = handleOffset(90, 100);
    expect(o.x).toBeCloseTo(1, 6);
    expect(o.y).toBeCloseTo(0, 6);
  });
});

describe('saveLookChange', () => {
  const api = (over: Partial<LookApi> = {}): LookApi => ({
    saveLook: vi.fn(async () => ({ ok: true as const })),
    resetLook: vi.fn(async () => ({ ok: true as const })),
    savePicture: vi.fn(async () => ({ ok: true as const })),
    removePicture: vi.fn(async () => ({ ok: true })),
    ...over,
  });
  const base = { orgId: 'o', target: { kind: 'ceo' } as const, reset: false, entry: { icon: 'users' }, expected: null };
  it('writes the picture, then the entry', async () => {
    const a = api();
    expect(await saveLookChange(a, { ...base, newPicture: 'QUJD' })).toEqual({ ok: true });
    expect(vi.mocked(a.savePicture).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(a.saveLook).mock.invocationCallOrder[0]);
    expect(a.saveLook).toHaveBeenCalledWith('o', base.target, base.entry, { expected: null, force: undefined });
  });
  it('stops at a failed picture write and leaves the entry alone', async () => {
    const a = api({ savePicture: vi.fn(async () => ({ ok: false as const, error: 'writeFailed' as const })) });
    expect(await saveLookChange(a, { ...base, newPicture: 'QUJD' })).toEqual({ ok: false, reason: 'picture', error: 'writeFailed' });
    expect(a.saveLook).not.toHaveBeenCalled();
  });
  it('resets with resetLook only, reports a conflict, and turns a thrown error into writeFailed', async () => {
    const a = api();
    await saveLookChange(a, { ...base, reset: true });
    expect(a.resetLook).toHaveBeenCalledTimes(1);
    expect(a.saveLook).not.toHaveBeenCalled();
    const c = api({ saveLook: vi.fn(async () => ({ ok: false as const, error: 'conflict' as const, current: { icon: 'code' } })) });
    expect(await saveLookChange(c, base)).toEqual({ ok: false, reason: 'conflict', current: { icon: 'code' } });
    const x = api({ saveLook: vi.fn(async () => { throw new Error('ipc'); }) });
    expect(await saveLookChange(x, base)).toEqual({ ok: false, reason: 'entry', error: 'writeFailed' });
  });
  it('removes the picture file when asked', async () => {
    const a = api();
    await saveLookChange(a, { ...base, removePicture: true });
    expect(a.removePicture).toHaveBeenCalledWith('o', base.target);
  });
});
