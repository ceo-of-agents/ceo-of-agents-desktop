// The request that changes a task: only the parts that change of a whole new version of it, and its strict check. Pure.
import { isDeepStrictEqual } from 'node:util';
import { MAX_PLAN_NAME, planNameOf } from '../../shared/scheduled-plan';
import { isUpdateBody } from './act';
import { isCreateBody, type CreateBody, type PlanScope } from './plan';
import { isObj } from './store';

/** Never `enabled`. `job_config`: whole, or not at all. */
export interface EditBody {
  name?: string;
  cron_expression?: string;
  run_once_at?: string;
  /** As in a `create`, one of the two, when the connectors change; only with `job_config`. */
  clear_mcp_connections?: true;
  mcp_connections?: CreateBody['mcp_connections'];
  job_config?: CreateBody['job_config'];
}

const LIGHT = ['name', 'cron_expression', 'run_once_at'] as const;
const CONNECTORS = ['clear_mcp_connections', 'mcp_connections'] as const;
const KEYS: readonly string[] = [...LIGHT, ...CONNECTORS, 'job_config'];

/**
 * Only a body the app could have built: a clean name, at most one of the two times, and a `job_config` only as that of a
 * version that could be created with this scope. With a version, every part is the version's own. The connectors go only
 * with a `job_config`, one of the two keys, and the one the version has.
 */
export function isEditBody(body: unknown, version?: CreateBody, scope?: PlanScope): body is EditBody {
  if (!isObj(body)) return false;
  const keys = Object.keys(body);
  if (keys.length === 0 || keys.some((k) => !KEYS.includes(k) || body[k] === undefined)) return false;
  const { name, cron_expression: cron, run_once_at: once, job_config: job } = body;
  if (name !== undefined && (typeof name !== 'string' || !name || name.length > MAX_PLAN_NAME || planNameOf(name) !== name)) return false;
  if (cron !== undefined && once !== undefined) return false;
  if (cron !== undefined && !isUpdateBody({ cron_expression: cron })) return false;
  if (once !== undefined && !isUpdateBody({ run_once_at: once })) return false;
  const connected = CONNECTORS.filter((k) => body[k] !== undefined);
  if (connected.length > 1 || (connected.length > 0 && job === undefined)) return false;
  if (version === undefined) return job === undefined;
  if (!scope || !isCreateBody(version, scope)) return false;
  const whole = version as unknown as Record<string, unknown>;
  if (!connected.every((k) => isDeepStrictEqual(body[k], whole[k]))) return false;
  return LIGHT.every((k) => body[k] === undefined || body[k] === whole[k]) && (job === undefined || isDeepStrictEqual(job, version.job_config));
}
