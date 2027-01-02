// App-wide state of the Claude Code update: the cached check for a newer version and the one run of `claude update`.
// The rules are in CLAUDE.md, "Claude Code update". Everything outside is injected.
import os from 'node:os';
import { SUPPORTED_CLAUDE } from '../config';
import { updateCommandFor, type ClaudeUpdateChannel, type UpdateCommand } from '../../shared/claude-update';
import { checkAgainVars } from '../../shared/button-labels';
import { t } from '../../shared/strings';
import type { ClaudeStatus, ClaudeUpdateResult, ClaudeUpdateState, ClaudeUpdateStatus } from '../../shared/types';
import type { LatestQuery, LatestResult } from './claude-latest';
import { updateClaude } from './claude-update';
import type { ClaudeUpdatePolicy } from './claude-update-policy';
import { run, type Runner } from './exec';
import { compareVersions, inRange, parseVersion } from './version';

const CACHE_MS = 6 * 60 * 60 * 1000;
const FAILED_RETRY_MS = 10 * 60 * 1000;
const TIMER_MS = 60 * 60 * 1000;

export interface UpdateDecision {
  /** The installed version, null when Claude Code is missing or its version unreadable. */
  current: string | null;
  policy: Pick<ClaudeUpdatePolicy, 'disabled' | 'minimumVersion' | 'maximumVersion'>;
  /** The newest version read for this install, null when none was. */
  latest: string | null;
  range?: { min: string; maxExclusive: string };
}

/** Pure. A newest version that is not newer than the installed one is never offered: `claude update` could downgrade. */
export function decideClaudeUpdate({ current, policy, latest, range = SUPPORTED_CLAUDE }: UpdateDecision): ClaudeUpdateState {
  if (!current) return 'unknown';
  if (policy.disabled) return 'disabled';
  if (!latest) return 'checkFailed';
  if (compareVersions(latest, current) <= 0) return 'upToDate';
  if (!inRange(latest, range.min, range.maxExclusive)) return 'unsupported';
  if (policy.maximumVersion && compareVersions(latest, policy.maximumVersion) > 0) return 'limited';
  if (policy.minimumVersion && compareVersions(latest, policy.minimumVersion) < 0) return 'limited';
  return 'available';
}

export interface ClaudeUpdaterDeps {
  claude: () => ClaudeStatus | null | undefined;
  /** Reads the requirements again, so that `claude` answers with what is installed now. */
  refresh: () => Promise<unknown>;
  policy: () => Promise<ClaudeUpdatePolicy>;
  latest: (q: LatestQuery) => Promise<LatestResult>;
  emit: (s: ClaudeUpdateStatus) => void;
  notice: (text: string) => void;
  /** The app is installing Claude Code, or an installer it started is still running. */
  installing?: () => boolean;
  runner?: Runner;
  now?: () => number;
}

const versionOf = (c: ClaudeStatus | null | undefined): string | null => (c?.found ? parseVersion(c.version) : null);
const sourceOf = (cmd: UpdateCommand, channel: ClaudeUpdateChannel): string => `${cmd.method} ${cmd.cask ?? ''} ${channel}`;
const installKey = (c: ClaudeStatus | null | undefined): string => JSON.stringify([c?.found ?? false, c?.path ?? null, c?.realPath ?? null, c?.version ?? null]);

