// The locked process that words the results of scheduled runs: one `claude -p` with no tool, no connector, no hook and no
// settings of any scope, in a fresh temporary folder outside every hq, the prompt on stdin. It writes nothing: its answer is
// data the app checks and writes itself (`recorder.ts`). What it reads and answers is untrusted: none of it goes to a log or an
// error. The stream is watched on every run: its first message must say that there is no tool and no MCP server, and any call
// of a tool, or a tool's result, ends it.
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backfillEnv, BACKFILL_DENIED_TOOLS } from '../chapters/run';
import type { Spawner } from '../system/exec';
import { killTree } from '../system/kill-tree';
import { settleAfterExit } from './run';

export const RECORDER_DEFAULT_MODEL = 'sonnet';
export const RECORDER_TIMEOUT_MS = 180_000;
export const RECORDER_MAX_STREAM = 4 * 1024 * 1024;
const KILL_AFTER_MS = 5_000;
export const RECORDER_DENIED_TOOLS = [...BACKFILL_DENIED_TOOLS, 'NotebookEdit', 'Agent', 'Task', 'RemoteTrigger', 'mcp__*'];
const SIGNED_OUT = /not (logged|signed) in|\/login\b|(please )?(log|sign) ?in (again|to)|authenticat|oauth token|invalid api key/i;

export type RecorderFailure = 'timeout' | 'commandFailed' | 'notSignedIn' | 'badOutput' | 'tooLarge' | 'unsafeFolder' | 'notLocked' | 'unexpectedCall' | 'aborted';
export type RecorderResult = { ok: true; text: string } | { ok: false; reason: RecorderFailure };

export interface RecorderRunOptions {
  spawn: Spawner;
  claudePath: string;
  model?: string;
  /** Where the temporary folder goes: never inside one of `hqPaths`. */
  tmpRoot?: string;
  hqPaths: readonly string[];
  timeoutMs?: number;
  /** Aborted: the process is killed and the answer is `aborted`. */
  signal?: AbortSignal;
}

export function recorderArgs(model: string): string[] {
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--mcp-config', '{"mcpServers":{}}',
    '--tools', '',
    '--disallowedTools', ...RECORDER_DENIED_TOOLS,
    '--permission-mode', 'dontAsk',
    '--settings', '{"disableAllHooks":true}',
    '--model', model,
  ];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent + path.sep);
const real = (p: string): string => {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    const parent = path.dirname(abs);
    return parent === abs ? abs : path.join(real(parent), path.basename(abs));
  }
};
const empty = (v: unknown): boolean => Array.isArray(v) && v.length === 0;
/** `tool_use`, `tool_result` and their server and MCP forms. */
const isCall = (b: unknown): boolean => isObj(b) && typeof b.type === 'string' && /tool_(use|result)$/.test(b.type);

/** Never throws. The process is gone, and its folder with it, when this answers. */
export async function runRecorder(o: RecorderRunOptions, prompt: string): Promise<RecorderResult> {
  const no = (reason: RecorderFailure): RecorderResult => ({ ok: false, reason });
  let tmp: string | null = null;
  try {
    if (o.signal?.aborted) return no('aborted');
    const base = real(o.tmpRoot ?? os.tmpdir());
    if (o.hqPaths.some((h) => inside(base, real(h)))) return no('unsafeFolder');
    const cwd = (tmp = fs.mkdtempSync(path.join(base, 'coa-recorder-')));
    const spawnOpts: SpawnOptions = { cwd, env: backfillEnv(), stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' };
    return await new Promise<RecorderResult>((resolve) => {
      let child: ChildProcess;
      let buf = '';
      let size = 0;
      let stderr = '';
      let locked = false;
      let text: string | null = null;
      let signedOut = false;
      let failure: RecorderFailure | null = null;
      let settled = false;
      let kill: NodeJS.Timeout | undefined;
      let unwait = (): void => undefined;

      const signal = (s: NodeJS.Signals) => {
        if (child.pid && killTree(child.pid, s)) return;
        try {
          child.kill(s);
        } catch {
          // already gone
        }
      };
      /** The first failure stands. */
      const fail = (reason: RecorderFailure) => {
        if (failure || settled) return;
        failure = reason;
        buf = '';
        signal('SIGTERM');
        kill = setTimeout(() => signal('SIGKILL'), KILL_AFTER_MS);
      };
      const aborted = () => fail('aborted');
      const done = (code: number | null) => {
        if (settled) return;
        // What is left with no newline is a line too.
        if (!failure && buf) onLine(buf);
        settled = true;
        clearTimeout(timer);
        clearTimeout(kill);
        unwait();
        o.signal?.removeEventListener('abort', aborted);
        // Whatever it started goes with it.
        if (child?.pid) killTree(child.pid, 'SIGKILL');
        if (failure) resolve(no(failure));
        else if (signedOut || (text === null && SIGNED_OUT.test(stderr))) resolve(no('notSignedIn'));
        else if (code !== 0) resolve(no('commandFailed'));
        else resolve(text === null ? no('badOutput') : { ok: true, text });
      };

      const onLine = (line: string) => {
        let msg: unknown;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (!isObj(msg)) return;
        if (msg.type === 'system' && msg.subtype === 'init') {
          if (!empty(msg.tools) || !empty(msg.mcp_servers)) return fail('notLocked');
          locked = true;
          return;
        }
        const event = msg.type === 'stream_event' && isObj(msg.event) ? msg.event : null;
        const content = isObj(msg.message) ? msg.message.content : null;
        if (isCall(event?.content_block) || (Array.isArray(content) && content.some(isCall))) return fail('unexpectedCall');
        if (msg.type !== 'assistant' && msg.type !== 'user' && msg.type !== 'result') return;
        if (msg.type === 'result') signedOut = msg.is_error === true && typeof msg.result === 'string' && SIGNED_OUT.test(msg.result);
        // An end that says why it failed may come with no init; it gives no text.
        if (!locked) return signedOut ? undefined : fail('notLocked');
        if (msg.type !== 'result') return;
        if (msg.subtype === 'success' && msg.is_error !== true && typeof msg.result === 'string') text = msg.result;
        else if (!signedOut) fail('commandFailed');
      };

      const timer = setTimeout(() => fail('timeout'), o.timeoutMs ?? RECORDER_TIMEOUT_MS);
      try {
        child = o.spawn(o.claudePath, recorderArgs(o.model || RECORDER_DEFAULT_MODEL), spawnOpts);
      } catch {
        failure = 'commandFailed';
        done(null);
        return;
      }
      o.signal?.addEventListener('abort', aborted);
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (c: string) => {
        if (failure) return;
        size += c.length;
        if (size > RECORDER_MAX_STREAM) return fail('tooLarge');
        buf += c;
        let i: number;
        while (!failure && (i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          onLine(line);
        }
      });
      // Read for the signed-out case only; never kept past the call, never written anywhere.
      child.stderr?.on('data', (c: string) => {
        if (stderr.length < 64 * 1024) stderr += c;
      });
      child.on('error', () => {
        failure ??= 'commandFailed';
        done(null);
      });
      child.on('close', (code) => done(code));
      unwait = settleAfterExit(child, done);
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(prompt);
      if (o.signal?.aborted) aborted();
    });
  } catch {
    return no('commandFailed');
  } finally {
    if (tmp) {
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        // nothing to clean
      }
    }
  }
}
