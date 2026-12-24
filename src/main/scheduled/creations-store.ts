// The attempts to create a task that are not ended, in app data: `<dataDir>/orgs/<orgId>/scheduled-creations.json` (schema
// `scheduled-creations/1`). One is written before the request is sent and stays until what came of it is known. Fingerprints
// stand for the name, the instructions and the account: no text and no email.
import path from 'node:path';
import type { Zone } from '../../shared/scheduled-form';
import { keyedFile } from './keyed';
import { blockedToolsOf, defined, isHash, isObj, isTime, str } from './store';

export const CREATIONS_SCHEMA = 'scheduled-creations/1';

export interface Creation {
  /** The plan's id. */
  id: string;
  at: string;
  /** Fingerprint of the account's email. */
  account: string;
  instructionsHash: string;
  nameHash: string;
  /** A department id, or `cos`. */
  owner: string;
  cron?: string;
  once?: string;
  /** The zone the expression was written for, and whether it had to be assumed. */
  zone?: Zone;
  guessed?: boolean;
  blockedTools: string[];
  /** The task Claude said it made. */
  taskId?: string;
  /** It was read back as asked, and only the org's record is missing. */
  verified?: boolean;
}

export const creationsFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-creations.json');

function creationOf(v: unknown): Creation | null {
  if (!isObj(v)) return null;
  const [id, owner, blockedTools] = [str(v.id), str(v.owner), blockedToolsOf(v.blockedTools)];
  const { at, account, instructionsHash, nameHash } = v;
  if (!id || !owner || !blockedTools || !isTime(at) || !isHash(account) || !isHash(instructionsHash) || !isHash(nameHash)) return null;
  return defined({
    id,
    at,
    account,
    instructionsHash,
    nameHash,
    owner,
    cron: str(v.cron),
    once: str(v.once),
    zone: v.zone === 'utc' || v.zone === 'local' ? (v.zone as Zone) : undefined,
    guessed: v.guessed === true ? true : undefined,
    blockedTools,
    taskId: str(v.taskId),
    verified: v.verified === true ? true : undefined,
  });
}

const creations = keyedFile(CREATIONS_SCHEMA, creationOf);

export const readCreations = creations.read;
/** Sets or, with no entry, removes the attempt of a plan. */
export const putCreation = creations.put;
