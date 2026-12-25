// Tracks the Agent calls the chief of staff and the department chats make (foreground and background), from their
// sessions' streams, and the sub-agents those agents run themselves ("helpers", one level down). State and times only: never a prompt, a summary or any tool output. One tracker per org; every
// item belongs to a thread (the chief of staff's, or `tab:<tabId>`), and an event only touches the items of its own thread.
import fs from 'node:fs';
import path from 'node:path';
import type { ClaudeEvent } from '../claude/stream';
import type { Dispatch, DispatchBy, DispatchHelper, DispatchState } from '../../shared/types';
import { t } from '../../shared/strings';
import { isAppTool } from '../claude/activity';
import { stepText } from './dispatch-step';

export interface DispatchTrackerDeps {
  /** JSON file the list is kept in (`<org dataDir>/dispatches.json`). */
  file: string;
  /** The org's departments, read when a dispatch starts. */
  departments: () => Array<{ id: string; agent: string; persona: string }>;
  /** The model the agent file of an agent asks for; asked once when an agent or a helper starts with no model on its call. */
  agentModel?: (agent: string) => string | null;
  now?: () => Date;
  /** The whole list, after any state change (activity alone at most once a second). */
  onChange: (list: Dispatch[]) => void;
  /** The chief of staff's dispatch to a department moved to done, failed or stopped (once per run; never for a dispatch made in a department chat). */
  onEnded: (d: Dispatch) => void;
}

const MAX_ENTRIES = 50;
const MAX_DESCRIPTION = 120;
const MAX_LATEST = 100;
const ACTIVITY_EVERY_MS = 1000;
const STATES: readonly string[] = ['running', 'done', 'failed', 'stopped', 'unknown'];
/** The thread id of the chief of staff (a dispatch without `by`). */
const COS = 'cos';
/** SendMessage calls remembered per thread (the oldest go first). */
const MAX_SENDS = 200;
/** Entries kept in each of the per-task and per-call lookups (the oldest go first). */
const MAX_TRACKED = 500;

/** The current run of an agent task: what tells a late end of an earlier run apart. */
interface Run {
  runId?: string;
  toolUseId: string;
}

/** A background dispatch silent for this long no longer holds back a chief of staff restart (ms). */
export const HOLD_STALE_MS = 15 * 60_000;

/**
 * The macOS notification for an ended dispatch: who and how it ended, never the task description (a notification can
 * show on a locked screen). The in-app toast keeps the description.
 */
export function endedNotificationText(d: Pick<Dispatch, 'name' | 'state'>): string {
  return t(`dispatch.ended.${d.state}Bare`, { persona: d.name });
}

export class DispatchTracker {
  private items: Dispatch[];
  /** `<thread>\u0000<Claude Code's task id>` -> the dispatch id, from `task_started`. */
  private readonly byTask = new Map<string, string>();
  /** Per thread: the SendMessage tool call ids seen (a `task_started` that carries one is a resume of an agent). */
  private readonly sends = new Map<string, Set<string>>();
  /** By `taskKey`, for dispatches and helpers. */
  private readonly runs = new Map<string, Run>();
  /** By `taskKey` of a helper: the call ids its lines and progress carry (a resumed one keeps the first on its lines). */
  private readonly helperCalls = new Map<string, Set<string>>();
  /** `<thread>\u0000<call id>` -> task id of the dispatch, for lines that name a call id that is not the dispatch's own. */
  private readonly aliases = new Map<string, string>();
  /** `<thread>\u0000<call id>` -> the model a sub-agent's Agent call asks for. */
  private readonly callModels = new Map<string, string>();
  /** By `taskKey`: the model a run was asked to use, so that a resumed one shows the same family. */
  private readonly asked = new Map<string, string>();
  /** By `taskKey` of a third level agent: the task id of the helper that started it. */
  private readonly deeper = new Map<string, string>();
  private lastEmitAt = 0;
  private staleFile = false;

  constructor(private readonly d: DispatchTrackerDeps) {
    this.items = this.load();
    // A file of an earlier version holds the text of the current step, which may be a command: write it again without.
    if (this.staleFile) this.save();
  }

  list(): Dispatch[] {
    return this.items.map(copyOf);
  }

