// Small path helpers shared by the skills modules.
import fs from 'node:fs';
import path from 'node:path';

/** The real path of an existing path, else the resolved path as given (so two spellings of one folder compare equal). */
export function realpathOrSame(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}
