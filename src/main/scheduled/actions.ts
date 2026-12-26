// Pause, resume, a new time, delete, "Run now", "Remove from this list", and withdrawing an approval and giving it again. A
// withdrawn task is started, run or moved only through the new approval. The app decides each call; what Claude answers
// is never trusted: the task is read back, also after an update that failed. Nothing is concluded when the account changes.
import type { ScheduledActionError, ScheduledActionResult, ScheduledAlarm, ScheduledDetail, ScheduledReapproval, ScheduledReapprovalCard, ScheduledTask, ScheduledTaskSummary, ScheduledTimeInput } from '../../shared/scheduled';
import { cronOf, moreRuns, onceAt, scheduleFormOf, zoneOf, type Zone } from '../../shared/scheduled-form';
import { byClaude, hasEnded, outcomeOf, timeIsUp } from '../../shared/scheduled-rules';
import { localDay } from '../../shared/scheduled-when';
import { COS_ROLE } from '../../shared/skills';
import type { ClaudeAccount } from '../skills/account';
import { attemptPending, RUN_READ_WAIT_MS, RUN_READS, runAtText, runRefusal, startedBy, type RunAttempt, type UpdateBody } from './act';
import { without, withdrawnOf, type TaskAction, type Unsaved } from './actions-store';
import { approvalOfTask, approvedFile, putApproval } from './approved';
import { atTime, changedMore, compare, sameTime, tokenOf } from './compare';
import { ownerRulesOf, whatOf } from './plan';
import { statedPlaces } from './edit-rules';
import { timeWords, type Context } from './readings';
import { NOT_STATED, readRecords, setRecordState, type OrgRecord, type RecordStatus } from './record';
import type { RunResult } from './run';
import { fingerprint, summaryOf, type StoredTask } from './store';
import { saveUnsaved } from './unsaved';

/** What the actions need of the service. */
export interface ActionHost {
  dataDir: string;
  now(): Date;
  org(orgId: string): { hq: string; closed: boolean } | null;
  account(): Promise<ClaudeAccount>;
  stillSame(account: ClaudeAccount): Promise<boolean>;
  context(orgId: string): Context;
  /** The org's kept rows of this account. */
  rows(orgId: string, context: Context, email: string): Map<string, StoredTask>;
  listed(): Iterable<ScheduledTaskSummary>;
  /**
   * Why the org's repository may not be given any more: `changed`, the approved one is not the org's one now; `orgNotChosen`,
   * the choice to share it no longer holds. Null when it may, and with creating off.
   */
  orgHeld(orgId: string, repositories: string[], mark: string): Promise<'changed' | 'orgNotChosen' | null>;
  read(orgId: string, id: string): Promise<ScheduledDetail>;
  update(orgId: string, id: string, body: UpdateBody): Promise<RunResult>;
  run(orgId: string, id: string): Promise<RunResult>;
  wait(ms: number): Promise<void>;
  /** Keeps a task just read, in the rows and in memory. */
  apply(orgId: string, context: Context, email: string, task: ScheduledTaskSummary, zone?: Zone): { row: StoredTask; recordSaved: boolean };
  /** The last read of the task failed: what is kept is old. */
  unread(orgId: string, id: string): void;
  /** Drops the rows of tasks that are not the org's any more. */
  prune(orgId: string, email: string): void;
  /** Why the task may not be deleted as one of no org: what the records and the list in memory say now. */
  notOther(orgId: string, id: string): ScheduledActionError | null;
  /** A reading of a task of no org: the list in memory follows it, nothing is written. */
  seen(id: string, read: ScheduledDetail): void;
}

export interface Target {
  orgId: string;
  id: string;
  context: Context;
  account: ClaudeAccount;
  email: string;
  mark: string;
  record: OrgRecord | undefined;
  row: StoredTask | undefined;
}

