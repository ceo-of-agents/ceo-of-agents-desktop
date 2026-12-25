// The trial of a task before it is created: one separate Claude Code process that follows the task's text with reading tools
// only, and says what it would have changed. It runs in a fresh temporary folder outside every hq, with no settings from any
// scope, nothing saved, CLAUDE.md files and auto memory off.
// What keeps it to reading:
// 0. A PreToolUse hook (`trial-hook.ts`), before any permission check: only the tools of the allow file, noted in a log.
// 1. The permission gate: the app's own permission server, whose policy allows a listed tool the hook noted, and nothing else.
// 2. The stream watch: a tool that is not allowed, or one the hook did not note, that gives an answer ends the trial.
// The allow file is written only once the connectors are loaded and their tools known, and the message is sent after it:
// before, the hook refuses everything.
// All that the run writes is untrusted data: none of it goes to a log or an error.
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { line, REMOTE_TRIGGER } from '../../shared/remote-trigger';
import { PERMISSION_TOOL } from '../../shared/remote-trigger-name';
import type { TrialFailure } from '../../shared/scheduled-trial';
import { backfillEnv } from '../chapters/run';
import { withAskRules } from '../claude/args';
import type { PermissionBroker } from '../claude/permissions';
import type { Spawner } from '../system/exec';
import { killTree } from '../system/kill-tree';
import { makeTempFolder, removeTempFolder } from '../system/temp-folders';
import { prepareOrgFolder } from './trial-folder';
import { trialAllows, type TrialAllow } from './trial-guard';
import type { TrialSubject } from './plan';
import { settleAfterExit } from './run';
import type { TrialOutcome } from './trial-state';
import { parseTrialAnswer, trialPrompt } from './trial-text';
import { serverPrefixes, trialTools } from './trial-tools';

export const TRIAL_DEFAULT_MODEL = 'sonnet';
export const TRIAL_TIMEOUT_MS = 5 * 60_000;
/** How long the chosen connectors have to load, and how often they are asked for. */
export const TRIAL_CONNECTORS_MS = 60_000;
export const TRIAL_STATUS_EVERY_MS = 2_000;
export const TRIAL_HOOK_FILE = 'scheduled-trial-hook.js';
/** The whole stream of a run. */
export const TRIAL_MAX_STREAM = 32 * 1024 * 1024;
const MAX_TURNS = 40;
const MAX_REFUSED = 20;
const KILL_AFTER_MS = 5_000;
/** Seconds: a hook that takes longer blocks the call. */
const HOOK_TIMEOUT_S = 30;
/** Reading the org's copy. */
const FILE_TOOLS = ['Read', 'Glob', 'Grep'];
const DENIED = ['Skill', 'Bash', 'Edit', 'Write', 'WebFetch', 'WebSearch', REMOTE_TRIGGER];
const SIGNED_OUT = /not (logged|signed) in|\/login\b|(please )?(log|sign) ?in (again|to)|authenticat|oauth token|invalid api key/i;

export interface TrialRunOptions {
  spawn: Spawner;
  claudePath: string;
  broker: PermissionBroker;
  serverScript: string;
  nodePath: string;
  /** The bundled hook; beside the permission server unless a test says otherwise. */
  hookScript?: string;
  /** Where the temporary folder goes: never inside one of `hqPaths`. */
  tmpRoot?: string;
  hqPaths: readonly string[];
  timeoutMs?: number;
  connectorsMs?: number;
  statusEveryMs?: number;
  /** Told when the temporary folder cannot be removed; console.error without it. */
  log?: (line: string) => void;
}

export interface TrialInput {
  subject: TrialSubject;
  model?: string;
  /** The org's folder, for a task that works on the org's files. */
  hq: string | null;
}

export interface TrialFiles {
  /** The allow file and the hook's log: beside the working folder, never inside it. */
  allow: string;
  log: string;
}

