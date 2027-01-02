import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { spawnProcess, type Spawner } from '../system/exec';
import { killTree } from '../system/kill-tree';
import { StreamParser, type ClaudeEvent } from './stream';
import { isContextFullText, isSignedOutFailure, modelNeedsNewer, outcomeOf } from './result-outcome';
import type { DocumentAttachment, ImageAttachment } from '../../shared/types';
import type { RateLimitInfo } from '../../shared/usage';

export interface ClaudeSessionOptions {
  claudePath: string;
  cwd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  spawner?: Spawner;
  /** Tests: the platform whose process-tree and spawn rules apply (default: this one). */
  platform?: NodeJS.Platform;
  /** How long a held result waits, with the stream silent, before it counts as the message's own (ms, default `HOLD_MS`). */
  holdMs?: number;
  /** How long a pending report waits with no stream event before it is given up (ms, default `REPORT_IDLE_MS`). */
  reportIdleMs?: number;
  /** How long a message with no lifecycle state waits, with the stream silent, after a turn end that did not name it before it counts as answered (ms, default `ABSORBED_MS`). */
  absorbedMs?: number;
  /** How long an open turn may be silent before it stops counting as running (ms, default `TURN_IDLE_MS`). */
  turnIdleMs?: number;
  /** True while a permission card or a question of this chat is open: the turn is silent because it waits for the user, so that time does not count towards the idle limit. */
  waitsForUser?: () => boolean;
}

export interface TurnEnd {
  text: string;
  /** Where in `text` a text block starts: 0, then each first block after a tool ran (ascending). Absent when `text` is empty. */
  blockStarts?: number[];
  isError: boolean;
  resultText: string;
  /** The turn stopped because the context was full: Claude Code's own text about it (it is not part of `text`). */
  contextFull?: string;
  /** The messages (their uuids, in write order) this turn end answers: one, or several when Claude Code absorbed them into one turn. */
  uuids: string[];
  /** The turn failed on a usage limit (HTTP 429, or the last `rate_limit_event` said `rejected`). Absent otherwise. */
  limit?: LimitStop;
  /** The turn failed and there is no error text to show: say this in the app's own words. */
  stopped?: 'maxTurns' | 'unfinished';
  /** The turn ended with its answer, but Claude Code marked it because some actions did not run. */
  actionsNotRun?: true;
  /**
   * `text` without the synthetic message that repeats `resultText`, for a failure whose error bar shows that text.
   * Absent when `text` holds no such message.
   */
  withoutError?: { text: string; blockStarts?: number[] };
  /** The turn failed with an HTTP status that the same request would get again (see `SAME_AGAIN_STATUSES`). */
  noRetry?: true;
  /** The turn failed because this Claude Code is too old for the model (see `modelNeedsNewer`). */
  needsUpdate?: { had?: string; required?: string };
  /** The turn failed because Claude Code is not signed in (see `isSignedOutFailure`). */
  signedOut?: true;
  /** The turn failed with no result (the process exited or did not start): `resultText` is its stderr. */
  fromStderr?: true;
}

/** API statuses that refuse the request itself: sending it again fails the same way. */
const SAME_AGAIN_STATUSES = new Set([400, 413, 422]);

/** One text block of a turn that was not streamed. */
interface Block {
  text: string;
  /** The first block after a tool ran. */
  opens: boolean;
  /** Claude Code wrote it, not the model. */
  synthetic: boolean;
}

/** The blocks as one text, with where its blocks start (see `TurnEnd.blockStarts`). */
function joinBlocks(blocks: readonly Block[]): { text: string; blockStarts?: number[] } {
  let text = '';
  const blockStarts: number[] = [];
  blocks.forEach((b, i) => {
    if (i > 0) text += '\n\n';
    if (i === 0 || b.opens) blockStarts.push(text.length);
    text += b.text;
  });
  return text ? { text, blockStarts } : { text };
}

/** Which limit stopped a turn and when it resets (each null when Claude Code did not say). */
export interface LimitStop {
  limitType: string | null;
  resetsAt: string | null;
}

/** The limit a failed result ran into, or null when it is another error. */
export function limitStop(apiErrorStatus: number | null, info: RateLimitInfo | null): LimitStop | null {
  const rejected = info?.status === 'rejected';
  if (apiErrorStatus !== 429 && !rejected) return null;
  if (!info) return { limitType: null, resetsAt: null };
  const w = info.windows.find((x) => x.status === 'rejected') ?? info.windows.find((x) => x.key === info.limitType);
  return { limitType: info.limitType ?? w?.key ?? null, resetsAt: info.resetsAt ?? w?.resetsAt ?? null };
}

/**
 * A reply in a turn Claude Code started on its own, not for a message the app wrote: a background task or agent
 * finished (`task_notification`), or a notice left over from the previous process on `--resume`. Its `result` does
 * not end the app's turn.
 */
