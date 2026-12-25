// The attempts to create a task that are not ended, in app data: `<dataDir>/orgs/<orgId>/scheduled-creations.json` (schema
// `scheduled-creations/1`). One is written before the request is sent and stays until what came of it is known. Fingerprints
// stand for the name, the instructions and the account: no text and no email. Only an attempt that has to be told to the user
// (`late`) keeps the task's name.
import path from 'node:path';
import type { Zone } from '../../shared/scheduled-form';
import type { ScheduledLateCreation } from '../../shared/scheduled-plan';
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
  /** Names and fingerprints only. `['']`: written, but not readable, so it matches nothing. */
  connectors: string[];
  connectorsHash?: string;
  repositories: string[];
  /** The task Claude said it made. */
  taskId?: string;
  /** It was read back as asked, and only the org's record is missing. */
  verified?: boolean;
  /** Not as asked, found after the press: what the switch-off came to. `off` is over and only waits to be dismissed. */
  late?: 'off' | 'on';
  /** With `late`: it is as approved, and was switched off because the org is closed. */
  closed?: true;
  /** The task's name, with `late` only. */
  lateName?: string;
  /** A call the app did not ask for was tried while switching it off. */
  unasked?: true;
}

/** The attempt as it is told to the user; null when there is nothing to tell. */
export const lateOf = ({ id, late, lateName, unasked, closed }: Creation): ScheduledLateCreation | null =>
  late ? { key: id, ...(lateName === undefined ? {} : { name: lateName }), state: late, ...(unasked ? { unasked } : {}), ...(closed ? { closed } : {}) } : null;

export const creationsFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-creations.json');

/** An entry without one is of a task given nothing. */
const listOf = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : ['']);

function creationOf(v: unknown): Creation | null {
  if (!isObj(v)) return null;
  const [id, owner, blockedTools] = [str(v.id), str(v.owner), blockedToolsOf(v.blockedTools)];
  const { at, account, instructionsHash, nameHash } = v;
  if (!id || !owner || !blockedTools || !isTime(at) || !isHash(account) || !isHash(instructionsHash) || !isHash(nameHash)) return null;
  const badHash = v.connectorsHash !== undefined && !isHash(v.connectorsHash);
  const late: Creation['late'] = v.late === 'off' || v.late === 'on' ? v.late : undefined;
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
    connectors: badHash ? [''] : listOf(v.connectors),
    connectorsHash: isHash(v.connectorsHash) ? v.connectorsHash : undefined,
    repositories: listOf(v.repositories),
    taskId: str(v.taskId),
    verified: v.verified === true ? true : undefined,
    late,
    lateName: late ? str(v.lateName) : undefined,
    closed: late && v.closed === true ? (true as const) : undefined,
    unasked: late && v.unasked === true ? (true as const) : undefined,
  });
}

const creations = keyedFile(CREATIONS_SCHEMA, creationOf);

export const readCreations = creations.read;
/** Sets or, with no entry, removes the attempt of a plan. */
export const putCreation = creations.put;
