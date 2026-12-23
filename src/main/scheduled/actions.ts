// Pause, resume, a new time, delete and "Remove from this list". The app decides each call; what Claude answers to an update
// is never trusted: the task is read back, also after an update that failed. Nothing is concluded when the account changes.
import type { ScheduledActionError, ScheduledActionResult, ScheduledDetail, ScheduledTask, ScheduledTaskSummary, ScheduledTimeInput } from '../../shared/scheduled';
import { cronOf, moreRuns, onceAt, scheduleFormOf, zoneOf, type Zone } from '../../shared/scheduled-form';
import { byClaude, hasEnded, outcomeOf, timeIsUp } from '../../shared/scheduled-rules';
import type { ClaudeAccount } from '../skills/account';
import { runAtText, type UpdateBody } from './act';
import { actionsFile, putAction, type TaskAction } from './actions-store';
import { compare, sameTime } from './compare';
import { atTime, type Context } from './readings';
import { readRecords, setRecordState, type OrgRecord, type RecordStatus } from './record';
import { fingerprint, summaryOf, type StoredTask } from './store';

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
  read(orgId: string, id: string): Promise<ScheduledDetail>;
  update(orgId: string, id: string, body: UpdateBody): Promise<unknown>;
  /** Keeps a task just read, in the rows and in memory. */
  apply(orgId: string, context: Context, email: string, task: ScheduledTaskSummary, zone?: Zone): { row: StoredTask; recordSaved: boolean };
  /** The last read of the task failed: what is kept is old. */
  unread(orgId: string, id: string): void;
  /** Drops the rows of tasks that are not the org's any more. */
  prune(orgId: string, email: string): void;
}

interface Target {
  orgId: string;
  id: string;
  context: Context;
  account: ClaudeAccount;
  email: string;
  mark: string;
  record: OrgRecord | undefined;
  row: StoredTask | undefined;
}

const fail = (reason: ScheduledActionError, row?: StoredTask): ScheduledActionResult => ({ ok: false, reason, running: outcomeOf(row?.lastRun?.status) === 'running' });
const done = (row: StoredTask | undefined, recordSaved: boolean): ScheduledActionResult => ({ ok: true, recordSaved, running: outcomeOf(row?.lastRun?.status) === 'running' });

