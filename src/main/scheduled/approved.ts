// What the user approved of each task, in app data: `<dataDir>/orgs/<orgId>/scheduled-approved.json` (schema `scheduled-approved/1`).
// Fingerprints stand for the instructions and the account: no instructions text and no email.
// An approval is not deleted when its record is missing or unreadable: a git checkout can hide a record for a moment.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';
import { defined, isHash, isObj, str, strs } from './store';

export const APPROVED_SCHEMA = 'scheduled-approved/1';

export interface Approval {
  id: string;
  slug: string;
  /** A department id, or `cos`. */
  owner: string;
  name?: string;
  /** `YYYY-MM-DD`. */
  approvedOn: string;
  /** Fingerprint of the account's email. */
  account: string;
  /** Of the instructions as they came, and of the text put in the record. */
  instructionsHash: string;
  textHash: string;
  cron?: string;
  once?: string;
  connectors?: string[];
  /** See `ScheduledTask.connectorsHash`. */
  connectorsHash?: string;
  repositories?: string[];
}

export const approvedFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-approved.json');

/** Approved under another account than the one signed in (`mark`: its fingerprint). */
export const elsewhere = (approval: Approval | undefined, mark: string | undefined): boolean => approval !== undefined && mark !== undefined && approval.account !== mark;

function approvalOf(v: unknown): Approval | null {
  if (!isObj(v)) return null;
  const [id, slug, owner, approvedOn] = [str(v.id), str(v.slug), str(v.owner), str(v.approvedOn)];
  const { account, instructionsHash, textHash } = v;
  if (!id || !slug || !owner || !approvedOn || !isHash(account) || !isHash(instructionsHash) || !isHash(textHash)) return null;
  return defined({ id, slug, owner, name: str(v.name), approvedOn, account, instructionsHash, textHash, cron: str(v.cron), once: str(v.once), connectors: strs(v.connectors), connectorsHash: isHash(v.connectorsHash) ? v.connectorsHash : undefined, repositories: strs(v.repositories) });
}

/** The approvals by task id, and whether the file holds anything that cannot be read. */
function load(file: string): { approvals: Map<string, Approval>; broken: boolean } {
  const approvals = new Map<string, Approval>();
  const raw = readJsonFile<unknown>(file, null);
  if (!isObj(raw) || raw.schema !== APPROVED_SCHEMA || !Array.isArray(raw.tasks)) return { approvals, broken: fs.existsSync(file) };
  let broken = false;
  for (const entry of raw.tasks) {
    const a = approvalOf(entry);
    if (a) approvals.set(a.id, a);
    else broken = true;
  }
  return { approvals, broken };
}

export const readApprovals = (file: string): Map<string, Approval> => load(file).approvals;

/** Sets or, with no approval, removes the one of `id`. A broken file is renamed aside first, never written over. */
export function putApproval(file: string, id: string, approval: Approval | undefined): boolean {
  const { approvals, broken } = load(file);
  if (broken) {
    try {
      let aside = `${file}.bad`;
      for (let n = 2; fs.existsSync(aside); n++) aside = `${file}.bad${n}`;
      fs.renameSync(file, aside);
    } catch {
      return false;
    }
  }
  if (approval) approvals.set(id, approval);
  else approvals.delete(id);
  return writeFileAtomic(file, JSON.stringify({ schema: APPROVED_SCHEMA, tasks: [...approvals.values()] }, null, 2) + '\n');
}
