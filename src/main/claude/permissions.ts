import { EventEmitter } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ASK_USER_QUESTION, parseQuestions } from '../../shared/questions';
import { requestPath, type PermissionDetails } from '../../shared/permission-card';
import { t } from '../../shared/strings';
import { REMOTE_TRIGGER, remoteTriggerSummary } from '../../shared/remote-trigger';
import { PLAN_TOOL } from '../../shared/remote-trigger-name';
import { matchesPattern } from '../hq/pattern';
import type { PermissionDecision } from '../../shared/types';
import { updateHqLocalSettings } from './local-settings';
import { artifactSummary } from './artifact-actions';
import { EDIT_TOOLS, editPath, isDenied, parseBash, readHqPermissionRules, relPath, requestHasShortName, ruleFor, validateRule } from './rules';
import { reportError } from '../system/unexpected-errors';

export { ruleFor };

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {};
}
function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** One line for the permission card. */
export function summarize(toolName: string, input: unknown, cwd: string): string {
  const i = asObj(input);
  if (toolName === ASK_USER_QUESTION) {
    const qs = parseQuestions(input);
    if (qs) {
      const first = qs[0].question.replace(/\s+/g, ' ').trim();
      return (first.length > 200 ? `${first.slice(0, 199).trimEnd()}…` : first) + (qs.length > 1 ? t('permission.question.more', { count: qs.length - 1 }) : '');
    }
  }
  if (toolName === 'Bash' && str(i.command)) return `Run: ${str(i.command)}`;
  if (toolName === 'Skill' && (str(i.skill) ?? str(i.name))) return `Use skill ${str(i.skill) ?? str(i.name)}`;
  if (toolName === 'WebFetch' && str(i.url)) return `Fetch ${str(i.url)}`;
  if (toolName === 'Artifact') return artifactSummary(input);
  if (toolName === REMOTE_TRIGGER) return remoteTriggerSummary(input);
  if (EDIT_TOOLS.has(toolName)) {
    const p = editPath(i);
    if (p) return `${toolName} ${relPath(p, cwd)}`;
  }
  let json = '';
  try {
    json = JSON.stringify(input) ?? '';
  } catch {
    json = '';
  }
  if (json.length > 120) json = json.slice(0, 119) + '…';
  return json && json !== '{}' && json !== 'null' ? `${toolName} ${json}` : toolName;
}

/** What the permission card needs and only main can compute. */
export function permissionDetails(toolName: string, input: unknown, cwd: string): PermissionDetails | undefined {
  if (toolName === 'Bash') {
    const command = str(asObj(input).command);
    return command ? { parts: parseBash(command).parts } : undefined;
  }
  const file = requestPath(toolName, input);
  return file === undefined ? undefined : { path: relPath(file, cwd) };
}

/** Adds an allow rule to <hq>/.claude/settings.local.json, keeping every other key. */
export function addAlwaysAllowRule(hqPath: string, rule: string): void {
  updateHqLocalSettings(hqPath, (data) => {
    const perms = asObj(data.permissions);
    const allow = Array.isArray(perms.allow) ? (perms.allow as unknown[]) : [];
    if (allow.includes(rule)) return false;
    perms.allow = [...allow, rule];
    data.permissions = perms;
    return true;
  });
}

const isPipe = (p: string): boolean => p.startsWith('\\\\.\\pipe\\');

/**
 * A Unix socket in the temp folder; on Windows a named pipe (there are no socket files, so no unlink or chmod either).
 * The pipe uses the default security descriptor (Node exposes no DACL control); each request must carry the per-session random token.
 */
export function defaultSocketPath(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return `\\\\.\\pipe\\coa-perm-${process.pid}-${randomBytes(8).toString('hex')}`;
  return path.join(os.tmpdir(), `coa-perm-${process.pid}.sock`);
}

export interface RegisterOptions {
  serverScript: string;
  nodePath: string;
  cwd: string;
  /** No "Always allow" proposal for this thread's requests (rule ''): the setup wizard must leave no settings.local.json behind. */
  noRule?: boolean;
  /**
   * A fixed policy for a process no user watches: it answers every request of this registration at once. Such a request is
   * never shown, emits nothing and never uses a remembered approval; deny rules still win. A policy that throws denies.
   */
  decide?: (toolName: string, input: unknown) => 'allow' | 'deny';
  /**
   * Takes what `propose_scheduled_task` hands over, and gives the server the tool. It is not a permission request: nothing is
   * shown as one and nothing is remembered. The input is untrusted.
   */
  onPlan?: (input: unknown) => Promise<{ ok: boolean; message: string }>;
  /**
   * A chat of an org registered while creating a scheduled task is on, and whose it is: a `RemoteTrigger` call that could
   * create one is denied at once, as it would go round the summary card and the trial (see `TASK_ACTIONS`).
   */
  scheduledChat?: 'cos' | 'department';
}

