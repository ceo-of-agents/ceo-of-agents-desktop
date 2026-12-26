// Changing a task: a change is sent at most once, on a press, and only as it was drafted from the task just read. An attempt
// is written down before the request; the task is always read back, and one whose instructions were sent and is not as asked
// is switched off. The old approval stays until the task is read as asked. `settleEdits` ends what was left open.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { localTimeZone } from '../../shared/format';
import type { ScheduledDetail, ScheduledTask } from '../../shared/scheduled';
import { editInputOf, type ScheduledEditPlanResult, type ScheduledEditResult, type ScheduledEditSaveResult } from '../../shared/scheduled-edit';
import { RECORD_NONE } from '../../shared/scheduled-plan';
import { localDay } from '../../shared/scheduled-when';
import { entry, note, save, target, type ActionHost, type Target } from './actions';
import type { EditAttempt, PlaceKind } from './actions-store';
import { approvalOfTask, approvedFile, putApproval, readApprovals, type Approval } from './approved';
import type { ScheduledCall } from './call';
import { changedMore, sameTime, tokenOf } from './compare';
import type { TaskConnections } from './connectors';
import { MAX_PLANS, readBack, subjectOf, type CreateHost, type Plan } from './create';
import { draftEdit, sentAs, type EditDraft } from './edit-draft';
import { approvalMark } from './edit-rules';
import type { RunSettings } from './parse';
import { asEdited, NO_SCOPE, placesIn, statedDefaults } from './plan';
import { timeWords } from './readings';
import { NOT_STATED, readRecords, roleOfOwner, updateRecord } from './record';
import { COS_ROLE } from '../../shared/skills';
import type { RunResult } from './run';
import type { ScheduledOrg } from './service';
import { summaryOf, type StoredTask } from './store';

export type EditCall = Extract<ScheduledCall, { action: 'edit' }>;

/** What changing needs of the service. */
export interface EditHost extends ActionHost, Pick<CreateHost, 'connectors' | 'trialPassed' | 'orgRepo' | 'visibility' | 'unsynced' | 'orgChosen'> {
  org(orgId: string): ScheduledOrg | null;
  /** One reading, with what that answer says of where the task runs and of its connectors. */
  readWhole(orgId: string, id: string): Promise<{ detail: ScheduledDetail; run: RunSettings | null; connected: TaskConnections | null; nested: boolean }>;
  edit(orgId: string, call: EditCall): Promise<RunResult>;
  /** Tasks read as asked and not saved yet, by org and task. */
  confirmed: Map<string, ScheduledTask>;
}

/** A change shown and not yet approved. The fields a trial takes are those of a plan of a new task. */
export interface EditPlan extends Pick<Plan, 'orgId' | 'body' | 'mark' | 'scope' | 'role'> {
  input: EditDraft['card']['input'];
  draft: EditDraft;
  uuid: string;
}

export type EditPlans = Map<string, EditPlan>;

const keyOf = (orgId: string, id: string): string => `${orgId}\n${id}`;

/** Keeps a change shown: one per task, the oldest dropped past the limit. */
function hold(plans: EditPlans, orgId: string, draft: EditDraft, uuid: string): void {
  for (const [planId, plan] of plans) if (plan.orgId === orgId && plan.draft.t.id === draft.t.id) plans.delete(planId);
  plans.set(draft.card.planId, { orgId, draft, uuid, ...(draft.version ? { body: draft.version } : {}), mark: draft.t.mark, scope: draft.scope, ...(draft.role ? { role: draft.role } : {}), input: draft.card.input });
  for (const planId of plans.keys()) {
    if (plans.size <= MAX_PLANS) break;
    plans.delete(planId);
  }
}

async function drafted(h: EditHost, orgId: string, raw: unknown) {
  const parsed = editInputOf(raw);
  if (!parsed.ok) return { ok: false as const, reason: parsed.error, ...(parsed.field ? { field: parsed.field } : {}) };
  const uuid = randomUUID();
  const made = await draftEdit(h, orgId, parsed.input, { planId: randomUUID(), uuid });
  return made.ok ? { ...made, uuid } : made;
}

export async function planEdit(h: EditHost, plans: EditPlans, orgId: string, raw: unknown): Promise<ScheduledEditPlanResult> {
  const made = await drafted(h, orgId, raw);
  if (!made.ok) return made;
  hold(plans, orgId, made.draft, made.uuid);
  return { ok: true, card: made.draft.card };
}

