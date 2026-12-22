// One short, separate Claude Code process that reads the models this account can use in one org. It sends only the stream-json
// control request `initialize` on stdin, which makes no model call, takes the matching response and is stopped at once.
// The working folder is the org's hq and the settings are those of its chats (`--setting-sources project,local`), because
// settings can restrict the models (`availableModels`). Nothing else of them may run:
// - `disableAllHooks: true` (a documented Claude Code setting) is a guard against the hq's and its plugins' hooks, which a
//   session start would otherwise run. Managed (administrator) hooks cannot be turned off this way.
// - `--strict-mcp-config` with an empty config: no MCP server starts. No tools. Nothing is saved.
// A user or assistant message, or a result, would mean a turn is running: the process is stopped and the read fails.
// The response can hold account data: only the models are read from it, and nothing of it is logged.
// The protocol is the one the Agent SDK speaks and is not documented for direct use: checked with Claude Code 2.1.354.
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { MODEL_VALUE_RE, type ModelListFailure, type ReportedModel } from '../../shared/model-list';
import { childEnv, type Spawner } from '../system/exec';
import { killTree } from '../system/kill-tree';

export const MODEL_LIST_TIMEOUT_MS = 20_000;
/** The whole output of a read; over it the read fails. */
export const MODEL_LIST_MAX_OUTPUT = 1024 * 1024;
const KILL_AFTER_MS = 5_000;

const MAX_MODELS = 100;
const MAX_VALUE = 200;
const MAX_NAME = 100;
const MAX_DESCRIPTION = 300;
const MAX_LEVELS = 20;

export function modelListArgs(): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--setting-sources', 'project,local',
    '--settings', '{"disableAllHooks":true}',
    '--mcp-config', '{"mcpServers":{}}',
    '--strict-mcp-config',
    '--tools', '',
    '--permission-mode', 'dontAsk',
  ];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One line with no control, zero-width or bidirectional characters, at most `max` characters; undefined when nothing is left. */
function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const line = v
    .slice(0, max * 4)
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .replace(/[\p{Cf}\p{Cs}]+/gu, '')
    .trim();
  const chars = [...line];
  return (chars.length > max ? chars.slice(0, max).join('').trim() : line) || undefined;
}

/** A model name the app can pass to `--model`, taken as it is or not at all. */
const modelValue = (v: unknown): string | undefined => (typeof v === 'string' && v.length <= MAX_VALUE && MODEL_VALUE_RE.test(v) ? v : undefined);
const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

/** The `models` of an initialize response. Unknown fields are ignored; an entry with no usable value or name is skipped. */
export function parseModels(models: unknown): ReportedModel[] {
  if (!Array.isArray(models)) return [];
  const out: ReportedModel[] = [];
  for (const m of models as unknown[]) {
    if (out.length >= MAX_MODELS) break;
    if (!isObj(m)) continue;
    const value = modelValue(m.value);
    const displayName = cleanText(m.displayName, MAX_NAME);
    if (!value || !displayName) continue;
    const levels = Array.isArray(m.supportedEffortLevels)
      ? (m.supportedEffortLevels as unknown[]).slice(0, MAX_LEVELS).filter((l): l is string => typeof l === 'string' && /^[a-z]{1,20}$/.test(l))
      : undefined;
    const fields = {
      description: cleanText(m.description, MAX_DESCRIPTION),
      resolvedModel: modelValue(m.resolvedModel),
      supportsEffort: flag(m.supportsEffort),
      supportedEffortLevels: levels?.length ? levels : undefined,
      overflow: flag(m.overflow),
    };
    out.push({ value, displayName, ...(Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as typeof fields) });
  }
  return out;
}

export type ModelListResult = { ok: true; models: ReportedModel[] } | { ok: false; reason: ModelListFailure };

export interface ModelListRunOptions {
  spawn: Spawner;
  claudePath: string;
  /** The org's hq: the working folder. */
  cwd: string;
  timeoutMs?: number;
}

/** Runs the process until the response is in, then stops it. Never throws. */
export function runModelList(o: ModelListRunOptions): Promise<ModelListResult> {
  return new Promise<ModelListResult>((resolve) => {
    const requestId = randomUUID();
    let child: ChildProcess;
    let buf = '';
    let size = 0;
    let result: ModelListResult | null = null;
    let failure: ModelListFailure | null = null;
    let stopping = false;
    let settled = false;
    let kill: NodeJS.Timeout | undefined;

    const signal = (s: NodeJS.Signals) => {
      if (child.pid && killTree(child.pid, s)) return;
      try {
        child.kill(s);
      } catch {
        // already gone
      }
    };
    const stop = () => {
      if (stopping) return;
      stopping = true;
      signal('SIGTERM');
      kill = setTimeout(() => signal('SIGKILL'), KILL_AFTER_MS);
    };
    const fail = (reason: ModelListFailure) => {
      failure ??= reason;
      stop();
    };
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(kill);
      // A turn spoils the read, whatever came before it.
      if (failure === 'unexpectedMessage') resolve({ ok: false, reason: failure });
      else if (result) resolve(result);
      else resolve({ ok: false, reason: failure ?? (code === 0 ? 'badOutput' : 'commandFailed') });
    };

    const onLine = (text: string) => {
      let msg: unknown;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (!isObj(msg)) return;
      if (msg.type === 'user' || msg.type === 'assistant' || msg.type === 'result') {
        fail('unexpectedMessage');
        return;
      }
      const response = msg.type === 'control_response' && isObj(msg.response) ? msg.response : null;
      if (!response || response.request_id !== requestId || result || failure) return;
      if (response.subtype !== 'success') {
        fail('refused');
        return;
      }
      const models = parseModels(isObj(response.response) ? response.response.models : null);
      result = models.length > 0 ? { ok: true, models } : { ok: false, reason: 'noModels' };
      stop();
    };

    const timer = setTimeout(() => {
      fail('timeout');
    }, o.timeoutMs ?? MODEL_LIST_TIMEOUT_MS);
    try {
      const spawnOpts: SpawnOptions = { cwd: o.cwd, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' };
      child = o.spawn(o.claudePath, modelListArgs(), spawnOpts);
    } catch {
      failure = 'commandFailed';
      done(null);
      return;
    }
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (c: string) => {
      if (failure === 'tooLarge') return;
      size += c.length;
      if (size > MODEL_LIST_MAX_OUTPUT) {
        buf = '';
        if (!result) fail('tooLarge');
        return;
      }
      buf += c;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const text = buf.slice(0, i);
        buf = buf.slice(i + 1);
        onLine(text);
      }
    });
    // Drained, never read: it may name the account.
    child.stderr?.resume();
    child.on('error', () => {
      failure ??= 'commandFailed';
      done(null);
    });
    child.on('close', (code) => done(code));
    child.stdin?.on('error', () => undefined);
    // Left open: the process is stopped once the response is in.
    child.stdin?.write(JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'initialize' } }) + '\n');
  });
}
