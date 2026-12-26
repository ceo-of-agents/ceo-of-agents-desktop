// The reader of the user's cloud scheduled tasks. It runs only when asked (the section or a task is opened, an org is, a task is
// added or acted on): no timer, no polling. While `SCHEDULED_SECTION` is off it starts no process. The only changes made on
// Claude are those of `actions.ts`, each on the user's press.
// A task belongs to an org only when the org's record names its id (`orgTasks`): only those are kept on disk (`store.ts`).
// A record that could not be read whole (`whole: false`) never counts as empty: nothing kept is deleted for it.
// The account's list is one in-memory object for the whole app, gone when the signed-in account changes. The account is looked
// up again after every reading: what one account answered is never saved or shown under another.
// What the runs reported (`reports-store.ts`) is read when a task's detail asks, and for the last finished run after the
// section is opened. It is the run's own text: kept and shown, never sent into a prompt, a log or an error. Only the fields of a
// valid report are chosen for the org's record (`results.ts`); `recorder.ts` writes them.
import type {
  AddError,
  OrgTaskRef,
  ScheduledActionError,
  ScheduledActionResult, ScheduledReapproval,
  ScheduledAddRead,
  ScheduledAddSource,
  ScheduledDetail,
  ScheduledFailure,
  ScheduledOwnTask,
  ScheduledProblem,
  ScheduledRun,
  ScheduledTask,
  ScheduledTaskFacts,
  ScheduledTaskSummary,
  ScheduledTaskView,
  ScheduledTaskViewResult,
  ScheduledTimeInfo,
  ScheduledTimeInput,
  ScheduledViewData,
  ScheduledWriteResult,
} from '../../shared/scheduled';
import fs from 'node:fs';
import { localTimeZone } from '../../shared/format';
import { repositoryName } from '../../shared/remote-trigger';
import { MAX_PLAN_WHAT, writesShared, type ScheduledConnectors, type ScheduledCreateResult, type ScheduledLateCreation, type ScheduledOrgAccess, type ScheduledOrgChoiceResult, type ScheduledOrgVisibility, type ScheduledPlanResult, type ScheduledPlanPlaces } from '../../shared/scheduled-plan';
import type { TrialFailure, TrialState } from '../../shared/scheduled-trial';
import type { ScheduledTrialRun, ScheduledTrialRunState } from '../../shared/types';
import { byClaude, hasEnded, outcomeOf, taskIdOfLink, timeIsUp } from '../../shared/scheduled-rules';
import { localDay, recordWhen } from '../../shared/scheduled-when';
import { COS_ROLE } from '../../shared/skills';
import { SCHEDULED_CREATE, SCHEDULED_SECTION } from '../config';
import type { Spawner } from '../system/exec';
import type { ClaudeAccount } from '../skills/account';
import { runRefusal } from './act';
import * as actions from './actions';
import { actionsFile, isHidden, putAction, readActions, runAttemptOf, type TaskAction, withdrawnOf } from './actions-store';
import { readDeleted, settleRecords } from './deleted';
import { formOf, zoneOf, type Zone } from '../../shared/scheduled-form';
import { observe, type Context } from './readings';
import { approvalOfTask, approvedFile, elsewhere, putApproval, readApprovals } from './approved';
import { approveEdit, planEdit, saveEdit, saveVerified, settleEdits, type EditHost, type EditPlans } from './edit';
import { connectorsOn, editStart } from './edit-rules';
import type { ScheduledEditPlanResult, ScheduledEditResult, ScheduledEditSaveResult } from '../../shared/scheduled-edit';
import { compare, tokenOf } from './compare';
import { catalogue, choiceOf, NO_FACTS, type ConnectorFacts, type TaskConnections } from './connectors';
import { createTask, planTask, settleCreations, type CreateHost, type Plan, type Plans, type Settled } from './create';
import { creationsFile, lateOf, putCreation, readCreations } from './creations-store';
import { ownerRulesOf, whatOf } from './plan';
import { dismissedFile, keptKey, readDismissed, writeDismissed } from './dismissed';
import { missingOf, seemsMissing } from './missing';
import { choiceHolds, orgChoiceFile, readOrgChoice, writeOrgChoice } from './org-choice';
import { githubAccountOf } from './github-account';
import { githubRepository, insideAnother, unsynced, visibilityOf, type OrgRepo } from './org-repo';
import { connectionsIn, isTaskId, onlyNestedConnections, parseList, parseTask, settingsOf, type RunSettings } from './parse';
import type { TrialSubject } from './plan';
import { problemsOf } from './problems';
import { fitsRecord, freeSlug, NOT_STATED, readRecords, recordText, updateRecord, writeNewRecord, type NewRecord, type OrgRecord } from './record';
import { NEAR_RUN_MS, reported, sameRun, withFound, withRun } from './kept-runs';
import { pruneReports, putReports, readReports, reportsFile, type ReportRun } from './reports-store';
import { MAX_RESULTS, oldestFirst, readyRuns, recorded, runsToLook, sinceOf, type ResultRun, type ResultsBatch, type TaskRuns } from './results';
import { canWriteHanded, MAX_HANDED, putHanded, readHanded, resultsFile, type HandedTask } from './results-store';
import { parseLog, parseRuns } from './run-log';
import { isCursor, runScheduledCall, SCHEDULED_CREATE_MODEL, SCHEDULED_DEFAULT_MODEL, type RunOptions, type RunResult, type ScheduledCall } from './run';
import { runTrial, TRIAL_DEFAULT_MODEL, type TrialRunOptions } from './trial-run';
import { trialFingerprint, Trials, type TrialOutcome } from './trial-state';
import { saveUnsaved } from './unsaved';
import { factsOf, fingerprint, readStore, scheduledFile, STORE_SCHEMA, storedEntries, summaryOf, writeStore, type ScheduledStore, type StoredTask } from './store';

export const MAX_PAGES = 10;
/** A reading younger than this is not read again unless forced. */
export const FRESH_MS = 10 * 60_000;
/** `approval` of a record whose change was kept. */
const APPROVAL_KEPT = 'approved in the app';
const APPROVAL_CREATED = 'created in the app';
/** An ended task whose final result was never found is read for this long. */
const UNCONFIRMED_MS = 3 * 24 * 60 * 60_000;
/** Logs read for one opening of a task's detail, and tasks looked at after one opening of the section. */
export const DETAIL_LOGS = 3;
export const SECTION_TASKS = 5;
/** Logs read for an org after one opening of it. */
export const OPENING_LOGS = 10;

export interface ScheduledDeps extends Omit<RunOptions, 'claudePath' | 'model' | 'hqPaths' | 'spawn'> {
  /** `SCHEDULED_SECTION` unless a test says otherwise. */
  enabled?: boolean;
  /** `SCHEDULED_CREATE` unless a test says otherwise; only with `enabled`. */
  createEnabled?: boolean;
  dataDir: string;
  /** The tasks the org's record names as its own, and whether the record was read whole. */
  orgTasks: (orgId: string) => { whole: boolean; refs: readonly OrgTaskRef[] };
  /** The org's folder and roles; null when they cannot be read. */
  org: (orgId: string) => ScheduledOrg | null;
  /** The orgs registered in the app. */
  orgs: () => readonly string[];
  orgName: (orgId: string) => string;
  /** The addresses of the hq's git remotes; null when they cannot be read. */
  remoteUrls: (hq: string) => Promise<readonly string[] | null>;
  /** Whether the hq is a folder inside a larger repository, null when it cannot be told; asks git unless a test says otherwise. */
  insideAnother?: (hq: string) => Promise<boolean | null>;
  /** Whether anyone can read `owner/repo`; asks GitHub with no credentials unless a test says otherwise. */
  visibility?: (name: string) => Promise<ScheduledOrgVisibility>;
  /** Whether the hq has changes GitHub may not have; asks git unless a test says otherwise. */
  unsynced?: (hq: string) => Promise<boolean | null>;
  /** The GitHub name this computer is set up with for the hq's repository; reads local settings unless a test says otherwise. */
  githubAccount?: (hq: string) => Promise<string | null>;
  account: () => Promise<ClaudeAccount>;
  spawn: (orgId: string) => Spawner;
  hqPaths: () => readonly string[];
  claudePath: () => string | null;
  /** `COA_MODEL`, as for every session. */
  model: () => string | null;
  now?: () => Date;
  /** Between two readings after "Run now"; a timer unless a test says otherwise. */
  wait?: (ms: number) => Promise<void>;
  /** The org's problem cards are not what they were. */
  onProblems?: (orgId: string) => void;
  /** What the org and its chats say about connectors for a role; without it, all are forbidden. */
  connectorFacts?: (orgId: string, owner: string) => ConnectorFacts;
  /** The trials held in memory; new ones, without it. */
  trials?: Trials;
  /** The bundled hook of a trial and its time limits, where a test says otherwise. */
  trial?: Pick<TrialRunOptions, 'hookScript' | 'timeoutMs' | 'connectorsMs' | 'statusEveryMs'>;
  /** A trial has begun, or ended: once each for every trial that began. */
  onTrial?: (orgId: string, trial: ScheduledTrialRun) => void;
  /** Something new is kept of the runs of the org's tasks. */
  onRead?: (orgId: string) => void;
  /** A reading has ended whole and there may be runs to record in the org. */
  onResults?: (orgId: string) => void;
  /** See `ScheduledViewData.unrecorded`. */
  unrecorded?: (orgId: string) => ScheduledViewData['unrecorded'];
}

export interface ScheduledOrg {
  hq: string;
  closed: boolean;
  /** The names the instructions of a new task are written with; the agent's name without one. */
  cosName?: string;
  departments: readonly { id: string; agent: string; displayName?: string }[];
}

/** The account's list: fingerprints in place of the instructions. */
interface Listing {
  tasks: Map<string, ScheduledTaskSummary>;
  readAt: string;
  complete: boolean;
  unreadable: number;
}
interface ListResult {
  listing: Listing | null;
  reason: ScheduledFailure | null;
  /** Answered from memory: no process ran. */
  cached?: true;
}

const lookKey = (orgId: string, id: string, run: ScheduledRun): string => `${orgId}\n${id}\n${run.startedAt}`;

const refsById = (refs: readonly OrgTaskRef[]): Map<string, OrgTaskRef> => new Map(refs.filter((r) => isTaskId(r.id)).map((r) => [r.id, r]));

/** The account's mark on what is kept; undefined when its email is not known. */
const markOf = (email: string | null): string | undefined => (email === null ? undefined : fingerprint(email.toLowerCase()));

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
  const runs = withRun(old?.runs ?? withRun([], old?.lastRun), next.lastRun);
  const merged = keepResult(old, next, now);
  return runs.length > 0 ? { ...merged, runs } : merged;
}

function keepResult(old: StoredTask | undefined, next: StoredTask, now: Date): StoredTask {
  if (!old?.lastRun || !hasEnded(old, now) || !isFinal(old) || isFinal(next)) return next;
  const started = next.lastRun?.startedAt;
  return started === undefined || started === old.lastRun.startedAt ? { ...next, lastRun: old.lastRun } : next;
}

const failure = (error: AddError): { ok: false; error: AddError } => ({ ok: false, error });

/** What a task's repositories mean for adding it. `refused`: the org's, in a way the app cannot take. */
type OnOrgRepo = 'none' | 'unread' | 'refused' | 'chosen' | 'notChosen';

/** What a trial needs of a plan, of a new task or of a change. */
type Tried = Pick<Plan, 'orgId' | 'body' | 'mark' | 'scope' | 'role'> & { input: ScheduledPlanPlaces & Pick<Plan['input'], 'name' | 'owner'> };

/** What a plan's trial is of; null for a plan that is never sent. */
function trialOf({ body, mark, scope, role, input }: Tried): { subject: TrialSubject; shared: boolean } | null {
  if (!body || mark === undefined) return null;
  return { subject: { instructions: body.job_config.ccr.events[0].data.message.content, scope, account: mark, ...(role ? { role } : {}) }, shared: writesShared(input) };
}

/** A trial that was not run, and why. */
const noTrial = (failure: TrialFailure): TrialState => ({ fingerprint: '', needed: true, canCreate: false, status: 'failed', failure });

/** The one trial under way in an org. */
interface Trying {
  fingerprint: string;
  abort: AbortController;
  /** Set once the account was looked up: from then on a change of account stops it. */
  end?: (outcome: TrialOutcome) => void;
  /** What is shown of it, once it has begun. */
  run?: ScheduledTrialRun;
  done: Promise<TrialState>;
}