/** Why the org may not be given with this change, or null. */
function shareRefusal(h: EditHost, { t, version, card, visibility }: EditDraft, shown?: EditDraft): 'orgNotChosen' | 'scopeChanged' | null {
  const org = card.scope.org;
  if (!version || !org) return null;
  if (shown && visibility === 'public' && shown.visibility !== 'public') return 'scopeChanged';
  return h.orgChosen(t.orgId, org.repository, t.mark, org.visibility) ? null : 'orgNotChosen';
}

export async function saveEdit(h: EditHost, plans: EditPlans, orgId: string, raw: unknown): Promise<ScheduledEditSaveResult> {
  const made = await drafted(h, orgId, raw);
  if (!made.ok) return made;
  const { draft } = made;
  if (draft.summary || draft.card.blocked.length > 0) {
    hold(plans, orgId, draft, made.uuid);
    return { ok: false, card: draft.card };
  }
  const why = shareRefusal(h, draft);
  return why ? { ok: false, reason: why } : send(h, draft, false);
}

export async function approveEdit(h: EditHost, plans: EditPlans, orgId: string, planId: string): Promise<ScheduledEditResult> {
  const plan = plans.get(planId);
  if (!plan || plan.orgId !== orgId) return { ok: false, reason: 'expired' };
  const shown = plan.draft;
  if (shown.card.blocked.length > 0) return { ok: false, reason: 'blocked' };
  // Drafted again from the task as it is now: what would be sent must be what was shown.
  const made = await draftEdit(h, orgId, shown.input, { planId, uuid: plan.uuid });
  if (!made.ok) return made;
  const { draft } = made;
  if (draft.card.blocked.length > 0 || !isDeepStrictEqual(sentAs(draft), sentAs(shown))) return { ok: false, reason: 'scopeChanged' };
  const why = shareRefusal(h, draft, shown);
  if (why) return { ok: false, reason: why };
  if (draft.card.scope.trial !== 'notNeeded' && !h.trialPassed(orgId, subjectOf(draft.version!, draft.scope, draft.t.mark, draft.role))) return { ok: false, reason: 'trial' };
  plans.delete(planId);
  const result = await send(h, draft, true);
  // Read back as it was, or never written down: it may be pressed again.
  if (!result.ok && (result.reason === 'notChanged' || result.reason === 'writeFailed') && !plans.has(planId)) plans.set(planId, plan);
  return result;
}

/** Writes the attempt down, or takes it away. A file that cannot be written keeps it in memory. */
const keepAttempt = (t: Target, edit: EditAttempt | undefined): void => void t.context.keep(entry(t, { edit }));

/** Reads the task and keeps what it says. `changed`: another account. */
async function reread(h: EditHost, t: Target, attempt: EditAttempt): Promise<{ task: ScheduledTask | null; row?: StoredTask } | 'changed'> {
  const read = await readBack(h, t.orgId, t.id, t.account);
  if (read === 'changed') return 'changed';
  if (!read.task) {
    h.unread(t.orgId, t.id);
    return { task: null };
  }
  const { row } = h.apply(t.orgId, t.context, t.email, summaryOf(read.task), attempt.zone);
  return { task: read.task, row };
}

/** One `update` to off, and off only when a reading says so. The record then says paused, as after "Pause". */
async function switchOff(h: EditHost, t: Target, attempt: EditAttempt): Promise<{ state: 'off' | 'on' | 'changed'; unasked: boolean }> {
  note(t, { off: h.now().toISOString() });
  const sent = await h.update(t.orgId, t.id, { enabled: false });
  const unasked = !sent.ok && sent.reason === 'unexpectedCall';
  if (!(await h.stillSame(t.account))) return { state: 'changed', unasked };
  const after = await reread(h, t, attempt);
  if (after === 'changed') return { state: 'changed', unasked };
  if (after.task?.enabled !== false) return { state: 'on', unasked };
  confirmedOff(h, t, after.task, attempt);
  return { state: 'off', unasked };
}

/** Off and known to be: the app's own switch-off, not one "on Claude". */
function confirmedOff(h: EditHost, t: Target, task: ScheduledTask, attempt: EditAttempt): void {
  note(t, { off: h.now().toISOString() });
  h.apply(t.orgId, t.context, t.email, summaryOf(task), attempt.zone);
  save(h, t, { status: 'paused' }, { switchedOn: undefined });
}

const unchanged = (t: Target, task: ScheduledTask, attempt: EditAttempt): boolean => task.enabled === attempt.on && tokenOf(t.mark, summaryOf(task)) === attempt.token;

/** The approval already says what the attempt asked for: only the record was left. */
const approves = (approval: Approval, { want }: EditAttempt): boolean => approval.instructionsHash === want.instructionsHash && approval.cron === want.cron && sameTime(approval.once, want.once);