  /**
   * One event of a thread's stream. `owner` says who runs the thread when it is a department chat; without it the
   * thread is the chief of staff's.
   */
  handle(ev: ClaudeEvent, owner?: DispatchBy): void {
    const thread = owner ? owner.threadId : COS;
    switch (ev.kind) {
      case 'tool-use':
        if (ev.name === 'SendMessage') this.noteSend(thread, ev.id);
        else this.start(thread, owner, ev.id, ev.name, ev.input);
        break;
      case 'task-started':
        this.taskStarted(thread, owner, ev);
        break;
      case 'nested-started':
        this.nestedStarted(thread, ev);
        break;
      case 'nested-activity': {
        const h = this.helperOfTask(thread, ev.taskId);
        const above = h ? undefined : this.helperAbove(thread, ev.taskId);
        // Claude Code's text is the raw command: only a sign of life.
        if (h) this.touch(h);
        else if (above) this.touch(above);
        else this.activity(this.findByAgent(ev.taskId, thread));
        break;
      }
      case 'sub-activity':
        this.subActivity(thread, ev);
        break;
      case 'task-progress': {
        const h = this.helperOfTask(thread, ev.taskId) ?? this.helperOfCall(thread, ev.toolUseId);
        const above = h ? undefined : this.helperAbove(thread, ev.taskId);
        // A resumed agent's progress names the SendMessage call: the task id finds the dispatch. Its text is never used
        // (it can be the raw command): a sign of life only.
        if (h) this.touch(h);
        else if (above) this.touch(above);
        else this.activity(this.find(ev.toolUseId, thread) ?? this.findByTask(ev.taskId, thread));
        break;
      }
      case 'sub-tool-use':
        this.subToolUse(thread, ev);
        break;
      case 'sub-tool-result': {
        // A sub-agent's SendMessage answer says nothing about the run it started.
        const h = this.sends.get(thread)?.has(ev.id) ? undefined : this.helperOfCall(thread, ev.id);
        if (!h || this.runs.get(taskKey(thread, h.helper.id))?.toolUseId !== ev.id) break;
        if (!ev.async) this.removeHelpers(h.parent, (x) => x.id === h.helper.id);
        else if (h.helper.background) break;
        else h.helper.background = true;
        this.commit();
        break;
      }
      case 'background-tasks': {
        const alive = new Set(ev.taskIds);
        let changed = false;
        for (const x of this.items) if (threadOf(x) === thread) changed = this.removeHelpers(x, (h) => h.background && !alive.has(h.id)) || changed;
        if (changed) this.commit();
        break;
      }
      case 'tool-result': {
        // The answer to a SendMessage says nothing about the agent's run: that has its own task events.
        if (this.sends.get(thread)?.has(ev.id)) break;
        const x = this.find(ev.id, thread);
        if (!x || x.state !== 'running') break;
        if (ev.isError) this.end(x, 'failed');
        else if (ev.async) {
          x.background = true;
          this.commit();
        } else if (!x.background) this.end(x, 'done');
        break;
      }
      case 'task-ended': {
        if (this.isEarlierRun(thread, ev)) break;
        const h = this.helperOfTask(thread, ev.taskId);
        if (h) {
          h.parent.lastActivityAt = this.now().toISOString();
          this.removeHelpers(h.parent, (x) => x.id === h.helper.id);
          this.commit();
          break;
        }
        // A resumed agent's notification carries the SendMessage id: the task id finds the dispatch.
        const x = (ev.toolUseId ? this.find(ev.toolUseId, thread) : undefined) ?? this.find(this.byTask.get(taskKey(thread, ev.taskId)) ?? '', thread);
        // A final notification is authoritative also for one marked unknown: the app lost sight of it, the task did not.
        if (x && (x.state === 'running' || x.state === 'unknown')) this.end(x, mapStatus(ev.status));
        break;
      }
      case 'result': {
        // A model turn is over: an agent the turn waited for cannot be followed any more. Background ones go on.
        // An empty result or a leftover one (no model call, `num_turns` 0, for example a notice on --resume) says nothing.
        if (ev.numTurns === 0 || (!ev.text && !ev.isError)) break;
        let changed = false;
        for (const x of this.items) {
          if (threadOf(x) === thread && x.state === 'running' && !x.background) {
            x.state = 'unknown';
            delete x.latest;
            this.removeHelpers(x, (h) => !h.background);
            changed = true;
          }
        }
        if (changed) this.commit();
        break;
      }
      default:
        break;
    }
  }

