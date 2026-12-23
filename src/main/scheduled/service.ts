// The reader of the user's cloud scheduled tasks. It runs only when asked (the section is opened, or an org is): no timer,
// no polling. While `SCHEDULED_SECTION` is off it starts no process.
// A task belongs to an org only when the org's record names its id (`orgTasks`): only those are kept on disk (`store.ts`).
// The account's list is one in-memory object for the whole app, gone when the signed-in account changes.
import type { OrgTaskRef, ScheduledDetail, ScheduledFailure, ScheduledOwnTask, ScheduledTask, ScheduledTaskFacts, ScheduledTaskSummary, ScheduledViewData } from '../../shared/scheduled';
import { hasEnded, outcomeOf } from '../../shared/scheduled-rules';
import { SCHEDULED_SECTION } from '../config';
import type { Spawner } from '../system/exec';
import type { ClaudeAccount } from '../skills/account';
import { isTaskId, parseList, parseTask } from './parse';
import { isCursor, runScheduledCall, SCHEDULED_DEFAULT_MODEL, type RunOptions, type RunResult, type ScheduledCall } from './run';
import { fingerprint, readStore, scheduledFile, STORE_SCHEMA, summaryOf, writeStore, type ScheduledStore, type StoredTask } from './store';

export const MAX_PAGES = 10;
/** A reading younger than this is not read again unless forced. */
export const FRESH_MS = 10 * 60_000;
/** An ended task whose final result was never found is read for this long. */
const UNCONFIRMED_MS = 3 * 24 * 60 * 60_000;

export interface ScheduledDeps extends Omit<RunOptions, 'claudePath' | 'model' | 'hqPaths' | 'spawn'> {
  /** `SCHEDULED_SECTION` unless a test says otherwise. */
  enabled?: boolean;
  dataDir: string;
  /** The tasks the org's record names as its own. */
  orgTasks: (orgId: string) => readonly OrgTaskRef[];
  account: () => Promise<ClaudeAccount>;
  spawn: (orgId: string) => Spawner;
  hqPaths: () => readonly string[];
  claudePath: () => string | null;
  /** `COA_MODEL`, as for every session. */
  model: () => string | null;
  now?: () => Date;
}

/** The account's list: no instructions, and a fingerprint only for the tasks of the org it was read for. */
interface Listing {
  tasks: Map<string, ScheduledTaskSummary>;
  readAt: string;
  complete: boolean;
  unreadable: number;
}
interface ListResult {
  listing: Listing | null;
  reason: ScheduledFailure | null;
}

const refsById = (refs: readonly OrgTaskRef[]): Map<string, OrgTaskRef> => new Map(refs.filter((r) => isTaskId(r.id)).map((r) => [r.id, r]));

const factsOf = ({ instructionsHash: _hash, ...task }: ScheduledTaskSummary): ScheduledTaskFacts => task;

const isFinal = (task: ScheduledTaskSummary): boolean => {
  const outcome = outcomeOf(task.lastRun?.status);
  return outcome !== undefined && outcome !== 'running';
};

/** Nothing more to learn about it: it ended and its result is kept, or was looked for long enough. */
function settled(task: StoredTask, now: Date): boolean {
  return hasEnded(task, now) && (isFinal(task) || now.getTime() - Date.parse(task.once!) > UNCONFIRMED_MS);
}

/** The newer facts; an ended task keeps its final result when they do not give one for the same or no run. */
function merge(old: StoredTask | undefined, next: StoredTask, now: Date): StoredTask {
  if (!old?.lastRun || !hasEnded(old, now) || !isFinal(old) || isFinal(next)) return next;
  const started = next.lastRun?.startedAt;
  return started === undefined || started === old.lastRun.startedAt ? { ...next, lastRun: old.lastRun } : next;
}

