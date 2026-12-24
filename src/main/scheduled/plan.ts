// The request that creates a task, built here and nowhere else, its strict check, and whether a task read back is what was
// asked. Pure.
import { isDeepStrictEqual } from 'node:util';
import type { ScheduledTask } from '../../shared/scheduled';
import type { Zone } from '../../shared/scheduled-form';
import { MAX_PLAN_CONNECTORS, MAX_PLAN_NAME, MAX_PLAN_WHAT, type ScheduledPlanInput } from '../../shared/scheduled-plan';
import { t, type StringKey } from '../../shared/strings';
import { toolPrefix } from '../hq/forbidden-connectors';
import { isUpdateBody } from './act';
import { atTime } from './compare';
import { isRef, type ConnectorRef } from './connectors';
import { lockConflict, lockFor, lockHeld } from './lock';
import { isEnvironment, isModel, parseTask } from './parse';
import { reportRequest } from './report-request';
import { fingerprint, isObj, MAX_BLOCKED_TOOLS } from './store';

export type { ConnectorRef };

/** What a task is given beside its instructions. */
export interface PlanScope {
  connectors: readonly ConnectorRef[];
  /** The names of the account's connectors that are not picked: the lock closes them by name. */
  others: readonly string[];
  /** `https://github.com/<owner>/<repo>`. */
  repository: string | null;
}

export const NO_SCOPE: PlanScope = { connectors: [], others: [], repository: null };

const REPOSITORY = /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;

/** An address of a repository that a request can name. */
export const isRepositoryUrl = (url: string): boolean => REPOSITORY.test(url);

const unique = (values: string[]): boolean => new Set(values.map((v) => v.toLowerCase())).size === values.length;

/** A scope a request can be made of: its lock keeps the picked connectors open and can be read back whole. */
export function isScope(scope: PlanScope): boolean {
  const { connectors, others, repository } = scope;
  if (connectors.length > MAX_PLAN_CONNECTORS || !connectors.every(isRef) || !others.every((n) => typeof n === 'string')) return false;
  if (!unique(connectors.map((c) => c.uuid)) || !unique(connectors.map((c) => toolPrefix(c.name)))) return false;
  if (repository !== null && !isRepositoryUrl(repository)) return false;
  return !lockConflict(scope) && lockFor(scope).length <= MAX_BLOCKED_TOOLS;
}

const SURFACE = 'PRODUCT_SURFACE_CODE_REMOTE';
/** What the one tested request carried. It limits nothing: only `disallowed_tools` removes tools. */
const ALLOWED = ['Read'];
/** The instructions with their rules are over the text asked for by at most this. */
const MAX_CONTENT = MAX_PLAN_WHAT + 6000;

export type CreateTime = { cron_expression: string } | { run_once_at: string };

export type CreateBody = CreateTime & {
  name: string;
  enabled: true;
  /** Exactly one of the two: cleared, or the picked connectors. */
  clear_mcp_connections?: true;
  mcp_connections?: { connector_uuid: string; name: string; url: string }[];
  job_config: {
    ccr: {
      environment_id: string;
      product_surface: typeof SURFACE;
      session_context: { model?: string; allowed_tools: string[]; disallowed_tools: string[]; sources?: { git_repository: { url: string } }[] };
      events: { data: { uuid: string; session_id: ''; type: 'user'; parent_tool_use_id: null; message: { role: 'user'; content: string } } }[];
    };
  };
};

const connectionsOf = ({ connectors }: PlanScope) => connectors.map(({ uuid, name, url }) => ({ connector_uuid: uuid, name, url }));
const sourcesOf = (url: string) => [{ git_repository: { url } }];

export function createBody({ name, time, environment, model, instructions, uuid, scope }: { name: string; time: CreateTime; environment: string; model?: string; instructions: string; uuid: string; scope: PlanScope }): CreateBody {
  return {
    name,
    ...time,
    enabled: true,
    ...(scope.connectors.length ? { mcp_connections: connectionsOf(scope) } : { clear_mcp_connections: true as const }),
    job_config: {
      ccr: {
        environment_id: environment,
        product_surface: SURFACE,
        session_context: { ...(model === undefined ? {} : { model }), allowed_tools: [...ALLOWED], disallowed_tools: lockFor(scope), ...(scope.repository === null ? {} : { sources: sourcesOf(scope.repository) }) },
        events: [{ data: { uuid, session_id: '', type: 'user', parent_tool_use_id: null, message: { role: 'user', content: instructions } } }],
      },
    },
  };
}

