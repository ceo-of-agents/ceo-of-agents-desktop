import { describe, expect, it, vi } from 'vitest';
import { initialCrop } from '@ceo-of-agents/design-system';
import { base64ByteLength, checkPictureBytes, dataUrlToBase64, exportFits, isSmallPicture, MAX_STORED_BYTES, PICTURE_SIZE } from '../../src/renderer/looks/crop';
import { exportCropPng, type DecodedImage } from '../../src/renderer/looks/look-image';
import { saveLookChange, type LookApi } from '../../src/renderer/looks/save-look';

describe('picture limits', () => {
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
    const out = exportCropPng(image, { zoom: 2, x: 0.5, y: 0.5 }, () => canvas);
    expect(out).toBe('QUJD');
    expect(canvas.width).toBe(PICTURE_SIZE);
    expect(canvas.height).toBe(PICTURE_SIZE);
    expect(drawImage).toHaveBeenCalledWith(image.source, 300, 100, 200, 200, 0, 0, 256, 256);
    expect(canvas.toDataURL).toHaveBeenCalledWith('image/png');
  });
  it('throws when there is no canvas or the PNG is over 1 MB', () => {
    const image: DecodedImage = { width: 300, height: 300, source: {} as CanvasImageSource, url: 'data:' };
    expect(() => exportCropPng(image, initialCrop(), () => ({ width: 0, height: 0, getContext: () => null }) as unknown as HTMLCanvasElement)).toThrow();
    const big = 'A'.repeat(Math.ceil((MAX_STORED_BYTES * 4) / 3) + 8);
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toDataURL: () => `data:image/png;base64,${big}` } as unknown as HTMLCanvasElement;
    expect(() => exportCropPng(image, initialCrop(), () => canvas)).toThrow();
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