type LastRead = Pick<StoredTask, 'lastRun'>;
const fail = (reason: ScheduledActionError, row?: LastRead): ScheduledActionResult => ({ ok: false, reason, running: outcomeOf(row?.lastRun?.status) === 'running' });
const done = (row: LastRead | undefined, recordSaved: boolean): ScheduledActionResult => ({ ok: true, recordSaved, running: outcomeOf(row?.lastRun?.status) === 'running' });

/** The task of the org the action is about, with who is signed in; or why there is none. */
export async function target(h: ActionHost, orgId: string, id: string): Promise<Target | ScheduledActionError> {
  const org = h.org(orgId);
  const context = h.context(orgId);
  if (!org || !context.refs.has(id)) return 'notFound';
  const account = await h.account();
  const { email } = account;
  if (account.signedOut || email === null) return 'account';
  const mark = fingerprint(email.toLowerCase());
  const approval = context.approvals.get(id);
  if (approval && approval.account !== mark) return 'otherAccount';
  const row = h.rows(orgId, context, email).get(id);
  if (row && byClaude(row)) return 'builtIn';
  return { orgId, id, context, account, email, mark, record: readRecords(org.hq).tasks.find((t) => t.id === id), row };
}

/** The task's entry among the app's own actions, with `patch`. */
export function entry(t: Target, patch: Partial<TaskAction>): TaskAction {
  const old = t.context.actions.get(t.id);
  const slug = t.record?.slug ?? t.context.approvals.get(t.id)?.slug ?? old?.slug ?? t.id;
  const ref = t.context.refs.get(t.id)!;
  const name = ref.name ?? t.row?.name ?? t.context.approvals.get(t.id)?.name;
  return { ...(old?.account === t.mark ? old : {}), id: t.id, slug, owner: ref.owner, ...(name === undefined ? {} : { name }), account: t.mark, ...patch };
}

/** Writes it down before or after a call. False when it could not be: nothing of it is kept. */
export const note = (t: Target, patch: Partial<TaskAction>): boolean => t.context.keep(entry(t, patch), false);

/** Claude confirmed: saves it in the org. What cannot be saved stays with the action, to be saved later. */
export function save(h: ActionHost, t: Target, part: Pick<Unsaved, 'status' | 'time' | 'when' | 'withdrawn' | 'approved' | 'over'>, patch: Partial<TaskAction> = {}): boolean {
  const next = entry(t, patch);
  const at = h.now().toISOString();
  // The new fact replaces its own part; the other part stays to be saved.
  const unsaved = { ...without(next.unsaved, part.status ? 'status' : 'time'), ...part, ...(part.status ? { statusAt: at } : { timeAt: at }) };
  // A withdrawal and a new approval take each other's place.
  if (part.withdrawn) {
    delete unsaved.approved;
    delete unsaved.over;
  } else if (part.approved) delete unsaved.withdrawn;
  t.context.actions.set(t.id, { ...next, unsaved });
  return saveUnsaved(h.dataDir, t.orgId, h.org(t.orgId)?.hq ?? null, t.context, t.id);
}

function setStatus(h: ActionHost, t: Target, status: RecordStatus): boolean {
  const hq = h.org(t.orgId)?.hq;
  return !!hq && !!t.record && setRecordState(hq, t.record.slug, { id: t.id, status });
}

type Missing = { task: null; reason: 'account' | 'readFailed' | 'notFound' };
type Fresh = { task: ScheduledTask; row: StoredTask; recordSaved: boolean } | Missing;
/** What a reading gave, whatever is kept of it. */
type Reading = { task: ScheduledTask } | Missing;

/** Reads the task now and keeps what it says. */
async function fresh(h: ActionHost, t: Target, zone?: Zone): Promise<Fresh> {
  const read = await h.read(t.orgId, t.id);
  if (!(await h.stillSame(t.account))) return { task: null, reason: 'account' };
  if (!read.task) {
    h.unread(t.orgId, t.id);
    return { task: null, reason: read.reason === 'notFound' ? 'notFound' : 'readFailed' };
  }
  const applied = h.apply(t.orgId, t.context, t.email, summaryOf(read.task), zone);
  t.row = applied.row;
  return { task: read.task, ...applied };
}

