// Pure logic of the department liveness feature: what a dispatch says in a line, in a node, in a tooltip, and when an
// ended dispatch counts as seen. No DOM, no clock of its own (the caller passes `nowMs`).
import type { Department, Dispatch, DispatchHelper, DispatchState } from '../shared/types';
import { formatDuration } from '../shared/duration';
import { t, tn } from '../shared/strings';
import { modelName } from './org-chart-logic';

/**
 * A running helper with no event for this long is POSSIBLY stuck: a hint, not a verdict. A foreground shell command in
 * Claude Code can run at most 10 minutes and a helper sends no event while one runs, so only a longer silence, plus a
 * margin, is unusual.
 */
export const HELPER_QUIET_MS = 12 * 60_000;

/** A stable empty list (props and effects compare by reference). */
export const NO_DISPATCHES: Dispatch[] = [];

/** An ended dispatch is shown at least this long before it counts as seen. */
export const ACK_AFTER_MS = 5000;

export const isRunning = (d: Dispatch): boolean => d.state === 'running';
export const isEnded = (d: Dispatch): boolean => d.state === 'done' || d.state === 'failed' || d.state === 'stopped';
/** Running, or ended with helpers still running (a background helper can outlive its agent): it ticks and is not seen yet. */
export const isLive = (d: Dispatch): boolean => isRunning(d) || !!d.helpers?.length;

