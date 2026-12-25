import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectPicture, MAX_BITMAP_BYTES, MAX_SVG_BYTES } from '../../src/main/pictures/inspect';

let root: string;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-inspect-'));
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function inspect(name: string, data: Buffer | string, size?: number) {
  const file = path.join(root, 'f');
  fs.writeFileSync(file, data);
  if (size !== undefined) fs.truncateSync(file, size);
  const fd = fs.openSync(file, 'r');
  try {
    return inspectPicture({ fd, size: fs.fstatSync(fd).size }, name);
  } finally {
    fs.closeSync(fd);
  }
}

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const chunk = (type: string, data: Buffer) => Buffer.concat([u32(data.length), Buffer.from(type), data, u32(0)]);
const png = (w: number, h: number, ...extra: Buffer[]) =>
  Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.concat([u32(w), u32(h), Buffer.from([8, 6, 0, 0, 0])])), ...extra, chunk('IDAT', Buffer.alloc(4))]);

const segment = (marker: number, data: Buffer) => Buffer.concat([Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
const exif = (orientation: number) => Buffer.from(['Exif\0\0', 'MM\0*', '\0\0\0\x08', '\0\x01', '\x01\x12\0\x03\0\0\0\x01\0', String.fromCharCode(orientation), '\0\0'].join(''), 'latin1');
const jpeg = (w: number, h: number, ...extra: Buffer[]) =>
  Buffer.concat([Buffer.from([0xff, 0xd8]), ...extra, segment(0xc2, Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 3])), Buffer.from([0xff, 0xd9])]);

const riff = (type: string, data: Buffer, ...more: Buffer[]) => {
  const part = (t: string, d: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(d.length);
    return Buffer.concat([Buffer.from(t), size, d, Buffer.alloc(d.length % 2)]);
  };
  return Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), part(type, data), ...more.map((m) => part('ANMF', m))]);
};
const vp8x = (flags: number, w: number, h: number) => {
  const d = Buffer.alloc(10);
  d[0] = flags;
  d.writeUIntLE(w - 1, 4, 3);
  d.writeUIntLE(h - 1, 7, 3);
  return d;
};

const svg = (attrs: string, before = '') => `${before}<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect/></svg>`;
const size = (name: string, data: Buffer | string) => {
  const r = inspect(name, data);
  return r.ok ? [r.width, r.height] : r.problem;
};