export class ScheduledTasks {
  private listing: Listing | null = null;
  private listingRead: Promise<ListResult> | null = null;
  /** The email the memory was read under. Never written anywhere. */
  private email: string | null = null;
  /** Grows each time the memory is dropped: a reading that started before is not kept. */
  private epoch = 0;
  /** Per org: the list reading its missing facts were already read for, and the tasks whose last read by id failed. */
  private readonly followed = new Map<string, string>();
  private readonly failed = new Map<string, Set<string>>();
  private readonly sections = new Map<string, Promise<ScheduledViewData>>();
  private readonly openings = new Map<string, Promise<void>>();
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: ScheduledDeps) {}

  private get enabled(): boolean {
    return this.deps.enabled ?? SCHEDULED_SECTION;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private call(orgId: string, call: ScheduledCall): Promise<RunResult> {
    const d = this.deps;
    const claudePath = d.claudePath();
    if (!claudePath) return Promise.resolve({ ok: false, reason: 'commandFailed' });
    return runScheduledCall(
      { spawn: d.spawn(orgId), broker: d.broker, serverScript: d.serverScript, nodePath: d.nodePath, tmpRoot: d.tmpRoot, timeoutMs: d.timeoutMs, claudePath, model: d.model() || SCHEDULED_DEFAULT_MODEL, hqPaths: d.hqPaths() },
      call,
    );
  }

  private drop(): void {
    this.epoch++;
    this.listing = null;
    this.listingRead = null;
    this.email = null;
    this.followed.clear();
    this.failed.clear();
  }

  /** Who is signed in now. Another account, or none, drops everything held in memory. */
  private async account(): Promise<ClaudeAccount> {
    const account = await this.deps.account();
    if (account.signedOut) this.drop();
    else if (account.email !== null && account.email !== this.email) {
      this.drop();
      this.email = account.email;
    }
    return account;
  }

  /** One piece of work at a time for an org: two never write its file over each other. */
  private queued<T>(orgId: string, work: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(orgId) ?? Promise.resolve()).then(work, work);
    this.queues.set(orgId, next.catch(() => undefined));
    return next;
  }

  /** What the section shows. The list is read again when the last whole one is old or `force` is set. */
  openSection(orgId: string, opts: { force?: boolean } = {}): Promise<ScheduledViewData> {
    const running = this.sections.get(orgId);
    if (running) return running;
    const next = this.queued(orgId, () => this.section(orgId, opts.force === true)).finally(() => this.sections.delete(orgId));
    this.sections.set(orgId, next);
    return next;
  }

  /** The org was opened: only its own tasks, by id, never the list. No recorded task, no process at all. */
  openOrg(orgId: string): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    const running = this.openings.get(orgId);
    if (running) return running;
    const next = this.queued(orgId, () => this.readOwn(orgId)).finally(() => this.openings.delete(orgId));
    this.openings.set(orgId, next);
    return next;
  }

  /** The org's stored tasks, without those read from another account. An org with no recorded task has no file. */
  private load(orgId: string, refs: Map<string, OrgTaskRef>, email: string | null) {
    const file = scheduledFile(this.deps.dataDir, orgId);
    const ids = new Set(refs.keys());
    if (ids.size === 0) writeStore(file, { schema: STORE_SCHEMA, tasks: [] }, ids);
    const store = readStore(file, ids);
    const mark = email === null ? undefined : fingerprint(email.toLowerCase());
    const foreign = mark !== undefined && store?.account !== undefined && store.account !== mark;
    const rows = new Map((foreign ? [] : (store?.tasks ?? [])).map((t) => [t.id, t]));
    const sameAccount = mark !== undefined && store?.account === mark;
    const save = (): void => {
      const account = mark ?? store?.account;
      const next: ScheduledStore = { schema: STORE_SCHEMA, ...(account ? { account } : {}), tasks: [...rows.values()] };
      writeStore(file, next, ids);
    };
    return { rows, sameAccount, save };
  }

  /** Reads one of the org's tasks into `rows`. */
  private async readRow(orgId: string, id: string, rows: Map<string, StoredTask>, sameAccount: boolean): Promise<void> {
    const failed = this.failed.get(orgId) ?? new Set<string>();
    this.failed.set(orgId, failed);
    const detail = await this.read(orgId, id);
    const now = this.now();
    const old = rows.get(id);
    failed.delete(id);
    if (detail.task) rows.set(id, merge(old, { ...summaryOf(detail.task), readAt: now.toISOString() }, now));
    else if (detail.reason === 'notFound' && old && hasEnded(old, now)) return;
    else if (detail.reason === 'notFound' && old && sameAccount) rows.set(id, { ...old, gone: true });
    else failed.add(id);
  }

  private async readOwn(orgId: string): Promise<void> {
    const refs = refsById(this.deps.orgTasks(orgId));
    if (refs.size === 0) return void this.load(orgId, refs, null);
    const account = await this.account();
    if (account.signedOut) return;
    const { rows, sameAccount, save } = this.load(orgId, refs, account.email);
    for (const id of refs.keys()) {
      const row = rows.get(id);
      if (!row?.gone && !(row && settled(row, this.now()))) await this.readRow(orgId, id, rows, sameAccount);
    }
    save();
  }

  private async section(orgId: string, force: boolean): Promise<ScheduledViewData> {
    const refs = refsById(this.deps.orgTasks(orgId));
    if (!this.enabled) return this.view(orgId, refs, new Map(), { listing: null, reason: 'off' }, null);
    const account = await this.account();
    const { rows, sameAccount, save } = this.load(orgId, refs, account.email);
    if (account.signedOut) return this.view(orgId, refs, rows, { listing: null, reason: 'notSignedIn' }, null);
    const epoch = this.epoch;
    let result = await this.readList(orgId, refs, force);
    // The account changed while it was being read.
    if (epoch !== this.epoch) result = { listing: null, reason: 'other' };
    const { listing, reason } = result;
    if (listing) {
      const now = this.now();
      for (const id of refs.keys()) {
        const listed = listing.tasks.get(id);
        const old = rows.get(id);
        if (!listed || (old && old.readAt >= listing.readAt)) continue;
        rows.set(id, merge(old, { ...listed, readAt: listing.readAt }, now));
        this.failed.get(orgId)?.delete(id);
      }
      const whole = reason === null || reason === 'morePages';
      if (whole && (force || this.followed.get(orgId) !== listing.readAt)) {
        for (const id of refs.keys()) {
          const row = rows.get(id);
          const listed = listing.tasks.get(id);
          if (row && settled(row, this.now())) continue;
          if (listed ? !listed.lastRun || (listed.lastRun.status && listed.lastRun.url) : row?.gone) continue;
          await this.readRow(orgId, id, rows, sameAccount);
        }
        this.followed.set(orgId, listing.readAt);
      }
    }
    save();
    return this.view(orgId, refs, rows, result, account.email);
  }

  private view(orgId: string, refs: Map<string, OrgTaskRef>, rows: Map<string, StoredTask>, { listing, reason }: ListResult, email: string | null): ScheduledViewData {
    const own: ScheduledOwnTask[] = [];
    const gone: string[] = [];
    let latest: string | null = null;
    for (const ref of refs.values()) {
      const row = rows.get(ref.id);
      if (!row) {
        const { id, owner, name, cron, once } = ref;
        own.push({ id, owner, ...(name === undefined ? {} : { name }), ...(cron === undefined ? {} : { cron }), ...(once === undefined ? {} : { once }), readAt: null });
        continue;
      }
      if (latest === null || row.readAt > latest) latest = row.readAt;
      const name = row.name ?? ref.name;
      if (row.gone) {
        gone.push(name ?? row.id);
        continue;
      }
      const { gone: _gone, ...task } = row;
      own.push({ ...factsOf(task), readAt: row.readAt, ...(name === undefined ? {} : { name }), owner: ref.owner, ...(this.failed.get(orgId)?.has(ref.id) ? { stale: true as const } : {}) });
    }
    return {
      account: email,
      own,
      others: listing ? [...listing.tasks.values()].filter((t) => !refs.has(t.id)).map(factsOf) : null,
      readAt: listing?.readAt ?? latest,
      reason,
      unreadable: listing?.unreadable ?? 0,
      gone,
    };
  }

  /** The account's list: the one in memory while it is fresh, else read. Concurrent calls share one reading. */
  private readList(orgId: string, refs: Map<string, OrgTaskRef>, force: boolean): Promise<ListResult> {
    if (this.listingRead) return this.listingRead;
    const previous = this.listing;
    if (!force && previous?.complete) {
      const age = this.now().getTime() - Date.parse(previous.readAt);
      if (age >= 0 && age < FRESH_MS) return Promise.resolve({ listing: previous, reason: null });
    }
    const next: Promise<ListResult> = this.readAll(orgId, refs).finally(() => {
      if (this.listingRead === next) this.listingRead = null;
    });
    this.listingRead = next;
    return next;
  }

  private async readAll(orgId: string, refs: Map<string, OrgTaskRef>): Promise<ListResult> {
    const epoch = this.epoch;
    const previous = this.listing;
    const tasks = new Map<string, ScheduledTaskSummary>();
    const seen = new Set<string>();
    let unreadable = 0;
    let pages = 0;
    let cursor: string | undefined;
    let reason: ScheduledFailure | null = null;
    const kept = (t: ScheduledTask): ScheduledTaskSummary => (refs.has(t.id) ? summaryOf(t) : factsOf(summaryOf(t)));
    for (;;) {
      const r = await this.call(orgId, { action: 'list', ...(cursor === undefined ? {} : { cursor }) });
      if (!r.ok) {
        reason = r.reason;
        break;
      }
      const page = parseList(r.raw);
      if (!page.ok) {
        reason = page.reason;
        break;
      }
      pages++;
      for (const t of page.value.tasks) tasks.set(t.id, kept(t));
      unreadable += page.value.unreadable;
      if (!page.value.more) break;
      const next = page.value.nextCursor;
      if (pages >= MAX_PAGES || !isCursor(next) || seen.has(next)) {
        reason = 'morePages';
        break;
      }
      seen.add(next);
      cursor = next;
    }
    // Nothing was read, or a partial reading after a whole one: the earlier reading stands.
    if (pages === 0 || (reason !== null && previous?.complete)) return { listing: previous, reason };
    const listing: Listing = { tasks, readAt: this.now().toISOString(), complete: reason === null, unreadable };
    if (epoch === this.epoch) this.listing = listing;
    return { listing, reason };
  }

  /** One task with its instructions, read from the service each time and kept nowhere. */
  async read(orgId: string, id: string): Promise<ScheduledDetail> {
    if (!this.enabled) return { task: null, reason: 'off' };
    if (!isTaskId(id)) return { task: null, reason: 'notFound' };
    const r = await this.call(orgId, { action: 'get', id });
    if (!r.ok) return { task: null, reason: r.reason };
    const task = parseTask(r.raw, id);
    return task.ok ? { task: task.value, reason: null } : { task: null, reason: task.reason };
  }
}
