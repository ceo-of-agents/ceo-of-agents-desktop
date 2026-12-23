// A file of app data with one entry per task id: `{schema, tasks}`. Read entry by entry, written atomically, and a file with
// anything that cannot be read is put aside before it is written again.
import fs from 'node:fs';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';
import { isObj } from './store';

export function keyedFile<T extends { id: string }>(schema: string, entryOf: (v: unknown) => T | null) {
  const load = (file: string): { entries: Map<string, T>; broken: boolean } => {
    const entries = new Map<string, T>();
    const raw = readJsonFile<unknown>(file, null);
    if (!isObj(raw) || raw.schema !== schema || !Array.isArray(raw.tasks)) return { entries, broken: fs.existsSync(file) };
    let broken = false;
    for (const value of raw.tasks) {
      const entry = entryOf(value);
      if (entry) entries.set(entry.id, entry);
      else broken = true;
    }
    return { entries, broken };
  };
  return {
    read: (file: string): Map<string, T> => load(file).entries,
    /** Sets or, with no entry, removes the one of `id`. */
    put: (file: string, id: string, entry: T | undefined): boolean => {
      const { entries, broken } = load(file);
      if (broken) {
        try {
          let aside = `${file}.bad`;
          for (let n = 2; fs.existsSync(aside); n++) aside = `${file}.bad${n}`;
          fs.renameSync(file, aside);
        } catch {
          return false;
        }
      }
      if (entry) entries.set(id, entry);
      else entries.delete(id);
      return writeFileAtomic(file, JSON.stringify({ schema, tasks: [...entries.values()] }, null, 2) + '\n');
    },
  };
}
