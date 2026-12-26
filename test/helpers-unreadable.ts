import fs from 'node:fs';
import { vi } from 'vitest';

/** Makes reading exactly `file` fail with EACCES, on every system and also as root. Undo with `mockRestore()`. */
export function denyRead(file: string) {
  const real = fs.readFileSync;
  return vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, options?: unknown) => {
    if (p === file) throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: 'EACCES' });
    return real(p, options as BufferEncoding);
  }) as typeof fs.readFileSync);
}
