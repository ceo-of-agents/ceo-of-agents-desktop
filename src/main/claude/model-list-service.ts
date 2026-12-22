// The model list of each org, in memory. It is read when asked for, and again when the Claude Code install or the signed-in
// status changes, on "try again", and when the reading is old. No timer. The last good list stays while a new one is read.
import type { ModelListState, ReportedModel, ModelListFailure } from '../../shared/model-list';
import type { ModelListResult } from './model-list';
import type { OrgId } from '../../shared/types';

/** A list younger than this is not read again: settings and the account can change with nothing to tell the app. */
export const MODEL_LIST_FRESH_MS = 30 * 60_000;
/** A failed reading is not repeated sooner than this, except on "try again". */
export const MODEL_LIST_RETRY_MS = 60_000;

export interface ModelListServiceDeps {
  /** What the reading depends on (Claude Code path and version, signed-in status); null while no process may start. */
  key: () => string | null;
  read: (orgId: OrgId) => Promise<ModelListResult>;
  changed: (orgId: OrgId, state: ModelListState) => void;
  now?: () => number;
}

interface Entry {
  models: ReportedModel[] | null;
  reason: ModelListFailure | null;
  /** The key of the latest reading that started; null before the first. */
  key: string | null;
  readAt: number;
  running: Promise<void> | null;
}

export class ModelLists {
  private readonly orgs = new Map<OrgId, Entry>();

  constructor(private readonly d: ModelListServiceDeps) {}

  /** The list as it is now; starts a reading when one is due (its end is told through `changed`). */
  get(orgId: OrgId): ModelListState {
    return this.ask(orgId, false);
  }

  /** "Try again": reads now, unless a reading already runs. */
  retry(orgId: OrgId): ModelListState {
    return this.ask(orgId, true);
  }

  /** The last list read well, without starting a reading. */
  last(orgId: OrgId): ReportedModel[] | null {
    return this.orgs.get(orgId)?.models ?? null;
  }

  /** The install or the sign-in may have changed: the orgs already asked for are read again when it did. */
  statusChanged(): void {
    for (const orgId of this.orgs.keys()) this.ask(orgId, false);
  }

  /** Resolves when the reading in flight (if any) has ended. */
  async settled(orgId: OrgId): Promise<void> {
    let running: Promise<void> | null | undefined;
    while ((running = this.orgs.get(orgId)?.running)) await running;
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private ask(orgId: OrgId, force: boolean): ModelListState {
    let e = this.orgs.get(orgId);
    if (!e) {
      e = { models: null, reason: null, key: null, readAt: 0, running: null };
      this.orgs.set(orgId, e);
    }
    const key = this.d.key();
    if (!e.running) {
      if (key === null) return { models: e.models, loading: false, reason: 'notReady' };
      const age = this.now() - e.readAt;
      const due = force || e.key !== key || age < 0 || age >= (e.reason ? MODEL_LIST_RETRY_MS : MODEL_LIST_FRESH_MS);
      if (due) this.start(orgId, e, key);
    }
    return this.state(e);
  }

  private state(e: Entry): ModelListState {
    return { models: e.models, loading: e.running !== null, reason: e.reason };
  }

  private start(orgId: OrgId, e: Entry, key: string): void {
    e.key = key;
    e.running = this.d
      .read(orgId)
      .catch((): ModelListResult => ({ ok: false, reason: 'commandFailed' }))
      .then((r) => {
        e.running = null;
        e.readAt = this.now();
        if (r.ok) e.models = r.models;
        e.reason = r.ok ? null : r.reason;
        const next = this.d.key();
        // It changed while the reading ran: that result may be of the old one.
        if (next !== null && next !== e.key) this.start(orgId, e, next);
        this.d.changed(orgId, this.state(e));
      });
  }
}