/** What Claude did beside what was asked is said, whatever else came of it. */
const alarmed = (result: ScheduledActionResult, alarm: ScheduledAlarm | undefined): ScheduledActionResult => (alarm ? { ...result, reason: alarm } : result);
const unasked = (sent: RunResult): ScheduledAlarm | undefined => (!sent.ok && sent.reason === 'unexpectedCall' ? 'unasked' : undefined);

/** Sends one change and reads the task back with `read`, to compare with the reading before it. */
async function sendAndRead<R extends Reading>(h: ActionHost, orgId: string, id: string, before: ScheduledTask | null, body: UpdateBody, read: () => Promise<R>): Promise<{ after: R; alarm: ScheduledAlarm | undefined }> {
  const sent = await h.update(orgId, id, body);
  const after = await read();
  const altered = before && after.task && changedMore(summaryOf(before), summaryOf(after.task), body) ? ('altered' as const) : undefined;
  return { after, alarm: unasked(sent) ?? altered };
}

const change = (h: ActionHost, t: Target, before: ScheduledTask | null, body: UpdateBody, zone?: Zone) => sendAndRead(h, t.orgId, t.id, before, body, () => fresh(h, t, zone));

/**
 * Turns a task off and reads it back, for a delete; one off already gets no update. `known`: that it is not found counts as
 * deleted. `ready` has the last word right before the update. `reason`: why it is not confirmed off, null when it is.
 */
async function turnOff(h: ActionHost, orgId: string, id: string, read: () => Promise<Reading>, known: boolean, ready: () => ScheduledActionError | null): Promise<{ reason: ScheduledActionError | null; alarm?: ScheduledAlarm }> {
  const state = await read();
  if (!state.task && state.reason === 'account') return { reason: 'account' };
  if (state.task && byClaude(state.task)) return { reason: 'builtIn' };
  // With no reading before it, a change could not be checked.
  if (!state.task && state.reason === 'readFailed') return { reason: 'readFailed' };
  const off = (s: Reading): boolean => (s.task ? s.task.enabled === false : s.reason === 'notFound' && known);
  if (off(state)) return { reason: null };
  const why = ready();
  if (why) return { reason: why };
  const { after, alarm } = await sendAndRead(h, orgId, id, state.task, { enabled: false }, read);
  if (!after.task && after.reason === 'account') return { reason: 'account', alarm };
  return { reason: off(after) ? null : after.task?.enabled === true ? 'stillOn' : 'unconfirmed', alarm };
}

/** A change of the task is not ended: it is not started or moved until it is. */
const changing = (t: Target): boolean => t.context.actions.get(t.id)?.edit !== undefined;

/** Why the task cannot be started again or moved. */
const refused = (task: ScheduledTask, now: Date): ScheduledActionError | null => (byClaude(task) ? 'builtIn' : hasEnded(task, now) ? 'ended' : null);

/** A task approved with the org's repository is started only while the choice to give it holds. */
async function orgRefusal(h: ActionHost, t: Target): Promise<ScheduledActionError | null> {
  const repositories = t.context.approvals.get(t.id)?.repositories;
  if (t.record?.knows !== 'org' || !repositories?.length) return null;
  const why = await h.orgHeld(t.orgId, repositories, t.mark);
  if (why) return why;
  // Asking took time.
  if (!(await h.stillSame(t.account))) return 'account';
  return h.org(t.orgId)?.closed ? 'closedOrg' : null;
}

/**
 * Why the task may not be started, run or moved without a new approval, by the record as it is now. With its record not
 * there and the records not read whole, it cannot be told.
 */
