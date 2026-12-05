// What the app keeps about skills on this computer, in `<userData>/skills/` (never in an hq, never uploaded):
//   checks.json         results of checks of originals, keyed by provider, reference and fingerprint
//   origins-local.json  the full folder path of an original that came from a folder, keyed by org id and skill name
//                       (the origin record in the hq keeps only the folder name, so this computer can still compare)
// Both files are written atomically and read defensively: a damaged file reads as empty.
import path from 'node:path';
import { dict, own } from '../../shared/own';
import { isFingerprint, type CheckRecord } from '../../shared/skills';
import { readJsonFile, writeFileAtomic } from './safe-fs';

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, max = 4000): string | undefined => (typeof v === 'string' && v !== '' ? v.slice(0, max) : undefined);

export const checkKey = (provider: string, ref: string, fingerprint: string): string => `${provider}|${ref}|${fingerprint}`;

export class SkillRecords {
  constructor(private readonly userDataDir: string) {}

  get dir(): string {
    return path.join(this.userDataDir, 'skills');
  }
  get checksFile(): string {
    return path.join(this.dir, 'checks.json');
  }
  get originsFile(): string {
    return path.join(this.dir, 'origins-local.json');
  }
  /** `<userData>/skills/pending`: skills waiting to be added to the account. */
  get pendingDir(): string {
    return path.join(this.dir, 'pending');
  }

  private readChecks(): Record<string, unknown> {
    return obj(own(obj(readJsonFile<unknown>(this.checksFile, null)), 'records'));
  }

  /** The stored results for this provider and reference, one per fingerprint. */
  checksFor(provider: string, ref: string): CheckRecord[] {
    const out: CheckRecord[] = [];
    const prefix = `${provider}|${ref}|`;
    for (const [key, raw] of Object.entries(this.readChecks())) {
      if (!key.startsWith(prefix)) continue;
      const fingerprint = key.slice(prefix.length);
      const r = obj(raw);
      const status = own(r, 'status');
      const by = own(r, 'by');
      const date = text(own(r, 'date'), 40);
      if (!isFingerprint(fingerprint) || (status !== 'passed' && status !== 'failed' && status !== 'allowed') || (by !== 'app-check' && by !== 'user') || !date) continue;
      const rec: CheckRecord = { status, date, by, fingerprint };
      const summary = text(own(r, 'summary'));
      if (summary) rec.summary = summary;
      const findings = own(r, 'findings');
      if (Array.isArray(findings)) rec.findings = findings.filter((f): f is string => typeof f === 'string').slice(0, 50).map((f) => f.slice(0, 1000));
      out.push(rec);
    }
    return out;
  }

  /** Stores (or replaces) the result for this provider, reference and the record's fingerprint. A `running` record is not stored. */
  saveCheck(provider: string, ref: string, record: CheckRecord): boolean {
    if (record.status === 'running' || !isFingerprint(record.fingerprint)) return false;
    const records = dict<unknown>();
    for (const [k, v] of Object.entries(this.readChecks())) records[k] = v;
    const { fingerprint: _f, ...rest } = record;
    records[checkKey(provider, ref, record.fingerprint)] = rest;
    return writeFileAtomic(this.checksFile, JSON.stringify({ version: 1, records }, null, 2));
  }

  /** The full folder path an org copy's original was copied from, on this computer; undefined when not known. */
  getOrigin(orgId: string, skillName: string): string | undefined {
    const v = own(obj(own(obj(readJsonFile<unknown>(this.originsFile, null)), 'origins')), orgId);
    return text(own(obj(v), skillName), 4096);
  }

  setOrigin(orgId: string, skillName: string, folder: string | null): boolean {
    const all = obj(own(obj(readJsonFile<unknown>(this.originsFile, null)), 'origins'));
    const origins = dict<Record<string, string>>();
    for (const [k, v] of Object.entries(all)) {
      const inner = dict<string>();
      for (const [n, p] of Object.entries(obj(v))) if (typeof p === 'string') inner[n] = p;
      origins[k] = inner;
    }
    const mine = origins[orgId] ?? dict<string>();
    if (folder === null) delete mine[skillName];
    else mine[skillName] = folder;
    origins[orgId] = mine;
    return writeFileAtomic(this.originsFile, JSON.stringify({ version: 1, origins }, null, 2));
  }
}