export function trialArgs(o: { model: string; mcpConfig: string; connectors: boolean; folder: boolean; hook: { nodePath: string; script: string } & TrialFiles }): string[] {
  const settings = JSON.stringify({
    disableAllHooks: false,
    env: { ELECTRON_RUN_AS_NODE: '1' },
    // The exec form: no shell.
    hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: o.hook.nodePath, args: [o.hook.script, o.hook.allow, o.hook.log], timeout: HOOK_TIMEOUT_S, onFailure: 'block' }] }] },
  });
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--setting-sources', '',
    // With `--strict-mcp-config` the account's claude.ai connectors do not load: it is left out only when some were chosen.
    // Whatever else then loads is refused by the hook and the gate.
    ...(o.connectors ? [] : ['--strict-mcp-config']),
    '--mcp-config', o.mcpConfig,
    '--tools', ['ToolSearch', ...(o.folder ? FILE_TOOLS : [])].join(','),
    '--disallowedTools', ...DENIED, ...(o.folder ? [] : FILE_TOOLS),
    '--permission-mode', 'default',
    '--permission-prompt-tool', PERMISSION_TOOL,
    '--settings', withAskRules(settings),
    '--max-turns', String(MAX_TURNS),
    '--model', o.model,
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

const isFile = (file: string): boolean => {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
};

/** The tools the hook noted, one line per call it let through. */
function noted(log: string): string[] {
  try {
    return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string);
  } catch {
    return [];
  }
}

const failed = (failure: TrialFailure): TrialOutcome => ({ status: 'failed', failure });