/** How a trial ended, as its line says it. */
const runState = (outcome: TrialOutcome): ScheduledTrialRunState => (outcome.status === 'failed' && outcome.failure === 'stopped' ? 'stopped' : outcome.status);

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/** Why a task cannot be approved whatever the org, or null. */
function refusal(task: ScheduledTask): AddError | null {
  if (byClaude(task)) return 'builtIn';
  if (task.instructionsCut) return 'cut';
  // Whether it is on is not said: it would be recorded as on.
  if (task.enabled === undefined) return 'readFailed';
  return task.instructions?.trim() ? null : 'noInstructions';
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
  /** Why each org's last reading of the list did not give a whole one. */
  private readonly reasons = new Map<string, ScheduledFailure | null>();
  /** One addition at a time for the whole app: two orgs never take the same task. */
  private adding: Promise<unknown> = Promise.resolve();
  /** Tasks of no org deleted here: not shown among the others while off. In memory, of the account signed in. */
  private readonly removed = new Set<string>();
  private readonly sections = new Map<string, Promise<ScheduledViewData>>();
  private readonly openings = new Map<string, Promise<void>>();
  /** Per org: the actions of tasks whose file could not be written. */
  private readonly unwritten = new Map<string, Map<string, TaskAction>>();
  /** Per org: problem cards whose action is done on Claude and not saved yet. */
  private readonly unsavedCards = new Map<string, Map<string, ScheduledProblem>>();
  /** "Run now" under way, per task: a second press shares it. */
  private readonly running = new Map<string, Promise<ScheduledActionResult>>();
  private readonly queues = new Map<string, Promise<unknown>>();
  /** The last email seen signed in, kept when the memory is dropped. Never written anywhere. */
  private signedIn: string | null = null;
  /** Each org's problems as last given out, to tell only real changes. */
  private readonly told = new Map<string, string>();
  /** What a new task can take from those read, by task id. In memory, of the account signed in. */
  private readonly settings = new Map<string, RunSettings>();
  /** The connectors of the tasks read, by task id. In memory, of the account signed in. */
  private readonly connections = new Map<string, TaskConnections>();
  /** Tasks whose last `get` named connectors only inside their `job_config`. */
  private readonly nested = new Set<string>();
  /** Per org: the account last shown with the choice of giving the whole org. Never written anywhere. */
  private readonly shownFor = new Map<string, string>();
  /** The plans shown and not yet created. */
  private readonly plans: Plans = new Map();
  /** "Create" under way, per plan: a second press shares it. */
  private readonly creating = new Map<string, Promise<ScheduledCreateResult>>();
  /** The changes shown and not yet approved: never among the plans of new tasks. */
  private readonly edits: EditPlans = new Map();
  private readonly approving = new Map<string, Promise<ScheduledEditResult>>();
  /** Tasks read back as asked and not saved yet, by org and task. In memory, of the account signed in. */
  private readonly confirmed = new Map<string, ScheduledTask>();
  private readonly trials: Trials;
  private readonly trying = new Map<string, Trying>();
  /** Makes the id of each trial that begins its own. */
  private trialRuns = 0;
  /** The sessions whose report could not be read, and the last runs already looked for. In memory, of the account signed in. */
  private readonly unreadLogs = new Set<string>();
  private readonly looked = new Set<string>();
  private collecting: Promise<void> = Promise.resolve();
  /** The sessions whose failed reading this app run has counted. */
  private readonly counted = new Set<string>();
  /** What was handed over or counted and could not be written: it holds for this app run. By org and task. */
  private readonly unsavedHanded = new Map<string, HandedTask>();

  constructor(private readonly deps: ScheduledDeps) {
    this.trials = deps.trials ?? new Trials();
  }

  private get enabled(): boolean {
    return this.deps.enabled ?? SCHEDULED_SECTION;
  }

  /** Whether a task can be created from the app. */
  get creates(): boolean {
    return this.enabled && (this.deps.createEnabled ?? SCHEDULED_CREATE);
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private call(orgId: string, call: ScheduledCall): Promise<RunResult> {
    const d = this.deps;
    const claudePath = d.claudePath();
    if (!claudePath) return Promise.resolve({ ok: false, reason: 'commandFailed', ...(call.action === 'run' || call.action === 'create' ? { unsent: true as const } : {}) });
    const model = call.action === 'create' || call.action === 'edit' ? SCHEDULED_CREATE_MODEL : SCHEDULED_DEFAULT_MODEL;
    return runScheduledCall(
      { spawn: d.spawn(orgId), broker: d.broker, serverScript: d.serverScript, hookScript: d.hookScript, nodePath: d.nodePath, tmpRoot: d.tmpRoot, timeoutMs: d.timeoutMs, log: d.log, claudePath, model: d.model() || model, hqPaths: d.hqPaths() },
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
    this.reasons.clear();
    this.settings.clear();
    this.connections.clear();
    this.edits.clear();
    this.confirmed.clear();
    for (const [orgId, trying] of this.trying) {
      if (!trying.end) continue;
      trying.abort.abort();
      // What was held of it goes below: nothing else would say that it ended.
      this.trialOver(orgId, trying, 'failed');
    }
    for (const orgId of this.deps.orgs()) this.trials.forget(orgId);
    this.unreadLogs.clear();
    this.looked.clear();
    this.removed.clear();
  }

  /** Who is signed in now. Another account, or none, drops everything held in memory. */
  private async account(): Promise<ClaudeAccount> {
    const account = await this.deps.account();
    if (account.signedOut) this.drop();
    else if (account.email !== this.email) {
      this.drop();
      this.email = account.email;
    }
    if (account.email !== null && account.email !== this.signedIn) {
      this.signedIn = account.email;
      // Another account hides or brings back the cards of every org.
      for (const orgId of this.deps.orgs()) this.check(orgId);
    }
    return account;
  }

  /** One piece of work at a time for an org: two never write its file over each other. */
  private queued<T>(orgId: string, work: () => Promise<T>): Promise<T> {
    // Whatever the work saved or changed may change the org's problem cards.
    const next = (this.queues.get(orgId) ?? Promise.resolve()).then(work, work).finally(() => this.check(orgId));
    this.queues.set(orgId, next.catch(() => undefined));
    return next;
  }

  /**
   * Looks the account up again after a reading. Another one, signed out, or an email that is no longer known: the memory is
   * dropped, and what was just read must not be applied nor saved.
   */
  private async stillSame(start: ClaudeAccount): Promise<boolean> {
    const now = await this.deps.account();
    const same = !now.signedOut && now.email?.toLowerCase() === start.email?.toLowerCase();
    if (!same) this.drop();
    return same;
  }

  private context(orgId: string): Context {
    const { whole, refs: named } = this.deps.orgTasks(orgId);
    const refs = refsById(named);
    const approvals = readApprovals(approvedFile(this.deps.dataDir, orgId));
    const file = actionsFile(this.deps.dataDir, orgId);
    const done = readActions(file);
    const unwritten = this.unwritten.get(orgId) ?? new Map<string, TaskAction>();
    this.unwritten.set(orgId, unwritten);
    for (const [id, action] of unwritten) done.set(id, action);
    const keep = (next: TaskAction, hold = true): boolean => {
      const written = putAction(file, next.id, next);
      if (!written && !hold) return false;
      if (written) unwritten.delete(next.id);
      else unwritten.set(next.id, next);
      done.set(next.id, next);
      return written;
    };
    const also = [...(whole ? [] : approvals.values()), ...[...done.values()].filter((a) => a.switchedOn)];
    for (const a of also) {
      if (isTaskId(a.id) && !refs.has(a.id)) refs.set(a.id, { id: a.id, owner: a.owner, ...(a.name === undefined ? {} : { name: a.name }) });
    }
    for (const a of done.values()) if (isHidden(a)) refs.delete(a.id);
    return { whole, refs, approvals, actions: done, keep };
  }

  /** The tasks that other orgs of the app name as theirs, with the org's name. */
  private claimed(orgId: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const other of this.deps.orgs()) {
      if (other === orgId) continue;
      for (const id of this.context(other).refs.keys()) if (!out.has(id)) out.set(id, this.deps.orgName(other));
    }
    return out;
  }

  /** The org's problem cards, from the record and the last reading kept. No process. */
  problems(orgId: string): ScheduledProblem[] {
    const found = this.findProblems(orgId);
    if (this.enabled && !this.told.has(orgId)) this.told.set(orgId, JSON.stringify(found));
    return found;
  }

  /** `detail`: what the detail of a task warns of, so whatever was dismissed. */
  private findProblems(orgId: string, detail = false): ScheduledProblem[] {
    const file = scheduledFile(this.deps.dataDir, orgId);
    if (!this.enabled || !fs.existsSync(file)) return [];
    const { refs, approvals, actions: done } = this.context(orgId);
    const org = this.deps.org(orgId);
    const store = readStore(file, new Set(refs.keys()));
    const current = markOf(this.signedIn);
    const foreign = current !== undefined && store?.account !== undefined && store.account !== current;
    const mark = current ?? store?.account;
    const held = this.unsavedCards.get(orgId);
    for (const id of held?.keys() ?? []) if (!done.get(id)?.unsaved) held!.delete(id);
    const rows = new Map((foreign ? [] : (store?.tasks ?? [])).map((t) => [t.id, t]));
    return problemsOf({
      refs: refs.values(),
      rows,
      zone: this.zoneFor(rows.values()),
      approvals,
      records: new Map((org ? readRecords(org.hq).tasks : []).map((t) => [t.id, t])),
      actions: done,
      closed: org?.closed ?? true,
      mark,
      sameAccount: mark !== undefined && store?.account === mark,
      dismissed: detail ? new Map() : readDismissed(dismissedFile(this.deps.dataDir, orgId)),
      now: this.now(),
      ...(detail || !held ? {} : { held }),
    });
  }

  /** The zone of the expressions, from the next runs kept and listed. */
  private zoneFor(rows: Iterable<StoredTask>): Zone | null {
    return zoneOf([...rows, ...(this.listing?.tasks.values() ?? [])], this.now());
  }

  private check(orgId: string): void {
    if (!this.enabled) return;
    try {
      const found = JSON.stringify(this.findProblems(orgId));
      if (found === (this.told.get(orgId) ?? '[]')) return;
      this.told.set(orgId, found);
      this.deps.onProblems?.(orgId);
    } catch {
      // the next reading or change looks again
    }
  }

  /** Hides one problem that is there now, and nothing else. False when there is no such problem or it could not be saved. */
  dismiss(orgId: string, input: { taskId: string; kind: string; key: string }): boolean {
    const problem = this.problems(orgId).find((p) => p.taskId === input.taskId && p.kind === input.kind && p.key === input.key);
    if (!problem) return false;
    // A card that only says it is not saved: nothing to remember, the save is still tried.
    if (!this.unsavedCards.get(orgId)?.delete(problem.taskId)) {
      const file = dismissedFile(this.deps.dataDir, orgId);
      const dismissed = readDismissed(file);
      dismissed.set(problem.taskId, { ...dismissed.get(problem.taskId), [problem.kind]: keptKey(problem.key) });
      if (!writeDismissed(file, dismissed)) return false;
    }
    // A card went: that is told whatever was last noted.
    this.told.set(orgId, JSON.stringify(this.findProblems(orgId)));
    this.deps.onProblems?.(orgId);
    return true;
  }

  /** The org's record changed on disk. With a whole record, the dismissals of tasks it no longer names are dropped. */
  recordChanged(orgId: string): void {
    if (!this.enabled) return;
    const file = dismissedFile(this.deps.dataDir, orgId);
    if (fs.existsSync(file)) {
      const { whole, refs } = this.context(orgId);
      const dismissed = readDismissed(file);
      const dropped = whole ? [...dismissed.keys()].filter((id) => !refs.has(id)) : [];
      for (const id of dropped) dismissed.delete(id);
      if (dropped.length > 0) writeDismissed(file, dismissed);
    }
    this.check(orgId);
  }

  /** What the section shows. The list is read again when the last whole one is old or `force` is set. */
  openSection(orgId: string, opts: { force?: boolean } = {}): Promise<ScheduledViewData> {
    const running = this.sections.get(orgId);
    if (running) return running;
    const before = this.readyIds(orgId);
    const work = async () => {
      const view = await this.section(orgId, opts.force === true);
      // What was settled or paused is in the org now, or to be told (or one the view told is over): shown from what is held.
      const { joined, late } = await this.settle(orgId);
      const changed = await this.settleChanges(orgId);
      const paused = await this.pauseClosed(orgId);
      return joined || changed || paused || late.length > 0 || view.late.length > 0 ? this.stored(orgId) : view;
    };
    const next = this.queued(orgId, work).finally(() => this.sections.delete(orgId));
    this.sections.set(orgId, next);
    // Behind the view, which does not wait for it.
    void next.then(
      ({ reason }) => {
        if (reason !== null && reason !== 'morePages') return;
        this.collect(orgId, opts.force === true);
        this.confirmMissing(orgId);
        this.offer(orgId, before);
      },
      () => undefined,
    );
    return next;
  }

  /** When what runs after an opening of the section or of the org has ended. */
  idle(): Promise<void> {
    return this.collecting;
  }

  /** The report of the last finished run of each of the org's tasks, where none is held: one process at a time. */
  private collect(orgId: string, again: boolean): void {
    if (!this.enabled) return;
    const work = async () => {
      if (again) this.looked.clear();
      let tasks = 0;
      for (const id of this.context(orgId).refs.keys()) {
        if (tasks >= SECTION_TASKS) return;
        // Queued one task at a time, so that what the user presses does not wait for all of them.
        if (await this.queued(orgId, () => this.readRuns(orgId, id, 'last'))) tasks++;
      }
    };
    this.collecting = this.collecting.then(work).catch(() => undefined);
  }

  /**
   * The list of runs of the tasks that seem to miss one and have no reading of it since: without it there is no card. Once
   * per app run for each missed time, until "Check now".
   */
  private confirmMissing(orgId: string): void {
    if (!this.enabled) return;
    const work = async () => {
      let tasks = 0;
      for (const id of this.context(orgId).refs.keys()) {
        if (tasks >= SECTION_TASKS) return;
        // Looked at first from what is kept: nothing is asked for a task that misses nothing.
        if (this.unconfirmed(orgId, id) === null) continue;
        if (await this.queued(orgId, () => this.readRuns(orgId, id, 'missing'))) tasks++;
      }
    };
    this.collecting = this.collecting.then(work).catch(() => undefined);
  }

  /** The missed time of a task whose list of runs was not read since, as the key it is looked for once by; else null. */
  private unconfirmed(orgId: string, id: string): string | null {
    const { rows } = this.load(orgId, this.context(orgId), this.email, true);
    const row = rows.get(id);
    if (!row) return null;
    const zone = this.zoneFor(rows.values());
    const seen = seemsMissing(row, zone);
    const key = seen && `${orgId}\n${id}\nmissing\n${seen.first}`;
    return !key || this.looked.has(key) || missingOf(row, zone) ? null : key;
  }

  /** A task's detail was opened: its list of runs, then the logs of the newest ended runs with no report held. */
  async reports(orgId: string, id: string): Promise<void> {
    if (!this.enabled) return;
    const before = this.readyIds(orgId);
    await this.queued(orgId, () => this.readRuns(orgId, id, 'detail'));
    this.offer(orgId, before);
  }

  /** Once what is being read has ended: tells that there are runs to record, when some are new since `before` (or whatever there is, with none). */
  private offer(orgId: string, before?: ReadonlySet<string>): void {
    if (!this.enabled) return;
    this.collecting = this.collecting
      .then(() => {
        if (!before || [...this.readyIds(orgId)].some((id) => !before.has(id))) this.deps.onResults?.(orgId);
      })
      .catch(() => undefined);
  }

  /** The reports of the new finished runs of an org just opened, oldest first, so that they can be recorded. */
  private collectNew(orgId: string): void {
    const work = async () => {
      if (this.deps.org(orgId)?.closed !== false) return;
      const budget = { logs: OPENING_LOGS };
      const due = this.taskRuns(orgId)
        .flatMap(({ task, held }) => {
          const look = runsToLook(task, { held, unread: this.unreadLogs }).filter((l) => l.due && !this.looked.has(lookKey(orgId, task.record.id, l.run)));
          return look.length ? [{ id: task.record.id, from: Date.parse(look[0].run.startedAt!) }] : [];
        })
        .sort((a, b) => a.from - b.from);
      let tasks = 0;
      for (const { id } of due) {
        if (tasks >= SECTION_TASKS || budget.logs <= 0) return;
        if (await this.queued(orgId, () => this.readRuns(orgId, id, 'new', budget))) tasks++;
      }
    };
    this.collecting = this.collecting.then(work).catch(() => undefined);
    this.confirmMissing(orgId);
    this.offer(orgId);
  }

  private handedOf(orgId: string, id: string, file = readHanded(resultsFile(this.deps.dataDir, orgId))): HandedTask | undefined {
    return this.unsavedHanded.get(`${orgId}\n${id}`) ?? file.get(id);
  }

  private saveHanded(orgId: string, entry: HandedTask): void {
    const key = `${orgId}\n${entry.id}`;
    if (putHanded(resultsFile(this.deps.dataDir, orgId), entry.id, entry)) this.unsavedHanded.delete(key);
    else this.unsavedHanded.set(key, entry);
  }

  private countFailed(orgId: string, id: string, session: string): void {
    const key = `${orgId}\n${id}\n${session}`;
    if (this.counted.has(key)) return;
    this.counted.add(key);
    const entry = this.handedOf(orgId, id) ?? { id, handed: [], failed: {} };
    this.saveHanded(orgId, { ...entry, failed: { ...entry.failed, [session]: (entry.failed[session] ?? 0) + 1 } });
  }

  /** The org's recorded tasks of the account signed in that are on the list, with what is kept of their runs. No process. */
  private taskRuns(orgId: string): Array<{ task: TaskRuns; held: ReportRun[] }> {
    const org = this.enabled ? this.deps.org(orgId) : null;
    const mark = markOf(this.email);
    if (!org || org.closed || mark === undefined) return [];
    const records = readRecords(org.hq).tasks;
    if (records.length === 0) return [];
    const context = this.context(orgId);
    const { rows, sameAccount } = this.load(orgId, context, this.email, true);
    if (!sameAccount) return [];
    const file = readHanded(resultsFile(this.deps.dataDir, orgId));
    return records.flatMap((record) => {
      const row = rows.get(record.id);
      if (!row || row.gone || isHidden(context.actions.get(record.id)) || elsewhere(context.approvals.get(record.id), mark)) return [];
      const task: TaskRuns = { record, runs: row.runs ?? withRun([], row.lastRun), handed: this.handedOf(orgId, record.id, file), ended: hasEnded(row, this.now()) };
      return [{ task, held: this.heldRuns(orgId, record.id, mark) }];
    });
  }

  /** Every run that can be recorded now, oldest first, and where each task's started. */
  private ready(orgId: string): ResultsBatch {
    const since: Record<string, string> = {};
    const runs = this.taskRuns(orgId).flatMap(({ task, held }) => {
      const from = sinceOf(task);
      if (from !== null) since[task.record.id] = from;
      return readyRuns(task, { held, unread: this.unreadLogs });
    });
    return { runs: oldestFirst(runs), since };
  }

  private readyIds(orgId: string): Set<string> {
    try {
      return new Set(this.ready(orgId).runs.map((r) => `${r.task_id}\n${r.run_id}`));
    } catch {
      return new Set();
    }
  }

  /** The next runs to record of an open org, from what is kept, or null; the tasks in `skip` are left out. No process, never throws. */
  newResults(orgId: string, skip?: ReadonlySet<string>): ResultsBatch | null {
    try {
      const ready = this.ready(orgId);
      const { since } = ready;
      const runs = skip ? ready.runs.filter((r) => !skip.has(r.task_id)) : ready.runs;
      return runs.length ? { runs: runs.slice(0, MAX_RESULTS), since } : null;
    } catch {
      return null;
    }
  }

  /** How many runs can be recorded now. Never throws. */
  waitingResults(orgId: string): number {
    return this.readyIds(orgId).size;
  }

  /** Looks the account up, so that what was read under another one is not recorded. */
  async confirmAccount(): Promise<void> {
    await this.account();
  }

  canRecordResults(orgId: string): boolean {
    return canWriteHanded(resultsFile(this.deps.dataDir, orgId));
  }

  /** Runs that are now in the org's record. */
  resultsRecorded(orgId: string, runs: readonly ResultRun[], sinceByTask: ResultsBatch['since']): void {
    try {
      const file = resultsFile(this.deps.dataDir, orgId);
      const held = readHanded(file);
      for (const id of new Set(runs.map((r) => r.task_id))) {
        const sessions = runs.filter((r) => r.task_id === id).map((r) => r.run_id);
        const old = this.handedOf(orgId, id, held) ?? { id, handed: [], failed: {} };
        const since = old.since ?? (old.handed.length ? undefined : sinceByTask[id]);
        const failed = Object.fromEntries(Object.entries(old.failed).filter(([s]) => !sessions.includes(s)));
        const handed = [...old.handed, ...sessions].slice(-MAX_HANDED);
        const now = this.now().toISOString();
        const at = Object.fromEntries(Object.entries({ ...old.at, ...Object.fromEntries(sessions.map((x) => [x, now])) }).filter(([x]) => handed.includes(x)));
        this.saveHanded(orgId, { id, handed, failed, at, ...(since === undefined ? {} : { since }) });
      }
      const org = this.deps.org(orgId);
      const records = org ? readRecords(org.hq) : null;
      if (!records?.whole) return;
      const named = new Set(records.tasks.map((t) => t.id));
      for (const id of readHanded(file).keys()) if (!named.has(id)) putHanded(file, id, undefined);
    } catch {
      // never into the caller: what could not be written is kept in memory
    }
  }

  private heldRuns(orgId: string, id: string, mark: string | undefined): ReportRun[] {
    const entry = readReports(reportsFile(this.deps.dataDir, orgId)).get(id);
    return entry && entry.account === mark ? entry.runs : [];
  }

  /**
   * Reads the runs of one of the org's tasks and their reports: of the newest ones for its detail, of the last one only when
   * collecting (`last`), of the new ones after the org was opened (`new`, oldest first, within `budget`); `missing` reads the
   * list only. Only with the account
   * the task was read with, looked up again after every call. True when a process ran.
   */
  private async readRuns(orgId: string, id: string, what: 'detail' | 'last' | 'new' | 'missing', budget = { logs: 0 }): Promise<boolean> {
    const context = this.context(orgId);
    if (!context.refs.has(id)) return false;
    const account = await this.account();
    const mark = markOf(account.email);
    if (account.signedOut || mark === undefined || elsewhere(context.approvals.get(id), mark)) return false;
    const { rows, save } = this.load(orgId, context, account.email);
    let row = rows.get(id);
    if (!row || row.gone) return false;
    if (what === 'missing') {
      const key = this.unconfirmed(orgId, id);
      if (key === null) return false;
      this.looked.add(key);
    }
    let held = this.heldRuns(orgId, id, mark);
    let runs = row.runs ?? withRun([], row.lastRun);
    const last = what === 'last' ? row.lastRun : undefined;
    if (what === 'last') {
      if (last?.startedAt === undefined || outcomeOf(last.status) !== 'finished') return false;
      const session = sameRun(runs, last)?.session;
      const near = (h: ReportRun) => Math.abs(Date.parse(h.startedAt ?? '') - Date.parse(last.startedAt!)) <= NEAR_RUN_MS;
      if (held.some((h) => h.session === session || near(h))) return false;
      const key = `${orgId}\n${id}\n${last.startedAt}`;
      if (this.looked.has(key)) return false;
      this.looked.add(key);
    }
    const record = what === 'new' ? readRecords(this.deps.org(orgId)?.hq ?? '').tasks.find((t) => t.id === id) : undefined;
    const toLook = () => (record ? runsToLook({ record, runs, handed: this.handedOf(orgId, id) }, { held, unread: this.unreadLogs }) : []);
    const wanted = toLook().filter((l) => l.due && !this.looked.has(lookKey(orgId, id, l.run)));
    if (what === 'new' && wanted.length === 0) return false;
    const asked = this.now().toISOString();
    const listed = await this.call(orgId, { action: 'list_runs', id });
    if (!(await this.stillSame(account))) return true;
    const found = listed.ok ? parseRuns(listed.raw, id) : null;
    if (!found) {
      for (const l of wanted) this.looked.add(lookKey(orgId, id, l.run));
      return true;
    }
    let changed = false;
    const keepRuns = (next: ScheduledRun[]) => {
      if (JSON.stringify(next) === JSON.stringify(runs)) return;
      runs = next;
      row = { ...row!, runs };
      rows.set(id, row);
      save();
      changed = true;
    };
    const zone = this.zoneFor(rows.values());
    const missed = () => JSON.stringify(missingOf(row!, zone));
    const before = missed();
    // A run with no start cannot be placed: then the list has not said which runs there are.
    if (found.runs.every((r) => r.startedAt !== undefined)) {
      row = { ...row, runsReadAt: asked };
      rows.set(id, row);
      save();
    }
    keepRuns(withFound(runs, found.runs));
    if (missed() !== before) changed = true;
    const target = last && sameRun(runs, last)?.session;
    const due =
      what === 'missing'
        ? []
        : what === 'new'
        ? toLook().map((l) => l.run)
        : runs.filter((r) => outcomeOf(r.status) !== 'running' && (what === 'detail' || r.session === target));
    const unheld = due.map((r) => r.session).filter((s): s is string => s !== undefined && !held.some((h) => h.session === s));
    const sessions = unheld.slice(0, what === 'new' ? budget.logs : DETAIL_LOGS);
    if (what === 'new') {
      budget.logs -= sessions.length;
      // Those left out for the budget are looked at when the org is opened again.
      const later = new Set(unheld.slice(sessions.length));
      for (const l of wanted) {
        const session = sameRun(runs, l.run)?.session;
        if (session === undefined || !later.has(session)) this.looked.add(lookKey(orgId, id, l.run));
      }
    }
    for (const session of sessions) {
      const read = await this.call(orgId, { action: 'get_run_log', session });
      if (!(await this.stillSame(account))) return true;
      const log = read.ok ? parseLog(read.raw, session) : null;
      const run = runs.find((r) => r.session === session)!;
      if (log?.ended && outcomeOf(run.status) === undefined) keepRuns(runs.map((r) => (r === run ? { ...r, status: log.ended === 'success' ? 'succeeded' : 'failed' } : r)));
      if (!log || log.held.kind === 'unread') {
        changed ||= !this.unreadLogs.has(session);
        this.unreadLogs.add(session);
        this.countFailed(orgId, id, session);
      } else {
        held = [{ session, startedAt: run.startedAt, at: this.now().toISOString(), held: log.held }, ...held];
        putReports(reportsFile(this.deps.dataDir, orgId), id, { id, account: mark, runs: held });
        this.unreadLogs.delete(session);
        changed = true;
      }
      // What failed for one would fail for the next.
      if (!read.ok && read.reason !== 'notFound' && read.reason !== 'tooLarge') break;
    }
    if (changed) this.deps.onRead?.(orgId);
    return true;
  }

  /** Drops the reports of tasks the org no longer names (a record read whole), and of deleted ones. */
  private dropReports(orgId: string, { whole, refs, actions: done }: Context): void {
    const file = reportsFile(this.deps.dataDir, orgId);
    if (!fs.existsSync(file)) return;
    const held = readReports(file);
    const kept = pruneReports(held, whole ? refs.keys() : [...held.keys()].filter((id) => !isHidden(done.get(id))));
    for (const id of held.keys()) if (!kept.has(id)) putReports(file, id, undefined);
  }

  /** The same from memory, disk and the record only: no process. */
  stored(orgId: string): ScheduledViewData {
    if (!this.enabled) return this.view(orgId, { whole: true, refs: new Map(), approvals: new Map(), actions: new Map(), keep: () => false }, new Map(), { listing: null, reason: 'off' }, null);
    const context = this.context(orgId);
    const { rows } = this.load(orgId, context, this.email, true);
    if (this.listing) this.applyListing(orgId, context, rows, this.listing, markOf(this.email), false);
    return this.view(orgId, context, rows, { listing: this.listing, reason: this.reasons.get(orgId) ?? null }, this.email);
  }

  /** The org was opened: only its own tasks, by id, never the list. No recorded task, no process at all. */
  openOrg(orgId: string): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    const running = this.openings.get(orgId);
    if (running) return running;
    const work = async () => {
      await this.readOwn(orgId);
      await this.settle(orgId);
      await this.settleChanges(orgId);
      await this.pauseClosed(orgId);
    };
    const next = this.queued(orgId, work).finally(() => this.openings.delete(orgId));
    this.openings.set(orgId, next);
    // Behind the opening, which does not wait for it.
    void next.then(
      () => this.collectNew(orgId),
      () => undefined,
    );
    return next;
  }

  /**
   * The org's stored tasks, without those read from another account. A whole record with no task has no file (unless
   * `readOnly`, nothing is removed). While the record is not whole, the other entries of the file stay as written.
   */
  private load(orgId: string, context: Context, email: string | null, readOnly = false) {
    const { whole, refs } = context;
    if (!readOnly) this.dropReports(orgId, context);
    const file = scheduledFile(this.deps.dataDir, orgId);
    let ids = new Set(refs.keys());
    if (ids.size === 0 && whole && !readOnly) writeStore(file, { schema: STORE_SCHEMA, tasks: [] }, ids);
    const store = readStore(file, ids);
    const mark = markOf(email);
    const foreign = mark !== undefined && store?.account !== undefined && store.account !== mark;
    const rows = new Map((foreign ? [] : (store?.tasks ?? [])).map((t) => [t.id, t]));
    const sameAccount = mark !== undefined && store?.account === mark;
    const save = (): void => {
      // With no account to mark it with, nothing is written; entries of another account are never marked as this one's.
      if (mark === undefined || (!whole && foreign)) return;
      // A deleted task found on again joins them after this load.
      ids = new Set(refs.keys());
      const keep = whole ? [] : storedEntries(file).filter((e) => !ids.has((e as { id?: string } | null)?.id ?? ''));
      const next: ScheduledStore = { schema: STORE_SCHEMA, account: mark, tasks: [...rows.values()] };
      if (ids.size > 0) writeStore(file, next, ids, keep);
    };
    return { rows, sameAccount, save };
  }

  /** A task's facts as read just now. `commit` is false for a view from memory: nothing is written. */
  private put(orgId: string, context: Context, rows: Map<string, StoredTask>, task: ScheduledTaskSummary, readAt: string, mark: string | undefined, commit = true, zone?: Zone): { row: StoredTask; recordSaved: boolean } {
    const old = rows.get(task.id);
    const hq = this.deps.org(orgId)?.hq ?? null;
    const reading = { dataDir: this.deps.dataDir, orgId, hq, mark, now: this.now(), context, commit, ...(zone ? { zone } : {}) };
    const seen = observe(reading, old, merge(old, { ...task, readAt }, this.now()));
    rows.set(task.id, seen.row);
    if (commit) this.failed.get(orgId)?.delete(task.id);
    return seen;
  }

  /** Reads one of the org's tasks into `rows`. False when the account changed meanwhile: nothing was applied. */
  private async readRow(orgId: string, id: string, context: Context, rows: Map<string, StoredTask>, sameAccount: boolean, account: ClaudeAccount): Promise<boolean> {
    const detail = await this.read(orgId, id);
    if (!(await this.stillSame(account))) return false;
    const failed = this.failed.get(orgId) ?? new Set<string>();
    this.failed.set(orgId, failed);
    const now = this.now();
    const old = rows.get(id);
    failed.delete(id);
    if (detail.task) this.put(orgId, context, rows, summaryOf(detail.task), now.toISOString(), markOf(account.email));
    else if (detail.reason === 'notFound' && old && hasEnded(old, now)) return true;
    else if (detail.reason === 'notFound' && old && sameAccount) rows.set(id, { ...old, gone: true });
    else failed.add(id);
    return true;
  }

  private async readOwn(orgId: string): Promise<void> {
    settleRecords(this.deps.dataDir, orgId, this.deps.org(orgId)?.hq ?? null);
    const context = this.context(orgId);
    const deleted = [...context.actions.values()].some((a) => a.deletedAt !== undefined);
    if (context.refs.size === 0 && !deleted) return void this.load(orgId, context, null);
    const account = await this.account();
    if (account.signedOut) return this.saveAll(orgId, context);
    const mark = markOf(account.email);
    const { rows, sameAccount, save } = this.load(orgId, context, account.email);
    for (const id of context.refs.keys()) {
      if (elsewhere(context.approvals.get(id), mark)) continue;
      const row = rows.get(id);
      if (row?.gone || (row && settled(row, this.now()))) continue;
      if (!(await this.readRow(orgId, id, context, rows, sameAccount, account))) return;
    }
    if (deleted && !(await this.bringBack(orgId, context, rows, account))) return;
    save();
    this.saveAll(orgId, context);
  }

  /** Tries again what Claude confirmed and the org does not say yet. After the readings, which drop what is no longer so. */
  private saveAll(orgId: string, context: Context): void {
    const hq = this.deps.org(orgId)?.hq ?? null;
    for (const id of context.actions.keys()) saveUnsaved(this.deps.dataDir, orgId, hq, context, id);
  }

  /** "Try again": only saves. True when the org says what was confirmed. */
  saveTask(orgId: string, { id }: { id: string }): Promise<boolean> {
    if (!this.enabled) return Promise.resolve(false);
    return this.queued(orgId, async () => {
      const changed = await saveVerified(this.editHost(), orgId, id);
      return saveUnsaved(this.deps.dataDir, orgId, this.deps.org(orgId)?.hq ?? null, this.context(orgId), id) && changed;
    });
  }

  /** Deleted tasks that are on again join the org's. False when the account changed meanwhile. */
  private async bringBack(orgId: string, context: Context, rows: Map<string, StoredTask>, account: ClaudeAccount): Promise<boolean> {
    const mark = markOf(account.email);
    const hq = this.deps.org(orgId)?.hq ?? null;
    const back = await readDeleted({ dataDir: this.deps.dataDir, orgId, hq, mark, now: this.now(), read: (id) => this.read(orgId, id), stillSame: () => this.stillSame(account) });
    if (back === null) return false;
    context.actions = readActions(actionsFile(this.deps.dataDir, orgId));
    for (const { ref, task } of back) {
      context.refs.set(ref.id, ref);
      this.put(orgId, context, rows, task, this.now().toISOString(), mark);
    }
    return true;
  }

  private applyListing(orgId: string, context: Context, rows: Map<string, StoredTask>, listing: Listing, mark: string | undefined, commit = true): void {
    for (const id of context.refs.keys()) {
      const listed = listing.tasks.get(id);
      const old = rows.get(id);
      if (!listed || elsewhere(context.approvals.get(id), mark) || (old && old.readAt >= listing.readAt)) continue;
      this.put(orgId, context, rows, listed, listing.readAt, mark, commit);
    }
  }

  private async section(orgId: string, force: boolean): Promise<ScheduledViewData> {
    if (this.enabled) settleRecords(this.deps.dataDir, orgId, this.deps.org(orgId)?.hq ?? null);
    const context = this.context(orgId);
    if (!this.enabled) return this.view(orgId, context, new Map(), { listing: null, reason: 'off' }, null);
    const account = await this.account();
    const { rows, sameAccount, save } = this.load(orgId, context, account.email);
    if (account.signedOut) {
      this.saveAll(orgId, context);
      return this.view(orgId, context, rows, { listing: null, reason: 'notSignedIn' }, null);
    }
    /** The account changed while it was being read. */
    const switched = () => this.view(orgId, context, new Map(), { listing: null, reason: 'other' }, null);
    const epoch = this.epoch;
    let result = await this.readList(orgId, force);
    if (!result.cached && !(await this.stillSame(account))) return switched();
    if (epoch !== this.epoch) result = { listing: null, reason: 'other' };
    const { listing, reason } = result;
    const mark = markOf(account.email);
    if (listing) {
      this.applyListing(orgId, context, rows, listing, mark);
      const whole = reason === null || reason === 'morePages';
      if (whole && (force || this.followed.get(orgId) !== listing.readAt)) {
        for (const id of context.refs.keys()) {
          const row = rows.get(id);
          const listed = listing.tasks.get(id);
          if (elsewhere(context.approvals.get(id), mark) || (row && settled(row, this.now()))) continue;
          if (listed ? !listed.lastRun || (listed.lastRun.status && listed.lastRun.url) : row?.gone) continue;
          if (!(await this.readRow(orgId, id, context, rows, sameAccount, account))) return switched();
        }
        if ([...context.actions.values()].some((a) => a.deletedAt !== undefined)) {
          if (!(await this.bringBack(orgId, context, rows, account))) return switched();
        }
        this.followed.set(orgId, listing.readAt);
      }
    }
    save();
    this.saveAll(orgId, context);
    this.reasons.set(orgId, reason);
    return this.view(orgId, context, rows, result, account.email);
  }

  /** One of the org's tasks as shown: the stored facts, else what the record and the approval say. */
  private ownTask(orgId: string, ref: OrgTaskRef, row: StoredTask | undefined, context: Context, zone: Zone | null, other: boolean, mark: string | undefined, record: OrgRecord | undefined): ScheduledOwnTask {
    const approval = context.approvals.get(ref.id);
    // The record's name wins.
    const name = ref.name ?? row?.name ?? approval?.name;
    let task: ScheduledOwnTask;
    if (row) {
      const { gone: _gone, runs: _runs, pausedOutside, onSince: _since, runsReadAt: _listed, readAt, ...facts } = row;
      task = { ...factsOf(facts), readAt, owner: ref.owner, ...(this.failed.get(orgId)?.has(ref.id) ? { stale: true as const } : {}) };
      if (task.lastRun) task.lastRun = this.recordedRuns(orgId, record, [this.shownLast(orgId, ref.id, task.lastRun, row.runs ?? [], mark)])[0];
      if (pausedOutside !== undefined && !timeIsUp(row, this.now())) task.pausedOnClaude = true;
      const time = this.enabled ? this.timeInfo(orgId, row, zone, other) : undefined;
      if (time) task.time = time;
      if (!other && mark !== undefined && this.canChange(orgId) && !context.actions.get(ref.id)?.edit && this.canRun(row, context, record)) task.canRun = true;
      const missing = this.enabled && !other ? missingOf(row, zone) : null;
      if (missing) task.missing = missing;
    } else {
      const cron = ref.cron ?? approval?.cron;
      const once = ref.once ?? approval?.once;
      task = { id: ref.id, owner: ref.owner, ...(cron === undefined ? {} : { cron }), ...(once === undefined ? {} : { once }), ...(ref.status ? { recordStatus: ref.status } : {}), readAt: null };
    }
    if (name !== undefined) task.name = name;
    const done = context.actions.get(ref.id);
    if (done?.switchedOn && row?.enabled !== false) task.switchedOn = true;
    const withdrawn = withdrawnOf(record, done);
    if (withdrawn !== undefined) task.withdrawn = withdrawn;
    if (done?.unsaved || done?.edit?.verified) task.notSaved = true;
    const attempt = runAttemptOf(done, this.now());
    if (attempt) task.runAttempt = attempt;
    if (task.cron === undefined && task.once === undefined && ref.when !== undefined) task.when = ref.when;
    return task;
  }

  /** The last run as the task gave it, with what is known of the same run among the kept ones. */
  private shownLast(orgId: string, id: string, last: ScheduledRun, runs: ScheduledRun[], mark: string | undefined): ScheduledRun {
    const kept = sameRun(runs, last);
    if (kept?.session === undefined) return last;
    const status = outcomeOf(last.status) === undefined ? (kept.status ?? last.status) : last.status;
    return reported({ ...last, session: kept.session, ...(status === undefined ? {} : { status }) }, this.heldRuns(orgId, id, mark), this.unreadLogs);
  }

  private shownRuns(orgId: string, id: string, runs: ScheduledRun[], mark: string | undefined): ScheduledRun[] {
    const held = this.heldRuns(orgId, id, mark);
    return runs.map((run) => reported(run, held, this.unreadLogs));
  }

  /** `runs`, saying which ones the org's record holds. */
  private recordedRuns(orgId: string, record: OrgRecord | undefined, runs: ScheduledRun[]): ScheduledRun[] {
    if (!record) return runs;
    const at = this.handedOf(orgId, record.id)?.at;
    return runs.map((run) => {
      if (!recorded(record, run)) return run;
      const when = run.session === undefined ? undefined : at?.[run.session];
      return { ...run, recorded: when ? { at: when } : {} };
    });
  }

  private timeInfo(orgId: string, row: StoredTask, zone: Zone | null, other: boolean): ScheduledTimeInfo | undefined {
    if (row.cron === undefined && row.once === undefined) return undefined;
    const now = this.now();
    const needsZone = row.cron !== undefined;
    const form = needsZone && !zone ? null : formOf(row, zone ?? 'utc', now);
    const blocked = this.deps.org(orgId)?.closed ? 'closedOrg' : other ? 'otherAccount' : byClaude(row) ? 'builtIn' : hasEnded(row, now) ? 'ended' : needsZone && !zone ? 'zoneUnknown' : null;
    return { form, blocked };
  }

  /** "Run now" on what is kept; the press reads the task again. */
  private canRun(row: StoredTask, context: Context, record: OrgRecord | undefined): boolean {
    const { matches } = compare(context.approvals.get(row.id), record, row, { now: null, approved: null }, context.actions.get(row.id)?.time);
    return runRefusal(row, { switchedOn: context.actions.get(row.id)?.switchedOn !== undefined, matches }, this.now()) === null;
  }

  private canChange(orgId: string): boolean {
    const org = this.enabled ? this.deps.org(orgId) : null;
    return org !== null && !org.closed;
  }

  private view(orgId: string, context: Context, rows: Map<string, StoredTask>, { listing, reason }: ListResult, email: string | null): ScheduledViewData {
    const { whole, refs, approvals } = context;
    const own: ScheduledOwnTask[] = [];
    const gone: (string | null)[] = [];
    const mark = markOf(email);
    let otherAccount = false;
    let latest: string | null = null;
    const zone = zoneOf([...rows.values(), ...(listing?.tasks.values() ?? [])], this.now());
    const org = this.enabled ? this.deps.org(orgId) : null;
    const records = new Map((org ? readRecords(org.hq).tasks : []).map((t) => [t.id, t]));
    for (const ref of refs.values()) {
      const approval = approvals.get(ref.id);
      const other = elsewhere(approval, mark);
      if (other) otherAccount = true;
      const row = other ? undefined : rows.get(ref.id);
      if (row && (latest === null || row.readAt > latest)) latest = row.readAt;
      if (row?.gone) gone.push(ref.name ?? row.name ?? null);
      else own.push(this.ownTask(orgId, ref, row, context, zone, other, mark, records.get(ref.id)));
    }
    let others: ScheduledTaskFacts[] | null = null;
    const otherOrgs = new Map<string, number>();
    if (listing) {
      const claimed = this.claimed(orgId);
      others = [];
      for (const task of listing.tasks.values()) {
        // One taken off the list is not another task while it stays off.
        if (refs.has(task.id) || (isHidden(context.actions.get(task.id)) && task.enabled !== true)) continue;
        const org = claimed.get(task.id);
        if (org !== undefined) {
          otherOrgs.set(org, (otherOrgs.get(org) ?? 0) + 1);
          continue;
        }
        // Deleted as one of no org: back once a listing shows it on.
        if (this.removed.has(task.id)) {
          if (task.enabled !== true) continue;
          this.removed.delete(task.id);
        }
        others.push(factsOf(task));
      }
    }
    return {
      account: email,
      own,
      others,
      readAt: listing?.readAt ?? latest,
      reason,
      unreadable: listing?.unreadable ?? 0,
      gone,
      otherOrgs: [...otherOrgs].map(([org, count]) => ({ org, count })),
      otherAccount,
      canAdd: whole && org !== null && !org.closed,
      recordUnread: !whole,
      canChange: this.canChange(orgId),
      late: this.lateCreations(orgId, mark),
      unrecorded: this.deps.unrecorded?.(orgId) ?? { count: 0, busy: false },
    };
  }

  /** The attempts to tell the user: of the account signed in, or all of them while that is not known. */
  private lateCreations(orgId: string, mark: string | undefined): ScheduledLateCreation[] {
    if (!this.creates) return [];
    return [...readCreations(creationsFile(this.deps.dataDir, orgId)).values()]
      .filter((a) => mark === undefined || a.account === mark)
      .map(lateOf)
      .filter((late) => late !== null);
  }

  /** Forgets an attempt whose task is off and was told. One that may still be on stays. */
  dismissLateCreation(orgId: string, key: string): boolean {
    const file = creationsFile(this.deps.dataDir, orgId);
    if (!this.creates || readCreations(file).get(key)?.late !== 'off') return false;
    // Its plan goes with it: with no attempt written down it could be sent again.
    this.plans.delete(key);
    return putCreation(file, key, undefined);
  }

  /** One of the org's tasks against what was approved. A process runs only when the instructions read last differ from it. */
  detail(orgId: string, id: string): Promise<ScheduledTaskViewResult> {
    if (!this.enabled) return Promise.resolve({ ok: false, reason: 'off' });
    return this.queued(orgId, () => this.taskView(orgId, id));
  }

  private async taskView(orgId: string, id: string): Promise<ScheduledTaskViewResult> {
    const context = this.context(orgId);
    const ref = context.refs.get(id);
    if (!ref) return { ok: false, reason: 'notFound' };
    const org = this.deps.org(orgId);
    const record = org ? readRecords(org.hq).tasks.find((t) => t.id === id) : undefined;
    const approval = context.approvals.get(id);
    const account = await this.account();
    const mark = markOf(account.email);
    const other = elsewhere(approval, mark);
    const { rows, sameAccount, save } = this.load(orgId, context, account.email);
    let row = other ? undefined : rows.get(id);
    const recordHash = record && fingerprint(record.instructions);
    const approvedText = record && (!approval || approval.textHash === recordHash) ? record.instructions : undefined;
    const what = approvedText === undefined ? undefined : whatOf(approvedText);
    const comparable = !!(row && !row.gone && sameAccount && (approval || record));
    let shown: string | null = null;
    if (comparable && row && (approval ? row.instructionsHash !== approval.instructionsHash : row.textHash !== recordHash)) {
      const read = await this.read(orgId, id);
      if (!(await this.stillSame(account))) return { ok: false, reason: 'other' };
      if (read.task) {
        row = this.put(orgId, context, rows, summaryOf(read.task), this.now().toISOString(), mark).row;
        shown = read.task.instructions ?? null;
        save();
      }
    }
    // A reading may just have taken a saved time as approved.
    const { matches, change } = comparable && row ? compare(context.approvals.get(id), record, row, { now: shown, approved: approvedText ?? null }, context.actions.get(id)?.time) : { matches: null, change: undefined };
    // Only what was shown whole can be approved.
    const token = change && row && mark && row.instructionsHash && !(change.instructions && change.instructions.now === null) ? tokenOf(mark, row) : null;
    const approvedOn = approval?.approvedOn ?? record?.approved;
    const stated: ScheduledTaskView['stated'] = Object.fromEntries(
      (['reads', 'updates', 'never', 'ifUnsure'] as const).flatMap((k) => (record?.[k] === undefined || record[k] === NOT_STATED ? [] : [[k, record[k]]])),
    );
    if (record?.connectors) stated.connectors = record.connectors;
    const problem = this.findProblems(orgId, true).find((p) => p.taskId === id);
    const shownTask = this.ownTask(orgId, ref, row?.gone ? undefined : row, context, zoneOf([...rows.values(), ...(this.listing?.tasks.values() ?? [])], this.now()), other, mark, record);
    const ofOrg = await this.orgTaskOf(orgId, org?.hq, shownTask.repositories, mark, change !== undefined);
    // What a run would not see, said only of a task that reads the org; local git, no network.
    const behind = ofOrg.orgRepo && org ? { unsynced: await this.unsynced(org.hq) } : {};
    const time = shownTask.time;
    // A withdrawn task is changed only after a new approval.
    const edit = this.creates && time && !time.blocked && shownTask.withdrawn === undefined ? editStart({ approval: context.approvals.get(id), record, row, action: context.actions.get(id), mark, sameAccount, matches, owner: ref.owner, connectors: row ? this.knownConnectors(orgId, ref.owner, id, row) : null }) : undefined;
    return {
      ok: true,
      detail: {
        ...(problem ? { problem } : {}),
        ...(edit ? { edit } : {}),
        ...(record && !other && shownTask.withdrawn === undefined && record.status !== 'ended' && !(row && (hasEnded(row, this.now()) || byClaude(row))) ? { canWithdraw: true as const } : {}),
        task: shownTask,
        ...ofOrg,
        ...behind,
        canChange: this.canChange(orgId),
        runs: this.recordedRuns(orgId, record, this.shownRuns(orgId, id, row?.runs ?? (row?.lastRun ? [row.lastRun] : []), mark)),
        ...(approvedOn === undefined ? {} : { approvedOn }),
        approvedAccount: !approval || mark === undefined ? 'unknown' : other ? 'other' : 'same',
        stated,
        ...(approvedText === undefined ? {} : { instructions: approvedText }),
        ...(what && what.length <= MAX_PLAN_WHAT ? { what } : {}),
        ...(approvedText !== undefined && org?.departments.some((d) => d.id === ref.owner) ? { ownerRules: ownerRulesOf(approvedText) } : {}),
        matches,
        ...(change ? { change: { token, ...change } } : {}),
      },
    };
  }

  /** One `get` with the account looked up before and after. */
  private async readChecked(orgId: string, id: string): Promise<{ task: ScheduledTask; account: ClaudeAccount } | { task: null; reason: ScheduledFailure; account: ClaudeAccount }> {
    const account = await this.account();
    if (account.signedOut) return { task: null, reason: 'notSignedIn', account };
    const read = await this.read(orgId, id);
    if (!(await this.stillSame(account))) return { task: null, reason: 'other', account };
    return read.task ? { task: read.task, account } : { task: null, reason: read.reason, account };
  }

  /** The org's repository, to be attached: remotes or a top level that cannot be read are as none. */
  private async orgRepo(hq: string): Promise<OrgRepo> {
    return this.attachable(hq, githubRepository((await this.deps.remoteUrls(hq)) ?? []));
  }

  /** The one the remotes name, unless attaching it would share more than the org. */
  private async attachable(hq: string, found: OrgRepo): Promise<OrgRepo> {
    if (found.state !== 'ready') return found;
    const inside = await (this.deps.insideAnother?.(hq) ?? insideAnother(hq));
    return inside === false ? found : { state: inside ? 'insideAnother' : 'notOnGithub' };
  }

  /** Whether a task approved with the org's repository may still be started: the choice to give it, as things are now. */
  private async orgHeld(orgId: string, repositories: string[], mark: string): Promise<'changed' | 'orgNotChosen' | null> {
    const hq = this.deps.org(orgId)?.hq;
    if (!this.creates) return null;
    if (hq === undefined) return 'changed';
    const found = await this.orgRepo(hq);
    if (found.state !== 'ready' || repositories.length !== 1 || repositories[0].toLowerCase() !== found.name.toLowerCase()) return 'changed';
    return this.orgChosen(orgId, found.name, mark, await this.visibility(found.name)) ? null : 'orgNotChosen';
  }

  private visibility(name: string): Promise<ScheduledOrgVisibility> {
    return this.deps.visibility?.(name) ?? visibilityOf(name);
  }

  private unsynced(hq: string): Promise<boolean | null> {
    return this.deps.unsynced?.(hq) ?? unsynced(hq);
  }

  private orgChosen(orgId: string, name: string, mark: string, visibility: ScheduledOrgVisibility): boolean {
    return choiceHolds(readOrgChoice(orgChoiceFile(this.deps.dataDir, orgId)), name, mark, visibility);
  }

  /** With creating off, a task on the org's repository is never taken. `unread`: it may be on it, and that cannot be told. */
  private async onOrgRepo(orgId: string, hq: string, task: ScheduledTask, mark: string | undefined): Promise<OnOrgRepo> {
    if (!task.repositories?.length) return 'none';
    const urls = await this.deps.remoteUrls(hq);
    if (urls === null) return 'unread';
    const named = githubRepository(urls);
    const mine = new Set(urls.map((u) => repositoryName(u).toLowerCase()));
    if (named.state === 'ready') mine.add(named.name.toLowerCase());
    if (!task.repositories.some((r) => mine.has(r.toLowerCase()))) return 'none';
    if (!this.creates || task.repositories.length !== 1) return 'refused';
    const found = await this.attachable(hq, named);
    if (found.state !== 'ready' || task.repositories[0].toLowerCase() !== found.name.toLowerCase()) return 'refused';
    return mark !== undefined && this.orgChosen(orgId, found.name, mark, await this.visibility(found.name)) ? 'chosen' : 'notChosen';
  }

  /** For an opened task: whether its one repository is the org's, and, with `choice`, whether giving it was chosen. */
  private async orgTaskOf(orgId: string, hq: string | undefined, repositories: string[] | undefined, mark: string | undefined, choice: boolean): Promise<{ orgRepo?: true; orgChosen?: boolean }> {
    if (!this.creates || hq === undefined || repositories?.length !== 1) return {};
    const found = await this.orgRepo(hq);
    if (found.state !== 'ready' || repositories[0].toLowerCase() !== found.name.toLowerCase()) return {};
    if (!choice) return { orgRepo: true };
    return { orgRepo: true, orgChosen: mark !== undefined && this.orgChosen(orgId, found.name, mark, await this.visibility(found.name)) };
  }

  /** What giving tasks the whole org would attach. With creating off, nothing is looked up. */
  async orgAccess(orgId: string): Promise<ScheduledOrgAccess> {
    const org = this.creates ? this.deps.org(orgId) : null;
    if (!org) return { state: 'off', account: null };
    if (org.closed) return { state: 'closedOrg', account: null };
    const account = await this.account();
    let email = account.signedOut ? null : account.email;
    const found = await this.orgRepo(org.hq);
    if (found.state !== 'ready') return { state: found.state, account: email };
    const [visibility, behind, githubAccount] = await Promise.all([
      this.visibility(found.name),
      this.unsynced(org.hq),
      this.deps.githubAccount?.(org.hq) ?? githubAccountOf(org.hq),
    ]);
    // Never a choice of one account beside the name of another.
    if (email !== null && !(await this.stillSame(account))) email = null;
    const mark = markOf(email);
    const choice = readOrgChoice(orgChoiceFile(this.deps.dataDir, orgId));
    if (mark === undefined) this.shownFor.delete(orgId);
    else this.shownFor.set(orgId, mark);
    const chosen = mark !== undefined && choiceHolds(choice, found.name, mark, visibility);
    return { state: 'ready', repository: found.name, visibility, ...(chosen ? { chosenOn: localDay(new Date(choice.at)) } : {}), unsynced: behind, githubAccount, account: email };
  }

  /** Records the choice, only while what was on screen is what is known now. */
  async chooseOrg(orgId: string, { repository, visibility }: { repository: string; visibility: string }): Promise<ScheduledOrgChoiceResult> {
    const refused = (reason: Extract<ScheduledOrgChoiceResult, { ok: false }>['reason']): ScheduledOrgChoiceResult => ({ ok: false, reason });
    const org = this.creates ? this.deps.org(orgId) : null;
    if (!org) return refused('off');
    if (org.closed) return refused('closedOrg');
    const account = await this.account();
    const mark = account.signedOut ? undefined : markOf(account.email);
    if (mark === undefined || mark !== this.shownFor.get(orgId)) return refused('account');
    const found = await this.orgRepo(org.hq);
    if (found.state !== 'ready' || found.name.toLowerCase() !== repository.toLowerCase()) return refused('changed');
    const seen = await this.visibility(found.name);
    if (seen !== visibility) return refused('changed');
    if (!(await this.stillSame(account))) return refused('account');
    if (this.deps.org(orgId)?.closed) return refused('closedOrg');
    const written = writeOrgChoice(orgChoiceFile(this.deps.dataDir, orgId), { repository: found.name, account: mark, at: this.now().toISOString(), visibility: seen });
    return written ? { ok: true } : refused('writeFailed');
  }

  /** The org's files changed: a closed one's tasks are looked at. */
  orgChanged(orgId: string): Promise<void> {
    if (!this.creates || !this.deps.org(orgId)?.closed) return Promise.resolve();
    return this.queued(orgId, async () => void (await this.pauseClosed(orgId)));
  }

  /**
   * The tasks of a closed org that were approved with a repository are paused, one at a time, each as by "Pause". Only those
   * of the account signed in, and not those known to be off. One that fails is tried again the next time. True when one was.
   */
  private async pauseClosed(orgId: string): Promise<boolean> {
    if (!this.creates || !this.deps.org(orgId)?.closed) return false;
    let paused = false;
    try {
      const { refs, approvals } = this.context(orgId);
      const attached = [...refs.keys()].filter((id) => approvals.get(id)?.repositories?.length);
      if (attached.length === 0) return false;
      const account = await this.account();
      const email = account.signedOut ? null : account.email;
      if (email === null) return false;
      const host = this.host();
      for (const id of attached) {
        // Looked at again for each: the one before took time.
        if (!this.deps.org(orgId)?.closed) break;
        const context = this.context(orgId);
        if (context.approvals.get(id)?.account !== markOf(email)) continue;
        const row = this.load(orgId, context, email, true).rows.get(id);
        if (row && (row.gone || row.enabled === false || hasEnded(row, this.now()))) continue;
        const result = await this.keepingCard(orgId, id, () => actions.pause(host, orgId, id));
        paused ||= result.ok;
      }
    } catch {
      // tried again the next time
    }
    return paused;
  }

  /** A task of the account as it would be added: what the user sees and approves. Writes nothing. */
  async readForAdd(orgId: string, source: ScheduledAddSource): Promise<ScheduledAddRead> {
    if (!this.enabled) return { kind: 'failed', reason: 'off' };
    const id = 'link' in source ? taskIdOfLink(source.link) : source.id;
    if (id === null) return { kind: 'notLink' };
    if (!isTaskId(id)) return { kind: 'notFound', account: null };
    const context = this.context(orgId);
    if (context.refs.has(id)) return { kind: 'own', id };
    const claimed = this.claimed(orgId).get(id);
    if (claimed !== undefined) return { kind: 'otherOrg', org: claimed };
    const org = this.deps.org(orgId);
    if (org?.closed) return { kind: 'refused', error: 'closedOrg' };
    if (!org || !context.whole) return { kind: 'refused', error: 'recordUnread' };
    const read = await this.readChecked(orgId, id);
    const { email } = read.account;
    if (!read.task) return read.reason === 'notFound' ? { kind: 'notFound', account: email } : { kind: 'failed', reason: read.reason };
    const { task } = read;
    const error = refusal(task);
    if (error) return { kind: 'refused', error };
    const summary = summaryOf(task);
    const { textHash: _text, ...facts } = summary;
    const on = await this.onOrgRepo(orgId, org.hq, task, markOf(email));
    if (on === 'unread') return { kind: 'refused', error: 'readFailed' };
    return {
      kind: 'card',
      card: { token: tokenOf(markOf(email) ?? '', summary), task: factsOf(facts), instructions: task.instructions!, account: email, orgRepo: on !== 'none', ...(on === 'chosen' || on === 'notChosen' ? { orgChosen: on === 'chosen' } : {}) },
    };
  }

  /** The task as it is now, if it is what `token` stands for and can be approved. */
  private async approvable(orgId: string, id: string, token: string, hq: string) {
    const read = await this.readChecked(orgId, id);
    const mark = markOf(read.account.email);
    // Without an email there is no account to record the approval under.
    if (!read.task || mark === undefined) return { error: 'readFailed' as AddError };
    const { task, account } = read;
    const summary = summaryOf(task);
    const error: AddError | null = refusal(task) ?? (tokenOf(mark, summary) !== token ? 'changed' : null);
    if (error) return { error, task, summary, account, mark };
    const on = await this.onOrgRepo(orgId, hq, task, mark);
    if (on === 'none') return { error, task, summary, account, mark };
    if (on === 'unread') return { error: 'readFailed' as AddError };
    if (on !== 'chosen') return { error: (on === 'refused' ? 'orgRepo' : 'orgNotChosen') as AddError };
    // Asking who can read it took time.
    if (!(await this.stillSame(account))) return { error: 'readFailed' as AddError };
    return { error, task, summary, account, mark, knowsOrg: true };
  }

  /** Keeps a task just read in the org's file. */
  private keep(orgId: string, id: string, owner: string, account: ClaudeAccount, summary: ScheduledTaskSummary): void {
    const context = this.context(orgId);
    if (!context.refs.has(id)) context.refs.set(id, { id, owner });
    const { rows, save } = this.load(orgId, context, account.email);
    this.put(orgId, context, rows, summary, this.now().toISOString(), markOf(account.email));
    save();
  }

  pause(orgId: string, { id }: { id: string }): Promise<ScheduledActionResult> {
    return this.act(orgId, (h) => this.keepingCard(orgId, id, () => actions.pause(h, orgId, id)));
  }

  resume(orgId: string, { id }: { id: string }): Promise<ScheduledActionResult> {
    return this.act(orgId, (h) => this.keepingCard(orgId, id, () => actions.resume(h, orgId, id)));
  }

  /** Withdraws the approval: paused, and only then recorded. */
  withdraw(orgId: string, { id }: { id: string }): Promise<ScheduledActionResult> {
    return this.act(orgId, (h) => this.keepingCard(orgId, id, () => actions.withdraw(h, orgId, id)));
  }

  /** The summary of a new approval of a withdrawn task. Sends nothing. */
  reapproval(orgId: string, { id }: { id: string }): Promise<ScheduledReapproval> {
    if (!this.enabled) return Promise.resolve({ ok: false, reason: 'off' });
    const host = this.host();
    return this.queued(orgId, () => actions.reapproval(host, orgId, id));
  }

  reapprove(orgId: string, { id, token }: { id: string; token: string }): Promise<ScheduledActionResult> {
    return this.act(orgId, (h) => this.keepingCard(orgId, id, () => actions.reapprove(h, orgId, id, token)));
  }

  setTime(orgId: string, input: Omit<ScheduledTimeInput, 'schedule'> & { schedule: ScheduledTimeInput['schedule'] | null }): Promise<ScheduledActionResult> {
    return this.act(orgId, (h) => actions.setTime(h, orgId, input));
  }

  /** Delete: switched off, then off the list. */
  remove(orgId: string, { id }: { id: string }): Promise<ScheduledActionResult> {
    return this.act(orgId, (h) => actions.remove(h, orgId, id));
  }

  /** Delete of a task of no org. In line with the additions: no org takes it meanwhile. */
  removeOther(orgId: string, { id }: { id: string }): Promise<ScheduledActionResult> {
    const work = () =>
      this.act(orgId, async (h) => {
        const result = await actions.removeOther(h, orgId, id);
        if (result.ok) this.removed.add(id);
        return result;
      });
    const next = this.adding.then(work, work);
    this.adding = next.catch(() => undefined);
    return next;
  }

  /** Why the task cannot be deleted as one of no org. Only a task the user was shown can be. */
  private notOther(orgId: string, id: string): ScheduledActionError | null {
    if (this.context(orgId).refs.has(id) || this.claimed(orgId).has(id)) return 'inOrg';
    if ([orgId, ...this.deps.orgs()].some((o) => !this.context(o).whole)) return 'orgsUnread';
    const listed = isTaskId(id) ? this.listing?.tasks.get(id) : undefined;
    if (!listed) return 'readFailed';
    return byClaude(listed) ? 'builtIn' : null;
  }

  dismissEnded(orgId: string, { id }: { id: string }): Promise<ScheduledActionResult> {
    return this.act(orgId, (h) => actions.dismissEnded(h, orgId, id));
  }

  /** "Run now". `seenRunning`: the start of the run in progress the user confirmed running beside. */
  run(orgId: string, { id, seenRunning, onlyCheck }: { id: string; seenRunning?: string; onlyCheck?: true }): Promise<ScheduledActionResult> {
    const key = `${orgId}\n${id}`;
    const under = this.running.get(key);
    if (under) return under;
    const next = this.act(orgId, (h) => actions.run(h, orgId, id, seenRunning, onlyCheck)).finally(() => this.running.delete(key));
    this.running.set(key, next);
    return next;
  }

  /** A card of the task stays while what was done from it, or beside it, is not saved. */
  private async keepingCard(orgId: string, id: string, work: () => Promise<ScheduledActionResult>): Promise<ScheduledActionResult> {
    const card = this.problems(orgId).find((p) => p.taskId === id);
    const result = await work();
    if (result.ok && !result.recordSaved && card) {
      const { action: _action, running: _running, ...rest } = card;
      this.unsavedCards.set(orgId, (this.unsavedCards.get(orgId) ?? new Map<string, ScheduledProblem>()).set(id, { ...rest, notSaved: true }));
    }
    return result;
  }

  private act(orgId: string, work: (host: actions.ActionHost) => Promise<ScheduledActionResult>): Promise<ScheduledActionResult> {
    if (!this.enabled) return Promise.resolve({ ok: false, reason: 'off', running: false });
    const host = this.host();
    return this.queued(orgId, () => work(host));
  }

  private host(): actions.ActionHost {
    return {
      dataDir: this.deps.dataDir,
      now: () => this.now(),
      org: (o) => this.deps.org(o),
      account: () => this.account(),
      stillSame: (account) => this.stillSame(account),
      context: (o) => this.context(o),
      rows: (o, context, email) => this.load(o, context, email, true).rows,
      listed: () => this.listing?.tasks.values() ?? [],
      orgHeld: (o, repositories, mark) => this.orgHeld(o, repositories, mark),
      read: (o, id) => this.read(o, id),
      update: (o, id, body) => this.call(o, { action: 'update', id, body }),
      run: (o, id) => this.call(o, { action: 'run', id }),
      wait: this.deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      apply: (o, context, email, task, zone) => {
        const { rows, save } = this.load(o, context, email);
        const seen = this.put(o, context, rows, task, this.now().toISOString(), markOf(email), true, zone);
        save();
        this.listing?.tasks.set(task.id, task);
        return seen;
      },
      unread: (o, id) => void this.failed.set(o, (this.failed.get(o) ?? new Set<string>()).add(id)),
      prune: (o, email) => this.load(o, this.context(o), email).save(),
      notOther: (o, id) => this.notOther(o, id),
      seen: (id, { task, reason }) => {
        if (task) this.listing?.tasks.set(id, summaryOf(task));
        else if (reason === 'notFound') this.listing?.tasks.delete(id);
      },
    };
  }

  /** Records a task of the account as the org's, exactly as it was on the card. */
  add(orgId: string, input: { id: string; token: string; owner: string }): Promise<ScheduledWriteResult> {
    if (!this.enabled) return Promise.resolve(failure('readFailed'));
    const work = () => this.queued(orgId, () => this.addNow(orgId, input));
    const next = this.adding.then(work, work);
    this.adding = next.catch(() => undefined);
    return next;
  }

  /** Why the org cannot take this task as new, or null. */
  private cannotAdd(orgId: string, id: string, owner: string): AddError | null {
    const org = this.deps.org(orgId);
    if (org?.closed) return 'closedOrg';
    const context = this.context(orgId);
    if (!org || !context.whole) return 'recordUnread';
    if (owner !== COS_ROLE && !org.departments.some((d) => d.id === owner)) return 'badOwner';
    if (context.refs.has(id)) return 'exists';
    return this.claimed(orgId).has(id) ? 'otherOrg' : null;
  }

  private async addNow(orgId: string, { id, token, owner }: { id: string; token: string; owner: string }): Promise<ScheduledWriteResult> {
    if (!isTaskId(id)) return failure('readFailed');
    const before = this.cannotAdd(orgId, id, owner);
    if (before) return failure(before);
    const read = await this.approvable(orgId, id, token, this.deps.org(orgId)!.hq);
    if (read.error !== null) return failure(read.error);
    const { task, summary, account, mark } = read;
    // The record may have changed while the task was read.
    const after = this.cannotAdd(orgId, id, owner);
    if (after) return failure(after);
    const error = this.recordTask(orgId, { owner, mark, task, summary, account }, read.knowsOrg ? { knows: 'org' } : {});
    return error ? failure(error) : { ok: true };
  }

  /** Writes a task just read into the org as its own: approval, record and kept row. Why it could not be, or null. */
  private recordTask(
    orgId: string,
    { owner, mark, task, summary, account, onlyMe }: { owner: string; mark: string; task: ScheduledTask; summary: ScheduledTaskSummary; account: ClaudeAccount; onlyMe?: boolean },
    extra: Pick<NewRecord, 'approval' | 'never' | 'ifUnsure' | 'reads' | 'updates' | 'knows'> = {},
  ): AddError | null {
    const { id } = task;
    const org = this.deps.org(orgId)!;
    const now = this.now();
    const when = recordWhen(task, now);
    const record: NewRecord = {
      id,
      ...(task.name === undefined ? {} : { name: task.name }),
      owner: owner === COS_ROLE ? COS_ROLE : org.departments.find((d) => d.id === owner)!.agent,
      status: hasEnded(task, now) ? 'ended' : task.enabled === false ? 'paused' : 'on',
      ...(when === undefined ? {} : { when }),
      timezone: localTimeZone(),
      ...(task.connectors === undefined ? {} : { connectors: task.connectors }),
      approved: localDay(now),
      instructions: task.instructions!,
      ...extra,
    };
    if (!fitsRecord(recordText(record))) return 'cut';
    const slug = freeSlug(org.hq, task.name);
    if (slug === null) return 'writeFailed';
    const file = approvedFile(this.deps.dataDir, orgId);
    const previous = readApprovals(file).get(id);
    if (!putApproval(file, id, approvalOfTask(task, summary, { id, slug, owner, mark, day: localDay(this.now()), onlyMe }))) return 'writeFailed';
    if (writeNewRecord(org.hq, record) === null) {
      putApproval(file, id, previous);
      return 'writeFailed';
    }
    // Added again: what the app had done to it before says nothing now, but for a run it asked for and has not seen.
    const actionsPath = actionsFile(this.deps.dataDir, orgId);
    const did = this.unwritten.get(orgId)?.get(id) ?? readActions(actionsPath).get(id);
    putAction(actionsPath, id, did?.run || did?.runFound ? { id, slug, owner, account: did.account, run: did.run, runFound: did.runFound } : undefined);
    this.unwritten.get(orgId)?.delete(id);
    this.unsavedCards.get(orgId)?.delete(id);
    this.keep(orgId, id, owner, account, summary);
    return null;
  }

  /** What a new task would be, to be shown before it is created. Creates nothing. */
  plan(orgId: string, input: unknown): Promise<ScheduledPlanResult> {
    if (!this.creates) return Promise.resolve({ ok: false, error: 'off' });
    return this.queued(orgId, () => planTask(this.createHost(), this.plans, orgId, input));
  }

  /** The account's connectors as a new task of `owner` may be given them, from what was read. No process. */
  connectorsFor(orgId: string, owner: string): ScheduledConnectors {
    if (!this.creates) return { choices: [], complete: false };
    const { catalogue: known, facts, complete } = this.connectorsNow(orgId, owner);
    return { choices: known.connectors.map((c) => choiceOf(c, facts)), complete };
  }

  /** The task's connectors as the form ticks them, from what was read; null when not known whole. No process. */
  private knownConnectors(orgId: string, owner: string, id: string, task: StoredTask): string[] | null {
    const ids = connectorsOn(task, this.connections.get(id) ?? null, this.nested.has(id));
    if (!ids?.length) return ids;
    const { connectors } = this.connectorsNow(orgId, owner).catalogue;
    const offered = ids.map((uuid) => connectors.find((c) => c.id.toLowerCase() === uuid.toLowerCase())?.id);
    return offered.every((x): x is string => x !== undefined) ? offered : null;
  }

  private connectorsNow(orgId: string, owner: string) {
    const facts = this.deps.connectorFacts?.(orgId, owner) ?? NO_FACTS;
    const complete = !!this.listing?.complete && this.listing.unreadable === 0 && ![...this.connections.values()].some((c) => c.unread);
    return { catalogue: catalogue(this.connections.values(), facts.loaded), facts, complete };
  }

  /** A trial of this plan that is under way ends with it. */
  discardPlan(orgId: string, planId: string): void {
    const plan = this.plans.get(planId) ?? this.edits.get(planId);
    if (plan?.orgId !== orgId) return;
    this.endTrial(orgId, trialOf(plan)?.subject);
    this.plans.delete(planId);
    this.edits.delete(planId);
  }

  /** Creates the task of a plan, on the user's press: at most one `create` per press. */
  create(orgId: string, { planId }: { planId: string }): Promise<ScheduledCreateResult> {
    if (!this.creates) return Promise.resolve({ ok: false, reason: 'off' });
    const key = `${orgId}\n${planId}`;
    const under = this.creating.get(key);
    if (under) return under;
    const work = () => this.queued(orgId, () => createTask(this.createHost(), this.plans, orgId, planId));
    const next = this.adding.then(work, work).finally(() => this.creating.delete(key));
    this.adding = next.catch(() => undefined);
    this.creating.set(key, next);
    return next;
  }

  /** What a change of a task would be, to be shown. Sends nothing. */
  planEdit(orgId: string, input: unknown): Promise<ScheduledEditPlanResult> {
    if (!this.creates) return Promise.resolve({ ok: false, reason: 'off' });
    return this.queued(orgId, () => planEdit(this.editHost(), this.edits, orgId, input));
  }

  /** Sends a change that does not widen what the task does; one that does is only shown. */
  saveEdit(orgId: string, input: unknown): Promise<ScheduledEditSaveResult> {
    if (!this.creates) return Promise.resolve({ ok: false, reason: 'off' });
    return this.queued(orgId, () => saveEdit(this.editHost(), this.edits, orgId, input));
  }

  /** Sends the change shown, on the user's press: at most one request per press. */
  approveEdit(orgId: string, { planId }: { planId: string }): Promise<ScheduledEditResult> {
    if (!this.creates) return Promise.resolve({ ok: false, reason: 'off' });
    const key = `${orgId}\n${planId}`;
    const under = this.approving.get(key);
    if (under) return under;
    const next = this.queued(orgId, () => approveEdit(this.editHost(), this.edits, orgId, planId)).finally(() => this.approving.delete(key));
    this.approving.set(key, next);
    return next;
  }

  /** Ends the changes that were left open. */
  private async settleChanges(orgId: string): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      return await settleEdits(this.editHost(), orgId);
    } catch {
      // the next opening tries again
      return false;
    }
  }

  private editHost(): EditHost {
    const create = this.createHost();
    return {
      ...this.host(),
      org: create.org,
      connectors: create.connectors,
      trialPassed: create.trialPassed,
      orgRepo: create.orgRepo,
      visibility: create.visibility,
      unsynced: create.unsynced,
      orgChosen: create.orgChosen,
      readWhole: (o, id) => this.readWhole(o, id),
      edit: (o, call) => this.call(o, call),
      confirmed: this.confirmed,
    };
  }

  /** The plan a trial is asked about, or the state that says why there is none. */
  private tried(orgId: string, planId: string): { plan: Tried; subject: TrialSubject; shared: boolean } | TrialState {
    if (!this.creates) return noTrial('off');
    if (this.deps.org(orgId)?.closed) return noTrial('closedOrg');
    const plan: Tried | undefined = this.plans.get(planId) ?? this.edits.get(planId);
    const of = plan?.orgId === orgId ? trialOf(plan) : null;
    return plan && of ? { plan, ...of } : noTrial('expired');
  }

  /** What is known of a plan's trial. No process. */
  trial(orgId: string, planId: string): TrialState {
    const t = this.tried(orgId, planId);
    return 'status' in t ? t : this.trials.state(orgId, t.subject, t.shared);
  }

  /** For whoever creates a task that writes in a shared place: whether what would be tried lets it be created. No process. */
  trialPassed(orgId: string, subject: TrialSubject): boolean {
    return this.trials.state(orgId, subject, true).canCreate;
  }

  stopTrial(orgId: string, planId: string): TrialState {
    const t = this.tried(orgId, planId);
    if (!('status' in t)) this.endTrial(orgId, t.subject);
    return this.trial(orgId, planId);
  }

  /** The trial under way in an org, for a window that was not there when it began. */
  currentTrial(orgId: string): ScheduledTrialRun | null {
    const run = this.trying.get(orgId)?.run;
    return run?.state === 'running' ? run : null;
  }

  /** Says once that a trial that began has ended. */
  private trialOver(orgId: string, trying: Trying, state: ScheduledTrialRunState): void {
    if (trying.run?.state !== 'running') return;
    trying.run = { ...trying.run, state, endedAt: this.now().toISOString() };
    this.deps.onTrial?.(orgId, trying.run);
  }

  /** Stops the trial under way in an org, and its process, when it is of this subject. */
  private endTrial(orgId: string, subject: TrialSubject | undefined): void {
    const running = this.trying.get(orgId);
    if (!subject || running?.fingerprint !== trialFingerprint(subject)) return;
    running.end?.({ status: 'failed', failure: 'stopped' });
    running.abort.abort();
  }

  /**
   * Tries a plan and answers when the trial has ended. One at a time per org: the same subject shares it, another is left as
   * it is. Not in the org's queue: it is long and changes nothing. Never throws.
   */
  tryPlan(orgId: string, planId: string): Promise<TrialState> {
    try {
      const t = this.tried(orgId, planId);
      if ('status' in t) return Promise.resolve(t);
      const fingerprint = trialFingerprint(t.subject);
      const under = this.trying.get(orgId);
      if (under) return under.fingerprint === fingerprint ? under.done : Promise.resolve(this.trial(orgId, planId));
      const trying: Trying = { fingerprint, abort: new AbortController(), done: Promise.resolve(noTrial('commandFailed')) };
      this.trying.set(orgId, trying);
      trying.done = this.tryNow(orgId, planId, t, trying)
        .catch(() => {
          trying.end?.({ status: 'failed', failure: 'commandFailed' });
          return noTrial('commandFailed');
        })
        .finally(() => {
          // A path that ended nothing: the line must not stay working.
          this.trialOver(orgId, trying, 'failed');
          this.trying.delete(orgId);
        });
      return trying.done;
    } catch {
      return Promise.resolve(noTrial('commandFailed'));
    }
  }

  private async tryNow(orgId: string, planId: string, { plan, subject, shared }: { plan: Tried; subject: TrialSubject; shared: boolean }, trying: Trying): Promise<TrialState> {
    const another = (): TrialState => ({ ...this.trials.state(orgId, subject, shared), status: 'failed', failure: 'account', canCreate: false });
    const account = await this.account();
    if (markOf(account.email) !== subject.account) return another();
    const end = this.trials.begin(orgId, subject);
    if (!end) return this.trials.state(orgId, subject, shared);
    trying.end = (outcome) => {
      end(outcome);
      this.trialOver(orgId, trying, runState(outcome));
    };
    const { name, owner } = plan.input;
    trying.run = { id: `trial:${planId}:${++this.trialRuns}`, planId, name, owner, state: 'running', startedAt: this.now().toISOString() };
    this.deps.onTrial?.(orgId, trying.run);
    const d = this.deps;
    const claudePath = d.claudePath();
    const outcome: TrialOutcome = claudePath
      ? await runTrial(
          { spawn: d.spawn(orgId), broker: d.broker, serverScript: d.serverScript, nodePath: d.nodePath, tmpRoot: d.tmpRoot, hqPaths: d.hqPaths(), log: d.log, claudePath, ...d.trial },
          { subject, model: d.model() || plan.body?.job_config.ccr.session_context.model || TRIAL_DEFAULT_MODEL, hq: d.org(orgId)?.hq ?? null },
          trying.abort.signal,
        )
      : { status: 'failed', failure: 'commandFailed' };
    // What ran under another account says nothing about this one.
    if (!(await this.stillSame(account))) {
      this.trialOver(orgId, trying, 'failed');
      return another();
    }
    trying.end(outcome);
    return this.trial(orgId, planId);
  }

  /** Ends the attempts of creating that were left open. */
  private async settle(orgId: string): Promise<Settled> {
    const nothing: Settled = { joined: false, late: [] };
    if (!this.creates) return nothing;
    try {
      return await settleCreations(this.createHost(), orgId);
    } catch {
      // the next opening tries again
      return nothing;
    }
  }

  private createHost(): CreateHost {
    return {
      dataDir: this.deps.dataDir,
      now: () => this.now(),
      wait: this.deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      org: (o) => this.deps.org(o),
      account: () => this.account(),
      stillSame: (account) => this.stillSame(account),
      context: (o) => this.context(o),
      claimed: (o) => this.claimed(o),
      rows: (o, context, email) => this.load(o, context, email, true).rows,
      listing: () => this.listing,
      settings: (id) => this.settings.get(id),
      connectors: (o, owner) => this.connectorsNow(o, owner),
      read: (o, id) => this.read(o, id),
      create: (o, body, scope) => this.call(o, { action: 'create', body, scope }),
      trialPassed: (o, subject) => this.trialPassed(o, subject),
      orgRepo: (hq) => this.orgRepo(hq),
      visibility: (name) => this.visibility(name),
      unsynced: (hq) => this.unsynced(hq),
      orgChosen: (o, name, mark, visibility) => this.orgChosen(o, name, mark, visibility),
      switchOff: (o, id) => this.call(o, { action: 'update', id, body: { enabled: false } }),
      record: (o, { owner, task, account, mark, stated, onlyMe }) => {
        if (this.cannotAdd(o, task.id, owner)) return false;
        const summary = summaryOf(task);
        if (this.recordTask(o, { owner, mark, task, summary, account, onlyMe }, { approval: APPROVAL_CREATED, ...stated })) return false;
        this.listing?.tasks.set(task.id, summary);
        return true;
      },
    };
  }

  /** Approves a task of the org as it is now and brings its record up to date. */
  keepChange(orgId: string, input: { id: string; token: string }): Promise<ScheduledWriteResult> {
    if (!this.enabled) return Promise.resolve(failure('readFailed'));
    return this.queued(orgId, () => this.keepNow(orgId, input));
  }

  private async keepNow(orgId: string, { id, token }: { id: string; token: string }): Promise<ScheduledWriteResult> {
    const org = this.deps.org(orgId);
    if (org?.closed) return failure('closedOrg');
    const ref = this.context(orgId).refs.get(id);
    const record = org ? readRecords(org.hq).tasks.find((t) => t.id === id) : undefined;
    if (!org || !ref || !record) return failure('recordUnread');
    const read = await this.approvable(orgId, id, token, org.hq);
    if (read.error !== null) {
      // The facts just read are the ones the next look is compared with.
      if (read.error === 'changed') this.keep(orgId, id, ref.owner, read.account!, read.summary!);
      return failure(read.error);
    }
    const { task, summary, account, mark } = read;
    // The org may have been closed while the task was read.
    if (this.deps.org(orgId)?.closed) return failure('closedOrg');
    const file = approvedFile(this.deps.dataDir, orgId);
    const previous = readApprovals(file).get(id);
    if (elsewhere(previous, mark)) return failure('changed');
    // Said of the same text, it still holds.
    const onlyMe = previous?.textHash === summary.textHash && previous?.onlyMe;
    // Keeping a change of a withdrawn task is not a new approval: its date stays, and so does the withdrawal.
    const withdrawn = withdrawnOf(record, this.context(orgId).actions.get(id)) !== undefined;
    const day = (withdrawn ? (previous?.approvedOn ?? record.approved) : undefined) ?? localDay(this.now());
    const approval = approvalOfTask(task, summary, { id, slug: record.slug, owner: ref.owner, mark, day, onlyMe });
    if (!putApproval(file, id, approval)) return failure('writeFailed');
    // The record's own words for the time stay unless the time is known to have changed.
    const moved = previous !== undefined && (previous.cron !== task.cron || previous.once !== task.once);
    const when = moved ? recordWhen(task, this.now()) : undefined;
    const connectors = task.connectors && !(record.connectors && sameList(record.connectors, task.connectors)) ? task.connectors : undefined;
    const written = updateRecord(org.hq, record.slug, {
      id,
      ...(when === undefined ? {} : { when, timezone: localTimeZone() }),
      ...(connectors ? { connectors } : {}),
      // A kept change may give it the org or take it away.
      ...(read.knowsOrg ? { knows: 'org' as const } : record.knows === 'org' ? { knows: 'instructions' as const } : {}),
      approved: approval.approvedOn,
      approval: APPROVAL_KEPT,
      instructions: task.instructions!,
    });
    if (!written) {
      putApproval(file, id, previous);
      return failure('writeFailed');
    }
    // What was approved now takes the place of a change not ended.
    const context = this.context(orgId);
    const done = context.actions.get(id);
    if (done?.edit) context.keep({ ...done, edit: undefined });
    this.keep(orgId, id, ref.owner, account, summary);
    return { ok: true };
  }

  /** The account's list: the one in memory while it is fresh, else read. Concurrent calls share one reading. */
  private readList(orgId: string, force: boolean): Promise<ListResult> {
    if (this.listingRead) return this.listingRead;
    const previous = this.listing;
    if (!force && previous?.complete) {
      const age = this.now().getTime() - Date.parse(previous.readAt);
      if (age >= 0 && age < FRESH_MS) return Promise.resolve({ listing: previous, reason: null, cached: true });
    }
    const next: Promise<ListResult> = this.readAll(orgId).finally(() => {
      if (this.listingRead === next) this.listingRead = null;
    });
    this.listingRead = next;
    return next;
  }

  private async readAll(orgId: string): Promise<ListResult> {
    const epoch = this.epoch;
    // Dated from its start: a task read while it ran is newer.
    const started = this.now();
    const previous = this.listing;
    const tasks = new Map<string, ScheduledTaskSummary>();
    const settings: [string, RunSettings][] = [];
    const connections: [string, TaskConnections][] = [];
    const seen = new Set<string>();
    let unreadable = 0;
    let pages = 0;
    let cursor: string | undefined;
    let reason: ScheduledFailure | null = null;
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
      for (const t of page.value.tasks) tasks.set(t.id, summaryOf(t));
      settings.push(...page.value.settings);
      connections.push(...page.value.connections);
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
    if (epoch === this.epoch) {
      for (const [id, run] of settings) this.settings.set(id, run);
      // A whole list drops those of tasks no longer in it.
      if (reason === null) for (const id of this.connections.keys()) if (!tasks.has(id)) this.connections.delete(id);
      for (const [id, of] of connections) this.connections.set(id, of);
    }
    // Nothing was read, or a partial reading after a whole one: the earlier reading stands.
    if (pages === 0 || (reason !== null && previous?.complete)) return { listing: previous, reason };
    const listing: Listing = { tasks, readAt: started.toISOString(), complete: reason === null, unreadable };
    if (epoch === this.epoch) this.listing = listing;
    return { listing, reason };
  }

  /** One task with its instructions, read from the service each time and kept nowhere. */
  async read(orgId: string, id: string): Promise<ScheduledDetail> {
    return (await this.readWhole(orgId, id)).detail;
  }

  /** The same, with what this very answer says of where it runs and of its connectors. */
  private async readWhole(orgId: string, id: string): Promise<{ detail: ScheduledDetail; run: RunSettings | null; connected: TaskConnections | null; nested: boolean }> {
    const none = (reason: ScheduledFailure) => ({ detail: { task: null, reason }, run: null, connected: null, nested: false });
    if (!this.enabled) return none('off');
    if (!isTaskId(id)) return none('notFound');
    const epoch = this.epoch;
    const r = await this.call(orgId, { action: 'get', id });
    if (!r.ok) return none(r.reason);
    const run = settingsOf(r.raw, id);
    if (run && epoch === this.epoch) this.settings.set(id, run);
    const connected = connectionsIn(r.raw, id);
    if (connected && epoch === this.epoch) this.connections.set(id, connected);
    const task = parseTask(r.raw, id);
    const detail: ScheduledDetail = task.ok ? { task: task.value, reason: null } : { task: null, reason: task.reason };
    const nested = onlyNestedConnections(r.raw, id);
    if (epoch === this.epoch) void (nested ? this.nested.add(id) : this.nested.delete(id));
    return { detail, run, connected, nested };
  }
}
