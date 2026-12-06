// What the app keeps about skills on this computer, in `<userData>/skills/` (never in an hq, never uploaded):
//   checks.json         results of checks of originals, keyed by provider, reference and fingerprint
//   pending-meta.json   where each skill waiting to be added to the account came from (a link, a folder or a directory), by name
//   discover-cache/     the marketplace files Discover read, with their time
//   origins-local.json  the full folder path of an original that came from a folder, keyed by org id and skill name
//                       (the origin record in the hq keeps only the folder name, so this computer can still compare)
// Both files are written atomically and read defensively: a damaged file reads as empty.
import path from 'node:path';
import { dict, own } from '../../shared/own';
import { isFingerprint, type CheckRecord } from '../../shared/skills';
import { readJsonFile, writeFileAtomic } from './safe-fs';

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, max = 4000): string | undefined => (typeof v === 'string' && v !== '' ? v.slice(0, max) : undefined);

/** Where a skill waiting to be added to the account came from. It decides the check rules (a link is R3, a plugin of an unofficial marketplace is R3) and the origin record of an org copy. */
export interface PendingMeta {
  kind: 'link' | 'folder' | 'plugin';
  /** `link/<url>`, `folder/<folder name>` or `plugin/<plugin>/<name>`. */
  ref: string;
  /** The commit (or file fingerprint) a download is pinned to. */
  version?: string;
  plugin?: string;
  marketplace?: string;
  official?: boolean;
  /** The content fingerprint of the skill as imported: with `version` (the commit) it is the pin of a link or directory import. */
  fingerprint?: string;
  /** `YYYY-MM-DD`. */
  added: string;
}

/** The key of `origins-local.json` under which a folder import keeps its full path until the skill is copied into an org. */
export const PENDING_ORIGIN_KEY = '$pending';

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
  get pendingMetaFile(): string {
    return path.join(this.dir, 'pending-meta.json');
  }
  get discoverCacheDir(): string {
    return path.join(this.dir, 'discover-cache');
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

  /** Drops the stored result for this provider, reference and fingerprint (nothing else). True when the file is written or there was nothing to drop. */
  removeCheck(provider: string, ref: string, fingerprint: string): boolean {
    const all = this.readChecks();
    const key = checkKey(provider, ref, fingerprint);
    if (!Object.hasOwn(all, key)) return true;
    const records = dict<unknown>();
    for (const [k, v] of Object.entries(all)) if (k !== key) records[k] = v;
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

  getPendingMeta(name: string): PendingMeta | undefined {
    const raw = obj(own(obj(own(obj(readJsonFile<unknown>(this.pendingMetaFile, null)), 'skills')), name));
    const kind = own(raw, 'kind');
    const ref = text(own(raw, 'ref'), 2048);
    const added = text(own(raw, 'added'), 40);
    if ((kind !== 'link' && kind !== 'folder' && kind !== 'plugin') || !ref || !added) return undefined;
    const meta: PendingMeta = { kind, ref, added };
    const version = text(own(raw, 'version'), 200);
    if (version) meta.version = version;
    const plugin = text(own(raw, 'plugin'), 200);
    if (plugin) meta.plugin = plugin;
    const marketplace = text(own(raw, 'marketplace'), 200);
    if (marketplace) meta.marketplace = marketplace;
    if (own(raw, 'official') === true) meta.official = true;
    const fingerprint = own(raw, 'fingerprint');
    if (isFingerprint(fingerprint)) meta.fingerprint = fingerprint;
    return meta;
  }

  setPendingMeta(name: string, meta: PendingMeta | null): boolean {
    const all = obj(own(obj(readJsonFile<unknown>(this.pendingMetaFile, null)), 'skills'));
    const skills = dict<unknown>();
    for (const [k, v] of Object.entries(all)) skills[k] = v;
    if (meta === null) delete skills[name];
    else skills[name] = meta;
    return writeFileAtomic(this.pendingMetaFile, JSON.stringify({ version: 1, skills }, null, 2));
  }
}
