// Creating a task: a plan is made and shown, then at most one `create` per press of exactly that plan, read back. A task that
// is not what was asked, or cannot be checked, is switched off. An attempt is written down before the request and stays
// until what came of it is known (`settleCreations`): the request of a plan is never sent a second time on its own.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { line } from '../../shared/remote-trigger';
import type { ScheduledDetail, ScheduledTask, ScheduledTaskSummary } from '../../shared/scheduled';
import { cronOf, formOf, onceAt, zoneOf, type ScheduleForm, type Zone } from '../../shared/scheduled-form';
import { CREATE_LEAD_MS, planInputOf, readsOthers, writesShared, type ScheduledConnectorChoice, type ScheduledCreateError, type ScheduledCreateResult, type ScheduledLateCreation, type ScheduledOrgVisibility, type ScheduledPlanBlock, type ScheduledPlanCard, type ScheduledPlanInput, type ScheduledPlanResult } from '../../shared/scheduled-plan';
import { byClaude } from '../../shared/scheduled-rules';
import { parseCron, planned } from '../../shared/scheduled-when';
import { COS_ROLE } from '../../shared/skills';
import type { ClaudeAccount } from '../skills/account';
import { RUN_READ_WAIT_MS, runAtText } from './act';
import { isHidden } from './actions-store';
import { elsewhere } from './approved';
import { choiceOf, connectorKey, type Catalogue, type ConnectorFacts, type ConnectorRef } from './connectors';
import { creationsFile, lateOf, putCreation, readCreations, type Creation } from './creations-store';
import { createdId, type RunSettings } from './parse';
import { roleFilesOf, type RoleFiles } from './role-files';
import { asExpected, createBody, expectedOf, instructionsFor, isScope, NO_SCOPE, statedDefaults, taskOfBody, type CreateBody, type CreateTime, type Expected, type PlanScope, type TrialSubject } from './plan';
import type { Context } from './readings';
import type { RunResult } from './run';
import type { OrgRepo } from './org-repo';
import type { ScheduledOrg } from './service';
import { factsOf, fingerprint, summaryOf, type StoredTask } from './store';

export const MAX_PLANS = 20;
/** An attempt older than this is given up, unless its task may still be on. */
export const CREATION_KEPT_MS = 30 * 24 * 60 * 60_000;
/** Readings of a task after a change, while it cannot be read. */
const CREATE_READS = 2;
/** How many tasks are read for where a new one runs. */
const OWN_READS = 3;
const LISTED_READS = 2;

/** What the record states of a task created; a late settlement knows no `reads` or `updates`. */
type Stated = { never: string; ifUnsure: string; reads?: string; updates?: string; knows?: 'org' };

function statedOf(scope: PlanScope, { reads, updates }: Pick<ScheduledPlanInput, 'reads' | 'updates'> = {}): Stated {
  const said = (v: string | undefined) => (v === '' ? 'none' : v);
  return {
    ...statedDefaults(scope),
    ...(reads === undefined ? {} : { reads: said(reads) }),
    ...(updates === undefined ? {} : { updates: said(updates) }),
    ...(scope.repository === null ? {} : { knows: 'org' as const }),
  };
}