const recordedPlace = (kind: PlaceKind, text: string | undefined): string | undefined => (kind === 'none' ? RECORD_NONE : kind === 'unsaid' ? NOT_STATED : text);

/** The task was read as asked: its approval, then its record. False, and the attempt stays `verified`, when one cannot be written. */
function saveConfirmed(h: EditHost, t: Target, attempt: EditAttempt, task: ScheduledTask): boolean {
  const key = keyOf(t.orgId, t.id);
  const file = approvedFile(h.dataDir, t.orgId);
  const approval = readApprovals(file).get(t.id);
  const done = (): true => {
    h.confirmed.delete(key);
    keepAttempt(t, undefined);
    return true;
  };
  // Approved since from something else: the newer approval stands.
  if (!approval || approval.account !== t.mark || (approvalMark(approval) !== attempt.from && !approves(approval, attempt))) return done();
  const kept = (): false => {
    h.confirmed.set(key, task);
    keepAttempt(t, { ...attempt, verified: true });
    return false;
  };
  const summary = summaryOf(task);
  const owner = attempt.owner ?? approval.owner;
  const next = approvalOfTask(task, summary, { id: t.id, slug: approval.slug, owner, mark: t.mark, day: attempt.asked ? localDay(new Date(attempt.at)) : approval.approvedOn, onlyMe: attempt.onlyMe });
  if (!putApproval(file, t.id, next)) return kept();
  t.context.approvals.set(t.id, next);
  const org = h.org(t.orgId);
  const hq = org?.hq;
  const record = hq === undefined ? undefined : readRecords(hq).tasks.find((r) => r.id === t.id);
  if (!org || hq === undefined || !record) return kept();
  // The record names the one in charge by its agent.
  const moved = attempt.owner !== undefined && attempt.owner !== roleOfOwner(record.owner, org.departments);
  const agent = !moved ? undefined : owner === COS_ROLE ? COS_ROLE : org.departments.find((d) => d.id === owner)?.agent;
  if (moved && agent === undefined) return kept();
  // What a new `job_config` carried, now read back: what it is given and the lines the app wrote.
  const reach = attempt.heavy
    ? {
        ...(attempt.knows && attempt.knows !== (record.knows ?? 'instructions') ? { knows: attempt.knows } : {}),
        ...(task.connectors && !task.connectors.includes('') ? { connectors: task.connectors } : {}),
        ...statedDefaults({ ...NO_SCOPE, repository: task.repositories?.length ? task.repositories[0] : null }),
      }
    : {};
  const places = placesIn(task.instructions ?? '');
  const when = attempt.timed ? timeWords(t.row!, h.now(), attempt.zone) : undefined;
  const reads = attempt.reads && recordedPlace(attempt.reads, places.reads);
  const updates = attempt.updates && recordedPlace(attempt.updates, places.updates);
  // A place said and not found in the text is not guessed.
  if ((attempt.reads && reads === undefined) || (attempt.updates && updates === undefined)) return kept();
  const written = updateRecord(hq, record.slug, {
    id: t.id,
    ...(task.name === undefined ? {} : { name: task.name }),
    ...(agent === undefined ? {} : { owner: agent }),
    ...reach,
    ...(reads === undefined ? {} : { reads }),
    ...(updates === undefined ? {} : { updates }),
    ...(when === undefined ? {} : { when, timezone: localTimeZone() }),
    approved: next.approvedOn,
    approval: 'approved in the app',
    instructions: task.instructions!,
  });
  return written ? done() : kept();
}