  /** A thread's process ended: nothing it ran can be followed. */
  sessionExited(threadId: string = COS): void {
    let changed = false;
    for (const x of this.items) {
      if (threadOf(x) !== threadId) continue;
      changed = this.removeHelpers(x, () => true) || changed;
      if (x.state === 'running') {
        x.state = 'unknown';
        delete x.latest;
        changed = true;
      }
    }
    if (changed) this.commit();
  }

  /**
   * A background dispatch is running (of one thread when `threadId` is given, else of any) and showed a sign of work in
   * the last `staleMs` (default HOLD_STALE_MS): its process must not be replaced by a restart. One silent for longer does
   * not count: its notification may have been lost, and a held restart must not wait for ever. A background helper
   * counts the same way, also when its agent has ended.
   */
  hasRunningBackground(threadId?: string, staleMs: number = HOLD_STALE_MS): boolean {
    const now = this.now().getTime();
    const fresh = (at: string): boolean => now - new Date(at).getTime() < staleMs;
    return this.items.some(
      (x) => (threadId === undefined || threadOf(x) === threadId) && ((x.state === 'running' && x.background && fresh(x.lastActivityAt)) || (x.helpers?.some((h) => h.background && fresh(h.lastActivityAt)) ?? false)),
    );
  }

  /** The running dispatches (copies). */
  running(): Dispatch[] {
    return this.items.filter((x) => x.state === 'running').map(copyOf);
  }

  /**
   * The app stops everything that runs (a confirmed restart or quit): every running dispatch becomes `stopped`
   * now. Returns copies of them. No `onEnded` (the caller says what stopped and why).
   */
  stopRunning(): Dispatch[] {
    const stopped: Dispatch[] = [];
    const at = this.now().toISOString();
    let changed = false;
    for (const x of this.items) {
      changed = this.removeHelpers(x, () => true) || changed;
      if (x.state !== 'running') continue;
      x.state = 'stopped';
      x.endedAt = at;
      stopped.push(copyOf(x));
    }
    if (changed || stopped.length) this.commit();
    return stopped;
  }

  /**
   * A department chat is gone (closed or handed over, its process killed): what still ran in it becomes `stopped`, then
   * all its dispatches leave the list (nothing shows them any more). Returns copies of the ones it stopped. No `onEnded`.
   */
  dropThread(threadId: string): Dispatch[] {
    const stopped: Dispatch[] = [];
    const at = this.now().toISOString();
    for (const x of this.items) {
      if (threadOf(x) !== threadId) continue;
      this.removeHelpers(x, () => true);
      if (x.state !== 'running') continue;
      x.state = 'stopped';
      x.endedAt = at;
      stopped.push(copyOf(x));
    }
    const before = this.items.length;
    this.items = this.items.filter((x) => threadOf(x) !== threadId);
    this.sends.delete(threadId);
    this.pruneTasks();
    if (this.items.length !== before) this.commit();
    return stopped;
  }

  /** The user has seen these: ended and unknown ones leave the list, running ones and those with a helper still running stay. */
  ack(ids: string[]): void {
    const drop = new Set(ids);
    const before = this.items.length;
    this.items = this.items.filter((x) => x.state === 'running' || x.helpers !== undefined || !drop.has(x.id));
    if (this.items.length === before) return;
    this.pruneTasks();
    this.commit();
  }

  // ---------- internals ----------

  private now(): Date {
    return this.d.now ? this.d.now() : new Date();
  }

  /** The dispatch with this id in this thread. */
  private find(id: string, thread: string): Dispatch | undefined {
    return id ? this.items.find((x) => x.id === id && threadOf(x) === thread) : undefined;
  }