/** What creating needs of the service. */
export interface CreateHost {
  dataDir: string;
  now(): Date;
  wait(ms: number): Promise<void>;
  org(orgId: string): ScheduledOrg | null;
  account(): Promise<ClaudeAccount>;
  stillSame(account: ClaudeAccount): Promise<boolean>;
  context(orgId: string): Context;
  /** The tasks other orgs name. */
  claimed(orgId: string): ReadonlyMap<string, string>;
  /** The org's kept rows. */
  rows(orgId: string, context: Context, email: string | null): Map<string, StoredTask>;
  /** The account's list as held; never read for this. */
  listing(): { tasks: ReadonlyMap<string, ScheduledTaskSummary>; complete: boolean } | null;
  settings(id: string): RunSettings | undefined;
  /** The account's connectors as known now; no process. `complete`: its list of tasks was read whole. */
  connectors(orgId: string, owner: string): { catalogue: Catalogue; facts: ConnectorFacts; complete: boolean };
  read(orgId: string, id: string): Promise<ScheduledDetail>;
  create(orgId: string, body: CreateBody, scope: PlanScope): Promise<RunResult>;
  trialPassed(orgId: string, subject: TrialSubject): boolean;
  /** The org's repository on GitHub, from the hq's remotes now. */
  orgRepo(hq: string): Promise<OrgRepo>;
  visibility(name: string): Promise<ScheduledOrgVisibility>;
  unsynced(hq: string): Promise<boolean | null>;
  /** Whether the choice to give the whole org holds for this repository and account. */
  orgChosen(orgId: string, name: string, mark: string, visibility: ScheduledOrgVisibility): boolean;
  switchOff(orgId: string, id: string): Promise<RunResult>;
  /** Takes a task read back into the org. False when it cannot be written. */
  record(orgId: string, input: { owner: string; task: ScheduledTask; account: ClaudeAccount; mark: string; stated: Stated }): boolean;
}

export interface Plan {
  orgId: string;
  owner: string;
  scope: PlanScope;
  /** The files a department's task works by. Never part of the scope: who is in charge changes no tool and no connector. */
  role?: RoleFiles;
  input: ScheduledPlanInput;
  /** None for a plan with something in its way: it is never sent. */
  body?: CreateBody;
  /** Fingerprint of the account it was made for. */
  mark?: string;
  zone?: Zone;
  guessed?: true;
  /** Who could read the org's repository, as the card said. */
  visibility?: ScheduledOrgVisibility;
}

export type Plans = Map<string, Plan>;

const emailOf = (account: ClaudeAccount): string | null => (account.signedOut ? null : account.email);
const markOf = (email: string): string => fingerprint(email.toLowerCase());
const subjectOf = (body: CreateBody, scope: PlanScope, account: string, role?: RoleFiles): TrialSubject => ({ instructions: body.job_config.ccr.events[0].data.message.content, scope, account, ...(role ? { role } : {}) });
const isOwner = (org: ScheduledOrg, owner: string): boolean => owner === COS_ROLE || org.departments.some((d) => d.id === owner);

function ownerName(org: ScheduledOrg, owner: string): string {
  const department = org.departments.find((d) => d.id === owner);
  const name = department ? department.displayName || department.agent : org.cosName || owner;
  return line(name, 100).text;
}

/** The form as its expression says it: the last run of a window is the last step in it. */
const normal = (form: ScheduleForm): ScheduleForm => (form.kind === 'hours' ? { ...form, to: form.from + Math.floor((form.to - form.from) / form.every) * form.every } : form);

/** Why the first run of this time is too close, or null. With a `guessed` zone, under either reading. */
function tooClose(time: { cron?: string; once?: string }, zone: Zone | undefined, guessed: boolean, now: Date): 'past' | 'tooSoon' | null {
  const soon = now.getTime() + CREATE_LEAD_MS;
  if (time.once !== undefined) {
    const at = Date.parse(time.once);
    return at <= now.getTime() ? 'past' : at < soon ? 'tooSoon' : null;
  }
  const cron = parseCron(time.cron ?? '');
  const zones: Zone[] = guessed || !zone ? ['utc', 'local'] : [zone];
  return cron && zones.some((z) => planned(cron, z, now.getTime(), soon, 1).length > 0) ? 'tooSoon' : null;
}

/**
 * Where a new task runs and with which model, taken from a task that is there: the org's own first, then the listed ones not
 * made by Claude. A few are read by id when none is known; the list is never read. Null when the account changed meanwhile.
 */