/** The task of the org the action is about, with who is signed in; or why there is none. */
async function target(h: ActionHost, orgId: string, id: string): Promise<Target | ScheduledActionError> {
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

/** Changes the task's entry among the app's own actions. */
function note(h: ActionHost, t: Target, patch: Partial<TaskAction>): boolean {
  const old = t.context.actions.get(t.id);
  const slug = t.record?.slug ?? t.context.approvals.get(t.id)?.slug ?? old?.slug ?? t.id;
  const ref = t.context.refs.get(t.id)!;
  const name = ref.name ?? t.row?.name ?? t.context.approvals.get(t.id)?.name;
  const next: TaskAction = { ...(old?.account === t.mark ? old : {}), id: t.id, slug, owner: ref.owner, ...(name === undefined ? {} : { name }), account: t.mark, ...patch };
  if (!putAction(actionsFile(h.dataDir, t.orgId), t.id, next)) return false;
  t.context.actions.set(t.id, next);
  return true;
}

function setStatus(h: ActionHost, t: Target, status: RecordStatus): boolean {
  const hq = h.org(t.orgId)?.hq;
  return !!hq && !!t.record && setRecordState(hq, t.record.slug, { id: t.id, status });
}

type Fresh = { task: ScheduledTask; row: StoredTask; recordSaved: boolean } | { task: null; reason: 'account' | 'readFailed' | 'notFound' };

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

/** Why the task cannot be started again or moved. */
const refused = (task: ScheduledTask, now: Date): ScheduledActionError | null => (byClaude(task) ? 'builtIn' : hasEnded(task, now) ? 'ended' : null);

export async function pause(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  // Nothing kept of it: read first, so that one of Claude's own is never touched.
  if (!t.row) {
    const before = await fresh(h, t);
    if (!before.task) return fail(before.reason);
    if (byClaude(before.task)) return fail('builtIn', t.row);
  }
  if (t.row && hasEnded(t.row, h.now())) return fail('ended', t.row);
  if (!note(h, t, { off: h.now().toISOString() })) return fail('writeFailed', t.row);
  await h.update(orgId, id, { enabled: false });
  const after = await fresh(h, t);
  if (!after.task) return fail(after.reason === 'account' ? 'account' : 'unconfirmed', t.row);
  if (after.task.enabled !== false) return fail(after.task.enabled === true ? 'notChanged' : 'unconfirmed', t.row);
  note(h, t, { switchedOn: undefined });
  return done(t.row, setStatus(h, t, 'paused'));
}

export async function resume(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  if (h.org(orgId)?.closed) return fail('closedOrg');
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  const before = await fresh(h, t);
  if (!before.task) return fail(before.reason === 'account' ? 'account' : 'readFailed', t.row);
  const why = refused(before.task, h.now());
  if (why) return fail(why, t.row);
  if (timeIsUp(before.task, h.now())) return fail('past', t.row);
  const { matches } = compare(t.context.approvals.get(id), t.record, before.row, { now: null, approved: null });
  if (matches !== true) return fail(matches === false ? 'changed' : 'notComparable', t.row);
  await h.update(orgId, id, { enabled: true });
  const after = await fresh(h, t);
  if (!after.task) return fail(after.reason === 'account' ? 'account' : 'unconfirmed', t.row);
  if (after.task.enabled !== true) return fail(after.task.enabled === false ? 'notChanged' : 'unconfirmed', t.row);
  note(h, t, { off: undefined, switchedOn: undefined });
  return done(t.row, setStatus(h, t, 'on'));
}

export async function setTime(h: ActionHost, orgId: string, input: Omit<ScheduledTimeInput, 'schedule'> & { schedule: ScheduledTimeInput['schedule'] | null }): Promise<ScheduledActionResult> {
  const { id, seen } = input;
  if (h.org(orgId)?.closed) return fail('closedOrg');
  const form = scheduleFormOf(input.schedule);
  if (!form) return fail('badTime');
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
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
  if (!note(h, t, { time })) return fail('writeFailed', t.row);
  await h.update(orgId, id, body);
  const after = await fresh(h, t, zone);
  if (!after.task) return fail(after.reason === 'account' ? 'account' : 'unconfirmed', t.row);
  if (atTime(after.row, time, zone)) return done(t.row, after.recordSaved);
  return fail(after.task.cron === task.cron && sameTime(after.task.once, task.once) ? 'notChanged' : 'unconfirmed', t.row);
}

/** Delete: off first, and off the list only once a reading says so. */
export async function remove(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  // "Not found" counts as deleted only on the account known to have had the task.
  const known = t.row !== undefined || t.context.approvals.get(id)?.account === t.mark;
  let state = await fresh(h, t);
  if (!state.task && state.reason === 'account') return fail('account', t.row);
  if (state.task && byClaude(state.task)) return fail('builtIn', t.row);
  const off = (s: Fresh): boolean => (s.task ? s.task.enabled === false : s.reason === 'notFound' && known);
  if (!off(state)) {
    if (!note(h, t, { off: h.now().toISOString() })) return fail('writeFailed', t.row);
    await h.update(orgId, id, { enabled: false });
    state = await fresh(h, t);
    if (!state.task && state.reason === 'account') return fail('account', t.row);
    if (!off(state)) return fail(state.task?.enabled === true ? 'stillOn' : 'unconfirmed', t.row);
  }
  if (!note(h, t, { deletedAt: h.now().toISOString(), off: undefined, time: undefined, switchedOn: undefined, dismissedAt: undefined })) return fail('writeFailed', t.row);
  const saved = setStatus(h, t, 'removed');
  h.prune(orgId, t.email);
  return done(t.row, saved);
}

/** "Remove from this list", for an ended task: it is off already, so nothing is asked of Claude. */
export async function dismissEnded(h: ActionHost, orgId: string, id: string): Promise<ScheduledActionResult> {
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return fail(t);
  if (!(t.row ? hasEnded(t.row, h.now()) : t.record?.status === 'ended')) return fail('notEnded', t.row);
  if (!(await h.stillSame(t.account))) return fail('account', t.row);
  if (!note(h, t, { dismissedAt: h.now().toISOString(), off: undefined, time: undefined, switchedOn: undefined })) return fail('writeFailed', t.row);
  const saved = setStatus(h, t, 'removed');
  h.prune(orgId, t.email);
  return done(t.row, saved);
}