/** An object with exactly these keys, those after `?` optional. */
function shaped(v: unknown, keys: readonly string[], optional: readonly string[] = []): v is Record<string, unknown> {
  return isObj(v) && keys.every((k) => v[k] !== undefined) && Object.keys(v).every((k) => keys.includes(k) || optional.includes(k));
}

const sameItems = (v: unknown, items: readonly string[]): boolean => Array.isArray(v) && v.length === items.length && items.every((x, i) => v[i] === x);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Only a body the app could have built for this scope: nothing else is ever sent. */
export function isCreateBody(body: unknown, scope: PlanScope): body is CreateBody {
  if (!isScope(scope)) return false;
  const attached = scope.connectors.length > 0;
  if (!shaped(body, ['name', 'enabled', attached ? 'mcp_connections' : 'clear_mcp_connections', 'job_config'], ['cron_expression', 'run_once_at'])) return false;
  const { name, enabled, clear_mcp_connections: clear, mcp_connections: connections, job_config: job, ...time } = body;
  if (typeof name !== 'string' || !name || name.length > MAX_PLAN_NAME || enabled !== true) return false;
  if (attached ? !isDeepStrictEqual(connections, connectionsOf(scope)) : clear !== true) return false;
  // Exactly one of the two times, valid as in an update.
  if (!isUpdateBody(time) || 'enabled' in time) return false;
  if (!shaped(job, ['ccr']) || !shaped(job.ccr, ['environment_id', 'product_surface', 'session_context', 'events'])) return false;
  const { environment_id: environment, product_surface: surface, session_context: context, events } = job.ccr;
  if (!isEnvironment(environment) || surface !== SURFACE) return false;
  const { repository } = scope;
  if (!shaped(context, ['allowed_tools', 'disallowed_tools', ...(repository === null ? [] : ['sources'])], ['model']) || (context.model !== undefined && !isModel(context.model))) return false;
  if (repository !== null && !isDeepStrictEqual(context.sources, sourcesOf(repository))) return false;
  if (!sameItems(context.allowed_tools, ALLOWED) || !sameItems(context.disallowed_tools, lockFor(scope))) return false;
  if (!Array.isArray(events) || events.length !== 1 || !shaped(events[0], ['data'])) return false;
  const data = events[0].data;
  if (!shaped(data, ['uuid', 'session_id', 'type', 'message'], ['parent_tool_use_id']) || data.parent_tool_use_id !== null) return false;
  if (typeof data.uuid !== 'string' || !UUID.test(data.uuid) || data.session_id !== '' || data.type !== 'user') return false;
  const message = data.message;
  return shaped(message, ['role', 'content']) && message.role === 'user' && typeof message.content === 'string' && message.content.length > 0 && message.content.length <= MAX_CONTENT;
}

/** What a task made from a request must say when read back. */
export interface Expected {
  nameHash: string;
  instructionsHash: string;
  cron?: string;
  once?: string;
  connectors: string[];
  /** See `ScheduledTask.connectorsHash`; with connectors only. */
  connectorsHash?: string;
  repositories: string[];
  blockedTools: string[];
}

/** The facts of a request, as the app's own parser reads them. */
export function taskOfBody(body: CreateBody): ScheduledTask {
  const read = parseTask(JSON.stringify({ id: 'new', ...body }), 'new');
  if (!read.ok) throw new Error('Unreadable request.');
  return {
    ...read.value,
    // Cleared on Claude; and no source named is none.
    ...(body.clear_mcp_connections ? { connectors: [] } : {}),
    repositories: read.value.repositories ?? [],
  };
}

