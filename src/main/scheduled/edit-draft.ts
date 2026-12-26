// A change of a task as it would be sent, made from a fresh reading of it. Every wait comes first: what is on disk is read
// after the last one, so that nothing is waited for between these checks and the request. Refuses rather than guesses.
import { isDeepStrictEqual } from 'node:util';
import type { ScheduledTask } from '../../shared/scheduled';
import { MAX_PLAN_CONNECTORS, planNameOf, planWhatOf, readsOthers, writesShared, type ScheduledOrgVisibility } from '../../shared/scheduled-plan';
import type { ScheduledEditBlock, ScheduledEditCard, ScheduledEditChanges, ScheduledEditError, ScheduledEditInput } from '../../shared/scheduled-edit';
import { cronOf, formOf, onceAt, zoneOf, type Zone } from '../../shared/scheduled-form';
import { byClaude, hasEnded } from '../../shared/scheduled-rules';
import { COS_ROLE } from '../../shared/skills';
import { runAtText } from './act';
import type { Target } from './actions';
import type { EditFacts, PlaceKind } from './actions-store';
import type { Approval } from './approved';
import { compare } from './compare';
import type { TaskConnections } from './connectors';
import { emailOf, isOwner, markOf, normal, ownerName, scopeFor, subjectOf, tooClose } from './create';
import { isEditBody, type EditBody } from './edit-body';
import type { EditHost } from './edit';
import { approvalMark, baseOf, moreOften, statedPlaces, unfinished, widens } from './edit-rules';
import { lockFor, lockHeld } from './lock';
import type { OrgRepo } from './org-repo';
import { isTaskId } from './parse';
import { createBody, expectedOf, instructionsFor, isScope, NO_SCOPE, statedDefaults, whatOf, type CreateBody, type CreateTime, type PlanScope } from './plan';
import { readRecords, roleOfOwner, NOT_STATED } from './record';
import { roleFilesOf, type RoleFiles } from './role-files';
import { factsOf, fingerprint, summaryOf } from './store';

export interface EditDraft {
  t: Target;
  input: ScheduledEditInput;
  before: ScheduledTask;
  approval: Approval;
  /** It lets the task do more, or changes more than the user chose: shown and approved, never saved. */
  summary: boolean;
  body: EditBody;
  /** The whole new task, for a change that sends its `job_config`. */
  version?: CreateBody;
  scope: PlanScope;
  role?: RoleFiles;
  visibility?: ScheduledOrgVisibility;
  want: EditFacts;
  zone?: Zone;
  timed: boolean;
  places: { reads?: PlaceKind; updates?: PlaceKind };
  card: ScheduledEditCard;
}

export type Drafted = { ok: true; draft: EditDraft } | { ok: false; reason: ScheduledEditError; field?: keyof ScheduledEditInput };

const no = (reason: ScheduledEditError, field?: keyof ScheduledEditInput): Drafted => ({ ok: false, reason, ...(field ? { field } : {}) });

const kindOf = (v: string | undefined): PlaceKind => (v === undefined ? 'unsaid' : v === '' ? 'none' : 'said');
const lines = (text: string): string => text.replace(/\r\n?/g, '\n').trim();

/** The connectors a reading puts on the task, each once; null when they are not known whole. */
function connectorsOn(task: ScheduledTask, connected: TaskConnections | null, nested: boolean): string[] | null {
  if (!task.connectors || nested) return null;
  if (task.connectors.length === 0) return [];
  if (!connected || connected.unread || connected.other.length > 0) return null;
  const ids = [...new Map(connected.refs.map((r) => [r.uuid.toLowerCase(), r.uuid])).values()];
  return ids.length > 0 && ids.length <= MAX_PLAN_CONNECTORS ? ids : null;
}