/** Never throws. The process is gone when this answers, and its folder with it, unless something holds it: then it is removed later. */
export async function runTrial(o: TrialRunOptions, input: TrialInput, abort: AbortSignal): Promise<TrialOutcome> {
  const { instructions, scope, role } = input.subject;
  const key = `trial:${randomUUID()}`;
  const started = Date.now();
  let tmp: string | null = null;
  try {
    if (abort.aborted) return failed('stopped');
    const base = real(o.tmpRoot ?? os.tmpdir());
    if (o.hqPaths.some((h) => inside(base, real(h)))) return failed('unsafeFolder');
    tmp = makeTempFolder(base, 'trial');
    const cwd = path.join(tmp, 'work');
    const files: TrialFiles = { allow: path.join(tmp, 'allow.json'), log: path.join(tmp, 'hook.log') };
    const folder = scope.repository !== null;
    if (!folder) fs.mkdirSync(cwd);
    else {
      if (input.hq === null || !(await prepareOrgFolder(input.hq, cwd))) return failed('orgUnread');
      // A committed MCP configuration would start its servers.
      fs.rmSync(path.join(cwd, '.mcp.json'), { recursive: true, force: true });
    }
    if (abort.aborted) return failed('stopped');
    // The files the task works by, in the copy: without them there is nothing to try.
    const ruleFiles = role ? [role.agent, role.charter].map((file) => path.join(cwd, file)) : [];
    if (role && !(folder && ruleFiles.every(isFile))) return failed('rulesUnread');

    let allow: TrialAllow | null = null;
    const mcpConfig = o.broker.register(key, {
      serverScript: o.serverScript,
      nodePath: o.nodePath,
      cwd,
      noRule: true,
      // No line in the log: the hook did not let this through, and neither does the gate.
      decide: (tool, toolInput) => (allow && tool !== REMOTE_TRIGGER && trialAllows(tool, toolInput, allow) && noted(files.log).includes(tool) ? 'allow' : 'deny'),
    });
    const args = trialArgs({
      model: input.model || TRIAL_DEFAULT_MODEL,
      mcpConfig,
      connectors: scope.connectors.length > 0,
      folder,
      hook: { nodePath: o.nodePath, script: o.hookScript ?? path.join(path.dirname(o.serverScript), TRIAL_HOOK_FILE), ...files },
    });
    const spawnOpts: SpawnOptions = { cwd, env: { ...backfillEnv(), ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' };

    return await new Promise<TrialOutcome>((resolve) => {
      let child: ChildProcess;
      let buf = '';
      let size = 0;
      let stderr = '';
      let outcome: TrialOutcome | null = null;
      let settled = false;
      let kill: NodeJS.Timeout | undefined;
      let poll: NodeJS.Timeout | undefined;
      let loading: NodeJS.Timeout | undefined;
      let unwait = (): void => undefined;
      /** The `mcp_status` requests sent: any of them may be answered, late. */
      const asked = new Set<string>();
      let prefixes = new Map<string, string>();
      /** The tool of each call seen, by the id of the call. */
      const calls = new Map<string, string>();
      /** The file of each `Read` call, by the id of the call. */
      const asksFor = new Map<string, string>();
      /** Those of `ruleFiles` a `Read` gave. */
      const rulesRead = new Set<string>();
      /** Answers that were not errors, per tool: each needs its own line in the hook's log. */
      const answered = new Map<string, number>();
      const refused = new Set<string>();
      let reading = 0;

      const signal = (s: NodeJS.Signals) => {
        if (child.pid && killTree(child.pid, s)) return;
        try {
          child.kill(s);
        } catch {
          // already gone
        }
      };
      const loaded = () => {
        clearInterval(poll);
        clearTimeout(loading);
      };
      /** The first end stands. */
      const end = (result: TrialOutcome) => {
        if (outcome) return;
        outcome = result;
        loaded();
        signal('SIGTERM');
        kill = setTimeout(() => signal('SIGKILL'), KILL_AFTER_MS);
      };
      const stopped = () => end(failed('stopped'));
      const done = () => {
        if (settled) return;
        settled = true;
        loaded();
        clearTimeout(timer);
        clearTimeout(kill);
        unwait();
        abort.removeEventListener('abort', stopped);
        // Whatever it started goes with it.
        if (child?.pid) killTree(child.pid, 'SIGKILL');
        resolve(outcome ?? failed(SIGNED_OUT.test(stderr) ? 'notSignedIn' : 'commandFailed'));
      };

      const send = (message: unknown) => child.stdin?.write(`${JSON.stringify(message)}\n`);

      /** The allow file, whole or not at all, and only then the message. */
      const start = (tools: TrialAllow['tools']) => {
        loaded();
        allow = { tools, folder: folder ? cwd : null };
        fs.writeFileSync(`${files.allow}.new`, JSON.stringify(allow), { mode: 0o600 });
        fs.renameSync(`${files.allow}.new`, files.allow);
        send({ type: 'user', message: { role: 'user', content: trialPrompt(instructions, undefined, role) } });
      };

      const askStatus = () => {
        const id = randomUUID();
        asked.add(id);
        send({ type: 'control_request', request_id: id, request: { subtype: 'mcp_status' } });
      };

      const onStatus = (response: Obj) => {
        if (allow || typeof response.request_id !== 'string' || !asked.has(response.request_id) || response.subtype !== 'success') return;
        const found = trialTools(response.response, scope.connectors);
        if (found.state === 'missing') return end(failed('connectorMissing'));
        if (found.state === 'waiting') return;
        // Nothing to try with: no message is sent, so no model is called.
        if (found.silent.length === scope.connectors.length) return end({ status: 'impossible', silent: found.silent });
        prefixes = serverPrefixes(response.response);
        start(found.tools);
      };

      /** A refused tool as the card names it. */
      const named = (tool: string): string => {
        if (!tool.startsWith('mcp__')) return line(tool, 200).text;
        const prefix = [...prefixes.keys()].find((p) => tool.startsWith(p)) ?? /^mcp__.*?__/.exec(tool)?.[0] ?? 'mcp__';
        const server = (prefixes.get(prefix) ?? prefix.slice('mcp__'.length, -'__'.length)).replace(/^claude\.ai /, '');
        return line(`${tool.slice(prefix.length)} (${server})`, 200).text;
      };

      const allowed = (tool: string): boolean => !!allow && (allow.tools.some((t) => t.name === tool) || (allow.folder !== null && FILE_TOOLS.includes(tool)));

      const onToolResult = (id: unknown, isError: boolean) => {
        const tool = typeof id === 'string' ? calls.get(id) : undefined;
        if (tool === 'ToolSearch') return;
        if (isError) {
          if (tool !== undefined && !allowed(tool) && refused.size < MAX_REFUSED) refused.add(named(tool));
          return;
        }
        if (tool === undefined || !allowed(tool)) return end(failed('unexpectedCall'));
        const count = (answered.get(tool) ?? 0) + 1;
        answered.set(tool, count);
        if (noted(files.log).filter((t) => t === tool).length < count) return end(failed('unexpectedCall'));
        const asked = asksFor.get(id as string);
        const rule = asked === undefined ? undefined : ruleFiles.find((file) => path.relative(file, path.resolve(cwd, asked)) === '');
        if (rule !== undefined) {
          rulesRead.add(rule);
          // With connectors, reading its own rules is not reading what it is asked to work on.
          if (scope.connectors.length > 0) return;
        }
        reading++;
      };

      const onResult = (msg: Obj) => {
        const said = typeof msg.result === 'string' ? msg.result : '';
        if (msg.is_error === true || (msg.subtype !== undefined && msg.subtype !== 'success')) return end(failed(SIGNED_OUT.test(said) ? 'notSignedIn' : 'commandFailed'));
        if (!allow) return end(failed('commandFailed'));
        if (rulesRead.size < ruleFiles.length) return end(failed('rulesUnread'));
        // A report with nothing behind it is no trial. Reading and finding nothing is one.
        if ((scope.connectors.length > 0 || folder) && reading === 0) return end(failed('noReading'));
        const answer = parseTrialAnswer(said);
        end(answer.ok ? { status: 'passed', report: { ...answer.report, refused: [...refused] } } : { status: 'failed', failure: 'unreadable', said: answer.said });
      };

      const onLine = (text: string) => {
        let msg: unknown;
        try {
          msg = JSON.parse(text);
        } catch {
          return;
        }
        if (!isObj(msg)) return;
        if (msg.type === 'control_response') {
          if (isObj(msg.response)) onStatus(msg.response);
          return;
        }
        if (msg.type === 'result') return onResult(msg);
        const content = isObj(msg.message) ? msg.message.content : null;
        if (!Array.isArray(content)) return;
        for (const b of content) {
          if (outcome || !isObj(b)) continue;
          // Those of a sub-agent as well.
          if (msg.type === 'assistant' && b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
            calls.set(b.id, b.name);
            if (b.name === 'Read' && isObj(b.input) && typeof b.input.file_path === 'string') asksFor.set(b.id, b.input.file_path);
          } else if (msg.type === 'user' && b.type === 'tool_result') onToolResult(b.tool_use_id, b.is_error === true);
        }
      };
      /** Nothing that goes wrong here may take the app with it. */
      const guarded = (work: () => void) => {
        try {
          work();
        } catch {
          end(failed('commandFailed'));
        }
      };

      const timer = setTimeout(() => end(failed('timeout')), Math.max(0, (o.timeoutMs ?? TRIAL_TIMEOUT_MS) - (Date.now() - started)));
      try {
        child = o.spawn(o.claudePath, args, spawnOpts);
      } catch {
        outcome = failed('commandFailed');
        done();
        return;
      }
      abort.addEventListener('abort', stopped);
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (c: string) => {
        if (outcome) return;
        size += c.length;
        if (size > TRIAL_MAX_STREAM) {
          buf = '';
          end(failed('tooLarge'));
          return;
        }
        buf += c;
        let i: number;
        while (!outcome && (i = buf.indexOf('\n')) >= 0) {
          const text = buf.slice(0, i);
          buf = buf.slice(i + 1);
          guarded(() => onLine(text));
        }
      });
      // Read for the signed-out case only; never kept past the run, never written anywhere.
      child.stderr?.on('data', (c: string) => {
        if (stderr.length < 64 * 1024) stderr += c;
      });
      child.on('error', () => {
        outcome ??= failed('commandFailed');
        done();
      });
      child.on('close', done);
      unwait = settleAfterExit(child, done);
      child.stdin?.on('error', () => undefined);
      // Left open: the process is stopped once the result is in.
      guarded(() => {
        if (scope.connectors.length === 0) return start([]);
        loading = setTimeout(() => end(failed('connectorMissing')), o.connectorsMs ?? TRIAL_CONNECTORS_MS);
        poll = setInterval(() => guarded(askStatus), o.statusEveryMs ?? TRIAL_STATUS_EVERY_MS);
        askStatus();
      });
    });
  } catch {
    return failed('commandFailed');
  } finally {
    o.broker.unregister(key);
    if (tmp) await removeTempFolder(tmp, { log: o.log });
  }
}
