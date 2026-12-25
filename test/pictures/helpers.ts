import { createHash } from 'node:crypto';
import type { DrawInput, Drawing, PictureDrawer } from '../../src/main/pictures/draw';

export const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A file the inspection takes as a PNG of this size; `salt` tells contents apart. */
export function png(salt = '', width = 40, height = 20): Buffer {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  return Buffer.concat([SIGNATURE, ihdr, Buffer.from(salt)]);
}

export const svg = (text = ''): string => `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><text>${text}</text></svg>`;

export interface FakeDrawer extends PictureDrawer {
  inputs: DrawInput[];
  /** Contents it cannot draw. */
  bad: Set<string>;
}

export function fakeDrawer(): FakeDrawer {
  const d: FakeDrawer = {
    inputs: [],
    bad: new Set(),
    draw: async (input): Promise<Drawing | 'unreadable'> => {
      d.inputs.push(input);
      const hash = sha(input.bytes);
      if (d.bad.has(hash)) return 'unreadable';
      const full = input.scalable || input.animated ? Buffer.concat([SIGNATURE, Buffer.from(`full ${hash}`)]) : null;
      return { tile: Buffer.concat([SIGNATURE, Buffer.from(`tile ${hash}`)]), full, sample: { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 255]) } };
    },
    dispose: () => undefined,
  };
  return d;
}