describe('inspectPicture', () => {
  it('tells the type by the content, whatever the extension', () => {
    expect(inspect('a.jpg', png(3, 2))).toMatchObject({ ok: true, type: 'image/png', width: 3, height: 2, scalable: false, animated: false });
    expect(inspect('a.dat', jpeg(3, 2))).toMatchObject({ ok: true, type: 'image/jpeg', width: 3, height: 2 });
    expect(inspect('a.txt', svg('width="4" height="5"'))).toMatchObject({ ok: true, type: 'image/svg+xml', width: 4, height: 5, scalable: true });
  });

  it('reads an animation and an EXIF turn from the headers', () => {
    expect(inspect('a.png', png(3, 2, chunk('acTL', Buffer.alloc(8))))).toMatchObject({ ok: true, animated: true });
    for (const o of [1, 3]) expect(size('a.jpg', jpeg(30, 20, segment(0xe1, exif(o))))).toEqual([30, 20]);
    for (const o of [5, 6, 7, 8]) expect(size('a.jpg', jpeg(30, 20, segment(0xe1, exif(o))))).toEqual([20, 30]);
  });

  it('reads the three kinds of WebP', () => {
    const lossy = Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a, 30, 0, 20, 0]);
    const lossless = Buffer.alloc(10);
    lossless[0] = 0x2f;
    lossless.writeUInt32LE((30 - 1) | ((20 - 1) << 14), 1);
    expect(size('a.webp', riff('VP8 ', lossy))).toEqual([30, 20]);
    expect(size('a.webp', riff('VP8L', lossless))).toEqual([30, 20]);
    expect(inspect('a.webp', riff('VP8X', vp8x(0, 300, 200)))).toMatchObject({ ok: true, width: 300, height: 200, animated: false });
    expect(inspect('a.webp', riff('VP8X', vp8x(2, 300, 200)))).toMatchObject({ animated: true });
  });

  it('separates a type that is not shown from a picture that cannot be read', () => {
    expect(size('a.gif', 'GIF89a....')).toBe('type');
    expect(size('a.png', 'GIF89a....')).toBe('unreadable');
    expect(size('a.bmp', 'BM......')).toBe('type');
    expect(size('a.html', '<!DOCTYPE html><html></html>')).toBe('type');
    expect(size('a.png', 'hello')).toBe('unreadable');
    expect(size('a.svg', '<html></html>')).toBe('unreadable');
    expect(size('a.png', '')).toBe('unreadable');
    expect(size('a.xyz', '')).toBe('type');
    expect(size('a.png', png(0, 2))).toBe('unreadable');
    expect(size('a.png', png(3, 2).subarray(0, 20))).toBe('unreadable');
    expect(size('a.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBe('unreadable');
    expect(size('a.webp', Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('unreadable');
  });

  it('refuses what is over the limits', () => {
    expect(size('a.png', png(5000, 5000))).toEqual([5000, 5000]);
    expect(size('a.png', png(5001, 5000))).toBe('tooBig');
    expect(inspect('a.png', png(3, 2), MAX_BITMAP_BYTES)).toMatchObject({ ok: true });
    expect(inspect('a.png', png(3, 2), MAX_BITMAP_BYTES + 1)).toEqual({ ok: false, problem: 'tooBig' });
    expect(inspect('a.svg', svg('width="1" height="1"'), MAX_SVG_BYTES + 1)).toEqual({ ok: false, problem: 'tooBig' });
  });

  it('takes the size of an SVG from width and height, else from the viewBox', () => {
    expect(size('a.svg', svg('width="200px" height="100"'))).toEqual([200, 100]);
    expect(size('a.svg', svg('width="1in" height="72pt"'))).toEqual([96, 96]);
    expect(size('a.svg', svg('viewBox="0 0 32 16"'))).toEqual([32, 16]);
    expect(size('a.svg', svg('viewBox="0,0,32,16" width="100%" height="100%"'))).toEqual([32, 16]);
    expect(size('a.svg', svg('viewBox="0 0 32 16" width="64"'))).toEqual([64, 32]);
    expect(size('a.svg', svg("width='10' height='10'", '\ufeff<?xml version="1.0" encoding="UTF-8"?>\n<!-- <svg width="1"> -->\n'))).toEqual([10, 10]);
    for (const attrs of ['', 'width="0" height="5"', 'width="-1" height="5"', 'width="1e999" height="5"', 'width="1000001" height="5"', 'viewBox="0 0 1e9 1"', 'viewBox="0 0 0 5"', 'width="5"', 'data-width="5" height="5"']) {
      expect(size('a.svg', svg(attrs)), attrs).toBe('unreadable');
    }
  });

  it('refuses a document type, entities and anything that is not UTF-8', () => {
    expect(size('a.svg', svg('width="1" height="1"', '<!DOCTYPE svg>'))).toBe('unreadable');
    expect(size('a.svg', svg('width="1" height="1"', '<!DocType svg [<!entity a "b">]>'))).toBe('unreadable');
    expect(size('a.svg', `${svg('width="1" height="1"')}<!ENTITY x "y">`)).toBe('unreadable');
    expect(size('a.svg', Buffer.from(svg('width="1" height="1"'), 'utf16le'))).toBe('unreadable');
    expect(size('a.svg', Buffer.concat([Buffer.from('<svg width="1" height="1">'), Buffer.from([0xff]), Buffer.from('</svg>')]))).toBe('unreadable');
    expect(size('a.svg', svg('width="1" height="1"', '<?xml version="1.0" encoding="ISO-8859-1"?>'))).toBe('unreadable');
  });

  it('reads a hostile 2 MB SVG fast', () => {
    const fill = (s: string) => s.repeat(Math.floor((MAX_SVG_BYTES - 200) / s.length));
    const cases = [svg(`width="${fill('1')}" height="1"`), svg(`viewBox="${fill('1 ')}"`), `<svg ${fill(' ')}`, fill('<!---->'), `<svg ${fill('a="" ')}`];
    const start = performance.now();
    for (const text of cases) inspect('a.svg', text);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