/** Sends one change. Nothing is waited for between the draft's checks and the request. */
async function send(h: EditHost, draft: EditDraft, asked: boolean): Promise<ScheduledEditResult> {
  const { t, before, body, version, scope, want, zone } = draft;
  const attempt: EditAttempt = {
    at: h.now().toISOString(),
    token: tokenOf(t.mark, summaryOf(before)),
    on: before.enabled === true,
    heavy: body.job_config !== undefined,
    asked,
    from: approvalMark(draft.approval),
    want,
    owner: draft.card.input.owner,
    knows: draft.card.input.knows,
    ...(zone ? { zone } : {}),
    ...(draft.timed ? { timed: true } : {}),
    ...draft.places,
    ...(draft.input.onlyMe ? { onlyMe: true } : {}),
  };
  // Not written down, not sent.
  if (!note(t, { edit: attempt })) return { ok: false, reason: 'writeFailed' };
  const sent = await h.edit(t.orgId, { action: 'edit', id: t.id, body, ...(version ? { version, scope } : {}) });
  let unasked = !sent.ok && sent.reason === 'unexpectedCall';
  const fail = (reason: Extract<ScheduledEditResult, { ok: false }>['reason'], alarm?: 'altered'): ScheduledEditResult => ({ ok: false, reason, ...(unasked ? { alarm: 'unasked' as const } : alarm ? { alarm } : {}) });
  /** Nothing is concluded under another account: the attempt stays. */
  const lost = () => fail(attempt.heavy ? 'notSwitchedOff' : 'unconfirmed');
  if (!(await h.stillSame(t.account))) return lost();
  const after = await reread(h, t, attempt);
  if (after === 'changed') return lost();
  const { task } = after;
  if (after.row) t.row = after.row;
  if (task && asEdited(task, want, attempt.on, zone)) {
    const recordSaved = saveConfirmed(h, t, attempt, task);
    return { ok: true, recordSaved, ...(unasked ? { alarm: 'unasked' as const } : {}) };
  }
  if (task && unchanged(t, task, attempt)) {
    keepAttempt(t, undefined);
    return fail('notChanged');
  }
  if (!attempt.heavy) {
    if (!task) return fail('unconfirmed');
    const altered = changedMore(summaryOf(before), summaryOf(task), body) || task.enabled !== before.enabled;
    keepAttempt(t, undefined);
    // It also switched the task on or off: what the org says follows.
    if (task.enabled !== undefined && task.enabled !== before.enabled) save(h, t, { status: task.enabled ? 'on' : 'paused' });
    return fail('unconfirmed', altered ? 'altered' : undefined);
  }
  if (task?.enabled === false) {
    if (attempt.on) confirmedOff(h, t, task, attempt);
    keepAttempt(t, undefined);
    return fail(attempt.on ? 'switchedOff' : 'stillPaused');
  }
  // Paused and not readable: nothing says it was switched on.
  if (!task && !attempt.on) return fail('stillPaused');
  const off = await switchOff(h, t, attempt);
  unasked ||= off.unasked;
  if (off.state !== 'off') return fail('notSwitchedOff');
  keepAttempt(t, undefined);
  return fail('switchedOff');
}

/** "Try again" for a change on Claude that the org does not say yet. True when nothing of it is left to save. */
export async function saveVerified(h: EditHost, orgId: string, id: string): Promise<boolean> {
  if (!h.context(orgId).actions.get(id)?.edit?.verified) return true;
  const t = await target(h, orgId, id);
  if (typeof t === 'string') return false;
  const action = t.context.actions.get(id);
  const attempt = action?.account === t.mark ? action.edit : undefined;
  if (!attempt) return false;
  let task = h.confirmed.get(keyOf(orgId, id));
  if (!task) {
    const read = await reread(h, t, attempt);
    if (read === 'changed' || !read.task) return false;
    task = read.task;
    if (read.row) t.row = read.row;
    if (!asEdited(task, attempt.want, task.enabled === true, attempt.zone)) {
      keepAttempt(t, undefined);
      return false;
    }
  }
  return !!t.row && saveConfirmed(h, t, attempt, task);
}

/**
 * Ends the changes of this account left open. As asked: saved. As before: dropped. Instructions sent and not as asked: switched
 * off, and kept until a reading says so. Not readable: kept. With none open nothing is asked of anyone. True when one ended.
 */
export async function settleEdits(h: EditHost, orgId: string): Promise<boolean> {
  const open = [...h.context(orgId).actions.values()].filter((a) => a.edit);
  let ended = false;
  for (const { id } of open) {
    const t = await target(h, orgId, id);
    if (typeof t === 'string') continue;
    const action = t.context.actions.get(id);
    const attempt = action?.account === t.mark ? action.edit : undefined;
    if (!attempt) continue;
    const read = await reread(h, t, attempt);
    if (read === 'changed') break;
    const { task } = read;
    if (!task) continue;
    if (read.row) t.row = read.row;
    // One already verified may have been paused since.
    if (asEdited(task, attempt.want, attempt.verified ? task.enabled === true : attempt.on, attempt.zone)) {
      ended = saveConfirmed(h, t, attempt, task) || ended;
      continue;
    }
    // One right once and changed since is not this change's doing.
    if (!attempt.verified && !unchanged(t, task, attempt) && attempt.heavy) {
      if (task.enabled === false) {
        if (attempt.on) confirmedOff(h, t, task, attempt);
      } else {
        const off = await switchOff(h, t, attempt);
        if (off.state === 'changed') break;
        if (off.state === 'on') continue;
      }
    }
    h.confirmed.delete(keyOf(orgId, id));
    keepAttempt(t, undefined);
    ended = true;
  }
  return ended;
}