export interface BrokerRequest {
  requestId: string;
  threadKey: string;
  toolName: string;
  input: unknown;
  summary: string;
  rule: string;
  details?: PermissionDetails;
}

interface Pending extends BrokerRequest {
  cwd: string;
  reply: (decision: Obj) => void;
}

const DENY_MESSAGE = 'The user denied this in the app.';
const QUESTION_DENY_MESSAGE = 'The user chose not to answer the questions.';
const POLICY_DENY_MESSAGE = 'The app did not ask for this call.';
const PLAN_REFUSED_MESSAGE = 'This chat cannot prepare a scheduled task.';
const PLAN_FAILED_MESSAGE = 'The app could not prepare the task. Nothing was created.';
/** The `RemoteTrigger` actions such a chat may still ask for. Anything else, `create` included, is denied. */
const TASK_ACTIONS: readonly unknown[] = ['list', 'get', 'update', 'run', 'list_runs', 'get_run_log'];
const NO_CREATE = 'This app does not allow RemoteTrigger to create a scheduled task. Nothing was created.';
const NO_CREATE_MESSAGE = {
  cos: `${NO_CREATE} Use ${PLAN_TOOL}: the user creates it from its card.`,
  department: `${NO_CREATE} Scheduled tasks are prepared in the chief of staff's chat: send the user there.`,
};
const CANCEL_MESSAGE = 'The app cancelled this request to apply new settings. Ask again if it is still needed.';

export interface BrokerOptions {
  /** Deny rules from the user's own Claude Code settings (the sessions do not load that file). */
  userDeny?: () => string[];
}

export class PermissionBroker extends EventEmitter {
  private server: net.Server | null = null;
  private socketPath = '';
  private threads = new Map<string, { token: string; cwd: string; noRule: boolean; decide?: RegisterOptions['decide']; onPlan?: RegisterOptions['onPlan']; scheduledChat?: RegisterOptions['scheduledChat'] }>();
  private tokens = new Map<string, string>(); // token -> threadKey
  /** Requests approved with "Always allow" in this run, by cwd. Only an exact repeat (same tool, deep-equal input) skips the prompt. */
  private approved = new Map<string, Array<{ toolName: string; input: unknown; rule: string }>>();
  private pendingById = new Map<string, Pending>();
  private sockets = new Set<net.Socket>();

  constructor(private readonly opts: BrokerOptions = {}) {
    super();
  }

  start(socketPath: string): Promise<void> {
    this.socketPath = socketPath;
    try {
      if (!isPipe(socketPath)) fs.unlinkSync(socketPath);
    } catch {
      // no stale file
    }
    return new Promise((resolve, reject) => {
      const server = net.createServer((sock) => this.onConnection(sock));
      server.once('error', reject);
      server.listen(socketPath, () => {
        server.off('error', reject);
        // A later error on the listening server must not end the app.
        server.on('error', (err) => reportError('permission-server', err));
        try {
          if (!isPipe(socketPath)) fs.chmodSync(socketPath, 0o600);
        } catch {
          // best effort
        }
        this.server = server;
        resolve();
      });
    });
  }

  register(threadKey: string, opts: RegisterOptions): string {
    const old = this.threads.get(threadKey);
    if (old) this.tokens.delete(old.token);
    const token = randomBytes(24).toString('hex');
    this.threads.set(threadKey, { token, cwd: opts.cwd, noRule: !!opts.noRule, decide: opts.decide, onPlan: opts.onPlan, scheduledChat: opts.scheduledChat });
    this.tokens.set(token, threadKey);
    return JSON.stringify({
      mcpServers: {
        coa: {
          command: opts.nodePath,
          args: [opts.serverScript],
          env: { ELECTRON_RUN_AS_NODE: '1', COA_PERM_SOCKET: this.socketPath, COA_PERM_TOKEN: token, ...(opts.onPlan ? { COA_PLAN_TOOL: '1' } : {}) },
        },
      },
    });
  }

  unregister(threadKey: string): void {
    const t = this.threads.get(threadKey);
    if (t) this.tokens.delete(t.token);
    this.threads.delete(threadKey);
    for (const p of [...this.pendingById.values()]) {
      if (p.threadKey !== threadKey) continue;
      this.pendingById.delete(p.requestId);
      p.reply({ behavior: 'deny', message: DENY_MESSAGE });
      this.emit('resolved', p.requestId);
    }
  }

