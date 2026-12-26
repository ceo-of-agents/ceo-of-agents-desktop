// What the user approved of each task, in app data: `<dataDir>/orgs/<orgId>/scheduled-approved.json` (schema `scheduled-approved/1`).
// Fingerprints stand for the instructions and the account: no instructions text and no email.
// An approval is not deleted when its record is missing or unreadable: a git checkout can hide a record for a moment.
import path from 'node:path';
import type { ScheduledTask, ScheduledTaskSummary } from '../../shared/scheduled';
import { keyedFile } from './keyed';
import { blockedToolsOf, defined, isHash, isObj, str, strs } from './store';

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
  /** The tools removed from the task, when the reading said. */
  blockedTools?: string[];
  /** Said at its creation or at a change: only the user uses the places it writes in. */
  onlyMe?: boolean;
}

export const approvedFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-approved.json');

/** Approved under another account than the one signed in (`mark`: its fingerprint). */
export const elsewhere = (approval: Approval | undefined, mark: string | undefined): boolean => approval !== undefined && mark !== undefined && approval.account !== mark;

function approvalOf(v: unknown): Approval | null {
  if (!isObj(v)) return null;
  const [id, slug, owner, approvedOn] = [str(v.id), str(v.slug), str(v.owner), str(v.approvedOn)];
  const { account, instructionsHash, textHash } = v;
  if (!id || !slug || !owner || !approvedOn || !isHash(account) || !isHash(instructionsHash) || !isHash(textHash)) return null;
  return defined({ id, slug, owner, name: str(v.name), approvedOn, account, instructionsHash, textHash, cron: str(v.cron), once: str(v.once), connectors: strs(v.connectors), connectorsHash: isHash(v.connectorsHash) ? v.connectorsHash : undefined, repositories: strs(v.repositories), blockedTools: blockedToolsOf(v.blockedTools), onlyMe: v.onlyMe === true ? true : undefined });
}

/** The approval of a task as it was just read. */
export function approvalOfTask(task: ScheduledTask, summary: ScheduledTaskSummary, { id, slug, owner, mark, day, onlyMe }: { id: string; slug: string; owner: string; mark: string; day: string; onlyMe?: boolean }): Approval {
  const { name, cron, once, connectors, connectorsHash, repositories, blockedTools } = task;
  return defined({ id, slug, owner, name, approvedOn: day, account: mark, instructionsHash: summary.instructionsHash!, textHash: summary.textHash!, cron, once, connectors, connectorsHash, repositories, blockedTools, onlyMe: onlyMe ? true : undefined });
}

const approvals = keyedFile(APPROVED_SCHEMA, approvalOf);

export const readApprovals = approvals.read;

/** Sets or, with no approval, removes the one of `id`. A broken file is renamed aside first, never written over. */
export const putApproval = approvals.put;