function unapproved(h: ActionHost, t: Target): ScheduledActionError | null {
  const hq = h.org(t.orgId)?.hq;
  const { whole, tasks } = hq ? readRecords(hq) : { whole: false, tasks: [] };
  const record = tasks.find((r) => r.id === t.id);
  if (withdrawnOf(record, t.context.actions.get(t.id)) !== undefined) return 'withdrawn';
  return !record && !whole ? 'notComparable' : null;
}

export async function pause(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  // Read first: one of Claude's own is never touched, and the reading after is compared with this one.
  const before = await fresh(h, t);
  if (!before.task) return fail(before.reason, t.row);
  if (byClaude(before.task)) return fail('builtIn', t.row);
  if (hasEnded(before.task, h.now())) return fail('ended', t.row);
  if (!note(t, { off: h.now().toISOString() })) return fail('writeFailed', t.row);
  const { after, alarm } = await change(h, t, before.task, { enabled: false });
  if (!after.task) return alarmed(fail(after.reason === 'account' ? 'account' : 'unconfirmed', t.row), alarm);
  if (after.task.enabled !== false) return alarmed(fail(after.task.enabled === true ? 'notChanged' : 'unconfirmed', t.row), alarm);
  return alarmed(done(t.row, save(h, t, { status: 'paused' }, { switchedOn: undefined })), alarm);
}

export async function resume(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  if (h.org(orgId)?.closed) return fail('closedOrg');
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  if (changing(t)) return fail('unconfirmed', t.row);
  const no = unapproved(h, t);
  if (no) return fail(no, t.row);
  const before = await fresh(h, t);
  if (!before.task) return fail(before.reason === 'account' ? 'account' : 'readFailed', t.row);
  const why = refused(before.task, h.now());
  if (why) return fail(why, t.row);
  if (timeIsUp(before.task, h.now())) return fail('past', t.row);
  const { matches } = compare(t.context.approvals.get(id), t.record, before.row, { now: null, approved: null }, t.context.actions.get(id)?.time);
  if (matches !== true) return fail(matches === false ? 'changed' : 'notComparable', t.row);
  const shared = await orgRefusal(h, t);
  if (shared) return fail(shared, t.row);
  // Reading took time.
  const late = unapproved(h, t);
  if (late) return fail(late, t.row);
  const { after, alarm } = await change(h, t, before.task, { enabled: true });
  if (!after.task) return alarmed(fail(after.reason === 'account' ? 'account' : 'unconfirmed', t.row), alarm);
  if (after.task.enabled !== true) return alarmed(fail(after.task.enabled === false ? 'notChanged' : 'unconfirmed', t.row), alarm);
  return alarmed(done(t.row, save(h, t, { status: 'on' }, { off: undefined, switchedOn: undefined })), alarm);
}

