// The licence notices both packaged apps carry. Used by package-mac.mjs and package-win.mjs; no dependencies.
import { constants, copyFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Copies one file to a name that must be free: a missing source or an existing target throws. */
export function copyNew(from, to) {
  if (!existsSync(from)) throw new Error(`${from} is missing`);
  if (existsSync(to)) throw new Error(`${to} already exists and is not overwritten`);
  copyFileSync(from, to, constants.COPYFILE_EXCL);
}

/** Copies the third-party notices and the app's own licence into `folder`. */
export function copyNotices(folder, rootDir = root) {
  copyNew(join(rootDir, 'THIRD_PARTY_NOTICES.md'), join(folder, 'THIRD_PARTY_NOTICES.md'));
  // Its own name: Electron's LICENSE sits in the Windows install folder.
  copyNew(join(rootDir, 'LICENSE'), join(folder, 'LICENSE-CEO-of-Agents.txt'));
}