export interface Aside {
  text: string;
  /** See `TurnEnd.blockStarts`. */
  blockStarts?: number[];
  /** See `TurnEnd.contextFull`. */
  contextFull?: string;
  /** The turn failed (other than on a full context): what the thread needs to say so, as for a turn end. */
  failure?: Pick<TurnEnd, 'resultText' | 'limit' | 'stopped' | 'withoutError' | 'needsUpdate' | 'signedOut' | 'fromStderr'>;
}

/** The aside of a result that was no message's, or null when there is nothing to show. `sayFailure`: carry its failure. */
function asideOf(r: Omit<TurnEnd, 'uuids'>, sayFailure: boolean): Aside | null {
  const failure: Aside['failure'] = sayFailure && r.isError && !r.contextFull
    ? { resultText: r.resultText, ...(r.limit ? { limit: r.limit } : {}), ...(r.stopped ? { stopped: r.stopped } : {}), ...(r.withoutError ? { withoutError: r.withoutError } : {}), ...(r.needsUpdate ? { needsUpdate: r.needsUpdate } : {}), ...(r.signedOut ? { signedOut: r.signedOut } : {}), ...(r.fromStderr ? { fromStderr: r.fromStderr } : {}) }
    : undefined;
  if (!r.text && !r.contextFull && !failure) return null;
  return { text: r.text, ...(r.blockStarts ? { blockStarts: r.blockStarts } : {}), ...(r.contextFull ? { contextFull: r.contextFull } : {}), ...(failure ? { failure } : {}) };
}

/**
 * A result that may not be the message's own (it arrived while the message was still `queued`, or it is an empty
 * result of no model call, `num_turns` 0) is held until the stream decides: `started` (it was a turn of Claude Code's
 * own: an aside), `completed` (it was the message's), a later result, or, for an empty one, any sign of the model
 * working (then it is dropped). Only when the stream stays silent this long after it, and the message is not
 * `started`, does it count as the message's, so a message never stays busy for ever.
 */
export const HOLD_MS = 5000;

/**
 * Older Claude Code may absorb a message into a running turn without any `command_lifecycle` event. After a result that
 * (by the no-lifecycle fallback) ends only the oldest message, the others with no state stay pending; if the stream is
 * silent for this long (and no turn is open) they are answered with an empty turn end (no text, not an error: the
 * thread shows its "no reply" line), so nothing stays busy for ever.
 */
export const ABSORBED_MS = 15_000;

/** A pending report with no stream event at all for this long is given up (ms). */
export const REPORT_IDLE_MS = 120_000;

/**
 * An open turn with no stream event for this long no longer counts as running (`turnActive`, ms), so whatever waits for it
 * never waits for ever. Long on purpose: a foreground shell command is silent for at most 10 minutes and a compaction for
 * some minutes. Nothing is stopped.
 */
export const TURN_IDLE_MS = 15 * 60_000;
/** The idle limit is counted in this many looks, so that `waitsForUser` is seen during it and not only at its end. */
const TURN_IDLE_LOOKS = 15;

/** Final statuses of a background agent after which Claude Code reports on it. */
const REPORTED_STATUSES = new Set(['completed', 'failed', 'error']);

/**
 * The content of a user message: the plain text when there are no images and no documents, else the document blocks
 * (PDFs), the image blocks, then the text block (left out when the text is empty).
 */
export function userContent(text: string, images?: ImageAttachment[], documents?: DocumentAttachment[]): string | Array<Record<string, unknown>> {
  if ((!images || images.length === 0) && (!documents || documents.length === 0)) return text;
  const blocks: Array<Record<string, unknown>> = (documents ?? []).map((doc) => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: doc.data }, title: doc.title }));
  for (const img of images ?? []) blocks.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
  if (text) blocks.push({ type: 'text', text });
  return blocks;
}

/** One line of Claude Code's stream-json input (the uuid comes back in `command_lifecycle` events). */
export function userLine(text: string, images?: ImageAttachment[], uuid?: string, documents?: DocumentAttachment[]): string {
  return JSON.stringify({ type: 'user', ...(uuid ? { uuid } : {}), message: { role: 'user', content: userContent(text, images, documents) } }) + '\n';
}

/** How long after SIGTERM a process that is still alive gets SIGKILL. */
const KILL_AFTER_MS = 4000;

/** Signals the child's whole process group (the child is spawned detached, so its pid is the group id; on Windows its tree is ended); falls back to the child alone. */
function killGroup(child: ChildProcess, sig: NodeJS.Signals, platform: NodeJS.Platform = process.platform): void {
  const pid = child.pid;
  if (pid && killTree(pid, sig, { platform })) return; // else: no such group (already gone) or not allowed: signal the child itself
  try {
    child.kill(sig);
  } catch {
    // already gone
  }
}