export async function setTime(h: ActionHost, orgId: string, input: Omit<ScheduledTimeInput, 'schedule'> & { schedule: ScheduledTimeInput['schedule'] | null }): Promise<ScheduledActionResult> {
  const { id, seen } = input;
  if (h.org(orgId)?.closed) return fail('closedOrg');
  const form = scheduleFormOf(input.schedule);
  if (!form) return fail('badTime');
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  if (changing(t)) return fail('unconfirmed', t.row);
  const no = unapproved(h, t);
  if (no) return fail(no, t.row);
  const before = await fresh(h, t);
  if (!before.task) return fail(before.reason === 'account' ? 'account' : 'readFailed', t.row);
  const { task } = before;
  const why = refused(task, h.now());
  if (why) return fail(why, t.row);
  if (task.cron !== seen.cron || !sameTime(task.once, seen.once)) return fail('changed', t.row);
  if (form.kind === 'once' ? task.cron !== undefined || task.once === undefined : task.cron === undefined) return fail('badTime', t.row);

  let time: { cron?: string; once?: string };
  let body: UpdateBody;
  let zone: Zone | undefined;
  if (form.kind === 'once') {
    const at = onceAt(form);
    if (!at) return fail('badTime', t.row);
    if (at.getTime() <= h.now().getTime()) return fail('past', t.row);
    time = { once: runAtText(at) };
    body = { run_once_at: time.once! };
  } else {
    const known = zoneOf([task, ...h.rows(orgId, t.context, t.email).values(), ...h.listed()], h.now());
    if (!known) return fail('zoneUnknown', t.row);
    zone = known;
    const cron = cronOf(form, zone, h.now());
    if (cron === null) return fail('badTime', t.row);
    // Against what is on Claude and against what was approved: a time widened outside is not approved by the back door.
    const approved = t.context.approvals.get(id)?.cron;
    if (moreRuns(task.cron!, cron) || (approved !== undefined && moreRuns(approved, cron))) return fail('moreRuns', t.row);
    time = { cron };
    body = { cron_expression: cron };
  }
  const late = unapproved(h, t);
  if (late) return fail(late, t.row);
  if (!note(t, { time: { ...time, ...(zone ? { zone } : {}) } })) return fail('writeFailed', t.row);
  const { after, alarm } = await change(h, t, task, body, zone);
  if (!after.task) return alarmed(fail(after.reason === 'account' ? 'account' : 'unconfirmed', t.row), alarm);
  // The change also switched the task on or off: what the org says follows.
  const now = after.task.enabled;
  const flipped = now !== undefined && task.enabled !== undefined && now !== task.enabled;
  const statusSaved = !flipped || save(h, t, { status: now ? 'on' : 'paused' }, now ? { off: undefined, switchedOn: undefined } : {});
  if (atTime(after.row, time, zone)) {
    if (after.recordSaved) return alarmed(done(t.row, statusSaved), alarm);
    const when = timeWords(after.row, h.now(), zone);
    return alarmed(done(t.row, save(h, t, { time, ...(when === undefined ? {} : { when }) })), alarm);
  }
  return alarmed(fail(after.task.cron === task.cron && sameTime(after.task.once, task.once) ? 'notChanged' : 'unconfirmed', t.row), alarm);
}

/** Delete: off first, and off the list only once a reading says so. */
export async function remove(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  // "Not found" counts as deleted only on the account known to have had the task.
  const known = t.row !== undefined || t.context.approvals.get(id)?.account === t.mark;
  const { reason, alarm } = await turnOff(h, orgId, id, () => fresh(h, t), known, () => (note(t, { off: h.now().toISOString() }) ? null : 'writeFailed'));
  if (reason) return alarmed(fail(reason, t.row), alarm);
  if (!note(t, { deletedAt: h.now().toISOString(), off: undefined, time: undefined, unsaved: undefined, switchedOn: undefined, dismissedAt: undefined, edit: undefined })) return alarmed(fail('writeFailed', t.row), alarm);
  const saved = setStatus(h, t, 'removed');
  h.prune(orgId, t.email);
  return alarmed(done(t.row, saved), alarm);
}

/**
 * Delete of a task of the account that is no org's: off and read back as above. Nothing of it is written, on disk or in the
 * hq. It was in this account's list, so not found counts as deleted.
 */
export async function removeOther(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const account = await h.account();
  if (account.signedOut || account.email === null) return fail('account');
  const why = h.notOther(orgId, id);
  if (why) return fail(why);
  let last: ScheduledTask | undefined;
  const read = async (): Promise<Reading> => {
    const got = await h.read(orgId, id);
    if (!(await h.stillSame(account))) return { task: null, reason: 'account' };
    h.seen(id, got);
    if (!got.task) return { task: null, reason: got.reason === 'notFound' ? 'notFound' : 'readFailed' };
    return { task: (last = got.task) };
  };
  // The records may change while the task is read: asked again before the update.
  const { reason, alarm } = await turnOff(h, orgId, id, read, true, () => h.notOther(orgId, id));
  return alarmed(reason ? fail(reason, last) : done(last, true), alarm);
}