export async function draftEdit(h: EditHost, orgId: string, input: ScheduledEditInput, ids: { planId: string; uuid: string }): Promise<Drafted> {
  const { id } = input;
  const first = h.org(orgId);
  if (first?.closed) return no('closedOrg');
  const early = h.context(orgId);
  if (!first || !early.whole) return no('recordUnread');
  if (!isTaskId(id) || !early.refs.has(id)) return no('taskChanged');
  const account = await h.account();
  const email = emailOf(account);
  if (email === null) return no('account');
  const mark = markOf(email);
  const approved = early.approvals.get(id);
  if (!approved) return no('taskChanged');
  if (approved.account !== mark) return no('otherAccount');
  // A change not ended: nothing is made on top of it.
  if (early.actions.get(id)?.edit) return no('unconfirmed');
  // Before reading: a reading would take a pending time as approved.
  if (unfinished(early.actions.get(id))) return no('taskChanged');

  const whole = await h.readWhole(orgId, id);
  if (!(await h.stillSame(account))) return no('account');
  const { task } = whole.detail;
  if (!task) return no('readFailed');
  const { row } = h.apply(orgId, early, email, summaryOf(task));

  const knowsOrg = readRecords(first.hq).tasks.find((r) => r.id === id)?.knows === 'org';
  let found: OrgRepo | undefined;
  let visibility: ScheduledOrgVisibility = 'unknown';
  let unsynced: boolean | null = null;
  if (knowsOrg) {
    found = await h.orgRepo(first.hq);
    if (found.state === 'ready') [visibility, unsynced] = await Promise.all([h.visibility(found.name), h.unsynced(first.hq)]);
    if (!(await h.stillSame(account))) return no('account');
  }

  // Nothing is waited for from here on.
  const org = h.org(orgId);
  if (org?.closed) return no('closedOrg');
  const context = h.context(orgId);
  if (!org || !context.whole) return no('recordUnread');
  const record = readRecords(org.hq).tasks.find((r) => r.id === id);
  const approval = context.approvals.get(id);
  const action = context.actions.get(id);
  if (!context.refs.has(id) || !record || !approval) return no('taskChanged');
  if (approval.account !== mark) return no('otherAccount');
  if (byClaude(task) || hasEnded(task, h.now()) || task.enabled === undefined || task.instructionsCut || unfinished(action)) return no('taskChanged');
  if (compare(approval, record, row, { now: null, approved: null }).matches !== true) return no('taskChanged');
  if (approval.textHash !== fingerprint(record.instructions) || baseOf(mark, row, approval, record) !== input.base) return no('taskChanged');
  if ((record.knows === 'org') !== knowsOrg) return no('taskChanged');

  const now = h.now();
  const on = task.enabled;
  const form = input.schedule;
  if (form && (form.kind === 'once' ? task.cron !== undefined || task.once === undefined : task.cron === undefined)) return no('badTime', 'schedule');
  const single = task.cron === undefined;
  const known = single ? undefined : zoneOf([task, ...h.rows(orgId, context, email).values(), ...h.listed()], now);
  if (known === null) return no('zoneUnknown');
  const zone = known;
  const current = formOf({ cron: task.cron, once: task.once }, zone ?? 'utc', now);
  // No form: the time stays as it is, also one the form cannot say.
  const timed = !!form && (!current || !isDeepStrictEqual(current, normal(form)));
  let cron = task.cron;
  let once = task.once === undefined ? undefined : runAtText(new Date(task.once));
  if (timed) {
    if (form.kind === 'once') {
      const at = onceAt(form);
      if (!at) return no('badTime', 'schedule');
      once = runAtText(at);
    } else {
      cron = cronOf(form, zone!, now) ?? undefined;
      if (cron === undefined) return no('badTime', 'schedule');
    }
    const shown = formOf({ cron, once: form.kind === 'once' ? once : undefined }, zone ?? 'utc', now);
    if (!shown || !isDeepStrictEqual(shown, normal(form))) return no('badTime', 'schedule');
  }
  const moved = timed && (cron !== task.cron || (form.kind === 'once' && Date.parse(once!) !== Date.parse(task.once!)));

  const text = record.instructions;
  const oldWhat = whatOf(text);
  const stated = statedPlaces(record);
  const changed = { name: input.name !== planNameOf(task.name), what: input.what !== planWhatOf(oldWhat), reads: input.reads !== stated.reads, updates: input.updates !== stated.updates };
  const heavy = changed.what || changed.reads || changed.updates;
  if (!changed.name && !heavy && !moved) return no('nothing');
  const next = { what: changed.what ? input.what : oldWhat, reads: changed.reads ? input.reads : stated.reads, updates: changed.updates ? input.updates : stated.updates };
  const wider = widens({ what: oldWhat, ...stated, cron: task.cron }, { ...next, cron }, approval.cron);

  if (single && (moved || heavy) && Date.parse(once!) <= now.getTime()) return no('past', 'schedule');

  // Where it runs and what it is given: the task's own, as this reading has them.
  const role = roleOfOwner(record.owner, org.departments);
  const blocked = new Set<ScheduledEditBlock>();
  let repository: string | null = null;
  const repositories = task.repositories ?? [];
  if (heavy && !isOwner(org, role)) return no('badOwner');
  // None, or the org's own for a task recorded as knowing it: anything else would be lost with the new `job_config`.
  let wrong: ScheduledEditBlock | undefined;
  if (!knowsOrg) wrong = repositories.length > 0 ? 'otherRepository' : undefined;
  else if (found?.state !== 'ready') wrong = found?.state === 'several' ? 'orgSeveralRepos' : found?.state === 'insideAnother' ? 'orgInsideAnother' : 'orgNotOnGithub';
  else if (repositories.length !== 1 || repositories[0].toLowerCase() !== found.name.toLowerCase()) wrong = 'otherRepository';
  else repository = found.repository;
  if (heavy && wrong) blocked.add(wrong);
  const connectorIds = connectorsOn(task, whole.connected, whole.nested);
  const given = connectorIds ? scopeFor(h, orgId, { owner: role, connectors: connectorIds }, repository) : null;
  if (heavy) {
    if (!given) blocked.add('connectorsUnread');
    for (const block of given?.blocked ?? []) blocked.add(block);
    if (!whole.run) blocked.add('noEnvironment');
  }
  const scope = given?.scope ?? { ...NO_SCOPE, repository };

  let files: RoleFiles | undefined;
  let notKnown = false;
  if (role !== COS_ROLE) {
    if (!knowsOrg) notKnown = true;
    else if (repository !== null) {
      files = roleFilesOf(org.hq, org.departments, role) ?? undefined;
      if (!files && heavy) blocked.add('roleFiles');
    }
  }
  const written = (what: string, places: { reads?: string; updates?: string }) => instructionsFor(what, ownerName(org, role), places, scope, files ?? (notKnown ? 'notKnown' : undefined));
  const instructions = heavy ? written(next.what, next) : (task.instructions ?? '');
  // The rules the app would write for what was approved: any other text is more than the user's change.
  // Not asked of a change that cannot be sent: what would be written is not known.
  const rulesKept = !heavy || blocked.size > 0 || written(oldWhat, stated) === lines(text);
  const tools = heavy && blocked.size === 0 ? lockFor(scope) : undefined;
  const toolsKept = !tools || lockHeld(task.blockedTools, tools);
  const summary = wider || !rulesKept || !toolsKept;

  const name = changed.name ? input.name : planNameOf(task.name);
  const time: CreateTime = cron === undefined ? { run_once_at: once! } : { cron_expression: cron };
  let version: CreateBody | undefined;
  if (heavy && blocked.size === 0) {
    const run = whole.run!;
    const body = createBody({ name, time, environment: run.environment, ...(run.model === undefined ? {} : { model: run.model }), instructions, uuid: ids.uuid, scope });
    const same = isScope(scope) ? expectedOf(body) : null;
    // The connectors sent back are the ones on the task, by name, address and uuid.
    if (!same || !isDeepStrictEqual([...same.connectors].sort(), [...task.connectors!].sort()) || (same.connectors.length > 0 && same.connectorsHash !== task.connectorsHash)) blocked.add('connectorsUnread');
    else version = body;
  }
  const body: EditBody = {
    ...(changed.name ? { name } : {}),
    ...(moved ? time : {}),
    ...(version ? { job_config: version.job_config } : {}),
  };
  if (blocked.size === 0 && !isEditBody(body, version, version ? scope : undefined)) blocked.add('unbuildable');

  // A change of a task that is on, whose first run could come before it is read back.
  if (on && (heavy || (summary && moved))) {
    const close = tooClose(cron === undefined ? { once } : { cron }, zone, false, now);
    if (close) return no(close, 'schedule');
  }

  const after = version ? expectedOf(version) : undefined;
  const want: EditFacts = {
    nameHash: fingerprint(changed.name ? name : (task.name ?? '')),
    ...(after
      ? { instructionsHash: after.instructionsHash, connectors: after.connectors, ...(after.connectorsHash === undefined ? {} : { connectorsHash: after.connectorsHash }), repositories: after.repositories, blockedTools: after.blockedTools }
      : { instructionsHash: task.instructionsHash, connectors: task.connectors, connectorsHash: task.connectorsHash, repositories: task.repositories, blockedTools: task.blockedTools }),
    ...(moved ? (cron === undefined ? { once } : { cron }) : { cron: task.cron, once: task.once }),
  };

  const newCron = moved ? cron : task.cron;
  const newOnce = moved && cron === undefined ? once : task.once;
  const shownForm = timed ? normal(form!) : current;
  const never = statedDefaults(scope).never;
  const recordedNever = record.never === NOT_STATED ? undefined : record.never;
  const changes: ScheduledEditChanges = {
    ...(changed.name ? { name: { now: task.name ?? '', new: name } } : {}),
    ...(moved
      ? { when: { now: { form: current, ...(task.cron === undefined ? {} : { cron: task.cron }), ...(task.once === undefined ? {} : { once: task.once }) }, new: { form: shownForm, ...(newCron === undefined ? {} : { cron: newCron }), ...(newOnce === undefined ? {} : { once: newOnce }) }, ...(moreOften(task.cron, cron, approval.cron) ? { more: true as const } : {}) } }
      : {}),
    ...(toolsKept || !tools ? {} : { tools: { now: task.blockedTools ?? null, new: tools } }),
    ...(changed.what ? { what: { now: oldWhat, new: next.what } } : {}),
    ...(changed.reads ? { reads: { ...(stated.reads === undefined ? {} : { now: stated.reads }), ...(next.reads === undefined ? {} : { new: next.reads }) } } : {}),
    ...(changed.updates ? { updates: { ...(stated.updates === undefined ? {} : { now: stated.updates }), ...(next.updates === undefined ? {} : { new: next.updates }) } } : {}),
    ...(rulesKept || never === recordedNever ? {} : { never: { ...(recordedNever === undefined ? {} : { now: recordedNever }), new: never } }),
    ...(rulesKept ? {} : { rules: { now: oldWhat === text ? ('none' as const) : ('old' as const), new: 'current' as const } }),
  };

  const planInput = {
    name,
    what: next.what,
    ...(shownForm ? { schedule: shownForm } : {}),
    owner: role,
    ...(next.reads === undefined ? {} : { reads: next.reads }),
    ...(next.updates === undefined ? {} : { updates: next.updates }),
    ...(input.onlyMe === undefined ? {} : { onlyMe: input.onlyMe }),
    ...(connectorIds?.length ? { connectors: connectorIds } : {}),
    knows: knowsOrg ? ('org' as const) : ('instructions' as const),
  };
  const shared = writesShared(planInput);
  const tried = !version || !summary || !shared ? 'notNeeded' : h.trialPassed(orgId, subjectOf(version, scope, mark, files)) ? 'passed' : 'missing';
  const card: ScheduledEditCard = {
    planId: ids.planId,
    id,
    input: planInput,
    task: {
      ...factsOf({ ...summaryOf(task), name, ...(newCron === undefined ? {} : { cron: newCron }), ...(newOnce === undefined ? {} : { once: newOnce }) }),
      ...((tools ?? task.blockedTools) ? { blockedTools: tools ?? task.blockedTools } : {}),
      time: { form: shownForm, blocked: null },
    },
    stated: statedDefaults(scope),
    scope: {
      knows: planInput.knows,
      ...(repository === null ? {} : { repository }),
      ...(found?.state === 'ready' ? { org: { repository: found.name, visibility, chosen: h.orgChosen(orgId, found.name, mark, visibility), unsynced } } : {}),
      shared,
      readsOthers: readsOthers(planInput),
      trial: tried,
      connectors: given?.picked ?? [],
    },
    instructions,
    account: email,
    changes,
    blocked: [...blocked],
    ...(notKnown ? { ownerRules: 'notKnown' as const } : files ? { ownerRules: 'read' as const } : {}),
    approvedOn: approval.approvedOn,
    on,
  };

  const t: Target = { orgId, id, context, account, email, mark, record, row };
  return {
    ok: true,
    draft: {
      t,
      input,
      before: task,
      approval,
      summary,
      body,
      ...(version ? { version } : {}),
      scope,
      ...(files ? { role: files } : {}),
      ...(found?.state === 'ready' ? { visibility } : {}),
      want,
      ...(zone ? { zone } : {}),
      timed: moved,
      places: { ...(changed.reads ? { reads: kindOf(next.reads) } : {}), ...(changed.updates ? { updates: kindOf(next.updates) } : {}) },
      card,
    },
  };
}

/** What a press must still find the same as what was shown. */
export const sentAs = ({ body, version, scope, role, approval }: Pick<EditDraft, 'body' | 'version' | 'scope' | 'role' | 'approval'>): unknown[] => [body, version, scope, role, approvalMark(approval)];