/** One long-lived claude process. Every message is written at once; Claude Code absorbs it into the running turn or gives it a turn of its own. */
export class ClaudeSession extends EventEmitter {
  private child: ChildProcess | null = null;
  private parser = new StreamParser();
  private _sessionId: string | null = null;
  private _model: string | null = null;
  /** The last `rate_limit_event` of this process. */
  private lastLimit: RateLimitInfo | null = null;
  private _lastStderr = '';
  private args: string[];
  private deltas: string[] = [];
  /** A tool ran since the last text: the next text starts a new paragraph. */
  private needSep = false;
  /** `TurnEnd.blockStarts` of the joined `deltas`, and their length so far. */
  private deltaStarts: number[] = [];
  private deltaLength = 0;
  private blocks: Block[] = [];
  /** The version the process said it runs, in its last init message. */
  private claudeVersion: string | null = null;
  /** A tool ran since the last block (like `needSep`, which the deltas clear before their block arrives). */
  private blockSep = false;
  /** Claude Code's "context full" text of the turn, when it came as a synthetic message (kept out of `blocks`). */
  private fullBlock: string | null = null;
  /**
   * The messages written and not answered yet, in write order: each one's uuid (sent with it) and the last
   * `command_lifecycle` state seen for it (`queued`, `started`, `completed`; null before any).
   */
  private pending: Array<{ uuid: string; state: string | null }> = [];
  /** A result not yet known to be the message's own or an aside (see `HOLD_MS`). */
  private held: (Omit<TurnEnd, 'uuids'> & { empty: boolean; seq: number; timer: ReturnType<typeof setTimeout> }) | null = null;
  /** Counts stream events, so the hold can tell whether anything happened since it began. */
  private seq = 0;
  /** A turn is running on the stream: an init arrived after the last result. */
  private turnOpen = false;
  /** When the open turn started (null with no open turn). */
  private turnOpenedTime: Date | null = null;
  /** The open turn has been silent for the whole idle limit; any later stream event clears it. */
  private turnStalled = false;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Background agents whose report has not ended yet, by task id, oldest first. `folded`: the notification came while
   * our own message's turn ran (or that turn started after it), so that turn's end carries the report. `ends`: turns
   * that ended since the notification without carrying it. A report never outlives the second such turn end, and at
   * an init only the oldest waiting one survives once a turn has ended without it (see `turnEndedFor`, `initFor`).
   */
  private readonly reports = new Map<string, { folded: boolean; ends: number }>();
  /** Clears `reports` after REPORT_IDLE_MS without any stream event: a report that never comes must not count for ever. */
  private reportTimer: ReturnType<typeof setTimeout> | null = null;
  /** Answers the messages that never got a lifecycle state after a fallback turn end (see `ABSORBED_MS`). */
  private absorbedTimer: ReturnType<typeof setTimeout> | null = null;
  /** The init message lists `interrupt_cancel_queued_v1`: an interrupt can withdraw the messages still queued (see `cancelQueued`). */
  private cancelQueuedOk = false;
  /** Control requests written and not answered yet, by request id. */
  private readonly controlWaiters = new Map<string, (cancelled: string[] | null) => void>();
  private exitWaiters: Array<() => void> = [];
  private idleWaiters: Array<() => void> = [];

  constructor(private readonly o: ClaudeSessionOptions) {
    super();
    this.args = o.args;
  }

