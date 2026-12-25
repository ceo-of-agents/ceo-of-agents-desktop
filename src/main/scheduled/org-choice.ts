// The choice to give an org's scheduled tasks the whole org, in app data: `<dataDir>/orgs/<orgId>/scheduled-org.json` (schema
// `scheduled-org/1`). It names the repository, the account (a fingerprint, never an email) and what was shown about who can
// read it. A file that cannot be read whole is no choice, and is put aside before another is written.
import fs from 'node:fs';
import path from 'node:path';
import type { ScheduledOrgVisibility } from '../../shared/scheduled-plan';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';
import { isHash, isObj, isTime } from './store';

export const ORG_CHOICE_SCHEMA = 'scheduled-org/1';

export interface OrgChoice {
  /** `owner/repo`. */
  repository: string;
  /** Fingerprint of the account's email. */
  account: string;
  at: string;
  /** As shown when it was made. */
  visibility: ScheduledOrgVisibility;
}

export const orgChoiceFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'scheduled-org.json');

export function readOrgChoice(file: string): OrgChoice | null {
  const raw = readJsonFile<unknown>(file, null);
  if (!isObj(raw) || raw.schema !== ORG_CHOICE_SCHEMA) return null;
  const { repository, account, at, visibility } = raw;
  if (typeof repository !== 'string' || !repository || !isHash(account) || !isTime(at)) return null;
  if (visibility !== 'public' && visibility !== 'private' && visibility !== 'unknown') return null;
  return { repository, account, at, visibility };
}

export function writeOrgChoice(file: string, choice: OrgChoice): boolean {
  if (fs.existsSync(file) && !readOrgChoice(file)) {
    try {
      let aside = `${file}.bad`;
      for (let n = 2; fs.existsSync(aside); n++) aside = `${file}.bad${n}`;
      fs.renameSync(file, aside);
    } catch {
      return false;
    }
  }
  return writeFileAtomic(file, JSON.stringify({ schema: ORG_CHOICE_SCHEMA, ...choice }, null, 2) + '\n');
}

/** For the same repository and account only; one public now only if it was shown public when chosen. */
export const choiceHolds = (choice: OrgChoice | null, repository: string, account: string, visibility: ScheduledOrgVisibility): choice is OrgChoice =>
  choice !== null && choice.repository.toLowerCase() === repository.toLowerCase() && choice.account === account && (visibility !== 'public' || choice.visibility === 'public');