async function likeness(h: CreateHost, orgId: string, context: Context, account: ClaudeAccount, mark: string): Promise<{ run?: RunSettings; like?: string } | null> {
  const listed = h.listing()?.tasks;
  const rows = h.rows(orgId, context, account.email);
  const names = new Map<string, string | undefined>();
  const own = [...context.refs.values()].filter((ref) => {
    const task = rows.get(ref.id) ?? listed?.get(ref.id);
    names.set(ref.id, ref.name ?? task?.name);
    return !elsewhere(context.approvals.get(ref.id), mark) && !rows.get(ref.id)?.gone && !(task && byClaude(task));
  });
  const others = [...(listed?.values() ?? [])].filter((t) => !context.refs.has(t.id) && !byClaude(t));
  for (const t of others) names.set(t.id, t.name);
  const found = (id: string): { run: RunSettings; like?: string } | undefined => {
    const run = h.settings(id);
    const like = names.get(id);
    return run && { run, ...(like === undefined ? {} : { like }) };
  };
  const known = [...own, ...others].map((t) => found(t.id)).find((f) => f !== undefined);
  if (known) return known;
  for (const { id } of [...own.slice(0, OWN_READS), ...others.slice(0, LISTED_READS)]) {
    const read = await h.read(orgId, id);
    if (!(await h.stillSame(account))) return null;
    if (!read.task || byClaude(read.task)) continue;
    names.set(id, names.get(id) ?? read.task.name);
    const f = found(id);
    if (f) return f;
  }
  return {};
}

const BLOCK_OF = { forbidden: 'connectorForbidden', unclear: 'connectorUnclear', noId: 'connectorUnclear', notGiven: 'connectorNotGiven', missing: 'connectorMissing' } as const;

/**
 * What a task of this input would be given by what is known now; null when it names a connector nothing knows. With
 * anything in `blocked` the scope is only for showing what was picked: it is never sent.
 */
function scopeFor(h: CreateHost, orgId: string, input: ScheduledPlanInput, repository: string | null): { scope: PlanScope; picked: ScheduledConnectorChoice[]; blocked: ScheduledPlanBlock[] } | null {
  const ids = input.connectors ?? [];
  if (ids.length === 0) return { scope: { ...NO_SCOPE, repository }, picked: [], blocked: [] };
  const { catalogue, facts, complete } = h.connectors(orgId, input.owner);
  const picked: ScheduledConnectorChoice[] = [];
  const refs: ConnectorRef[] = [];
  const keys = new Set<string>();
  const blocked = new Set<ScheduledPlanBlock>();
  for (const id of ids) {
    const found = catalogue.connectors.find((c) => c.id.toLowerCase() === id.toLowerCase());
    if (!found) return null;
    const choice = choiceOf(found, facts);
    picked.push(choice);
    if (found.ref) refs.push(found.ref);
    for (const name of found.names) keys.add(connectorKey(name));
    if (choice.state !== 'ready' && choice.state !== 'unknown') blocked.add(BLOCK_OF[choice.state]);
  }
  // The lock closes the others by name: one that was not read would stay open.
  if (!complete) blocked.add('listUnread');
  const uuids = new Set(refs.map((r) => r.uuid.toLowerCase()));
  const others = catalogue.known.filter((k) => !uuids.has(k.toLowerCase()) && !keys.has(connectorKey(k)));
  const scope: PlanScope = { connectors: refs, others, repository };
  if (blocked.size === 0 && !isScope(scope)) blocked.add('connectorUnclear');
  return { scope, picked, blocked: [...blocked] };
}

/** Whether what a plan sends still serves: the same picked connectors and repository, and nothing to close that its lock does not name. Fewer to close is fine. */
const stillServes = (planned: PlanScope, now: PlanScope): boolean => isDeepStrictEqual([now.connectors, now.repository], [planned.connectors, planned.repository]) && now.others.every((n) => planned.others.includes(n));