/** "Remove from this list", for an ended task: it is off already, so nothing is asked of Claude. */
export async function dismissEnded(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  if (!(t.row ? hasEnded(t.row, h.now()) : t.record?.status === 'ended')) return fail('notEnded', t.row);
  if (!(await h.stillSame(t.account))) return fail('account', t.row);
  if (!note(t, { dismissedAt: h.now().toISOString(), off: undefined, time: undefined, unsaved: undefined, switchedOn: undefined, edit: undefined })) return fail('writeFailed', t.row);
  const saved = setStatus(h, t, 'removed');
  h.prune(orgId, t.email);
  return done(t.row, saved);
}

/** One reading after a `run`: what it says of `attempt`, noted; null when it does not show the run. */
async function seenRun(h: ActionHost, t: Target, attempt: RunAttempt): Promise<ScheduledActionResult | null> {
  const after = await fresh(h, t);
  if (!after.task) return after.reason === 'account' ? fail('account', t.row) : null;
  const started = startedBy(after.task.lastRun, attempt);
  if (started === undefined) return null;
  // Said by this press itself: nothing on screen says it is unconfirmed.
  note(t, { run: undefined, runFound: undefined, ran: started });
  return done(t.row, true);
}

/**
 * "Run now". At most one `run` per press, never sent again by the app: the attempt is written down before the call, and
 * while it is young and unexplained a new press only reads. The outcome comes from reading back, not from the answer.
 * `onlyCheck`: pressed while the screen said the run is not confirmed; when a reading has found it since, nothing is sent.
 */
export async function run(h: ActionHost, orgId: string, id: string, seenRunning?: string, onlyCheck?: true): Promise<ScheduledActionResult> {
  if (h.org(orgId)?.closed) return fail('closedOrg');
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  if (changing(t)) return fail('unconfirmed', t.row);
  const kept = t.context.actions.get(id);
  if (kept?.runFound) {
    if (onlyCheck) return done(t.row, true);
    note(t, { runFound: undefined });
  }
  const no = unapproved(h, t);
  if (no) return fail(no, t.row);
  const earlier = kept?.run;
  const pending = !!earlier && attemptPending(earlier, h.now());
  const before = await fresh(h, t);
  if (!before.task) return fail(before.reason === 'account' ? 'account' : pending ? 'unconfirmed' : 'readFailed', t.row);
  // An earlier attempt of any age that this reading explains: that is the run, nothing more is sent.
  const explained = earlier && startedBy(before.task.lastRun, earlier);
  if (explained !== undefined) {
    note(t, { run: undefined, runFound: true, ran: explained });
    return done(t.row, true);
  }
  if (pending) return fail('unconfirmed', t.row);
  const { matches } = compare(t.context.approvals.get(id), t.record, before.row, { now: null, approved: null }, t.context.actions.get(id)?.time);
  const why = runRefusal(before.task, { switchedOn: t.context.actions.get(id)?.switchedOn !== undefined, matches }, h.now());
  if (why) return fail(why, t.row);
  const newest = before.task.lastRun;
  if (outcomeOf(newest?.status) === 'running' && (newest?.startedAt === undefined || newest.startedAt !== seenRunning)) {
    return { ok: false, reason: 'running', running: true, inProgress: { ...(newest?.startedAt === undefined ? {} : { startedAt: newest.startedAt }), readAt: before.row.readAt } };
  }
  const shared = await orgRefusal(h, t);
  if (shared) return fail(shared, t.row);
  const known = before.row.runs?.[0]?.startedAt ?? newest?.startedAt;
  const attempt: RunAttempt = { at: h.now().toISOString(), ...(known === undefined ? {} : { before: known }) };
  const late = unapproved(h, t);
  if (late) return fail(late, t.row);
  if (!note(t, { run: attempt })) return fail('writeFailed', t.row);
  const sent = await h.run(orgId, id);
  if (!sent.ok && sent.unsent) {
    note(t, { run: undefined });
    return fail('notStarted', t.row);
  }
  for (let i = 0; i < RUN_READS; i++) {
    if (i > 0) await h.wait(RUN_READ_WAIT_MS);
    const outcome = await seenRun(h, t, attempt);
    if (outcome) return alarmed(outcome, unasked(sent));
  }
  return alarmed(fail('unconfirmed', t.row), unasked(sent));
}

