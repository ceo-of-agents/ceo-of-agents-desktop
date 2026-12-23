// The problems the user dismissed, in app data: `<dataDir>/orgs/<orgId>/scheduled-dismissed.json` (schema `scheduled-dismissed/1`),
// task id, kind, key. A dismissal hides that exact problem only. Ids and keys, never a name, a text or an address.
import fs from 'node:fs';
import path from 'node:path';
import { SCHEDULED_PROBLEM_KINDS, type ScheduledProblemKind } from '../../shared/scheduled';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';
import { fingerprint, isHash, isObj, isTime } from './store';

export const DISMISSED_SCHEMA = 'scheduled-dismissed/1';

export type Dismissed = Map<string, Partial<Record<ScheduledProblemKind, string>>>;

export const dismissedFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-dismissed.json');

/** A key as the file holds it: a time or a fingerprint as it is, anything else (the address of a run) as its fingerprint. */
export const keptKey = (key: string): string => (isTime(key) || isHash(key) ? key : fingerprint(key));

/** Never throws; a missing, unreadable or foreign file dismisses nothing. */
export function readDismissed(file: string): Dismissed {
  const raw = readJsonFile<unknown>(file, null);
  const out: Dismissed = new Map();
  if (!isObj(raw) || raw.schema !== DISMISSED_SCHEMA || !isObj(raw.tasks)) return out;
  for (const [id, kinds] of Object.entries(raw.tasks)) {
    if (!isObj(kinds)) continue;
    out.set(id, Object.fromEntries(SCHEDULED_PROBLEM_KINDS.flatMap((k) => (typeof kinds[k] === 'string' ? [[k, kinds[k]]] : []))));
  }
  return out;
}

/** With nothing dismissed there is no file. False when it could not be written. */
export function writeDismissed(file: string, dismissed: Dismissed): boolean {
  if (dismissed.size > 0) return writeFileAtomic(file, JSON.stringify({ schema: DISMISSED_SCHEMA, tasks: Object.fromEntries(dismissed) }, null, 2) + '\n');
  try {
    fs.rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
}