  /** The newest dispatch of this thread that ran the agent with this agent id. */
  private findByAgent(agentId: string | undefined, thread: string): Dispatch | undefined {
    if (!agentId) return undefined;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const x = this.items[i];
      if (x.agentId === agentId && threadOf(x) === thread) return x;
    }
    return undefined;
  }

  private noteSend(thread: string, id: string): void {
    let set = this.sends.get(thread);
    if (!set) this.sends.set(thread, (set = new Set()));
    set.add(id);
    while (set.size > MAX_SENDS) set.delete(set.values().next().value as string);
  }

  /** The model a call asks for, else the one of the agent file. */
  private askedModel(agent: string, callModel?: unknown): string | undefined {
    return cleanModel(callModel) ?? cleanModel(this.d.agentModel?.(agent));
  }

  private newDispatch(owner: DispatchBy | undefined, id: string, agent: string, description: unknown, background: boolean, agentId?: string, callModel?: unknown): void {
    const dep = this.d.departments().find((x) => x.agent === agent);
    const at = this.now().toISOString();
    const model = this.askedModel(agent, callModel);
    this.items.push({
      id,
      agent,
      departmentId: dep ? dep.id : null,
      // A sub-agent of a department chat reads "Max → worker"; the chief of staff's shows the department's persona, or the agent name.
      name: owner ? t('dispatch.byName', { by: owner.name, agent }) : dep ? dep.persona : agent,
      description: typeof description === 'string' ? cleanDescription(description) : '',
      background,
      state: 'running',
      startedAt: at,
      lastActivityAt: at,
      endedAt: null,
      ...(model ? { model } : {}),
      ...(agentId ? { agentId } : {}),
      ...(owner ? { by: { ...owner } } : {}),
    });
    this.trim();
    this.commit();
  }

  private start(thread: string, owner: DispatchBy | undefined, id: string, name: string, input: unknown): void {
    if (name !== 'Agent' && name !== 'Task') return;
    if (typeof input !== 'object' || input === null) return;
    const inp = input as Record<string, unknown>;
    const agent = typeof inp.subagent_type === 'string' ? inp.subagent_type.trim() : '';
    if (!agent || this.find(id, thread)) return;
    this.newDispatch(owner, id, agent, inp.description, inp.run_in_background === true, undefined, inp.model);
  }

  private taskStarted(thread: string, owner: DispatchBy | undefined, ev: Extract<ClaudeEvent, { kind: 'task-started' }>): void {
    const x = this.find(ev.toolUseId, thread);
    if (x) {
      this.byTask.set(taskKey(thread, ev.taskId), x.id);
      this.noteRun(thread, ev);
      if (ev.taskId && x.model) remember(this.asked, taskKey(thread, ev.taskId), x.model);
      let changed = false;
      if (ev.taskId && !x.agentId) {
        x.agentId = ev.taskId;
        changed = true;
      }
      if (x.state === 'running' && ev.background && !x.background) {
        x.background = true;
        changed = true;
      }
      if (changed) this.commit();
      return;
    }
    // A task_started with an id that is no dispatch of ours: only a SendMessage resume of an agent counts.
    if (!ev.taskId) return;
    const old = this.findByAgent(ev.taskId, thread);
    if (old) {
      // The agent runs again: the same dispatch is running again.
      old.state = 'running';
      // A resumed agent runs detached from the turn.
      old.background = true;
      old.endedAt = null;
      delete old.latest;
      old.startedAt = old.lastActivityAt = this.now().toISOString();
      if (!old.description) old.description = cleanDescription(ev.description);
      // Only when nothing was known: adding one later would change what is on screen.
      const model = !old.model && !old.modelId ? this.askedModel(old.agent) : undefined;
      if (model) old.model = model;
      this.byTask.set(taskKey(thread, ev.taskId), old.id);
      this.noteRun(thread, ev);
      this.commit();
      return;
    }
    // An agent the app has no record of (acked, or lost with an older list): the SendMessage call is its dispatch.
    const agent = ev.agent.trim();
    if (!agent || !this.sends.get(thread)?.has(ev.toolUseId)) return;
    this.newDispatch(owner, ev.toolUseId, agent, ev.description, true, ev.taskId, this.asked.get(taskKey(thread, ev.taskId)));
    this.byTask.set(taskKey(thread, ev.taskId), ev.toolUseId);
    this.noteRun(thread, ev);
  }

  /** A sign of work of a dispatch; `latest` only from a tool call of its agent (`stepText`), never Claude Code's text. */
  private activity(x: Dispatch | undefined, latest?: string): void {
    if (!x || x.state !== 'running') return;
    x.lastActivityAt = this.now().toISOString();
    const line = latest ? cleanLatest(latest) : '';
    const step = !!line && line !== x.latest;
    if (step) x.latest = line;
    // A new step is told at once: a throttled one would be lost until the next event.
    this.commit(!step);
  }

  /** A sign of work of a helper: it counts for its agent too, whose `latest` stays its own. */
  private touch({ parent, helper }: HelperRef, latest?: string, model?: string): void {
    helper.lastActivityAt = parent.lastActivityAt = this.now().toISOString();
    const line = latest ? cleanLatest(latest) : '';
    // The id of the first answer is kept: the model on screen must not change from start to end.
    const first = !!model && !helper.modelId;
    const changed = (!!line && line !== helper.latest) || first;
    if (line) helper.latest = line;
    if (first) helper.modelId = model;
    this.commit(!changed);
  }

  /** The dispatch of this thread that runs this task. */
  private findByTask(taskId: string | undefined, thread: string): Dispatch | undefined {
    if (!taskId) return undefined;
    return this.find(this.byTask.get(taskKey(thread, taskId)) ?? '', thread) ?? this.findByAgent(taskId, thread);
  }

  /** The helper that started this third level agent. */
  private helperAbove(thread: string, taskId: string | undefined): HelperRef | undefined {
    return taskId ? this.helperOfTask(thread, this.deeper.get(taskKey(thread, taskId))) : undefined;
  }

  /** The listed helper with this task id. */
  private helperOfTask(thread: string, id: string | undefined): HelperRef | undefined {
    if (!id) return undefined;
    for (const parent of this.items) {
      if (threadOf(parent) !== thread) continue;
      const helper = parent.helpers?.find((h) => h.id === id);
      if (helper) return { parent, helper };
    }
    return undefined;
  }

  /** The listed helper whose lines or progress carry this call id. */
  private helperOfCall(thread: string, callId: string): HelperRef | undefined {
    for (const parent of this.items) {
      if (threadOf(parent) !== thread) continue;
      const helper = parent.helpers?.find((h) => this.helperCalls.get(taskKey(thread, h.id))?.has(callId));
      if (helper) return { parent, helper };
    }
    return undefined;
  }

  private subActivity(thread: string, ev: Extract<ClaudeEvent, { kind: 'sub-activity' }>): void {
    const model = cleanModel(ev.model);
    const key = taskKey(thread, ev.parentToolUseId);
    const x = this.find(ev.parentToolUseId, thread) ?? this.findByAgent(ev.agentId, thread);
    if (x) {
      // A dispatch made from a SendMessage: its lines still name the original call.
      if (x.id !== ev.parentToolUseId && x.agentId) remember(this.aliases, key, x.agentId);
      if (model && !x.modelId) {
        x.modelId = model;
        this.commit();
      }
      this.activity(x);
      return;
    }
    const h = this.helperOfTask(thread, ev.agentId) ?? this.helperOfCall(thread, ev.parentToolUseId);
    if (!h) {
      const above = this.helperAbove(thread, ev.agentId);
      if (above) this.touch(above);
      return;
    }
    this.helperCalls.get(taskKey(thread, h.helper.id))?.add(ev.parentToolUseId);
    this.touch(h, undefined, model);
  }

  private subToolUse(thread: string, ev: Extract<ClaudeEvent, { kind: 'sub-tool-use' }>): void {
    if (ev.id && ev.name === 'SendMessage') this.noteSend(thread, ev.id);
    if (ev.id && (ev.name === 'Agent' || ev.name === 'Task')) {
      const model = cleanModel((ev.input as { model?: unknown } | null)?.model);
      if (model) remember(this.callModels, taskKey(thread, ev.id), model);
    }
    // A plain line for the call, never its input (see `stepText`).
    const line = isAppTool(ev.name) ? undefined : stepText(ev.name, ev.input);
    const x = this.find(ev.parentToolUseId, thread) ?? this.findByTask(this.aliases.get(taskKey(thread, ev.parentToolUseId)), thread);
    if (x) {
      if (line) this.activity(x, line);
      return;
    }
    const h = this.helperOfCall(thread, ev.parentToolUseId);
    if (h) this.touch(h, line);
  }

  private nestedStarted(thread: string, ev: Extract<ClaudeEvent, { kind: 'nested-started' }>): void {
    const key = taskKey(thread, ev.taskId);
    const above = this.helperOfTask(thread, ev.parentTaskId) ?? this.helperAbove(thread, ev.parentTaskId);
    if (above) {
      // A third level is not listed: it only shows its helper at work.
      remember(this.deeper, key, above.helper.id);
      this.touch(above);
      return;
    }
    const parent = this.findByAgent(ev.parentTaskId, thread);
    const agent = ev.agent.trim();
    if (!parent || !agent || (!ev.background && parent.state !== 'running')) return;
    // The same id again: a resumed helper.
    for (const x of this.items) if (threadOf(x) === thread) this.removeHelpers(x, (h) => h.id === ev.taskId);
    this.noteRun(thread, ev);
    remember(this.helperCalls, key, (this.helperCalls.get(key) ?? new Set<string>()).add(ev.toolUseId));
    const model = this.askedModel(agent, this.callModels.get(taskKey(thread, ev.toolUseId)) ?? this.asked.get(key));
    if (model) remember(this.asked, key, model);
    const at = this.now().toISOString();
    (parent.helpers ??= []).push({ id: ev.taskId, agent, ...(model ? { model } : {}), description: cleanDescription(ev.description), background: ev.background, startedAt: at, lastActivityAt: at });
    parent.lastActivityAt = at;
    this.commit();
  }

  /** Takes the matching helpers off a dispatch; true when some left. */
  private removeHelpers(x: Dispatch, gone: (h: DispatchHelper) => boolean): boolean {
    if (!x.helpers) return false;
    const kept = x.helpers.filter((h) => !gone(h));
    if (kept.length === x.helpers.length) return false;
    if (kept.length) x.helpers = kept;
    else delete x.helpers;
    return true;
  }

  private noteRun(thread: string, ev: { taskId: string; toolUseId: string; runId?: string }): void {
    if (ev.taskId) remember(this.runs, taskKey(thread, ev.taskId), { toolUseId: ev.toolUseId, ...(ev.runId ? { runId: ev.runId } : {}) });
  }

  /** The end names another run of the task than the current one: it arrived late. */
  private isEarlierRun(thread: string, ev: Extract<ClaudeEvent, { kind: 'task-ended' }>): boolean {
    const run = this.runs.get(taskKey(thread, ev.taskId));
    if (!run) return false;
    if (run.runId && ev.runId) return run.runId !== ev.runId;
    return ev.toolUseId !== null && ev.toolUseId !== run.toolUseId;
  }

  private end(x: Dispatch, state: Exclude<DispatchState, 'running' | 'unknown'>): void {
    x.state = state;
    delete x.latest;
    // Its foreground helpers ended with it; background ones go on.
    this.removeHelpers(x, (h) => !h.background);
    x.endedAt = this.now().toISOString();
    this.commit();
    if (x.departmentId !== null && !x.by) this.d.onEnded(copyOf(x));
  }

  /** At most MAX_ENTRIES: the oldest ended ones go first, those with no helper left before the others. */
  private trim(): void {
    while (this.items.length > MAX_ENTRIES) {
      let i = this.items.findIndex((x) => x.state !== 'running' && !x.helpers);
      if (i < 0) i = this.items.findIndex((x) => x.state !== 'running');
      this.items.splice(i >= 0 ? i : 0, 1);
    }
    this.pruneTasks();
  }

  private pruneTasks(): void {
    for (const [key, id] of this.byTask) {
      const thread = key.slice(0, key.indexOf('\u0000'));
      if (!this.find(id, thread)) this.byTask.delete(key);
    }
  }

  private commit(activityOnly = false): void {
    const t = this.now().getTime();
    if (activityOnly && t - this.lastEmitAt < ACTIVITY_EVERY_MS) return;
    this.lastEmitAt = t;
    this.save();
    this.d.onChange(this.list());
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.tmp`;
      // Helpers are live state only, and so is the current step (it describes a command, which can hold a secret).
      fs.writeFileSync(tmp, JSON.stringify(this.items.map((x) => ({ ...x, helpers: undefined, latest: undefined })), null, 2) + '\n');
      fs.renameSync(tmp, this.d.file);
    } catch (e) {
      console.error('could not save dispatches', e);
    }
  }

  /** What a previous run left: whatever was running cannot be followed any more. */
  private load(): Dispatch[] {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(this.d.file, 'utf8'));
    } catch {
      return [];
    }
    if (!Array.isArray(raw)) return [];
    this.staleFile = raw.some((v) => typeof v === 'object' && v !== null && 'latest' in v);
    const out: Dispatch[] = [];
    for (const v of raw) {
      if (typeof v !== 'object' || v === null) continue;
      const r = v as Record<string, unknown>;
      if (typeof r.id !== 'string' || typeof r.agent !== 'string' || typeof r.state !== 'string' || !STATES.includes(r.state)) continue;
      const by = readBy(r.by);
      out.push({
        id: r.id,
        agent: r.agent,
        departmentId: typeof r.departmentId === 'string' ? r.departmentId : null,
        name: typeof r.name === 'string' ? r.name : r.agent,
        description: typeof r.description === 'string' ? r.description : '',
        background: r.background === true,
        state: r.state === 'running' ? 'unknown' : (r.state as DispatchState),
        startedAt: typeof r.startedAt === 'string' ? r.startedAt : new Date(0).toISOString(),
        lastActivityAt: typeof r.lastActivityAt === 'string' ? r.lastActivityAt : typeof r.startedAt === 'string' ? r.startedAt : new Date(0).toISOString(),
        endedAt: r.state !== 'running' && typeof r.endedAt === 'string' ? r.endedAt : null,
        // `latest` is never read back (and never saved).
        ...(typeof r.agentId === 'string' && r.agentId ? { agentId: r.agentId } : {}),
        ...(cleanModel(r.model) ? { model: cleanModel(r.model) } : {}),
        ...(cleanModel(r.modelId) ? { modelId: cleanModel(r.modelId) } : {}),
        ...(by ? { by } : {}),
      });
    }
    out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    while (out.length > MAX_ENTRIES) {
      const i = out.findIndex((x) => x.state !== 'running');
      out.splice(i >= 0 ? i : 0, 1);
    }
    return out;
  }
}

/** A helper with the dispatch that lists it. */
interface HelperRef {
  parent: Dispatch;
  helper: DispatchHelper;
}

/** A copy that shares no object with the tracker's own state. */
const copyOf = (x: Dispatch): Dispatch => ({ ...x, ...(x.by ? { by: { ...x.by } } : {}), ...(x.helpers ? { helpers: x.helpers.map((h) => ({ ...h })) } : {}) });
/** A usable model name; undefined for none, `inherit` or a synthetic one (`<synthetic>`). */
const cleanModel = (v: unknown): string | undefined => {
  const m = typeof v === 'string' ? v.trim() : '';
  return m && m !== 'inherit' && !m.startsWith('<') ? m : undefined;
};
/** Sets a key of a lookup, dropping its oldest entries over MAX_TRACKED. */
const remember = <V>(map: Map<string, V>, key: string, value: V): void => {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_TRACKED) map.delete(map.keys().next().value as string);
};
const cleanDescription = (v: string): string => v.replace(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION);
const cleanLatest = (v: string): string => {
  const one = v.replace(/\s+/g, ' ').trim();
  return one.length <= MAX_LATEST ? one : `${one.slice(0, MAX_LATEST - 1).trimEnd()}…`;
};
const taskKey = (thread: string, taskId: string): string => `${thread}\u0000${taskId}`;
const threadOf = (x: Pick<Dispatch, 'by'>): string => (x.by ? x.by.threadId : COS);

/** The `by` of a saved dispatch; undefined when absent or malformed. */
function readBy(v: unknown): DispatchBy | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const r = v as Record<string, unknown>;
  if (typeof r.threadId !== 'string' || !r.threadId || typeof r.name !== 'string') return undefined;
  if (r.departmentId !== null && typeof r.departmentId !== 'string') return undefined;
  return { threadId: r.threadId, departmentId: r.departmentId, name: r.name };
}

/** completed -> done; killed, stopped, cancelled -> stopped; failed, error -> failed (the parser passes only final statuses). */
function mapStatus(status: string): 'done' | 'failed' | 'stopped' {
  const s = status.trim().toLowerCase();
  if (s === 'completed') return 'done';
  if (s === 'killed' || s === 'stopped' || s === 'cancelled' || s === 'canceled') return 'stopped';
  return 'failed';
}