/**
 * Withdraws the approval: the task is paused as by "Pause" and, only once it reads as off, the record says paused and
 * withdrawn. Not confirmed off: nothing is written, and the approval stands.
 */
export async function withdraw(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  if (!t.record) return fail('notFound');
  const before = await fresh(h, t);
  if (!before.task) return fail(before.reason === 'account' ? 'account' : 'readFailed', t.row);
  if (byClaude(before.task)) return fail('builtIn', t.row);
  if (hasEnded(before.task, h.now())) return fail('ended', t.row);
  let alarm: ScheduledAlarm | undefined;
  if (before.task.enabled !== false) {
    if (!note(t, { off: h.now().toISOString() })) return fail('writeFailed', t.row);
    const sent = await change(h, t, before.task, { enabled: false });
    alarm = sent.alarm;
    if (!sent.after.task) return alarmed(fail(sent.after.reason === 'account' ? 'account' : 'unconfirmed', t.row), alarm);
    if (sent.after.task.enabled !== false) return alarmed(fail(sent.after.task.enabled === true ? 'notChanged' : 'unconfirmed', t.row), alarm);
  }
  const day = withdrawnOf(t.record, t.context.actions.get(id)) || localDay(h.now());
  return alarmed(done(t.row, save(h, t, { status: 'paused', withdrawn: day }, { off: h.now().toISOString(), switchedOn: undefined })), alarm);
}

interface Reapproving {
  t: Target;
  task: ScheduledTask;
  record: OrgRecord;
  withdrawn: string;
  mode: ScheduledReapprovalCard['mode'];
  /** What the summary shows, as one fingerprint. */
  token: string;
}

/** The withdrawn task as it is now and as recorded, when it can be approved again; else why not. */
async function reapproving(h: ActionHost, orgId: string, id: string): Promise<Reapproving | { ok: false; reason: ScheduledActionError; running: boolean }> {
  const no = (reason: ScheduledActionError, row?: LastRead) => ({ ok: false as const, reason, running: outcomeOf(row?.lastRun?.status) === 'running' });
  if (h.org(orgId)?.closed) return no('closedOrg');
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return no(t);
  if (changing(t)) return no('unconfirmed', t.row);
  const before = await fresh(h, t);
  if (!before.task) return no(before.reason === 'account' ? 'account' : 'readFailed', t.row);
  const { task } = before;
  const why = refused(task, h.now());
  if (why) return no(why, t.row);
  if (task.enabled === undefined || !task.instructions || task.instructionsCut) return no('notComparable', t.row);
  if (!task.enabled && timeIsUp(task, h.now())) return no('past', t.row);
  const shared = await orgRefusal(h, t);
  if (shared) return no(shared, t.row);
  // Read after the last wait.
  const hq = h.org(orgId)?.hq;
  const record = hq ? readRecords(hq).tasks.find((r) => r.id === id) : undefined;
  if (!record) return no('notComparable', t.row);
  const withdrawn = withdrawnOf(record, t.context.actions.get(id));
  if (withdrawn === undefined) return no('changedSince', t.row);
  const { matches } = compare(t.context.approvals.get(id), record, before.row, { now: null, approved: null }, t.context.actions.get(id)?.time);
  if (matches !== true) return no(matches === false ? 'changed' : 'notComparable', t.row);
  const runs = runRefusal(task, { switchedOn: t.context.actions.get(id)?.switchedOn !== undefined, matches }, h.now()) === null;
  const mode = !task.enabled ? 'resume' : runs ? 'run' : 'approve';
  const token = fingerprint(JSON.stringify([tokenOf(t.mark, summaryOf(task)), mode, record.owner, record.reads, record.updates, record.never, record.ifUnsure, record.knows, withdrawn]));
  return { t, task, record, withdrawn, mode, token };
}