export async function planTask(h: CreateHost, plans: Plans, orgId: string, raw: unknown): Promise<ScheduledPlanResult> {
  const org = h.org(orgId);
  if (org?.closed) return { ok: false, error: 'closedOrg' };
  const context = h.context(orgId);
  if (!org || !context.whole) return { ok: false, error: 'recordUnread' };
  const parsed = planInputOf(raw);
  if (!parsed.ok) return parsed;
  const { input } = parsed;
  if (!isOwner(org, input.owner)) return { ok: false, error: 'badOwner', field: 'owner' };
  const account = await h.account();
  const email = emailOf(account);
  const now = h.now();
  const no = (error: 'badTime' | 'past' | 'tooSoon'): ScheduledPlanResult => ({ ok: false, error, field: 'schedule' });

  const form = input.schedule;
  let time: CreateTime;
  let zone: Zone = 'utc';
  let guessed = false;
  if (form.kind === 'once') {
    const at = onceAt(form);
    if (!at) return no('badTime');
    time = { run_once_at: runAtText(at) };
  } else {
    const known = zoneOf([...h.rows(orgId, context, email).values(), ...(h.listing()?.tasks.values() ?? [])], now);
    // Assumed when nothing shows it: the reading back then has to prove it.
    guessed = known === null;
    zone = known ?? 'utc';
    const cron = cronOf(form, zone, now);
    if (cron === null) return no('badTime');
    time = { cron_expression: cron };
  }
  const when = 'cron_expression' in time ? { cron: time.cron_expression } : { once: time.run_once_at };
  const close = tooClose(when, zone, guessed, now);
  if (close) return no(close);
  const shown = formOf(when, zone, now);
  if (!shown || !isDeepStrictEqual(shown, normal(form))) return no('badTime');

  // Never decided here: without a word on it, the task knows its instructions only.
  const blocked: ScheduledPlanBlock[] = [];
  let repository: string | null = null;
  let shownOrg: NonNullable<ScheduledPlanCard['scope']['org']> | undefined;
  if (input.knows === 'org') {
    const found = await h.orgRepo(org.hq);
    if (found.state !== 'ready') blocked.push(found.state === 'several' ? 'orgSeveralRepos' : found.state === 'insideAnother' ? 'orgInsideAnother' : 'orgNotOnGithub');
    else {
      repository = found.repository;
      const [visibility, unsynced] = await Promise.all([h.visibility(found.name), h.unsynced(org.hq)]);
      shownOrg = { repository: found.name, visibility, chosen: email !== null && h.orgChosen(orgId, found.name, markOf(email), visibility), unsynced };
    }
    if (email !== null && !(await h.stillSame(account))) blocked.push('unknownAccount');
  }

  // After the account is looked up: what another one had is dropped by then.
  const given = scopeFor(h, orgId, input, repository);
  if (!given) return { ok: false, error: 'badConnectors', field: 'connectors' };
  let taken: { run?: RunSettings; like?: string } | null = null;
  if (email !== null && !blocked.includes('unknownAccount')) taken = await likeness(h, orgId, context, account, markOf(email));
  if (!taken) {
    if (!blocked.includes('unknownAccount')) blocked.push('unknownAccount');
  }
  else if (!taken.run) blocked.push(h.listing()?.complete ? 'noEnvironment' : 'listUnread');

  for (const block of given.blocked) if (!blocked.includes(block)) blocked.push(block);
  const { scope } = given;
  // A department's task works by its rules where it can read them. With the org and no rules to read it would stop at every run.
  let role: RoleFiles | 'notKnown' | undefined;
  if (input.owner !== COS_ROLE) {
    if (input.knows !== 'org') role = 'notKnown';
    else if (repository !== null) {
      role = roleFilesOf(org.hq, org.departments, input.owner) ?? undefined;
      if (!role) blocked.push('roleFiles');
    }
  }
  const files = typeof role === 'object' ? role : undefined;
  const shared = writesShared(input);

  const body = createBody({
    name: input.name,
    time,
    // A blocked plan has no environment: this request is only read for what it says, and dropped.
    environment: taken?.run?.environment ?? 'none',
    ...(taken?.run?.model === undefined ? {} : { model: taken.run.model }),
    instructions: instructionsFor(input.what, ownerName(org, input.owner), input, scope, role),
    uuid: randomUUID(),
    scope,
  });
  const task = taskOfBody(body);
  const planId = randomUUID();
  plans.set(planId, { orgId, owner: input.owner, scope, ...(files ? { role: files } : {}), input, ...(blocked.length ? {} : { body }), ...(email === null ? {} : { mark: markOf(email) }), ...(when.cron === undefined ? {} : { zone, ...(guessed ? { guessed } : {}) }), ...(shownOrg ? { visibility: shownOrg.visibility } : {}) });
  for (const id of plans.keys()) {
    if (plans.size <= MAX_PLANS) break;
    plans.delete(id);
  }
  const card: ScheduledPlanCard = {
    planId,
    input,
    task: { ...factsOf(summaryOf(task)), blockedTools: task.blockedTools, time: { form: shown, blocked: null } },
    stated: statedDefaults(scope),
    scope: {
      knows: input.knows ?? 'instructions',
      ...(scope.repository === null ? {} : { repository: scope.repository }),
      ...(shownOrg ? { org: shownOrg } : {}),
      shared,
      readsOthers: readsOthers(input),
      trial: !shared ? 'notNeeded' : email !== null && h.trialPassed(orgId, subjectOf(body, scope, markOf(email), files)) ? 'passed' : 'missing',
      connectors: given.picked,
    },
    instructions: task.instructions!,
    account: email,
    ...(taken?.like === undefined ? {} : { like: taken.like }),
    blocked,
    ...(role === undefined ? {} : { ownerRules: role === 'notKnown' ? ('notKnown' as const) : ('read' as const) }),
  };
  return { ok: true, card };
}

