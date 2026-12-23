// What the app itself did to each task, in app data: `<dataDir>/orgs/<orgId>/scheduled-actions.json` (schema
// `scheduled-actions/1`). No instructions and no email: a fingerprint stands for the account.
import path from 'node:path';
import { keyedFile } from './keyed';
import { defined, isHash, isObj, isTime, str } from './store';

export const ACTIONS_SCHEMA = 'scheduled-actions/1';

export interface TaskAction {
  id: string;
  /** The record's file, without `.md`. */
  slug: string;
  owner: string;
  name?: string;
  /** Fingerprint of the account's email. */
  account: string;
  /** The app turned it off, or tried to. */
  off?: string;
  /** The time approved with Save, until a reading says what became of it. */
  time?: { cron?: string; once?: string };
  deletedAt?: string;
  /** An ended task taken off the list. */
  dismissedAt?: string;
  /** Deleted, then found on again. */
  switchedOn?: true;
}

export const actionsFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-actions.json');

const when = (v: unknown): string | undefined => (isTime(v) ? v : undefined);

function actionOf(v: unknown): TaskAction | null {
  if (!isObj(v)) return null;
  const [id, slug, owner] = [str(v.id), str(v.slug), str(v.owner)];
  if (!id || !slug || !owner || !isHash(v.account)) return null;
  const time = isObj(v.time) ? defined({ cron: str(v.time.cron), once: str(v.time.once) }) : {};
  return defined({
    id,
    slug,
    owner,
    name: str(v.name),
    account: v.account,
    off: when(v.off),
    time: Object.keys(time).length > 0 ? time : undefined,
    deletedAt: when(v.deletedAt),
    dismissedAt: when(v.dismissedAt),
    switchedOn: v.switchedOn === true ? (true as const) : undefined,
  });
}

const file = keyedFile(ACTIONS_SCHEMA, actionOf);
export const readActions = file.read;

/** An entry that says nothing any more is removed. */
export function putAction(path: string, id: string, action: TaskAction | undefined): boolean {
  const says = action && (action.off || action.time || action.deletedAt || action.dismissedAt || action.switchedOn);
  return file.put(path, id, says ? defined(action) : undefined);
}

/** A task that was taken off the list. */
export const isHidden = (a: TaskAction | undefined): boolean => a?.deletedAt !== undefined || a?.dismissedAt !== undefined;
