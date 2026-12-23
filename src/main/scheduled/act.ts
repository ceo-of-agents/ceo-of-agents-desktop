// The one change the app asks Claude for: `update` of one task with one of four bodies, built here and nowhere else. The
// app decides the call, not the model: `run.ts` allows exactly this input, once.
import { parseCron } from '../../shared/scheduled-when';

export type UpdateBody = { enabled: boolean } | { cron_expression: string } | { run_once_at: string };

/** A single run as the app writes it: UTC, whole seconds. */
export const runAtText = (at: Date): string => at.toISOString().replace(/\.\d{3}Z$/, 'Z');

const CRON = /^[0-9,*/-]+( [0-9,*/-]+){4}$/;

/** Exactly one field, with a value the app could have built: nothing else ever goes into a prompt. */
export function isUpdateBody(body: unknown): body is UpdateBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length !== 1) return false;
  const b = body as Record<string, unknown>;
  if (typeof b.enabled === 'boolean') return true;
  if (typeof b.cron_expression === 'string') return CRON.test(b.cron_expression) && parseCron(b.cron_expression) !== null;
  const once = b.run_once_at;
  return typeof once === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(once) && !Number.isNaN(Date.parse(once)) && runAtText(new Date(once)) === once;
}