  /** Denies and resolves the pending requests of a thread without unregistering it (for example before a restart). Returns how many. */
  denyPending(threadKey: string): number {
    let n = 0;
    for (const p of [...this.pendingById.values()]) {
      if (p.threadKey !== threadKey) continue;
      this.pendingById.delete(p.requestId);
      p.reply({ behavior: 'deny', message: CANCEL_MESSAGE });
      this.emit('resolved', p.requestId);
      n++;
    }
    return n;
  }

  /**
   * Forgets the requests remembered as always-allowed in this run for the hq at `cwd` that were approved under `rule`
   * (the rule was removed from settings.local.json, so an exact repeat must ask again). Returns how many.
   */
  forgetRule(cwd: string, rule: string): number {
    const list = this.approved.get(cwd);
    if (!list) return 0;
    const kept = list.filter((a) => a.rule !== rule);
    if (kept.length) this.approved.set(cwd, kept);
    else this.approved.delete(cwd);
    return list.length - kept.length;
  }

  pending(threadKey: string): BrokerRequest[] {
    return [...this.pendingById.values()]
      .filter((p) => p.threadKey === threadKey)
      .map(({ requestId, threadKey: k, toolName, input, summary, rule, details }) => ({ requestId, threadKey: k, toolName, input, summary, rule, details }));
  }

  /** Whether `respond` would save `rule` as the edited "Always allow" rule of this pending request. Changes nothing. */
  checkRule(requestId: string, rule: string): boolean {
    const p = this.pendingById.get(requestId);
    return !!p && !!p.rule && validateRule(rule, p.toolName, p.cwd);
  }

  /**
   * Allow once, Always allow or Deny a pending request. Returns false when nothing was sent: no such request, or Allow on an
   * AskUserQuestion request the app can show as a card (that would send no answers: use `answer`). Deny on a question sends a
   * question-specific message. On a question the app cannot parse (fallback permission card), every decision denies with a
   * message asking Claude to ask again in plain text.
   */
  respond(requestId: string, decision: PermissionDecision, editedRule?: string): boolean {
    const p = this.pendingById.get(requestId);
    if (!p) return false;
    const isQuestion = p.toolName === ASK_USER_QUESTION;
    // A question the app can show as a card is answered with `answer`: Allow would send no answers.
    const readable = isQuestion && parseQuestions(p.input) !== null;
    if (readable && decision !== 'deny') return false;
    this.pendingById.delete(requestId);
    if (isQuestion && !readable) {
      // The card could not be built (the normal permission card is the fallback): any button sends the same way out, so
      // Allow never does nothing. Claude is told to ask in plain text. Still never auto-answered, no timeout.
      p.reply({ behavior: 'deny', message: t('permission.question.unreadable') });
    } else if (decision === 'deny') {
      p.reply({ behavior: 'deny', message: isQuestion ? QUESTION_DENY_MESSAGE : DENY_MESSAGE });
    } else {
      // "Always allow" needs a safe proposal; without one (or with an unsafe edit) it is an Allow once.
      if (decision === 'always' && p.rule) {
        const rule = validateRule(editedRule, p.toolName, p.cwd) ? editedRule.trim() : p.rule;
        try {
          addAlwaysAllowRule(p.cwd, rule);
        } catch {
          // The exact repeat below still applies for this run. The person is told; the error may quote the file, so it is not passed on.
          this.emit('rule-not-saved', p.threadKey);
        }
        let list = this.approved.get(p.cwd);
        if (!list) this.approved.set(p.cwd, (list = []));
        list.push({ toolName: p.toolName, input: p.input, rule });
      }
      p.reply({ behavior: 'allow', updatedInput: p.input });
    }
    this.emit('resolved', requestId);
    return true;
  }

  /**
   * Answers a pending AskUserQuestion request: one non-empty string per question, keyed by the question text, no other keys.
   * Returns false, and replies nothing, for any other request or an answer that does not fit the questions.
   */
  answer(requestId: string, answers: Record<string, string>): boolean {
    const p = this.pendingById.get(requestId);
    if (!p || p.toolName !== ASK_USER_QUESTION) return false;
    const questions = parseQuestions(p.input);
    if (!questions || typeof answers !== 'object' || answers === null || Array.isArray(answers)) return false;
    const keys = Object.keys(answers);
    if (keys.length !== questions.length || !questions.every((q) => Object.prototype.hasOwnProperty.call(answers, q.question))) return false;
    const clean: Array<[string, string]> = [];
    for (const q of questions) {
      const v = answers[q.question];
      if (typeof v !== 'string' || !v.trim()) return false;
      clean.push([q.question, v]);
    }
    this.pendingById.delete(requestId);
    p.reply({ behavior: 'allow', updatedInput: { ...asObj(p.input), answers: Object.fromEntries(clean) } });
    this.emit('resolved', requestId);
    return true;
  }