const ms = (iso: string | null | undefined): number | null => {
  const n = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** The thread a dispatch was made in: a department chat (`tab:<tabId>`), else the chief of staff's. */
export const threadOfDispatch = (d: Dispatch): string => d.by?.threadId ?? 'cos';

/**
 * The dispatches of one department (never the helpers: their `departmentId` is null): the chief of staff's to it, and
 * the ones made in its own chat (`by`), whatever agent they ran.
 */
export const dispatchesOfDepartment = (list: Dispatch[], departmentId: string): Dispatch[] => list.filter((d) => (d.by ? d.by.departmentId === departmentId : d.departmentId === departmentId));

/**
 * The dispatches that can be shown for this org's departments: one tied to a department (its own or the chat it was made in) that
 * is not one of them is dropped, and the persona is the department's current name. Helpers (no department) stay as they are.
 */
export function resolveDispatches(list: Dispatch[], departments: Department[]): Dispatch[] {
  const out: Dispatch[] = [];
  for (const d of list) {
    const id = d.by ? d.by.departmentId : d.departmentId;
    if (id === null) {
      out.push(d);
      continue;
    }
    const dep = departments.find((x) => x.id === id);
    if (!dep) continue;
    out.push(!d.by && d.name !== dep.persona ? { ...d, name: dep.persona } : d);
  }
  return out;
}

/** The running helpers of the chief of staff (a dispatch without a department, not made in a department chat). Ended helpers are never shown. */
export const runningHelpers = (list: Dispatch[]): Dispatch[] => list.filter((d) => d.departmentId === null && !d.by && isRunning(d));

/** A department chat has sub-agents running: closing it asks first, like a chat with a turn in flight. */
export const tabHasRunningDispatches = (list: Dispatch[], tabId: string): boolean => list.some((d) => d.by?.threadId === `tab:${tabId}` && isRunning(d));

/** What a dispatch shows as its description: a sub-agent of a department chat says which agent runs ("→ worker (Haiku 4.5) Fix the CI"). */
const shownDescription = (d: Dispatch, withModel = true): string => {
  const description = d.description.trim();
  if (!d.by) return description;
  const model = withModel ? modelName(d.model) : '';
  const who = model ? t('dispatch.subAgentModel', { agent: d.agent, model }) : t('dispatch.subAgent', { agent: d.agent });
  return [who, description].filter(Boolean).join(' ');
};

/** Elapsed time of a dispatch in ms: running ones until now, ended ones until they ended; null for `unknown`. */
export function dispatchElapsedMs(d: Dispatch, nowMs: number): number | null {
  if (d.state === 'unknown') return null;
  const start = ms(d.startedAt) ?? nowMs;
  const end = d.state === 'running' ? nowMs : ms(d.endedAt) ?? ms(d.lastActivityAt) ?? nowMs;
  return Math.max(0, end - start);
}

const durationOf = (d: Dispatch, nowMs: number): string => formatDuration(dispatchElapsedMs(d, nowMs) ?? 0);

const MARK = '\u0001';

/** A dispatch's line in three parts, so a long description can be cut while the state and the time stay whole. */
export interface LineParts {
  before: string;
  description: string;
  after: string;
}

/** "Working: Fix the CI · 2 min 5 s" as parts (description empty: the whole line is `before`). `unknown` has no time. */
export function dispatchLineParts(d: Dispatch, nowMs: number, compact = false): LineParts {
  const state = t(`dispatch.state.${d.state}`);
  // The org chart node has no room for the model.
  const description = shownDescription(d, !compact);
  if (d.state === 'unknown') {
    if (!description) return { before: t('dispatch.lineUnknownBare', { state }), description: '', after: '' };
    return split(t('dispatch.lineUnknown', { state, description: MARK }), description);
  }
  const time = durationOf(d, nowMs);
  // The org chart node has room for about 20 characters: a running task drops the word "Working" (the pulsing dot and the ticking time say it; the accessible name keeps the word).
  if (compact && d.state === 'running' && description) return split(t('dispatch.node.running', { description: MARK, time }), description);
  if (!description) return { before: t('dispatch.lineBare', { state, time }), description: '', after: '' };
  return split(t('dispatch.line', { state, description: MARK, time }), description);
}

function split(line: string, description: string): LineParts {
  const i = line.indexOf(MARK);
  return { before: line.slice(0, i), description, after: line.slice(i + 1) };
}

/** One dispatch as one plain line. */
export function dispatchText(d: Dispatch, nowMs: number): string {
  const p = dispatchLineParts(d, nowMs);
  return p.before + p.description + p.after;
}

/** One dispatch without its time ("Working: Fix the CI"), for accessible names (they must not change every second). */
export function dispatchWords(d: Dispatch): string {
  const state = t(`dispatch.state.${d.state}`);
  const description = shownDescription(d);
  return description ? t('dispatch.lineUnknown', { state, description }) : t('dispatch.lineUnknownBare', { state });
}

/** What a node shows in its one status line. `state` picks the mark. */
export interface NodeDispatch {
  state: DispatchState;
  parts: LineParts;
  /** The same without times, for the accessible name. */
  words: string;
}

const lastSign = (d: Dispatch): number => ms(d.endedAt) ?? ms(d.lastActivityAt) ?? ms(d.startedAt) ?? 0;

/** "2 tasks working · 1 min" as parts: the count words are the part that is cut, the time stays whole. */
function countParts(words: string, line: string): LineParts {
  return line.startsWith(words) ? { before: '', description: words, after: line.slice(words.length) } : { before: line, description: '', after: '' };
}

const oldestStart = (list: Dispatch[], nowMs: number): number => Math.min(...list.map((d) => ms(d.startedAt) ?? nowMs));

/**
 * The line of a department node. Two or more running: "2 tasks working · 1 min" (oldest start). One running: its line.
 * None running: the newest ended (or unknown) one; the tooltip lists them all. Empty list: null.
 */
export function departmentNodeDispatch(list: Dispatch[], nowMs: number): NodeDispatch | null {
  if (list.length === 0) return null;
  const running = list.filter(isRunning);
  if (running.length >= 2) {
    const time = formatDuration(nowMs - oldestStart(running, nowMs));
    const words = tn('dispatch.manyName', running.length);
    return { state: 'running', parts: countParts(words, tn('dispatch.many', running.length, { time })), words };
  }
  const one = running[0] ?? [...list].sort((a, b) => lastSign(b) - lastSign(a))[0];
  return { state: one.state, parts: dispatchLineParts(one, nowMs, true), words: dispatchWords(one) };
}

/** The line of the CoS node for helpers (only running ones count): "1 helper working · 20 s". Null when none. */
export function helpersNodeDispatch(list: Dispatch[], nowMs: number): NodeDispatch | null {
  const running = runningHelpers(list);
  if (running.length === 0) return null;
  const time = formatDuration(nowMs - oldestStart(running, nowMs));
  const words = tn('dispatch.helpersName', running.length);
  return { state: 'running', parts: countParts(words, tn('dispatch.helpers', running.length, { time })), words };
}

/** Every dispatch with its tooltip line, oldest first; helpers are named (a department's tooltip is already its own). */
export function dispatchTipEntries(list: Dispatch[], nowMs: number, named: boolean): Array<{ dispatch: Dispatch; line: string }> {
  return [...list]
    .sort((a, b) => (ms(a.startedAt) ?? 0) - (ms(b.startedAt) ?? 0))
    .map((d) => ({ dispatch: d, line: named ? `${d.name}: ${dispatchText(d, nowMs)}` : dispatchText(d, nowMs) }));
}

export const dispatchTipLines = (list: Dispatch[], nowMs: number, named: boolean): string[] => dispatchTipEntries(list, nowMs, named).map((e) => e.line);

/** The tooltip of one dispatch's line: `unknown` explains itself, a running one says when it last showed a sign of work. */
export function dispatchTip(d: Dispatch, nowMs: number, cosName: string): string {
  if (d.state === 'unknown') return t('dispatch.state.unknown.tip', { cosName });
  if (d.state !== 'running') return '';
  const last = ms(d.lastActivityAt);
  return last === null ? '' : t('dispatch.lastActivity', { time: formatDuration(nowMs - last) });
}

// ---------- helpers of a dispatched agent ----------

/** The possibly-stuck text after HELPER_QUIET_MS without a sign of work, else null. Whole minutes: it does not change every second. */
export function quietText(lastActivityAt: string, nowMs: number): string | null {
  const last = ms(lastActivityAt);
  if (last === null || nowMs - last < HELPER_QUIET_MS) return null;
  return t('dispatch.helper.quiet', { n: Math.floor((nowMs - last) / 60_000) });
}

/** The same for a row of a department chat (that chat's own helper). A helper of its own that shows work counts as a sign. */
export function dispatchQuietText(d: Dispatch, nowMs: number): string | null {
  if (!d.by || !isRunning(d)) return null;
  const last = [d.lastActivityAt, ...(d.helpers ?? []).map((h) => h.lastActivityAt)].reduce((a, b) => ((ms(b) ?? 0) > (ms(a) ?? 0) ? b : a));
  return quietText(last, nowMs);
}

export interface HelperLine {
  type: string;
  /** Empty when unknown. */
  model: string;
  /** What it does now, else its task; empty when neither is known. */
  step: string;
  time: string;
  quiet: string | null;
}

/** What one helper of `dispatchAgent` says: "mira-reader" under "mira" reads "reader". */
export function helperLine(h: DispatchHelper, dispatchAgent: string, nowMs: number): HelperLine {
  const prefix = `${dispatchAgent}-`;
  const oneLine = (v: string | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim();
  return {
    type: h.agent.startsWith(prefix) && h.agent.length > prefix.length ? h.agent.slice(prefix.length) : h.agent,
    model: modelName(h.model),
    step: oneLine(h.latest) || oneLine(h.description),
    time: formatDuration(nowMs - (ms(h.startedAt) ?? nowMs)),
    quiet: quietText(h.lastActivityAt, nowMs),
  };
}

// ---------- the "seen" rule ----------

export interface AckContext {
  /** The thread the main area shows (`cos` or `tab:<tabId>`); null when it shows none (the chart, a blocked org). Only that thread's dispatches count as seen. */
  visibleThread: string | null;
  /** The window has focus and is not hidden. */
  windowFocused: boolean;
  /** The visible thread's turn is running (its report is not finished). */
  threadBusy: boolean;
  /** A background agent's report has not arrived yet in the visible thread: ended dispatches wait for it, at most REPORT_WAIT_MS after their end. */
  reportPending?: boolean;
  nowMs: number;
  /** When the renderer first saw each dispatch id (ms). Used for `unknown`, which has no end time. */
  firstSeen?: ReadonlyMap<string, number>;
}

/**
 * When an ended dispatch counts as seen (ms): 5 s after it ended; an `unknown` one 5 s after it first appeared in the
 * renderer (so the user can read it, and its tooltip, before it goes). Running ones never.
 */
/** The longest an ended dispatch waits for a report that is still pending (the main process gives one up after 2 min of silence too). */
export const REPORT_WAIT_MS = 120_000;

function ackAt(d: Dispatch, ctx: AckContext): number | null {
  if (isLive(d)) return null;
  const from = d.state === 'unknown' ? (ctx.firstSeen?.get(d.id) ?? ctx.nowMs) : (ms(d.endedAt) ?? ms(d.lastActivityAt) ?? ctx.nowMs);
  return from + (ctx.reportPending ? REPORT_WAIT_MS : ACK_AFTER_MS);
}

const conditionsHold = (c: AckContext): boolean => c.visibleThread !== null && c.windowFocused && !c.threadBusy;

/**
 * The ids to ack now: every ended or `unknown` dispatch made in the visible thread (the chief of staff's, or the
 * department chat that is shown), when the window has focus, the thread is not busy and the dispatch is old enough
 * (see `ackAt`). Running ones are never acked.
 */
export function dispatchesToAck(list: Dispatch[], ctx: AckContext): string[] {
  if (!conditionsHold(ctx)) return [];
  return list.filter((d) => {
    if (threadOfDispatch(d) !== ctx.visibleThread) return false;
    const at = ackAt(d, ctx);
    return at !== null && at <= ctx.nowMs;
  }).map((d) => d.id);
}

/** Ms until the next dispatch becomes old enough, when the other conditions hold; null when nothing is waiting for time. */
export function nextAckDelayMs(list: Dispatch[], ctx: AckContext): number | null {
  if (!conditionsHold(ctx)) return null;
  let min: number | null = null;
  for (const d of list) {
    if (threadOfDispatch(d) !== ctx.visibleThread) continue;
    const at = ackAt(d, ctx);
    if (at !== null && at > ctx.nowMs && (min === null || at - ctx.nowMs < min)) min = at - ctx.nowMs;
  }
  return min;
}

/**
 * Updates what the renderer remembers per dispatch id (`firstSeen`, `acked`) to the current list: ids that left the list
 * are forgotten, and so is a dispatch that is running (it may have ended before and was revived by a SendMessage: its next
 * end is acked on the normal timing, not by a stale entry). Every other new id gets its first-seen time.
 */
export function syncAckMemory(list: Dispatch[], firstSeen: Map<string, number>, acked: Set<string>, nowMs: number): void {
  const ids = new Set(list.map((d) => d.id));
  for (const id of [...acked]) if (!ids.has(id)) acked.delete(id);
  for (const id of [...firstSeen.keys()]) if (!ids.has(id)) firstSeen.delete(id);
  for (const d of list) {
    if (isLive(d)) {
      acked.delete(d.id);
      firstSeen.delete(d.id);
    } else if (!firstSeen.has(d.id)) firstSeen.set(d.id, nowMs);
  }
}

// ---------- what is running, in words (side panel and org rail) ----------

/** An ended helper stays in the side panel this long, so the user sees it finish (or fail) before it goes. */
export const SHOW_ENDED_MS = 6000;

const stripEnd = (v: string): string => v.replace(/[\s.!:;,]+$/, '');

/**
 * One or two plain sentences on what a dispatch is doing: the task (its description) and, while it runs, the latest
 * progress line ("Fix the CI. Now: Reading the logs"). Ended and `unknown` ones give the task alone: their progress is
 * old. Nothing known: an empty string. Built from what the app already receives, no model call.
 */
export function dispatchSummary(d: Dispatch): string {
  const task = shownDescription(d);
  const latest = d.state === 'running' ? (d.latest ?? '').replace(/\s+/g, ' ').trim() : '';
  if (!latest) return task;
  if (!task) return latest;
  if (task.toLowerCase().includes(latest.toLowerCase())) return task;
  return t('dispatch.summary.both', { task: stripEnd(task), latest: stripEnd(latest) });
}

/** A dispatch's line in the side panel with the full summary: "Working: Fix the CI. Now: Reading the logs · 2 min 5 s". */
export function dispatchPanelText(d: Dispatch, nowMs: number): string {
  const state = t(`dispatch.state.${d.state}`);
  const description = dispatchSummary(d);
  if (d.state === 'unknown') return description ? t('dispatch.lineUnknown', { state, description }) : t('dispatch.lineUnknownBare', { state });
  const time = durationOf(d, nowMs);
  return description ? t('dispatch.line', { state, description, time }) : t('dispatch.lineBare', { state, time });
}

/** The same without the time (it changes every second): the hover text and the accessible name. */
export function dispatchPanelWords(d: Dispatch): string {
  const state = t(`dispatch.state.${d.state}`);
  const description = dispatchSummary(d);
  return description ? t('dispatch.lineUnknown', { state, description }) : t('dispatch.lineUnknownBare', { state });
}

/** Ended with a known outcome (not `unknown`). */
const hasFinished = (d: Dispatch): boolean => isEnded(d);

const endedAgoMs = (d: Dispatch, nowMs: number): number => nowMs - (ms(d.endedAt) ?? ms(d.lastActivityAt) ?? nowMs);

/**
 * The chief of staff's helpers to show in the side panel: every running one, and one that finished, failed or was stopped
 * in the last SHOW_ENDED_MS. Oldest first. A department's dispatches are not here (they show under the department).
 */
export function shownHelpers(list: Dispatch[], nowMs: number): Dispatch[] {
  return list
    .filter((d) => d.departmentId === null && !d.by && (isRunning(d) || (hasFinished(d) && endedAgoMs(d, nowMs) < SHOW_ENDED_MS)))
    .sort((a, b) => (ms(a.startedAt) ?? 0) - (ms(b.startedAt) ?? 0));
}

/** Ms until the next shown ended helper has to go; null when none is waiting to go (running ones need no timer of their own). */
export function nextHideDelayMs(list: Dispatch[], nowMs: number): number | null {
  let min: number | null = null;
  for (const d of list) {
    if (d.departmentId !== null || d.by || !hasFinished(d)) continue;
    const left = SHOW_ENDED_MS - endedAgoMs(d, nowMs);
    if (left > 0 && (min === null || left < min)) min = left;
  }
  return min;
}

/**
 * Calls `onExpire` once the next shown ended helper is due to go (and again for the next one, by being called again with
 * a new list). `timers` is injectable for tests. Returns the cancel function.
 */
export function scheduleHide(list: Dispatch[], nowMs: number, onExpire: () => void, timers: { set: (fn: () => void, ms: number) => unknown; clear: (id: unknown) => void } = { set: (fn, delay) => setTimeout(fn, delay), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) }): () => void {
  const delay = nextHideDelayMs(list, nowMs);
  if (delay === null) return () => undefined;
  const id = timers.set(onExpire, delay + 20);
  return () => timers.clear(id);
}

/** The header of the helpers block: "Ada: 2 helpers working", or "Ada: helpers finished" once none runs. Null when nothing is shown. */
export function helpersPanelHeader(shown: Dispatch[], cosName: string): string | null {
  if (shown.length === 0) return null;
  const running = shown.filter(isRunning).length;
  return running > 0 ? tn('dispatch.helpersPanel', running, { cosName }) : t('dispatch.helpersPanelEnded', { cosName });
}

/** Running dispatches of an org, whoever made them: what the rail icon's busy indicator counts. */
export const runningCount = (list: Dispatch[]): number => list.filter(isRunning).length;

/** The tooltip line and the accessible suffix of a busy rail icon ("2 tasks working"); empty when idle. */
export const railBusyText = (count: number): string => (count > 0 ? tn('dispatch.rail.busy', count) : '');
