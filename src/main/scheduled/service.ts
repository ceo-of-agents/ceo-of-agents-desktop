// The reader of the user's cloud scheduled tasks: a list kept per org, and one task on demand. It runs only when asked: no
// timer, no polling. Nothing calls it yet. While `SCHEDULED_SECTION` is off it starts no process.
import type { ScheduledDetail, ScheduledFailure, ScheduledList, ScheduledTask } from '../../shared/scheduled';
import { SCHEDULED_SECTION } from '../config';
import { isTaskId, parseList, parseTask } from './parse';
import { isCursor, runScheduledCall, SCHEDULED_DEFAULT_MODEL, type RunOptions, type RunResult, type ScheduledCall } from './run';
import { readStore, scheduledFile, STORE_SCHEMA, summaryOf, writeStore, type ScheduledStore } from './store';

export const MAX_PAGES = 10;
/** A reading younger than this is not read again unless forced. */
export const FRESH_MS = 10 * 60_000;

export interface ScheduledDeps extends Omit<RunOptions, 'claudePath' | 'model' | 'hqPaths'> {
  /** `SCHEDULED_SECTION` unless a test says otherwise. */
  enabled?: boolean;
  dataDir: string;
  hqPaths: () => readonly string[];
  claudePath: () => string | null;
  /** `COA_MODEL`, as for every session. */
  model: () => string | null;
  now?: () => Date;
}

function listOf(store: ScheduledStore | null, reason: ScheduledFailure | null): ScheduledList {
  if (!store) return { tasks: [], unreadable: 0, readAt: null, complete: false, reason };
  return { tasks: store.tasks, unreadable: store.unreadable, readAt: store.readAt, complete: store.complete && reason === null, reason };
}

export class ScheduledTasks {
  private readonly reading = new Map<string, Promise<ScheduledList>>();

  constructor(private readonly deps: ScheduledDeps) {}

  private get enabled(): boolean {
    return this.deps.enabled ?? SCHEDULED_SECTION;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private call(call: ScheduledCall): Promise<RunResult> {
    const d = this.deps;
    const claudePath = d.claudePath();
    if (!claudePath) return Promise.resolve({ ok: false, reason: 'commandFailed' });
    return runScheduledCall(
      { spawn: d.spawn, broker: d.broker, serverScript: d.serverScript, nodePath: d.nodePath, tmpRoot: d.tmpRoot, timeoutMs: d.timeoutMs, claudePath, model: d.model() || SCHEDULED_DEFAULT_MODEL, hqPaths: d.hqPaths() },
      call,
    );
  }

  /** The tasks, read again when the last reading is old or `force` is set. Concurrent calls share one reading. */
  refresh(orgId: string, opts: { force?: boolean } = {}): Promise<ScheduledList> {
    const running = this.reading.get(orgId);
    if (running) return running;
    const file = scheduledFile(this.deps.dataDir, orgId);
    const previous = readStore(file);
    if (!this.enabled) return Promise.resolve(listOf(previous, 'off'));
    if (!opts.force && previous) {
      const age = this.now().getTime() - Date.parse(previous.readAt);
      // A partial reading keeps saying so.
      if (age >= 0 && age < FRESH_MS) return Promise.resolve(listOf(previous, previous.complete ? null : 'morePages'));
    }
    const next = this.readAll(file, previous).finally(() => this.reading.delete(orgId));
    this.reading.set(orgId, next);
    return next;
  }

  private async readAll(file: string, previous: ScheduledStore | null): Promise<ScheduledList> {
    const tasks = new Map<string, ScheduledTask>();
    const seen = new Set<string>();
    let unreadable = 0;
    let pages = 0;
    let cursor: string | undefined;
    let reason: ScheduledFailure | null = null;
    for (;;) {
      const r = await this.call({ action: 'list', ...(cursor === undefined ? {} : { cursor }) });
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
      for (const t of page.value.tasks) tasks.set(t.id, t);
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
    // Nothing was read: the earlier reading stands.
    if (pages === 0) return listOf(previous, reason);
    const store: ScheduledStore = { schema: STORE_SCHEMA, readAt: this.now().toISOString(), complete: reason === null, unreadable, tasks: [...tasks.values()].map(summaryOf) };
    // A partial reading never replaces a whole one.
    if (reason !== null && previous?.complete) return listOf(previous, reason);
    writeStore(file, store);
    return listOf(store, reason);
  }

  /** One task with its instructions, read from the service each time and kept nowhere. */
  async read(_orgId: string, id: string): Promise<ScheduledDetail> {
    if (!this.enabled) return { task: null, reason: 'off' };
    if (!isTaskId(id)) return { task: null, reason: 'notFound' };
    const r = await this.call({ action: 'get', id });
    if (!r.ok) return { task: null, reason: r.reason };
    const task = parseTask(r.raw, id);
    return task.ok ? { task: task.value, reason: null } : { task: null, reason: task.reason };
  }
}
