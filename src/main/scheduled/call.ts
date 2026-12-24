// The one `RemoteTrigger` call a process is for, and whether an input is it. Shared by `run.ts` and the hook (`hook.ts`). Pure.
import { isDeepStrictEqual } from 'node:util';
import type { UpdateBody } from './act';

export type ScheduledCall = { action: 'list'; cursor?: string } | { action: 'get'; id: string } | { action: 'update'; id: string; body: UpdateBody } | { action: 'run'; id: string };

/** The tool input asked for. */
export function callInput(call: ScheduledCall): Record<string, unknown> {
  if (call.action === 'update') return { action: 'update', trigger_id: call.id, body: call.body };
  if (call.action === 'get' || call.action === 'run') return { action: call.action, trigger_id: call.id };
  return call.cursor === undefined ? { action: 'list' } : { action: 'list', cursor: call.cursor };
}

/**
 * Whether `input` is exactly the call asked for. An `update` takes its body as an object or as the same JSON text, and nothing
 * else. For `list` and `get` an empty `body` object says nothing and is accepted. A `run` takes no `body` at all.
 */
export function isAskedCall(input: unknown, call: ScheduledCall): boolean {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return false;
  if (call.action === 'run') return isDeepStrictEqual(input, callInput(call));
  const { body, ...rest } = input as Record<string, unknown>;
  const { body: asked, ...wanted } = callInput(call);
  if (call.action === 'update') {
    if (!(typeof body === 'string' ? body === JSON.stringify(asked) : isDeepStrictEqual(body, asked))) return false;
  } else if (body !== undefined && !isDeepStrictEqual(body, {})) return false;
  return isDeepStrictEqual(rest, wanted);
}