export function expectedOf(body: CreateBody): Expected {
  const { name, instructionsHash, cron, once, connectors, connectorsHash, repositories, blockedTools } = taskOfBody(body);
  return {
    nameHash: fingerprint(name ?? ''),
    instructionsHash: instructionsHash!,
    ...(cron === undefined ? {} : { cron }),
    ...(once === undefined ? {} : { once }),
    connectors: connectors!,
    ...(connectorsHash === undefined ? {} : { connectorsHash }),
    repositories: repositories!,
    blockedTools: blockedTools!,
  };
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

const lower = (list: string[]): string[] => list.map((x) => x.toLowerCase());

/**
 * Whether a task read is the one asked for. A fact it does not give is not the one asked for; with a `guessed` zone the next
 * run must be there, as it is what shows the expression was written for the right one. No `sources` at all is read as none.
 */
export function asExpected(task: ScheduledTask, want: Expected, { zone, guessed }: { zone?: Zone; guessed?: boolean }): boolean {
  if (task.name === undefined || fingerprint(task.name) !== want.nameHash || task.instructionsHash !== want.instructionsHash) return false;
  if (task.enabled !== true || (guessed && want.cron !== undefined && task.nextRun === undefined)) return false;
  if (!atTime(task, want, zone)) return false;
  // '' stands for what could not be read, on either side: it is never what was asked.
  if (want.connectors.includes('') || want.repositories.includes('')) return false;
  if (!task.connectors || !sameSet(task.connectors, want.connectors) || !sameSet(lower(task.repositories ?? []), lower(want.repositories))) return false;
  // The same names with another address or uuid are other connectors.
  if (want.connectors.length > 0 && (task.connectorsHash === undefined || task.connectorsHash !== want.connectorsHash)) return false;
  return lockHeld(task.blockedTools, want.blockedTools);
}

/** What the record states, and the instructions say, of every task created. */
export const statedDefaults = ({ repository }: PlanScope): { never: string; ifUnsure: string } => ({
  never: [t('scheduled.form.neverDefault'), ...(repository === null ? [] : [t('scheduled.form.neverOrg')])].join(', '),
  ifUnsure: t('scheduled.plan.unsureDefault'),
});

const RULES_MARK = '\n\n---\n';

/** The instructions sent: what was asked, then the rules. */
export function instructionsFor(what: string, owner: string, { reads, updates }: Pick<ScheduledPlanInput, 'reads' | 'updates'>, scope: PlanScope): string {
  const names = scope.connectors.map((c) => c.name).join(', ');
  const org = scope.repository !== null;
  const access = org ? (names ? t('scheduled.text.orgAndConnectors', { names }) : t('scheduled.text.orgOnly')) : names ? t('scheduled.text.onlyConnectors', { names }) : t('scheduled.text.noAccess');
  const rules = [
    t('scheduled.text.owner', { owner }),
    ...(reads ? [t('scheduled.text.reads', { reads })] : []),
    ...(updates === undefined ? [] : [updates ? t('scheduled.text.updates', { updates }) : t('scheduled.text.updatesNothing')]),
    t('scheduled.text.never', { never: statedDefaults(scope).never }),
    t('scheduled.text.unsure'),
    access,
    ...(org ? [t('scheduled.text.orgFirst')] : []),
    t('scheduled.text.content'),
    reportRequest(),
  ];
  return `${what}${RULES_MARK}${rules.join('\n')}`.replace(/\r\n?/g, '\n').trim();
}

const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The rules as `instructionsFor` writes them, any value of one line where one was put in. */
function rulesPattern(org: boolean): RegExp {
  const said = (key: StringKey, value?: string): string => literal(t(key, value === undefined ? undefined : { [value]: '\0' })).split('\0').join('[^\\n]*');
  const never = statedDefaults({ ...NO_SCOPE, repository: org ? 'any' : null }).never;
  const access = org ? [said('scheduled.text.orgAndConnectors', 'names'), said('scheduled.text.orgOnly')] : [said('scheduled.text.onlyConnectors', 'names'), said('scheduled.text.noAccess')];
  const lines = [
    said('scheduled.text.owner', 'owner'),
    `(?:\n${said('scheduled.text.reads', 'reads')})?`,
    `(?:\n(?:${said('scheduled.text.updates', 'updates')}|${said('scheduled.text.updatesNothing')}))?`,
    `\n${literal(t('scheduled.text.never', { never }))}`,
    `\n${said('scheduled.text.unsure')}`,
    `\n(?:${access.join('|')})`,
    org ? `\n${said('scheduled.text.orgFirst')}` : '',
    `\n${said('scheduled.text.content')}`,
    `\n${literal(reportRequest())}`,
  ];
  return new RegExp(`^${lines.join('')}$`);
}

/** The text asked for: what comes before the app's rules when the instructions end with them, else all of it. */
export function whatOf(instructions: string): string {
  const text = instructions.replace(/\r\n?/g, '\n').trimEnd();
  const at = text.lastIndexOf(RULES_MARK);
  if (at < 0) return instructions;
  const rules = text.slice(at + RULES_MARK.length);
  return rulesPattern(false).test(rules) || rulesPattern(true).test(rules) ? text.slice(0, at) : instructions;
}

/** What a trial is asked about: the text sent (with what it reads and updates), what the task is given, and whose it is. */
export interface TrialSubject {
  instructions: string;
  scope: PlanScope;
  /** Fingerprint of the account. */
  account: string;
}
