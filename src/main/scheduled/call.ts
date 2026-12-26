// The one `RemoteTrigger` call a process is for, and whether an input is it. Shared by `run.ts` and the hook (`hook.ts`). Pure.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { UpdateBody } from './act';
import type { EditBody } from './edit-body';
import type { CreateBody, PlanScope } from './plan';

export type ScheduledCall = { action: 'list'; cursor?: string } | { action: 'get'; id: string } | { action: 'list_runs'; id: string; cursor?: string } | { action: 'get_run_log'; session: string } | { action: 'update'; id: string; body: UpdateBody } | { action: 'run'; id: string } | { action: 'create'; body: CreateBody; scope: PlanScope }
  /** A change of a task, sent as an `update`; `version` and `scope`: the whole new task its `job_config` is taken from. */
  | { action: 'edit'; id: string; body: EditBody; version?: CreateBody; scope?: PlanScope };

/** What the hook is told: of a `create` or an edit only a fingerprint, so that no name or instructions are on a command line. */
export type HookCall = Exclude<ScheduledCall, { action: 'create' | 'edit' }> | { action: 'create' | 'edit'; hash: string };

/** The tool input asked for. */
export function callInput(call: ScheduledCall): Record<string, unknown> {
  if (call.action === 'update' || call.action === 'edit') return { action: 'update', trigger_id: call.id, body: call.body };
  if (call.action === 'create') return { action: 'create', body: call.body };
  if (call.action === 'get' || call.action === 'run') return { action: call.action, trigger_id: call.id };
  if (call.action === 'list_runs') return { action: 'list_runs', trigger_id: call.id, ...(call.cursor === undefined ? {} : { cursor: call.cursor }) };
  if (call.action === 'get_run_log') return { action: 'get_run_log', session_id: call.session };
  return call.cursor === undefined ? { action: 'list' } : { action: 'list', cursor: call.cursor };
}

/**
 * Whether `input` is exactly the call asked for. An `update`, an edit or a `create` takes its body as an object or as the same JSON
 * text, and nothing else. For `list`, `get`, `list_runs` and `get_run_log` an empty `body` object says nothing and is accepted.
 * A `run` takes no `body` at all.
 */
export function isAskedCall(input: unknown, call: ScheduledCall): boolean {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return false;
  if (call.action === 'run') return isDeepStrictEqual(input, callInput(call));
  const { body, ...rest } = input as Record<string, unknown>;
  const { body: asked, ...wanted } = callInput(call);
  if (call.action === 'update' || call.action === 'create' || call.action === 'edit') {
    if (!(typeof body === 'string' ? body === JSON.stringify(asked) : isDeepStrictEqual(body, asked))) return false;
  } else if (body !== undefined && !isDeepStrictEqual(body, {})) return false;
  return isDeepStrictEqual(rest, wanted);
}

/** JSON with the keys of every object in order. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (typeof v !== 'object' || v === null) return JSON.stringify(v) ?? 'null';
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
}

/** The fingerprint of a whole tool input; a body given as text counts only when it is exactly the JSON of what it says. Else null. */
export function callHash(input: unknown): string | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  let { body } = input as Record<string, unknown>;
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      if (JSON.stringify(parsed) !== body) return null;
      body = parsed;
    } catch {
      return null;
    }
  }
  return createHash('sha256').update(stable({ ...input, body }), 'utf8').digest('hex');
}
