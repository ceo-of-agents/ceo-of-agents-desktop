// The repo folders registered on this computer: `repo_paths` (repo slug to folder) in the hq's `accounts.local.yaml`.
import os from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { openHqFile, readOpenFile } from '../hq/hq-image';

const MAX_BYTES = 256 * 1024;

/** The absolute folders (`~` is the home folder); empty when the file is missing or cannot be used. Never throws. */
export function readRepoPaths(hqPath: string, home: string = os.homedir()): string[] {
  try {
    const open = openHqFile(hqPath, ['accounts.local.yaml'], MAX_BYTES);
    const bytes = open && readOpenFile(open);
    if (!bytes) return [];
    const doc = parseYaml(bytes.toString('utf8'), { logLevel: 'error' }) as { repo_paths?: unknown } | null;
    const map = doc?.repo_paths;
    if (!map || typeof map !== 'object' || Array.isArray(map)) return [];
    return Object.values(map).flatMap((value) => {
      if (typeof value !== 'string') return [];
      const folder = value === '~' ? home : value.startsWith('~/') ? path.join(home, value.slice(2)) : value;
      return path.isAbsolute(folder) ? [folder] : [];
    });
  } catch {
    return [];
  }
}
