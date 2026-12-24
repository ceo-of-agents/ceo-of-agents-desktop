// The request that creates a task, built here and nowhere else, its strict check, and whether a task read back is what was
// asked. Pure.
import type { ScheduledTask } from '../../shared/scheduled';
import type { Zone } from '../../shared/scheduled-form';
import { MAX_PLAN_NAME, MAX_PLAN_WHAT } from '../../shared/scheduled-plan';
import { t } from '../../shared/strings';
import { isUpdateBody } from './act';
import { atTime } from './compare';
import { lockFor, lockHeld } from './lock';
import { isEnvironment, isModel, parseTask } from './parse';
import { fingerprint, isObj } from './store';

export interface ConnectorRef {
  name: string;
  url: string;
}

/** What a task is given beside its instructions. */
export interface PlanScope {
  connectors: readonly ConnectorRef[];
  repository: string | null;
}

export const NO_SCOPE: PlanScope = { connectors: [], repository: null };

const SURFACE = 'PRODUCT_SURFACE_CODE_REMOTE';
/** What the one tested request carried. It limits nothing: only `disallowed_tools` removes tools. */
const ALLOWED = ['Read'];
/** The instructions with their rules are over the text asked for by at most this. */
const MAX_CONTENT = MAX_PLAN_WHAT + 4000;

export type CreateTime = { cron_expression: string } | { run_once_at: string };

export type CreateBody = CreateTime & {
  name: string;
  enabled: true;
  clear_mcp_connections: true;
  job_config: {
    ccr: {
      environment_id: string;
      product_surface: typeof SURFACE;
      session_context: { model?: string; allowed_tools: string[]; disallowed_tools: string[] };
      events: { data: { uuid: string; session_id: ''; type: 'user'; parent_tool_use_id: null; message: { role: 'user'; content: string } } }[];
    };
  };
};

export function createBody({ name, time, environment, model, instructions, uuid, scope }: { name: string; time: CreateTime; environment: string; model?: string; instructions: string; uuid: string; scope: PlanScope }): CreateBody {
  return {
    name,
    ...time,
    enabled: true,
    clear_mcp_connections: true,
    job_config: {
      ccr: {
        environment_id: environment,
        product_surface: SURFACE,
        session_context: { ...(model === undefined ? {} : { model }), allowed_tools: [...ALLOWED], disallowed_tools: lockFor(scope) },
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

/** Only a body the app could have built: nothing else is ever sent. A scope with anything in it has no body yet. */
export function isCreateBody(body: unknown, scope: PlanScope = NO_SCOPE): body is CreateBody {
  if (scope.connectors.length > 0 || scope.repository !== null) return false;
  if (!shaped(body, ['name', 'enabled', 'clear_mcp_connections', 'job_config'], ['cron_expression', 'run_once_at'])) return false;
  const { name, enabled, clear_mcp_connections: clear, job_config: job, ...time } = body;
  if (typeof name !== 'string' || !name || name.length > MAX_PLAN_NAME || enabled !== true || clear !== true) return false;
  // Exactly one of the two times, valid as in an update.
  if (!isUpdateBody(time) || 'enabled' in time) return false;
  if (!shaped(job, ['ccr']) || !shaped(job.ccr, ['environment_id', 'product_surface', 'session_context', 'events'])) return false;
  const { environment_id: environment, product_surface: surface, session_context: context, events } = job.ccr;
  if (!isEnvironment(environment) || surface !== SURFACE) return false;
  if (!shaped(context, ['allowed_tools', 'disallowed_tools'], ['model']) || (context.model !== undefined && !isModel(context.model))) return false;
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
  repositories: string[];
  blockedTools: string[];
}

/** The facts of a request, as the app's own parser reads them. */
export function taskOfBody(body: CreateBody): ScheduledTask {
  const read = parseTask(JSON.stringify({ id: 'new', ...body }), 'new');
  if (!read.ok) throw new Error('Unreadable request.');
  return {
    ...read.value,
    // Cleared on Claude, and the request names no source.
    ...(body.clear_mcp_connections ? { connectors: [] } : {}),
    repositories: read.value.repositories ?? [],
  };
}

export function expectedOf(body: CreateBody): Expected {
  const { name, instructionsHash, cron, once, connectors, repositories, blockedTools } = taskOfBody(body);
  return {
    nameHash: fingerprint(name ?? ''),
    instructionsHash: instructionsHash!,
    ...(cron === undefined ? {} : { cron }),
    ...(once === undefined ? {} : { once }),
    connectors: connectors!,
    repositories: repositories!,
    blockedTools: blockedTools!,
  };
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Whether a task read is the one asked for. A fact it does not give is not the one asked for; with a `guessed` zone the next
 * run must be there, as it is what shows the expression was written for the right one. No `sources` at all is read as none.
 */
export function asExpected(task: ScheduledTask, want: Expected, { zone, guessed }: { zone?: Zone; guessed?: boolean }): boolean {
  if (task.name === undefined || fingerprint(task.name) !== want.nameHash || task.instructionsHash !== want.instructionsHash) return false;
  if (task.enabled !== true || (guessed && want.cron !== undefined && task.nextRun === undefined)) return false;
  if (!atTime(task, want, zone)) return false;
  if (!task.connectors || !sameSet(task.connectors, want.connectors) || !sameSet(task.repositories ?? [], want.repositories)) return false;
  return lockHeld(task.blockedTools, want.blockedTools);
}

/** What the record states, and the instructions say, of every task created. */
export const statedDefaults = (): { never: string; ifUnsure: string } => ({ never: t('scheduled.form.neverDefault'), ifUnsure: t('scheduled.plan.unsureDefault') });

const RULES_MARK = '\n\n---\n';

/** The app's rules, as they end the instructions. */
function rulesFor(owner: string): string {
  return [
    t('scheduled.text.owner', { owner }),
    t('scheduled.text.never', { never: statedDefaults().never }),
    t('scheduled.text.unsure'),
    t('scheduled.text.noAccess'),
    t('scheduled.text.content'),
    t('scheduled.text.end'),
  ].join('\n');
}

/** The instructions sent: what was asked, then the rules. */
export function instructionsFor(what: string, owner: string): string {
  return `${what}${RULES_MARK}${rulesFor(owner)}`.replace(/\r\n?/g, '\n').trim();
}

/** The text asked for: what comes before the app's rules when the instructions end with them, else all of it. */
export function whatOf(instructions: string): string {
  const text = instructions.replace(/\r\n?/g, '\n').trimEnd();
  const at = text.lastIndexOf(RULES_MARK);
  if (at < 0) return instructions;
  const rules = text.slice(at + RULES_MARK.length);
  // Any name in the owner line.
  const [before, after] = rulesFor('\0').split('\0');
  const owner = rules.slice(before.length, rules.length - after.length);
  const ours = rules.length >= before.length + after.length && rules.startsWith(before) && rules.endsWith(after) && !owner.includes('\n');
  return ours ? text.slice(0, at) : instructions;
}