/** The summary of a new approval. Sends and writes nothing. */
export async function reapproval(h: ActionHost, orgId: string, id: string): Promise<ScheduledReapproval> {
  const r = await reapproving(h, orgId, id);
  if ('ok' in r) return { ok: false, reason: r.reason };
  const { t, task, record, mode, token } = r;
  const { owner } = t.context.refs.get(id)!;
  const { name, cron, once, nextRun, enabled, connectors, repositories, blockedTools } = task;
  const stated = (v: string | undefined) => (v === NOT_STATED ? undefined : v);
  const [never, ifUnsure] = [stated(record.never), stated(record.ifUnsure)];
  const card: ScheduledReapprovalCard = {
    token,
    mode,
    owner,
    what: whatOf(task.instructions!),
    instructions: task.instructions!,
    ...statedPlaces(record),
    ...(never === undefined ? {} : { never }),
    ...(ifUnsure === undefined ? {} : { ifUnsure }),
    knows: record.knows === 'org' ? 'org' : 'instructions',
    ...(t.context.approvals.get(id)?.onlyMe ? { onlyMe: true } : {}),
    ...(owner === COS_ROLE ? {} : { ownerRules: ownerRulesOf(task.instructions!) }),
    task: { id, name: record.name ?? name, cron, once, nextRun, enabled, connectors, repositories, blockedTools },
    account: t.email,
  };
  return { ok: true, card };
}

/**
 * A new approval, on the press on the summary: nothing is sent unless the task is what was shown. A paused one is resumed
 * and read back as on, and only then is it approved; `mode` 'run' then runs it as "Run now" does.
 */
export async function reapprove(h: ActionHost, orgId: string, id: string, token: string): Promise<ScheduledActionResult> {
  const r = await reapproving(h, orgId, id);
  if ('ok' in r) return r;
  const { t, record, withdrawn, mode } = r;
  if (r.token !== token) return fail('changedSince', t.row);
  if (!(await h.stillSame(t.account))) return fail('account', t.row);
  let { task } = r;
  if (mode === 'resume') {
    const { after, alarm } = await change(h, t, task, { enabled: true });
    if (!after.task) return alarmed(fail(after.reason === 'account' ? 'account' : 'unconfirmed', t.row), alarm);
    if (after.task.enabled !== true) return alarmed(fail(after.task.enabled === false ? 'notChanged' : 'unconfirmed', t.row), alarm);
    // More than was asked changed: it is on and not approved, and the record says both.
    if (alarm) {
      save(h, t, { status: 'on' }, { off: undefined, switchedOn: undefined });
      return alarmed(fail('unconfirmed', t.row), alarm);
    }
    task = after.task;
  }
  const day = localDay(h.now());
  const file = approvedFile(h.dataDir, orgId);
  const summary = summaryOf(task);
  const previous = t.context.approvals.get(id);
  const onlyMe = previous?.textHash === summary.textHash && previous?.onlyMe;
  const approval = approvalOfTask(task, summary, { id, slug: record.slug, owner: t.context.refs.get(id)!.owner, mark: t.mark, day, onlyMe });
  if (!putApproval(file, id, approval)) {
    save(h, t, { status: 'on' }, { off: undefined, switchedOn: undefined });
    return fail('writeFailed', t.row);
  }
  t.context.approvals.set(id, approval);
  const saved = save(h, t, { status: 'on', approved: day, over: record.withdrawn ?? withdrawn }, { off: undefined, switchedOn: undefined });
  if (mode !== 'run') return done(t.row, saved);
  // Not saved, it still counts as withdrawn: nothing is run.
  return saved ? run(h, orgId, id) : fail('writeFailed', t.row);
}