/** The task as it is after a change: read again while it cannot be. `changed`: the account is not the same any more. */
async function readBack(h: CreateHost, orgId: string, id: string, account: ClaudeAccount): Promise<ScheduledDetail | 'changed'> {
  for (let i = 1; ; i++) {
    const read = await h.read(orgId, id);
    if (!(await h.stillSame(account))) return 'changed';
    if (read.task || read.reason === 'notFound' || i >= CREATE_READS) return read;
    await h.wait(RUN_READ_WAIT_MS);
  }
}

/** One `update` to off, and off only when a reading says so. */
async function switchOff(h: CreateHost, orgId: string, id: string, account: ClaudeAccount): Promise<{ state: 'off' | 'on' | 'changed'; unasked: boolean }> {
  const sent = await h.switchOff(orgId, id);
  const unasked = !sent.ok && sent.reason === 'unexpectedCall';
  if (!(await h.stillSame(account))) return { state: 'changed', unasked };
  const read = await readBack(h, orgId, id, account);
  return { state: read === 'changed' ? 'changed' : read.task?.enabled === false ? 'off' : 'on', unasked };
}

export async function createTask(h: CreateHost, plans: Plans, orgId: string, planId: string): Promise<ScheduledCreateResult> {
  let alarm: { alarm?: 'unasked' } = {};
  let access: { noAccess?: true } = {};
  const fail = (reason: ScheduledCreateError, taskId?: string): ScheduledCreateResult => ({ ok: false, reason, ...(taskId === undefined ? {} : { id: taskId }), ...alarm, ...access });
  const org = h.org(orgId);
  if (org?.closed) return fail('closedOrg');
  let context = h.context(orgId);
  if (!org || !context.whole) return fail('recordUnread');
  const file = creationsFile(h.dataDir, orgId);
  const plan = plans.get(planId);
  // Sent before, then forgotten by a restart: a new summary would send it twice.
  if (!plan || plan.orgId !== orgId) return fail(readCreations(file).has(planId) ? 'unconfirmed' : 'expired');
  const { owner, body, scope, role, input, zone, guessed } = plan;
  if (!isOwner(org, owner)) return fail('badOwner');
  if (!body) return fail('blocked');
  const account = await h.account();
  const email = emailOf(account);
  if (email === null || markOf(email) !== plan.mark) return fail('account');
  let repository: string | null = null;
  if (scope.repository !== null) {
    // The org's repository and who can read it, as they are now: before every check that does not wait.
    const found = await h.orgRepo(org.hq);
    if (found.state !== 'ready') return fail('scopeChanged');
    repository = found.repository;
    const visibility = await h.visibility(found.name);
    if (repository !== scope.repository || (visibility === 'public' && plan.visibility !== 'public')) return fail('scopeChanged');
    if (!h.orgChosen(orgId, found.name, plan.mark, visibility)) return fail('orgNotChosen');
    if (!(await h.stillSame(account))) return fail('account');
    if (h.org(orgId)?.closed) return fail('closedOrg');
    context = h.context(orgId);
    if (!context.whole) return fail('recordUnread');
  }
  if (writesShared(input) && !h.trialPassed(orgId, subjectOf(body, scope, plan.mark, role))) return fail('trial');
  const want = expectedOf(body);
  const close = tooClose(want, zone, guessed === true, h.now());
  if (close) return fail(close);
  if (readCreations(file).has(planId)) return fail('unconfirmed');
  // Asked again with what is known now: a picked one may not be allowed any more, or there may be more to close.
  const now = scopeFor(h, orgId, input, repository);
  if (!now || now.blocked.length > 0 || !stillServes(scope, now.scope)) return fail('scopeChanged');
  // The files its instructions name, as they are now.
  if (role && !isDeepStrictEqual(roleFilesOf(org.hq, (h.org(orgId) ?? org).departments, owner), role)) return fail('scopeChanged');
  const attempt: Creation = { id: planId, at: h.now().toISOString(), account: plan.mark, owner, ...want, ...(zone ? { zone } : {}), ...(guessed ? { guessed } : {}) };
  if (!putCreation(file, planId, attempt)) return fail('writeFailed');
  // A new task has an id nothing had before: an answer naming one of these says nothing about it.
  const before = new Set([...context.refs.keys(), ...h.claimed(orgId).keys(), ...(h.listing()?.tasks.keys() ?? [])]);

  const sent = await h.create(orgId, body, scope);
  if (!sent.ok && sent.reason === 'unexpectedCall') alarm = { alarm: 'unasked' };
  if (!(await h.stillSame(account))) return fail('unconfirmed');
  if (!sent.ok && (sent.unsent || sent.refused)) {
    putCreation(file, planId, undefined);
    // Turned down with the org attached: Claude's access to GitHub may be what is missing.
    if (!sent.unsent && repository !== null) access = { noAccess: true };
    return fail(sent.unsent ? 'notSent' : 'refused');
  }
  const id = sent.raw === undefined ? null : createdId(sent.raw);
  if (id === null || before.has(id)) return fail('unconfirmed');
  putCreation(file, planId, { ...attempt, taskId: id });

  const read = await readBack(h, orgId, id, account);
  if (read === 'changed') return fail('unconfirmed');
  const { task } = read;
  if (task && asExpected(task, want, attempt)) {
    const saved = h.record(orgId, { owner, task, account, mark: attempt.account, stated: statedOf(scope, input) });
    plans.delete(planId);
    putCreation(file, planId, saved ? undefined : { ...attempt, taskId: id, verified: true });
    const firstRun = task.once ?? task.nextRun;
    return { ok: true, id, name: task.name!, recordSaved: saved, once: task.once !== undefined, ...(firstRun === undefined ? {} : { firstRun }), ...alarm };
  }
  const off = await switchOff(h, orgId, id, account);
  if (off.unasked) alarm = { alarm: 'unasked' };
  if (off.state === 'changed') return fail('unconfirmed');
  // Made without the repository it was given. One that could not be read is not none.
  if (repository !== null && task && !task.repositories?.length) access = { noAccess: true };
  if (off.state === 'on') return fail('notSwitchedOff', id);
  plans.delete(planId);
  putCreation(file, planId, undefined);
  return fail('switchedOff', id);
}

