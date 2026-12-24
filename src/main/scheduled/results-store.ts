// What the app already handed to the chief of staff of the runs of the org's tasks, in app data:
// `<dataDir>/orgs/<orgId>/scheduled-results.json` (schema `scheduled-handed/1`), never the hq. One entry per task: ids and counts
// only, never any text of a run.
import path from 'node:path';
import { keyedFile } from './keyed';
import { defined, isObj, str } from './store';

export const HANDED_SCHEMA = 'scheduled-handed/1';
export const MAX_HANDED = 200;

export interface HandedTask {
  /** The task's id. */
  id: string;
  /** The sessions handed over, newest last. */
  handed: string[];
  /** Per session: the app runs in which its log could not be read. */
  failed: Record<string, number>;
  /** Where the runs to hand over started, as decided at the first hand-over: after a date-time, or from a date (`YYYY-MM-DD`). */
  since?: string;
}

export const resultsFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-results.json');

function entryOf(v: unknown): HandedTask | null {
  if (!isObj(v) || !Array.isArray(v.handed)) return null;
  const id = str(v.id);
  if (!id) return null;
  const handed = v.handed.flatMap((s) => str(s) ?? []).slice(-MAX_HANDED);
  const failed = Object.fromEntries(
    Object.entries(isObj(v.failed) ? v.failed : {})
      .filter((e): e is [string, number] => Number.isSafeInteger(e[1]) && (e[1] as number) > 0)
      .slice(-MAX_HANDED),
  );
  return defined({ id, handed, failed, since: str(v.since) });
}

const results = keyedFile(HANDED_SCHEMA, entryOf);

export const readHanded = results.read;

/** Sets or, with no entry, removes the one of a task. */
export const putHanded = (file: string, id: string, entry: HandedTask | undefined): boolean => results.put(file, id, entry);

/** Whether the file can be written, tried by writing what it holds. */
export const canWriteHanded = (file: string): boolean => results.put(file, '', undefined);