export class ClaudeUpdater {
  private state: ClaudeUpdateStatus = { state: 'unknown', current: null, latest: null, native: true, command: 'claude update', checking: false, error: null };
  private checkedAt = 0;
  private policy: ClaudeUpdatePolicy | null = null;
  /** The install and channel `state.latest` was read for. */
  private source = '';
  private seen = installKey(null);
  /** Grows when an update starts: a check that began earlier writes nothing. */
  private generation = 0;
  private checking: { force: boolean; done: Promise<ClaudeUpdateStatus> } | null = null;
  private updating: Promise<ClaudeUpdateResult> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly d: ClaudeUpdaterDeps) {}

  status(): ClaudeUpdateStatus {
    return this.state;
  }

  /** The automatic check: now, then on an hourly timer that respects the cache. Call once the first requirements check has ended. */
  start(): void {
    if (this.timer) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), TIMER_MS);
    this.timer.unref?.();
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private set(patch: Partial<ClaudeUpdateStatus>): void {
    const next = { ...this.state, ...patch };
    if (next.detail === undefined) delete next.detail;
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    this.d.emit(next);
  }

  private channel(): ClaudeUpdateChannel {
    return this.policy?.channel ?? 'latest';
  }

  private commandFor(c: ClaudeStatus | null | undefined): UpdateCommand {
    return updateCommandFor(c?.path, c?.realPath, this.channel());
  }

  /** The status fields that follow from the installed Claude Code, the last policy and `latest`. */
  private decided(latest: string | null): Partial<ClaudeUpdateStatus> {
    const c = this.d.claude();
    const cmd = this.commandFor(c);
    const current = versionOf(c);
    this.seen = installKey(c);
    const policy = this.policy ?? { disabled: false, minimumVersion: null, maximumVersion: null };
    const state = this.checkedAt ? decideClaudeUpdate({ current, policy, latest }) : 'unknown';
    return { state, current, latest, native: cmd.native, command: cmd.command, error: null, detail: undefined };
  }

  /** The installed Claude Code may have changed: recompute, without the network. */
  prereqChanged(): void {
    if (this.updating) return;
    const c = this.d.claude();
    if (installKey(c) === this.seen) return;
    let latest = this.state.latest;
    // Another kind of install has another newest version: it is read again now.
    const moved = !!this.checkedAt && sourceOf(this.commandFor(c), this.channel()) !== this.source;
    if (moved) {
      this.checkedAt = 0;
      latest = null;
    }
    this.set(this.decided(latest));
    if (moved && this.timer) void this.check();
  }

  /** Cached for 6 h (a failed check for 10 min) unless `force`, which also reads the installed version again. Never throws. */
  check(force = false): Promise<ClaudeUpdateStatus> {
    if (this.updating) return Promise.resolve(this.state);
    const running = this.checking;
    // A forced check does not settle for an unforced one: the installed version may be what changed.
    if (running) return running.force || !force ? running.done : running.done.then(() => this.check(true));
    const age = this.now() - this.checkedAt;
    const ttl = this.state.state === 'checkFailed' ? FAILED_RETRY_MS : CACHE_MS;
    if (!force && this.checkedAt && age >= 0 && age < ttl) return Promise.resolve(this.state);
    const done = this.runCheck(force).finally(() => {
      this.checking = null;
    });
    this.checking = { force, done };
    return done;
  }

  private async runCheck(force: boolean): Promise<ClaudeUpdateStatus> {
    const generation = this.generation;
    this.set({ checking: true });
    let latest: string | null = null;
    try {
      if (force) await this.d.refresh().catch(() => undefined);
      latest = await this.read();
    } catch (err) {
      console.warn('claude update: the check failed', err);
    }
    if (generation !== this.generation) return this.state;
    // With no readable Claude Code nothing was asked: the next call looks again.
    this.checkedAt = versionOf(this.d.claude()) ? this.now() : 0;
    this.set({ ...this.decided(latest), checking: false });
    return this.state;
  }

  /** Reads the policy, then the newest version for the installed Claude Code (not asked when there is nothing to compare or updates are off). */
  private async read(): Promise<string | null> {
    this.policy = await this.d.policy();
    const c = this.d.claude();
    if (!versionOf(c) || this.policy.disabled) return null;
    const cmd = this.commandFor(c);
    this.source = sourceOf(cmd, this.channel());
    const r = await this.d.latest({ method: cmd.method, channel: this.channel(), ...(cmd.cask ? { cask: cmd.cask } : {}) });
    return r.ok ? r.version : null;
  }

  /** "Update for me". One run at a time: a second call gets the same promise. */
  update(): Promise<ClaudeUpdateResult> {
    if (!this.updating && this.d.installing?.()) {
      const error = t('claudeUpdate.installing');
      // The buttons of Settings and the top bar do not read the answer: the notice is what they show.
      this.d.notice(error);
      return Promise.resolve({ ok: false, error });
    }
    this.updating ??= this.runUpdate()
      .catch((err): ClaudeUpdateResult => {
        console.warn('claude update failed', err);
        return this.failed(t('claude.update.unknown'));
      })
      .finally(() => {
        this.updating = null;
      });
    return this.updating;
  }

  private failed(reason: string, detail?: string): ClaudeUpdateResult {
    this.set({ state: 'failed', checking: false, error: reason, detail });
    return { ok: false, error: t('claude.update.failed', { reason }), ...(detail ? { detail } : {}) };
  }

  private async runUpdate(): Promise<ClaudeUpdateResult> {
    const first = this.d.claude();
    if (!first?.found || !first.path) return { ok: false, error: t('claude.missing', checkAgainVars()) };
    if (!this.commandFor(first).native) return { ok: false, error: t('claude.update.notNative', { install: t('req.claude.installLatest') }) };
    this.generation++;
    this.set({ state: 'updating', checking: false, error: null, detail: undefined });
    // Everything is read again right before running: it may have been updated in a terminal, or the limits changed.
    await this.d.refresh().catch(() => undefined);
    const latest = await this.read();
    const claude = this.d.claude();
    const before = versionOf(claude);
    this.checkedAt = before ? this.now() : 0;
    const decided = this.decided(latest);
    const decision = before ? decided.state! : 'unknown';
    if (decision !== 'available' || !claude || !this.commandFor(claude).native) {
      // The button that was pressed goes away with the state: say why.
      if (decision === 'checkFailed') {
        // `latest` stays what it was, so that "Try again" still means something.
        this.set({ ...decided, latest: this.state.latest });
        this.failed(t('claudeUpdate.reason.offline'));
      } else {
        this.set({ ...decided, state: decision });
        if (decision === 'unsupported' || decision === 'limited' || decision === 'disabled') this.d.notice(this.refusal(decision, latest));
        else if (decision === 'upToDate') this.d.notice(t('claudeUpdate.done', { version: before! }));
      }
      return { ok: false, error: this.refusal(decision, latest) };
    }
    this.set({ ...decided, state: 'updating' });
    const runner = this.d.runner ?? run;
    const ran = await updateClaude(claude, (cmd, args, opts) => runner(cmd, args, { ...opts, cwd: os.tmpdir() }));
    await this.d.refresh().catch(() => undefined);
    const now = this.d.claude();
    const after = versionOf(now);
    this.seen = installKey(now);
    this.set({ current: after });
    const detail = ran.ok ? undefined : ran.detail;
    const why = (key: string, vars: Record<string, string> = {}): ClaudeUpdateResult => this.failed(ran.ok ? t(key, vars) : (ran.reason ?? ran.error), detail);
    if (!after) return why('claudeUpdate.reason.unreadable');
    if (after === before) return why('claudeUpdate.reason.unchanged', { current: before });
    if (compareVersions(after, before!) < 0) return why('claudeUpdate.reason.older', { version: after });
    if (!inRange(after, SUPPORTED_CLAUDE.min, SUPPORTED_CLAUDE.maxExclusive)) return this.failed(t('claudeUpdate.reason.outOfRange', { version: after }), detail);
    this.set({ state: 'upToDate', latest: compareVersions(after, latest!) > 0 ? after : latest, error: null, detail: undefined });
    this.d.notice(t('claudeUpdate.done', { version: after }));
    return { ok: true };
  }

  private refusal(state: ClaudeUpdateState, latest: string | null): string {
    if (state === 'unknown') return t('claude.unreadable', checkAgainVars());
    return t(state === 'upToDate' ? 'claudeUpdate.upToDate' : state === 'disabled' ? 'claudeUpdate.disabled' : state === 'unsupported' ? 'claudeUpdate.unsupported' : state === 'limited' ? 'claudeUpdate.limited' : 'claudeUpdate.checkFailed', { latest: latest ?? '' });
  }
}