  get busy(): boolean {
    return this.pending.length > 0;
  }
  /** A turn runs on the stream, a message's or one Claude Code started on its own (an init arrived and no result yet). */
  get turnRunning(): boolean {
    return this.turnOpen;
  }
  /** When the open turn started, or null when no turn is open. */
  get turnOpenedAt(): Date | null {
    return this.turnOpenedTime;
  }
  /** A turn is open and has not been silent for the idle limit (see `TURN_IDLE_MS`): work that an action would cut. */
  get turnActive(): boolean {
    return this.turnOpen && !this.turnStalled;
  }
  /** The last lifecycle state of a pending message (null: none seen yet); undefined when the message is not pending. */
  stateOf(uuid: string): string | null | undefined {
    return this.pending.find((p) => p.uuid === uuid)?.state;
  }
  /**
   * Where a pending message is, from Claude Code's own `command_lifecycle` events only: `queued` (waiting in its queue),
   * `taken` (the running turn absorbed it, or its own turn started). null when the message is not pending or Claude Code
   * has said nothing about it (an older version sends no lifecycle events): never guessed.
   */
  messageState(uuid: string): 'queued' | 'taken' | null {
    const p = this.pending.find((x) => x.uuid === uuid);
    if (!p) return null;
    if (p.state === 'started' || p.state === 'completed') return 'taken';
    if (p.state === 'queued') return 'queued';
    // Written, no event yet: queued once lifecycle events are known to flow for this process (see `allQueued`).
    return p.state === null && this.pending.some((x) => x.state !== null) ? 'queued' : null;
  }
  /** This process says it can withdraw queued messages (`interrupt_cancel_queued_v1` in its init capabilities). */
  get canCancelQueued(): boolean {
    return this.cancelQueuedOk && this.child !== null;
  }
  /**
   * Interrupts the running turn and withdraws every message still waiting in Claude Code's queue (a stream-json
   * `control_request` of subtype `interrupt` with `cancel_queued`). Never restarts the process. Resolves with the uuids
   * Claude Code's `control_response` lists as cancelled, or null when it cannot be asked or no answer came in time.
   */
  cancelQueued(timeoutMs = 5000): Promise<string[] | null> {
    const stdin = this.child?.stdin;
    if (!this.canCancelQueued || !stdin) return Promise.resolve(null);
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.controlWaiters.delete(requestId);
        resolve(null);
      }, timeoutMs);
      this.controlWaiters.set(requestId, (cancelled) => {
        clearTimeout(timer);
        resolve(cancelled);
      });
      stdin.write(JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'interrupt', cancel_queued: true } }) + '\n');
    });
  }
  get sessionId(): string | null {
    return this._sessionId;
  }
  /** The resolved model id of the latest init message (null before one arrived). */
  get model(): string | null {
    return this._model;
  }
  /**
   * A background agent's notification arrived and the turn that reports on it has not ended yet (an aside, or folded
   * into the turn in flight). Read by the renderer so a finished dispatch is not "seen" before its report.
   */
  get reportPending(): boolean {
    return this.reports.size > 0;
  }
  get running(): boolean {
    return this.child !== null;
  }
  get lastStderr(): string {
    return this._lastStderr;
  }

  setArgs(args: string[]): void {
    this.args = args;
  }

  /** Writes the message to Claude Code at once (the process starts first if there is none) and returns its uuid. */
  send(text: string, images?: ImageAttachment[], documents?: DocumentAttachment[]): string {
    const uuid = randomUUID();
    if (!this.child && !this.spawnChild()) {
      this.emit('turn-end', { text: '', isError: true, resultText: this._lastStderr, fromStderr: true, uuids: [uuid] } satisfies TurnEnd);
      this.emit('exit', { code: null, duringTurn: false });
      this.emitState();
      return uuid;
    }
    // Text already collected belongs to a turn Claude Code started on its own and is still running: it is kept, and
    // ends as an aside (that turn's result) or in this reply (the message is absorbed into that turn).
    // The uuid comes back in `command_lifecycle` events, which tell this message's turn from one Claude Code starts on its own.
    this.pending.push({ uuid, state: null });
    this.child?.stdin?.write(userLine(text, images, uuid, documents));
    this.emitState();
    return uuid;
  }

  /** Respawn the process if it is not running. */
  restart(): void {
    if (!this.child) this.spawnChild();
    this.emitState();
  }

  idle(): Promise<void> {
    if (this.pending.length === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  /**
   * Ends stdin, then SIGTERM after `graceMs`, then SIGKILL `KILL_AFTER_MS` later if the process is still there.
   * Resolves once the child has exited.
   */
  stop(graceMs = 3000): Promise<void> {
    const child = this.child;
    if (!child) return Promise.resolve();
    return new Promise((resolve) => {
      this.exitWaiters.push(resolve);
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      const timer = setTimeout(() => {
        if (this.child !== child) return;
        killGroup(child, 'SIGTERM', this.o.platform);
        killTimer = setTimeout(() => {
          if (this.child === child) killGroup(child, 'SIGKILL', this.o.platform);
        }, KILL_AFTER_MS);
      }, graceMs);
      this.exitWaiters.push(() => {
        clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
      });
      try {
        child.stdin?.end();
      } catch {
        // already closed
      }
    });
  }

  private emitState(): void {
    this.emit('state', { busy: this.busy, pending: this.pending.length });
    if (this.pending.length === 0) {
      const w = this.idleWaiters;
      this.idleWaiters = [];
      w.forEach((r) => r());
    }
  }

  private spawnChild(): boolean {
    const spawner = this.o.spawner ?? spawnProcess;
    let child: ChildProcess;
    try {
      child = spawner(this.o.claudePath, this.args, {
        cwd: this.o.cwd,
        env: this.o.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        // Its own process group, so stop() can end the tools it started too. Not on Windows: detached opens a console there, and taskkill /T ends the tree.
        detached: (this.o.platform ?? process.platform) !== 'win32',
      });
    } catch (e) {
      this._lastStderr = String(e instanceof Error ? e.message : e).slice(-2048);
      return false;
    }
    this.child = child;
    this.parser = new StreamParser();
    this.resetText();
    this.closeTurn();
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (c: string) => this.handleEvents(this.parser.feed(c)));
    child.stdout?.on('end', () => this.handleEvents(this.parser.flush()));
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (c: string) => {
      this._lastStderr = (this._lastStderr + c).slice(-2048);
    });
    child.stdin?.on('error', () => {
      // process gone; the exit handler reports it
    });
    let done = false;
    const onGone = (code: number | null) => {
      if (done) return;
      done = true;
      this.handleExit(child, code);
    };
    child.on('error', (e) => {
      this._lastStderr = (this._lastStderr + String(e.message)).slice(-2048);
      onGone(null);
    });
    child.on('close', (code) => onGone(code));
    return true;
  }

  /** No turn is open: its start, its stalled mark and its idle timer go. */
  private closeTurn(): void {
    this.turnOpen = false;
    this.turnOpenedTime = null;
    this.turnStalled = false;
    this.clearTurnTimer();
  }

  private clearTurnTimer(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
  }

  /**
   * (Re)starts the idle limit of the open turn, `silent` looks into it. A look that finds the turn waiting for the user
   * sets the count back to 0: after an answer the limit starts over within one step.
   */
  private armTurnTimer(silent = 0): void {
    this.clearTurnTimer();
    if (!this.turnOpen || !this.child) return;
    const step = Math.ceil((this.o.turnIdleMs ?? TURN_IDLE_MS) / TURN_IDLE_LOOKS);
    this.turnTimer = setTimeout(() => this.onTurnIdle(silent), step);
    this.turnTimer.unref?.();
  }

  private onTurnIdle(silent: number): void {
    this.turnTimer = null;
    const looks = this.o.waitsForUser?.() ? 0 : silent + 1;
    if (looks < TURN_IDLE_LOOKS) return this.armTurnTimer(looks);
    // Only the count changes: holds, reports and messages go on as they are. The state says so, and listeners look again.
    this.turnStalled = true;
    this.emitState();
  }

  private resetText(): void {
    this.deltas = [];
    this.blocks = [];
    this.fullBlock = null;
    this.needSep = false;
    this.deltaStarts = [];
    this.deltaLength = 0;
    this.blockSep = false;
  }

  private pushDelta(text: string): void {
    this.deltas.push(text);
    this.deltaLength += text.length;
  }

  /** The text of the turn so far, with where its blocks start. */
  private collected(): { text: string; blockStarts?: number[] } {
    if (this.deltas.length === 0) return joinBlocks(this.blocks);
    const text = this.deltas.join('');
    return text ? { text, blockStarts: [...this.deltaStarts] } : { text };
  }

  /** `TurnEnd.withoutError` for a failed result with this text. Synthetic messages are never streamed, so only blocks can hold one. */
  private withoutError(resultText: string): TurnEnd['withoutError'] {
    if (this.deltas.length > 0) return undefined;
    const rest = this.blocks.filter((b) => !b.synthetic || b.text.trim() !== resultText.trim());
    return rest.length < this.blocks.length ? joinBlocks(rest) : undefined;
  }

  /** Ends the turn for these messages with this result: they leave `pending` (the others stay). */
  private endTurn(r: Omit<TurnEnd, 'uuids'>, msgs: Array<{ uuid: string }>): void {
    this.dropHeld();
    this.clearAbsorbed();
    // Our turn carried the reports folded into it.
    this.updateReports(() => {
      for (const [id, x] of this.reports) if (x.folded) this.reports.delete(id);
      this.turnEndedFor();
    });
    const uuids = msgs.map((m) => m.uuid);
    this.pending = this.pending.filter((p) => !uuids.includes(p.uuid));
    this.emit('turn-end', { ...r, uuids } satisfies TurnEnd);
    this.emitState();
  }

  /** The messages a result answers: the ones Claude Code started or finished (only the finished ones for an empty result of no model call). */
  private takenBy(noModelCall: boolean): Array<{ uuid: string; state: string | null }> {
    return this.pending.filter((p) => p.state === 'completed' || (!noModelCall && p.state === 'started'));
  }

  /**
   * Every message is still waiting in Claude Code's queue. A message just written has no state until its `queued`
   * arrives, so once lifecycle events are known to flow (some message has a state) null counts as queued; with no
   * state at all (older Claude Code) it does not, and the fallback applies.
   */
  private allQueued(): boolean {
    if (this.pending.length === 0) return false;
    const flowing = this.pending.some((p) => p.state !== null);
    return this.pending.every((p) => p.state === 'queued' || (flowing && p.state === null));
  }

  private clearAbsorbed(): void {
    if (this.absorbedTimer) clearTimeout(this.absorbedTimer);
    this.absorbedTimer = null;
  }

  /** Arms the guard for messages with no lifecycle state that a fallback turn end left pending. */
  private armAbsorbed(): void {
    this.clearAbsorbed();
    if (!this.pending.some((p) => p.state === null)) return;
    const seq = this.seq;
    this.absorbedTimer = setTimeout(() => this.onAbsorbedTimeout(seq), this.o.absorbedMs ?? ABSORBED_MS);
    this.absorbedTimer.unref?.();
  }

  private onAbsorbedTimeout(seq: number): void {
    this.absorbedTimer = null;
    if (this.turnOpen || this.seq !== seq) return this.armAbsorbed(); // activity: wait again
    const msgs = this.pending.filter((p) => p.state === null);
    if (msgs.length === 0) return;
    // Empty text, not an error: the messages were most likely absorbed into the turn that just ended.
    this.endTurn({ text: '', isError: false, resultText: '' }, msgs);
  }

  private dropHeld(): void {
    if (this.held) clearTimeout(this.held.timer);
    this.held = null;
  }

  /**
   * The held result was a turn of Claude Code's own: shown as an aside (when it has something to show); the message's
   * turn goes on. `sayFailure` false (the process exited): text only, the turn end that follows says the error.
   */
  private releaseHeldAsAside(sayFailure = true): void {
    const h = this.held;
    if (!h) return;
    this.dropHeld();
    // Tells the thread that the tool calls seen since the message was written were that turn's, text or not.
    this.emit('own-turn-end');
    this.ownTurnEnded();
    const aside = asideOf(h, sayFailure);
    if (aside) this.emit('aside', aside);
  }

  /** The held result was the messages' own: the turn ends with it, for the started or finished ones, or the oldest when none is (`onlyOldest`: the oldest only, after the hold). */
  private endWithHeld(onlyOldest = false): void {
    const h = this.held;
    if (!h) return;
    const taken = onlyOldest ? [] : this.pending.filter((p) => p.state === 'started' || p.state === 'completed');
    const msgs = taken.length > 0 ? taken : this.pending.slice(0, 1);
    this.endTurn({ text: h.text, ...(h.blockStarts ? { blockStarts: h.blockStarts } : {}), isError: h.isError, resultText: h.resultText, ...(h.limit ? { limit: h.limit } : {}), ...(h.stopped ? { stopped: h.stopped } : {}), ...(h.actionsNotRun ? { actionsNotRun: h.actionsNotRun } : {}), ...(h.contextFull ? { contextFull: h.contextFull } : {}), ...(h.withoutError ? { withoutError: h.withoutError } : {}), ...(h.noRetry ? { noRetry: h.noRetry } : {}), ...(h.needsUpdate ? { needsUpdate: h.needsUpdate } : {}), ...(h.signedOut ? { signedOut: h.signedOut } : {}) }, msgs);
  }

  /** `empty`: a result of no model call, which any later sign of work cancels. */
  private hold(r: Omit<TurnEnd, 'uuids'>, empty: boolean): void {
    this.releaseHeldAsAside(); // a second unclear result: the first one was not the message's
    const timer = setTimeout(() => this.onHoldTimeout(), this.o.holdMs ?? HOLD_MS);
    timer.unref?.();
    this.held = { ...r, empty, seq: this.seq, timer };
  }

  /**
   * The fallback, so a message never stays busy for ever. The wait goes on (another `holdMs`) while the session is
   * visibly active: a turn is open (an init since the last result: a longer turn of Claude Code's own while the message
   * is still queued), Claude Code said the message started, or anything arrived since the last check. Only after a
   * silent window does the held result become the message's own.
   */
  private onHoldTimeout(): void {
    const h = this.held;
    if (!h) return;
    if (this.turnOpen || this.pending.some((p) => p.state === 'started') || this.seq !== h.seq) {
      h.seq = this.seq;
      h.timer = setTimeout(() => this.onHoldTimeout(), this.o.holdMs ?? HOLD_MS);
      h.timer.unref?.();
      return;
    }
    this.endWithHeld(true);
  }

  /** The model is working on the message: a held empty result (no model call) was not its answer. */
  private cancelEmptyHeld(): void {
    if (this.held?.empty && !this.allQueued()) this.releaseHeldAsAside();
  }

  /** Every message is still waiting in Claude Code's queue (or a result is held): text now belongs to a turn of its own, not streamed. */
  private get waitingInQueue(): boolean {
    return this.held !== null || this.allQueued();
  }

  /** Changes `reports` and tells the thread when `reportPending` flips; (re)arms the idle timer while one is pending. */
  private updateReports(change: () => void): void {
    const before = this.reports.size > 0;
    change();
    const after = this.reports.size > 0;
    if (this.reportTimer) clearTimeout(this.reportTimer);
    this.reportTimer = null;
    if (after) {
      this.reportTimer = setTimeout(() => this.updateReports(() => this.reports.clear()), this.o.reportIdleMs ?? REPORT_IDLE_MS);
      this.reportTimer.unref?.();
    }
    if (before !== after) this.emit('report-pending', after);
  }

  /** A turn Claude Code started on its own ended (with text or not): it was the report on the oldest notification not folded into ours. */
  private ownTurnEnded(): void {
    const first = [...this.reports].find(([, x]) => !x.folded);
    this.updateReports(() => {
      if (first) this.reports.delete(first[0]);
      this.turnEndedFor();
    });
  }

  /** A turn ended (of any kind): the reports it did not carry count it; one that saw two such ends is given up. */
  private turnEndedFor(): void {
    for (const [id, x] of this.reports) if (++x.ends >= 2) this.reports.delete(id);
  }

  /** A turn starts: it can report on the oldest waiting notification only; others that already saw a turn end are given up. */
  private initFor(): void {
    const oldest = [...this.reports].find(([, x]) => !x.folded)?.[0];
    for (const [id, x] of this.reports) if (id !== oldest && !x.folded && x.ends >= 1) this.reports.delete(id);
  }

  private handleEvents(events: ClaudeEvent[]): void {
    if (events.length === 0) return;
    const wasStalled = this.turnStalled;
    this.turnStalled = false;
    for (const ev of events) {
      this.seq++;
      if (this.reports.size > 0) this.updateReports(() => undefined);
      switch (ev.kind) {
        case 'activity':
          this.cancelEmptyHeld();
          break;
        case 'init':
          if (this.reports.size > 0) this.updateReports(() => this.initFor());
          if (!this.turnOpen) this.turnOpenedTime = new Date();
          this.turnOpen = true;
          this._sessionId = ev.sessionId;
          if (ev.model) this._model = ev.model;
          if (ev.claudeVersion) this.claudeVersion = ev.claudeVersion;
          this.cancelQueuedOk = ev.capabilities.includes('interrupt_cancel_queued_v1');
          this.emit('init', ev.sessionId, ev.model, ev.mcpFailed, ev.mcpServers, ev.scratchpad ?? null);
          // A turn of Claude Code's own starts (no message waits): the state says it runs.
          if (!this.busy) this.emitState();
          break;
        case 'permission-mode':
          this.emit('permission-mode', ev.mode, ev.offBy);
          break;
        case 'text-delta':
          this.cancelEmptyHeld();
          // Between turns the text is kept too (not streamed): a turn Claude Code starts on its own ends as an aside.
          // While the message waits in Claude Code's queue the text is another turn's: kept, not streamed as this reply.
          if (this.deltas.length === 0) this.deltaStarts.push(0);
          else if (this.needSep) {
            this.pushDelta('\n\n');
            this.deltaStarts.push(this.deltaLength);
            if (this.busy && !this.waitingInQueue) this.emit('delta', '\n\n');
          }
          this.needSep = false;
          this.pushDelta(ev.text);
          if (this.busy && !this.waitingInQueue) this.emit('delta', ev.text);
          break;
        case 'assistant-text':
          this.cancelEmptyHeld();
          if (ev.synthetic && isContextFullText(ev.text)) {
            this.fullBlock = ev.text;
            break;
          }
          this.blocks.push({ text: ev.text, opens: this.blockSep, synthetic: ev.synthetic === true });
          this.blockSep = false;
          break;
        case 'sub-activity':
        case 'task-started':
        case 'task-progress':
        case 'nested-started':
        case 'nested-activity':
        case 'sub-tool-result':
        case 'background-tasks':
          this.emit('stream', ev);
          break;
        case 'sub-tool-use':
          if (this.busy) this.emit('sub-tool', ev.name, ev.input);
          break;
        case 'task-ended':
          // Only a background top-level agent that finished (not one stopped) gets a report turn of its own.
          if (ev.notification && ev.topLevel && ev.background && REPORTED_STATUSES.has(ev.status) && this.child && !this.reports.has(ev.taskId)) {
            // Folded only when Claude Code has said our message started: right after a write its state is not known yet.
            const folded = this.busy && this.pending.some((p) => p.state === 'started') && !this.held;
            this.updateReports(() => this.reports.set(ev.taskId, { folded, ends: 0 }));
          }
          this.emit('stream', ev);
          break;
        case 'tool-use':
          this.cancelEmptyHeld();
          this.emit('stream', ev);
          this.needSep = true;
          this.blockSep = true;
          if (!this.busy) break;
          this.emit('tool', ev.name, ev.input, ev.id);
          break;
        case 'tool-result':
          this.cancelEmptyHeld();
          this.emit('stream', ev);
          if (this.busy) this.emit('tool-result', ev.id, ev.isError);
          break;
        case 'control-response': {
          const done = this.controlWaiters.get(ev.requestId);
          this.controlWaiters.delete(ev.requestId);
          done?.(ev.ok ? ev.cancelled : null);
          break;
        }
        case 'command': {
          const msg = this.pending.find((p) => p.uuid === ev.uuid);
          if (!msg) break;
          // Withdrawn while it still waited: it leaves at once and never gets a turn (one that Claude Code had started ends with the interrupted turn's result).
          if (ev.state === 'cancelled' && msg.state !== 'started' && msg.state !== 'completed') {
            this.pending = this.pending.filter((p) => p !== msg);
            this.emit('cancelled', ev.uuid);
            this.emitState();
            break;
          }
          const changed = msg.state !== ev.state;
          msg.state = ev.state;
          // Claude Code started the message: a held result was a turn of its own. It finished it: the held result was its.
          if (ev.state === 'started') {
            this.releaseHeldAsAside();
            // Notifications that got no turn of their own before our message started are folded into its turn.
            if ([...this.reports.values()].some((x) => !x.folded)) this.updateReports(() => this.reports.forEach((x) => (x.folded = true)));
          }
          // A completed message with no result held yet only records the state: a later result ends the turn (an absorbed message).
          else if (ev.state === 'completed' && this.held) {
            this.endWithHeld();
            break;
          }
          if (changed) this.emitState();
          break;
        }
        case 'compacted':
          // Claude Code shrank the context inside the running turn: only a notice, the turn goes on (a compaction can be silent for minutes; only the long idle limit `TURN_IDLE_MS` watches an open turn, and it stops nothing).
          this.emit('compacted', ev.trigger, ev.preTokens);
          break;
        case 'rate-limit':
          this.lastLimit = ev.info;
          this.emit('rate-limit', ev.info);
          break;
        case 'result': {
          this.turnOpen = false;
          this.turnOpenedTime = null;
          this.emit('stream', ev);
          // The context size after the last model call of this result (a turn's end or an aside), no turn accounting.
          if (ev.contextTokens !== null) this.emit('context', ev.contextTokens);
          if (ev.sessionId) this._sessionId = ev.sessionId;
          const collected = this.collected();
          const { text } = collected;
          const modelBlocks = this.blocks.filter((b) => !b.synthetic).map((b) => b.text);
          const outcome = outcomeOf(ev, modelBlocks);
          // A result that ends with the model's own words is a reply that quotes the text, not the failure.
          const contextFull = this.fullBlock ?? (isContextFullText(ev.text) && !modelBlocks.join('').trim().endsWith(ev.text.trim()) ? ev.text : null);
          const failed = contextFull !== null || (outcome !== 'ok' && outcome !== 'answered');
          const limit = failed ? limitStop(ev.apiErrorStatus ?? null, this.lastLimit) : null;
          // The bar shows the result (or, for a limit, says it in the app's words) only for these failures.
          const withoutError = contextFull === null && (outcome === 'error' || limit) ? this.withoutError(ev.text) : undefined;
          // Only the failure's own text: a model that quotes the sentence did not fail on it.
          const tooOld = contextFull === null && outcome === 'error' && !limit && !modelBlocks.join('').trim().endsWith(ev.text.trim()) ? modelNeedsNewer(ev.text) : null;
          const signedOut = contextFull === null && outcome === 'error' && !limit && !modelBlocks.join('').trim().endsWith(ev.text.trim()) && isSignedOutFailure(ev.text, ev.apiErrorStatus);
          this.resetText();
          const r: Omit<TurnEnd, 'uuids'> = { ...collected, isError: failed, resultText: contextFull ?? ev.text };
          if (contextFull !== null) r.contextFull = contextFull;
          if (outcome === 'maxTurns' || outcome === 'unfinished') r.stopped = outcome;
          if (outcome === 'answered' && ev.denials) r.actionsNotRun = true;
          if (limit) r.limit = limit;
          if (withoutError) r.withoutError = withoutError;
          if (signedOut) r.signedOut = true;
          if (tooOld) r.needsUpdate = { ...(this.claudeVersion ? { had: this.claudeVersion } : {}), ...tooOld };
          if (failed && SAME_AGAIN_STATUSES.has(ev.apiErrorStatus ?? 0)) r.noRetry = true;
          if (!this.busy) {
            // A turn Claude Code started on its own while the app waits for nothing: its reply is shown.
            this.ownTurnEnded();
            const aside = asideOf(r, true);
            if (aside) this.emit('aside', aside);
            this.emitState();
            break;
          }
          // An empty result of no model call (a leftover notice on --resume) answers nothing that was only started.
          const noModelCall = !failed && !text && !ev.text && ev.numTurns === 0;
          // The messages Claude Code started or finished (an absorbed message completes before the result) are answered.
          const taken = this.takenBy(noModelCall);
          if (taken.length > 0) {
            this.releaseHeldAsAside();
            this.endTurn(r, taken);
            break;
          }
          // Every message still queued, or an empty result of no model call: wait for the lifecycle.
          const allQueued = this.allQueued();
          if (allQueued || noModelCall) {
            this.hold(r, noModelCall && !allQueued);
            break;
          }
          // No lifecycle seen for the oldest message: it is the one this result answers.
          this.releaseHeldAsAside();
          this.endTurn(r, this.pending.slice(0, 1));
          this.armAbsorbed();
          break;
        }
      }
    }
    // Once per batch, not per event: the idle limit of an open turn starts over.
    this.armTurnTimer();
    // The turn counts again.
    if (wasStalled && this.turnOpen) this.emitState();
  }

  private handleExit(child: ChildProcess, code: number | null): void {
    if (this.child !== child) return;
    this.handleEvents(this.parser.flush());
    this.child = null;
    this.cancelQueuedOk = false;
    for (const [id, done] of this.controlWaiters) {
      this.controlWaiters.delete(id);
      done(null);
    }
    if (this.reports.size > 0 || this.reportTimer) this.updateReports(() => this.reports.clear());
    const duringTurn = this.busy;
    // A turn of Claude Code's own that the exit cut: its text is read before it is reset below.
    const cut = !duringTurn && this.turnOpen ? this.collected() : null;
    if (duringTurn) {
      // A held result is still shown (as an aside), then the turn ends as one error for every message written.
      this.releaseHeldAsAside(false);
      const collected = this.collected();
      const uuids = this.pending.map((p) => p.uuid);
      this.pending = [];
      this.emit('turn-end', { ...collected, isError: true, resultText: this._lastStderr, fromStderr: true, uuids } satisfies TurnEnd);
    }
    // No timer outlives the process.
    this.dropHeld();
    this.clearAbsorbed();
    this.closeTurn();
    this.resetText();
    // No stderr text: it may be an old warning.
    const aside = cut && asideOf({ ...cut, isError: true, resultText: '', fromStderr: true }, true);
    if (aside) this.emit('aside', aside);
    this.emit('exit', { code, duringTurn });
    this.emitState();
    const w = this.exitWaiters;
    this.exitWaiters = [];
    w.forEach((r) => r());
  }
}