  async stop(): Promise<void> {
    for (const p of [...this.pendingById.values()]) {
      p.reply({ behavior: 'deny', message: DENY_MESSAGE });
      this.emit('resolved', p.requestId);
    }
    this.pendingById.clear();
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((r) => server.close(() => r()));
    try {
      if (!isPipe(this.socketPath)) fs.unlinkSync(this.socketPath);
    } catch {
      // already gone
    }
  }

  private onConnection(sock: net.Socket): void {
    this.sockets.add(sock);
    sock.setEncoding('utf8');
    let buf = '';
    sock.on('data', (c: string) => {
      buf += c;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.trim()) this.onLine(sock, line);
      }
    });
    sock.on('close', () => this.sockets.delete(sock));
    sock.on('error', () => this.sockets.delete(sock));
  }

  private async onPlanLine(thread: { cwd: string; onPlan?: RegisterOptions['onPlan'] }, plan: unknown, denyRules: string[]): Promise<Obj> {
    if (!thread.onPlan) return { ok: false, message: PLAN_REFUSED_MESSAGE };
    // A pattern such as mcp__* covers it too.
    const denied = isDenied(denyRules, PLAN_TOOL, plan, thread.cwd) ?? denyRules.find((r) => matchesPattern(r.trim(), PLAN_TOOL));
    if (denied) return { ok: false, message: `Blocked by the deny rule ${denied}.` };
    try {
      return await thread.onPlan(plan);
    } catch {
      return { ok: false, message: PLAN_FAILED_MESSAGE };
    }
  }

  private onLine(sock: net.Socket, line: string): void {
    const reply = (d: Obj) => {
      if (!sock.destroyed) sock.write(JSON.stringify(d) + '\n');
    };
    let msg: Obj;
    try {
      msg = asObj(JSON.parse(line));
    } catch {
      reply({ behavior: 'deny', message: 'Malformed request.' });
      return;
    }
    const token = str(msg.token);
    const threadKey = token ? this.tokens.get(token) : undefined;
    const thread = threadKey ? this.threads.get(threadKey) : undefined;
    if (!token || !threadKey || !thread) {
      reply({ behavior: 'deny', message: 'Unknown session.' });
      return;
    }
    // Deny rules always win. Read on each request (the files are small) so a rule added in a terminal applies at once.
    const denyRules = () => [...readHqPermissionRules(thread.cwd).deny, ...(this.opts.userDeny?.() ?? [])];
    if (msg.plan !== undefined) {
      void this.onPlanLine(thread, msg.plan, denyRules()).then(reply);
      return;
    }
    const toolName = str(msg.tool_name) ?? 'unknown';
    const input = msg.input ?? {};
    const rule = thread.noRule ? '' : ruleFor(toolName, input, thread.cwd);
    const denied = isDenied(denyRules(), toolName, input, thread.cwd);
    if (denied) {
      reply({ behavior: 'deny', message: `Blocked by the deny rule ${denied}.` });
      return;
    }
    if (thread.decide) {
      let verdict: 'allow' | 'deny' = 'deny';
      try {
        verdict = thread.decide(toolName, input);
      } catch {
        // denied
      }
      reply(verdict === 'allow' ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: POLICY_DENY_MESSAGE });
      return;
    }
    // Before the card and the remembered approvals.
    if (thread.scheduledChat && toolName === REMOTE_TRIGGER && !TASK_ACTIONS.includes(asObj(input).action)) {
      reply({ behavior: 'deny', message: NO_CREATE_MESSAGE[thread.scheduledChat] });
      return;
    }
    // Claude Code only asks for what its own rules do not allow. The one thing allowed here without a prompt is an
    // exact repeat of a request the user already approved with "Always allow" in this run.
    // A question is never auto-allowed: allowing it without answers tells the model the user did not answer.
    if (toolName !== ASK_USER_QUESTION && !requestHasShortName(toolName, input, thread.cwd) && (this.approved.get(thread.cwd) ?? []).some((a) => a.toolName === toolName && isDeepStrictEqual(a.input, input))) {
      reply({ behavior: 'allow', updatedInput: input });
      return;
    }
    const requestId = randomUUID();
    const summary = summarize(toolName, input, thread.cwd);
    const details = permissionDetails(toolName, input, thread.cwd);
    this.pendingById.set(requestId, { requestId, threadKey, toolName, input, summary, rule, details, cwd: thread.cwd, reply });
    this.emit('request', { requestId, threadKey, toolName, input, summary, rule, details } satisfies BrokerRequest);
  }
}