/** What an attempt asked for, from what was written down of it. */
const expectedFrom = ({ nameHash, instructionsHash, cron, once, blockedTools, connectors, connectorsHash, repositories }: Creation): Expected => ({
  nameHash,
  instructionsHash,
  ...(cron === undefined ? {} : { cron }),
  ...(once === undefined ? {} : { once }),
  connectors,
  ...(connectorsHash === undefined ? {} : { connectorsHash }),
  repositories,
  blockedTools,
});

export interface Settled {
  /** A task joined the org. */
  joined: boolean;
  /** The attempts newly to be told to the user, or told otherwise than before. */
  late: ScheduledLateCreation[];
}

/**
 * Ends what was left open for this account: a task found as asked joins the org, one that was never read as asked and is not
 * is switched off and kept to be told. In a closed org one with a repository never joins: it is switched off and told too.
 * With no attempt left to end, nothing is asked of anyone.
 */
export async function settleCreations(h: CreateHost, orgId: string): Promise<Settled> {
  const file = creationsFile(h.dataDir, orgId);
  const settled: Settled = { joined: false, late: [] };
  const attempts = [...readCreations(file).values()].filter((a) => a.late !== 'off');
  if (attempts.length === 0) return settled;
  const account = await h.account();
  const email = emailOf(account);
  if (email === null) return settled;
  const mark = markOf(email);
  for (const attempt of attempts.filter((a) => a.account === mark)) {
    const drop = (): boolean => putCreation(file, attempt.id, undefined);
    /** Keeps the attempt with what came of switching its task off. */
    const tell = (task: ScheduledTask, state: 'off' | 'on', unasked: boolean, closed: boolean): void => {
      const { closed: _before, ...left } = attempt;
      const next: Creation = {
        ...left,
        ...(closed ? { closed: true as const } : {}),
        taskId: task.id,
        late: state,
        ...(task.name === undefined ? {} : { lateName: task.name }),
        ...(unasked || attempt.unasked ? { unasked: true } : {}),
      };
      putCreation(file, attempt.id, next);
      const told = lateOf(next)!;
      if (!isDeepStrictEqual(told, lateOf(attempt))) settled.late.push(told);
    };
    // One whose task may still be on is never given up for its age.
    if (!attempt.late && !(attempt.taskId && !attempt.verified) && h.now().getTime() - Date.parse(attempt.at) > CREATION_KEPT_MS) {
      drop();
      continue;
    }
    const context = h.context(orgId);
    const claimed = h.claimed(orgId);
    // Already an org's, or taken off the list: nothing left to do for it.
    const taken = (id: string): boolean => context.refs.has(id) || claimed.has(id) || isHidden(context.actions.get(id));
    const id = attempt.taskId ?? [...(h.listing()?.tasks.values() ?? [])].find((t) => t.instructionsHash === attempt.instructionsHash && !taken(t.id))?.id;
    if (id === undefined) continue;
    if (taken(id)) {
      drop();
      continue;
    }
    const read = await readBack(h, orgId, id, account);
    if (read === 'changed') break;
    const { task } = read;
    // A closed org takes nothing in that reads it: that one only has to be off, however it reads.
    const shut = h.org(orgId)?.closed === true && attempt.repositories.length > 0;
    // Switched off for the closed org alone when it is as asked but for being on. Off, its next run shows no zone.
    const closed = !!task && (shut || attempt.closed === true) && asExpected({ ...task, enabled: true }, expectedFrom(attempt), { zone: attempt.zone, guessed: task.enabled !== false && attempt.guessed });
    if (!task) {
      if (read.reason === 'notFound') drop();
    } else if (!shut && asExpected(task, expectedFrom(attempt), attempt)) {
      if (h.record(orgId, { owner: attempt.owner, task, account, mark, stated: statedOf({ ...NO_SCOPE, repository: attempt.repositories[0] ?? null }) })) {
        settled.joined = true;
        drop();
      } else putCreation(file, attempt.id, { ...attempt, taskId: id, verified: true });
    } else if (attempt.verified && !attempt.late && !shut) {
      // Right once and changed since.
      drop();
    } else if (task.enabled === false) {
      tell(task, 'off', false, closed);
    } else {
      const off = await switchOff(h, orgId, id, account);
      // With another account signed in nothing confirms it: it may still be on.
      tell(task, off.state === 'off' ? 'off' : 'on', off.unasked, closed);
      if (off.state === 'changed') break;
    }
  }
  return settled;
}
