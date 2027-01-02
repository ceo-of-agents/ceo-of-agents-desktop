// The "Create a new org" wizard: one Claude Code session in the new org's folder that runs the plugin's `init-fleet` skill with an
// answers file. It reuses `Thread` (org id `setup`, thread id = run id) for the transcript, the queue and the activity lines.
// One run at a time. The main process is the only place that spawns the process; the renderer only calls the IPC methods.
import { dialog, type BrowserWindow } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildClaudeArgs } from '../claude/args';
import type { PermissionBroker } from '../claude/permissions';
import { toRulePath } from '../claude/rules';
import { ClaudeSession } from '../claude/session';
import { ALLOWED_TOOLS, appSessionEnv, DEV } from '../config';
import { prepareIdentity } from '../git/identity';
import { isHq } from '../hq/read';
import { Thread } from '../org/thread';
import type { RunningItem } from '../org/run-guard';
import { childEnv, type Runner, type Spawner } from '../system/exec';
import { EMPTY_FACTS, SETUP_ORG_ID, cleanAnswers, isExpressAnswers, notesPathOf, setupThreadId, toAnswersYaml, toExpressYaml, type ExpressAnswers, type NotesFolderPick, type SetupAnswers, type SetupData, type SetupDataError, type SetupFacts, type SetupFolderPick, type SetupPluginInstall, type SetupRetry, type SetupRetryOffer, type SetupStart, type SetupState } from '../../shared/setup';
import { t } from '../../shared/strings';
import { claudeUnsupportedText } from '../../shared/claude-update';
import { checkAgainVars } from '../../shared/button-labels';
import type { AppEvent, ClaudeStatus, OrgSummary, ThreadInfo } from '../../shared/types';
import { detectFacts } from './facts';
import { canReadNotesFolder, checkPoliciesPath, checkSetupFolder, expandHome, hasViewFile, keepViewFilesOut } from './folder';
import { setAsideLeftovers, snapshotFolder, type FolderSnapshot } from './leftovers';
import { bundledPlugin, findPluginDirOrBundled, pluginCandidates } from '../system/bundled-plugin';
import { bundledPythonProblem, bundledPythonReady } from '../system/bundled-python';
import { installPlugin, invalidatePluginList } from '../system/plugin';
import { isAlive } from '../system/temp-folders';
import { hasUserScopeCopy, type UserAddonRecord } from '../system/user-addon';
import { findPluginDir, readSetupData } from './plugin-data';

export interface SetupManagerDeps {
  /** The app's data folder: the thread log of a run lives in `<dataDir>/setup/` while it runs. */
  dataDir: string;
  broker: PermissionBroker;
  serverScript: string;
  nodePath: string;
  emit: (e: AppEvent) => void;
  /** The claude binary, or null when it is missing. */
  claudePath: () => string | null;
  /** The last Claude Code check: tells "not installed" from "installed, but not supported" (`claudePath` is null for both, and when not signed in). */
  claudeStatus?: () => ClaudeStatus | null;
  /** A reason when sessions may not start (no Claude Code, unsupported version, not signed in), else null. */
  canStart: () => string | null;
  /** Registers the hq in or below the folder as an org. */
  addFromFolder: (dir: string) => OrgSummary | null;
  /** The busy state of the run may have changed (for the quit guard). */
  onRunningChange?: () => void;
  runner?: Runner;
  spawner?: Spawner;
  /** Remembers that the app installed the user-scope add-on itself (see system/user-addon.ts). */
  userAddon?: UserAddonRecord;
}

/** Told to a run one of whose folders holds a `.DS_Store`: the wizard and its renderer would count it as content. */
export const VIEW_FILE_PROMPT =
  'The chosen folder, or the policies repo folder, holds a .DS_Store file, which macOS writes by itself when a folder is viewed. It is not content: in Step 0 and at the policies repo question treat that folder as empty and go on without asking about that file. Never delete it and never commit it. Because of that file only, run the renderer with --allow-nonempty. Handle any other file as usual.';

interface Run {
  runId: string;
  folder: string;
  /** What the folder (and a holding's policies folder) held before this run wrote anything. */
  snapshots: FolderSnapshot[];
  /** Appended to the session's system prompt; the same for every process of the run. */
  promptExtra: string | null;
  answersDir: string;
  answersFile: string;
  facts: SetupFacts;
  threadKey: string;
  thread: Thread;
  logFile: string;
  claudePath: string;
  pluginDir: string;
  /** The notes folder of "I already have a system": meant to be read only: it is added with `--add-dir` and `Edit` deny rules (file-editing tools) refuse changes there. Shell commands are not covered by those rules, so this is not a hard lock. Null: none. */
  notesDir: string | null;
  sessionId: string | null;
  exited: boolean;
  error: string | null;
  /** Claude Code's own text when the setup stopped on a full context. */
  errorDetail?: string;
  needsClaudeUpdate?: boolean;
  lastEmitted: string;
}

/**
 * Answers folder names: `coa-setup-<pid of the app that owns it>-` and the six random characters of `fs.mkdtempSync`. Versions
 * before the pid left it out (no owner group). The temp folder is shared, so a sweep must know whether a folder is in use.
 */
const ANSWERS_DIR = /^coa-setup-(?:(\d+)-)?[A-Za-z0-9]{6}$/;
/** A folder with no owner in its name may be in use by an older app that is running a setup: a day is far longer than a setup takes. */
export const OWNERLESS_ANSWERS_DIR_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes answers folders a crashed or killed app left in the temp folder: only folders of these exact name shapes, owned by this
 * user, last changed before `before` (this app run's start), holding nothing but `answers.yaml`, whose owning process is gone
 * (with no owner in the name: last changed `OWNERLESS_ANSWERS_DIR_AGE_MS` before `before`). Best effort, never throws.
 */
export function sweepAnswersDirs(tmp: string, before: number): number {
  let removed = 0;
  try {
    for (const name of fs.readdirSync(tmp)) {
      const match = ANSWERS_DIR.exec(name);
      if (!match) continue;
      const owner = match[1];
      try {
        if (owner !== undefined && isAlive(Number(owner))) continue;
        const limit = owner === undefined ? before - OWNERLESS_ANSWERS_DIR_AGE_MS : before;
        const dir = path.join(tmp, name);
        const st = fs.lstatSync(dir);
        if (!st.isDirectory() || (typeof process.getuid === 'function' && st.uid !== process.getuid()) || st.mtimeMs >= limit) continue;
        if (fs.readdirSync(dir).some((n) => n !== 'answers.yaml')) continue;
        fs.rmSync(dir, { recursive: true, force: true });
        removed++;
      } catch {
        // best effort
      }
    }
  } catch {
    // best effort
  }
  return removed;
}

/** `Read` rules (absolute path, `//` prefix) for a folder, by its real path and by the path as given (the macOS temp folder is a link). */
export function readRules(dir: string): string[] {
  const paths = new Set<string>([dir]);
  try {
    paths.add(fs.realpathSync(dir));
  } catch {
    // keep the given path only
  }
  return [...paths].map((p) => `Read(/${toRulePath(p)}/**)`);
}

/** `Edit` deny rules (they cover every file-editing tool) for a folder, by its real path and by the path as given. */
export function editDenyRules(dir: string): string[] {
  const paths = new Set<string>([dir]);
  try {
    paths.add(fs.realpathSync(dir));
  } catch {
    // keep the given path only
  }
  return [...paths].map((p) => `Edit(/${toRulePath(p)}/**)`);
}

export class SetupManager {
  private current: Run | null = null;
  /** The notes folders the person picked in the system dialog: only these are ever added to a setup session. */
  private readonly notesPicks = new Set<string>();
  private starting = false;
  /** The last run stopped before it finished, kept so that "Try again" can still move what it left. */
  private left: Run | null = null;
  /** The "Try again" under way: a stop for its run cancels it. */
  private retrying: { runId: string; cancelled: boolean } | null = null;
  /** What the last "Try again" started: a stop for the old run, sent before the new id was known, stops the new one. */
  private replaced: { from: string; to: string } | null = null;
  private orgInstall: { runId: string; done: Promise<SetupPluginInstall> } | null = null;

  constructor(private readonly d: SetupManagerDeps) {
    // A thread log of an earlier app run is of no use any more.
    try {
      fs.rmSync(path.join(d.dataDir, 'setup'), { recursive: true, force: true });
    } catch {
      // best effort
    }
    sweepAnswersDirs(os.tmpdir(), Date.now());
  }

  /** Claude Code's path as `data()` resolves it, or the error to return. */
  private resolveClaude(): { claude: string } | { error: string; code: 'claude' } {
    const status = this.d.claudeStatus?.() ?? null;
    if (status?.found && !status.supported) return { error: claudeUnsupportedText(status), code: 'claude' };
    const claude = this.d.claudePath() ?? (status?.found ? status.path : null);
    return claude ? { claude } : { error: t('claude.missing', checkAgainVars()), code: 'claude' };
  }

  /**
   * The plugin's catalog and gates, or an error with its cause. The newer of the installed and the bundled copy is read
   * first (the installed one wins a tie, the development folder always comes first); a copy that cannot be read does not
   * hide a good one: the next is tried before giving up, and the error is the first copy's.
   */
  async data(): Promise<SetupData | SetupDataError> {
    const c = this.resolveClaude();
    if (!('claude' in c)) return c;
    try {
      const candidates = pluginCandidates(await findPluginDir(c.claude, this.d.runner), bundledPlugin(), !!DEV.pluginDir);
      if (candidates.length === 0) return { error: t('setup.err.noPlugin'), code: 'missing' };
      let first: unknown = null;
      for (const cand of candidates) {
        try {
          return readSetupData(cand.dir);
        } catch (e) {
          first ??= e;
        }
      }
      throw first;
    } catch (e) {
      return { error: t('setup.err.dataRead', { reason: String((e as Error).message || e) }), code: 'unreadable' };
    }
  }

  private installing: Promise<SetupPluginInstall> | null = null;

  /**
   * Installs the add-on when the wizard found none. No org folder exists yet, so it goes in for this user (the usual
   * install), not into a project. Calls made together share one run. Never throws.
   */
  installPlugin(): Promise<SetupPluginInstall> {
    this.installing ??= this.runInstall().finally(() => {
      this.installing = null;
    });
    return this.installing;
  }

  private async runInstall(): Promise<SetupPluginInstall> {
    try {
      const c = this.resolveClaude();
      if (!('claude' in c)) return { ok: false, offline: false, error: t('claude.missing', checkAgainVars()), detail: null };
      // Record the install only when the list shows no user-scope copy before it: a copy the user already had is never ours to remove.
      const existed = await hasUserScopeCopy(c.claude, os.tmpdir(), this.d.runner).catch(() => null);
      const res = await installPlugin(c.claude, os.tmpdir(), this.d.runner, 'user');
      if (res.ok) {
        if (existed === false) this.d.userAddon?.set();
        invalidatePluginList();
        return { ok: true };
      }
      return { ok: false, offline: !!res.offline, error: res.error ?? '', detail: res.detail ?? res.error ?? null };
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      return { ok: false, offline: false, error: text, detail: text };
    }
  }

  /**
   * Installs the add-on into the new org's folder (project scope, as for any org) when the setup left it out. Keyed by the run:
   * the folder is the app's own record of it. The folder facts are read again afterwards. Never throws.
   */
  installOrgPlugin(runId: string): Promise<SetupPluginInstall> {
    const run = this.get(runId);
    if (!run) return Promise.resolve({ ok: false, offline: false, error: t('setup.err.noRun'), detail: null });
    if (this.orgInstall?.runId !== runId) {
      const done = this.runOrgInstall(run).finally(() => {
        if (this.orgInstall?.done === done) this.orgInstall = null;
      });
      this.orgInstall = { runId, done };
    }
    return this.orgInstall.done;
  }

  private async runOrgInstall(run: Run): Promise<SetupPluginInstall> {
    try {
      const res = await installPlugin(run.claudePath, run.folder, this.d.runner, 'project');
      invalidatePluginList(run.folder);
      await this.refresh(run);
      if (!res.ok) return { ok: false, offline: !!res.offline, error: res.error ?? '', detail: res.detail ?? res.error ?? null };
      return run.facts.pluginEnabled ? { ok: true } : { ok: false, offline: false, error: t('setup.err.pluginStillOff'), detail: null };
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      return { ok: false, offline: false, error: text, detail: text };
    }
  }

  /**
   * "Try again": stops the failed run, moves what it left to a folder next to each of its folders (never what was there when it
   * started, never a deletion) and starts again in the emptied ones. The folder comes from the run, never from the caller.
   */
  async retry(runId: string, answers: SetupAnswers | ExpressAnswers): Promise<SetupRetry> {
    const run = this.get(runId) ?? (this.left?.runId === runId ? this.left : null);
    if (!run) return { error: t('setup.err.noRun'), movedTo: [] };
    if (this.starting || (this.current && this.current !== run)) return { error: t('setup.err.running'), movedTo: [] };
    const blocked = this.d.canStart();
    if (blocked) return { error: blocked, movedTo: [] };
    this.starting = true;
    const attempt = { runId, cancelled: false };
    this.retrying = attempt;
    const movedTo: string[] = [];
    try {
      this.left = run;
      if (this.current === run) await this.end(run);
      if (attempt.cancelled) return { cancelled: true, movedTo };
      for (const snapshot of run.snapshots) {
        const r = setAsideLeftovers(snapshot);
        if (!r.ok) return { error: r.partly ? t('setup.err.moveAsidePartly', { path: r.partly }) : t('setup.err.moveAside'), aboutFolder: true, movedTo };
        if (r.movedTo) movedTo.push(r.movedTo);
      }
      const started = await this.startRun(answers, run.folder, () => attempt.cancelled);
      if (!started) return { cancelled: true, movedTo };
      if ('error' in started) return { ...started, movedTo };
      this.left = null;
      this.replaced = { from: runId, to: started.runId };
      return { runId: started.runId, movedTo };
    } finally {
      this.retrying = null;
      this.starting = false;
    }
  }

  /** "Try again" for this folder, when the run left behind used it. */
  private retryOffer(folder: string): SetupRetryOffer | undefined {
    const run = this.left;
    if (!run || path.resolve(run.folder) !== path.resolve(folder)) return undefined;
    const check = checkSetupFolder(folder);
    if (check.ok || check.missing || check.symlink) return undefined;
    return { runId: run.runId, usable: fs.existsSync(path.join(folder, 'org.yaml')) };
  }

  /** The folder picker for the new org. Null when cancelled. */
  async pickFolder(win: BrowserWindow | null): Promise<SetupFolderPick | null> {
    const opts = { title: t('setup.pick.title'), buttonLabel: t('setup.pick.button'), properties: ['openDirectory' as const, 'createDirectory' as const] };
    const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const picked = r.filePaths[0];
    if (r.canceled || !picked) return null;
    const c = checkSetupFolder(picked);
    const retry = this.retryOffer(picked);
    return { path: picked, ok: c.ok, entries: c.entries, ...(c.symlink ? { symlink: true } : {}), ...(retry ? { retry } : {}) };
  }

  /** The folder picker for the notes folder ("I already have a system"). Null when cancelled; `ok` false when the folder cannot be read. */
  async pickNotesFolder(win: BrowserWindow | null): Promise<NotesFolderPick | null> {
    const opts = { title: t('setup.notes.title'), buttonLabel: t('setup.notes.button'), properties: ['openDirectory' as const] };
    const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const picked = r.filePaths[0];
    if (r.canceled || !picked) return null;
    const ok = canReadNotesFolder(picked);
    if (ok) this.notesPicks.add(picked);
    return { path: picked, ok };
  }

  async start(answers: SetupAnswers | ExpressAnswers, folder: string): Promise<SetupStart> {
    if (this.current || this.starting) return { error: t('setup.err.running') };
    this.starting = true;
    try {
      // Never null: only a "Try again" can be cancelled.
      const started = (await this.startRun(answers, folder))!;
      if (!('error' in started)) return started;
      const retry = this.retryOffer(folder);
      return { error: started.error, ...(retry ? { retry } : {}) };
    } finally {
      this.starting = false;
    }
  }

  /** Null: `cancelled` turned true before the run was made. */
  private async startRun(answers: SetupAnswers | ExpressAnswers, folder: string, cancelled: () => boolean = () => false): Promise<{ runId: string } | { error: string; aboutFolder?: boolean } | null> {
    const blocked = this.d.canStart();
    if (blocked) return { error: blocked };
    // The run's scripts need the Python decided (Windows only).
    await bundledPythonReady();
    // The Get ready screen may have been passed before the checks had an answer.
    if (bundledPythonProblem()) return { error: t('req.python.damaged') };
    const claudePath = this.d.claudePath();
    if (!claudePath) return { error: t('claude.missing.noCheck') };
    const check = checkSetupFolder(folder);
    if (check.missing) return { error: t('setup.err.folderMissing'), aboutFolder: true };
    if (check.symlink) return { error: t('setup.err.folderSymlink'), aboutFolder: true };
    if (!check.ok) return { error: t('setup.err.folderNotEmpty', { entries: check.entries.join(', ') }), aboutFolder: true };
    // A holding's policies repo is written by the wizard too: it must be a place of its own, not the picked folder or inside it, and empty.
    const policies = isExpressAnswers(answers) ? undefined : answers.policies_repo?.path?.trim();
    if (policies) {
      const problem = checkPoliciesPath(folder, policies);
      if (problem === 'inside') return { error: t('setup.err.policiesInside') };
      if (problem === 'notEmpty') return { error: t('setup.err.policiesNotEmpty') };
    }

    // The wizard loads the installed plugin when there is one, else the copy bundled with the app (`--plugin-dir`; no hq exists yet, so no project copy can conflict). The install into the new org still waits for the CEO's yes.
    const plugin = await findPluginDirOrBundled(claudePath, this.d.runner);
    if (!plugin) return { error: t('setup.err.noPlugin') };

    // Only a folder picked in the dialog and still readable is added to the session; the chat handles anything else on its own.
    const notes = notesPathOf(answers);
    const notesDir = notes !== null && this.notesPicks.has(notes) && canReadNotesFolder(notes) ? notes : null;

    const runId = randomBytes(8).toString('hex');
    let answersDir: string;
    let answersFile: string;
    try {
      answersDir = fs.mkdtempSync(path.join(os.tmpdir(), `coa-setup-${process.pid}-`));
      answersFile = path.join(answersDir, 'answers.yaml');
      fs.writeFileSync(answersFile, isExpressAnswers(answers) ? toExpressYaml(answers) : toAnswersYaml(cleanAnswers(answers)), { mode: 0o600 });
    } catch (e) {
      return { error: t('setup.err.answers', { reason: String((e as Error).message || e) }) };
    }

    // Recorded before anything is written: "Try again" moves only what came after this.
    const snapshots: FolderSnapshot[] = [];
    try {
      for (const dir of [folder, policies ? expandHome(policies) : '']) if (path.isAbsolute(dir)) snapshots.push(snapshotFolder(dir));
    } catch {
      return { error: t('setup.err.folderMissing'), aboutFolder: true };
    }
    const viewFile = hasViewFile(folder);
    const policiesDir = policies ? expandHome(policies) : '';
    const policiesViewFile = path.isAbsolute(policiesDir) && hasViewFile(policiesDir);

    // The wizard commits: a computer with no git identity gets one first. Nothing can refuse the start from here on.
    await prepareIdentity(folder, this.d.runner);
    if (viewFile) await keepViewFilesOut(folder, this.d.runner);
    if (path.isAbsolute(policiesDir)) {
      try {
        fs.mkdirSync(policiesDir, { recursive: true });
        await prepareIdentity(policiesDir, this.d.runner);
        if (policiesViewFile) await keepViewFilesOut(policiesDir, this.d.runner);
      } catch {
        // the wizard reports a folder it cannot write
      }
    }

    if (cancelled()) {
      fs.rmSync(answersDir, { recursive: true, force: true });
      return null;
    }

    const key = `${SETUP_ORG_ID}|${setupThreadId(runId)}`;
    const logFile = path.join(this.d.dataDir, 'setup', `${runId}.jsonl`);
    const run: Run = {
      runId,
      folder,
      snapshots,
      promptExtra: viewFile || policiesViewFile ? VIEW_FILE_PROMPT : null,
      answersDir,
      answersFile,
      facts: { ...EMPTY_FACTS },
      threadKey: key,
      thread: null as unknown as Thread,
      logFile,
      claudePath,
      pluginDir: plugin.dir,
      notesDir,
      sessionId: null,
      exited: false,
      error: null,
      lastEmitted: '',
    };
    run.thread = new Thread({
      orgId: SETUP_ORG_ID,
      threadId: setupThreadId(runId),
      title: t('setup.thread.title'),
      speaker: t('setup.speaker'),
      cwd: folder,
      logFile,
      makeSession: (resumeId) => this.makeSession(run, resumeId),
      sessions: {
        get: () => (run.sessionId ? { sessionId: run.sessionId, day: '' } : null),
        set: (id) => {
          run.sessionId = id;
        },
        clear: () => {
          run.sessionId = null;
        },
      },
      canStart: this.d.canStart,
      noErrorBar: true,
      emit: (e) => this.d.emit(e),
      onSessionExit: () => {
        if (this.current !== run) return;
        run.exited = true;
        void this.refresh(run);
      },
      onBusyChange: () => {
        if (this.current !== run) return;
        this.emitState(run);
        this.d.onRunningChange?.();
      },
    });
    run.thread.onTurnStart(() => {
      run.exited = false;
      run.error = null;
    });
    run.thread.onTurnEnd((r) => {
      if (this.current !== run) return;
      const lastLine = (txt: string) => txt.trim().split('\n').filter(Boolean).pop() ?? '';
      run.errorDetail = r.contextFull;
      run.needsClaudeUpdate = r.isError && !!r.needsUpdate;
      run.error = !r.isError ? null : r.contextFull ? t('setup.contextFull') : r.stopped ? t(r.stopped === 'maxTurns' ? 'thread.maxTurns' : 'thread.unfinished') : r.needsUpdate ? (r.needsUpdate.required ? t('setup.needsUpdate.version', { required: r.needsUpdate.required }) : t('setup.needsUpdate')) : lastLine(r.resultText) || t('thread.processExited');
      void this.refresh(run);
    });
    this.current = run;
    // The first message is the skill call, typed as the user message: nothing of it is shown in the thread.
    run.thread.enqueue(`/ceo-of-agents:init-fleet ${answersFile}`, 'user', null);
    return { runId };
  }

  private makeSession(run: Run, resumeId: string | null): ClaudeSession {
    const mcpConfigJson = this.d.broker.register(run.threadKey, { serverScript: this.d.serverScript, nodePath: this.d.nodePath, cwd: run.folder, noRule: true });
    const args = buildClaudeArgs({
      permissionMode: 'acceptEdits',
      effort: 'medium',
      // The answers file is readable, and nothing more: a Read rule for its folder instead of `--add-dir` (which would allow writes there too).
      allowedTools: [...ALLOWED_TOOLS, ...readRules(run.answersDir)],
      // The notes folder is added so it is read without a question per file, and the file-editing tools are refused there (`Edit` deny rules; shell commands are not blocked, so the folder is not locked).
      ...(run.notesDir ? { addDirs: [run.notesDir], disallowedTools: editDenyRules(run.notesDir) } : {}),
      mcpConfigJson,
      appPromptExtra: run.promptExtra,
      resumeSessionId: resumeId,
      model: DEV.model,
      pluginDir: run.pluginDir,
    });
    run.exited = false;
    return new ClaudeSession({ claudePath: run.claudePath, cwd: run.folder, args, env: childEnv(appSessionEnv()), spawner: this.d.spawner, waitsForUser: () => this.d.broker.pending(run.threadKey).length > 0 });
  }

  /** Detects the facts again (folder only) and emits the state. Never throws. */
  private async refresh(run: Run): Promise<void> {
    run.facts = await detectFacts(run.folder, this.d.runner);
    if (this.current === run) this.emitState(run);
  }

  private emitState(run: Run): void {
    const state = this.stateOf(run);
    const json = JSON.stringify(state);
    if (json === run.lastEmitted) return;
    run.lastEmitted = json;
    this.d.emit({ type: 'setup-state', ...state });
  }

  private stateOf(run: Run): SetupState {
    return { runId: run.runId, busy: run.thread.busy, exited: run.exited, hqReady: isHq(run.folder), facts: run.facts, answersFile: run.answersFile, error: run.error, ...(run.error && run.needsClaudeUpdate ? { needsClaudeUpdate: true as const } : {}), ...(run.error && run.errorDetail ? { errorDetail: run.errorDetail } : {}) };
  }

  private get(runId: string): Run | null {
    return this.current && this.current.runId === runId ? this.current : null;
  }

  /** A message to the wizard (queued while it replies). */
  send(runId: string, text: string): void {
    const run = this.get(runId);
    if (!run || typeof text !== 'string' || !text.trim()) return;
    run.thread.enqueue(text, 'user', { kind: 'user', author: t('you'), text });
  }

  async status(runId: string): Promise<SetupState | null> {
    const run = this.get(runId);
    if (!run) return null;
    run.facts = await detectFacts(run.folder, this.d.runner);
    return this.stateOf(run);
  }

  thread(runId: string): ThreadInfo | null {
    return this.get(runId)?.thread.info() ?? null;
  }

  /** The person left the run: a "Try again" of it is cancelled, and what it already started is stopped. The folder stays as it is. */
  async stop(runId: string): Promise<void> {
    if (this.retrying?.runId === runId) this.retrying.cancelled = true;
    const run = this.get(this.replaced?.from === runId ? this.replaced.to : runId);
    if (!run) return;
    this.left = run;
    await this.end(run);
  }

  /** Stops the process, forgets the answers file and the transcript. */
  private async end(run: Run): Promise<void> {
    this.current = null;
    await run.thread.dispose(1000);
    this.d.broker.unregister(run.threadKey);
    for (const p of [run.answersDir, run.logFile]) {
      try {
        fs.rmSync(p, { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
    this.d.emit({ type: 'setup-state', ...this.stateOf(run), busy: false, exited: true });
    this.d.onRunningChange?.();
  }

  /** Ends the run and adds the new hq to the app's orgs. */
  async finish(runId: string): Promise<OrgSummary | null> {
    const run = this.get(runId);
    if (!run) return null;
    const folder = run.folder;
    await this.end(run);
    // The org of this folder is in use now: nothing of it is to be moved any more.
    if (this.left && path.resolve(this.left.folder) === path.resolve(folder)) this.left = null;
    return this.d.addFromFolder(folder);
  }

  /** The quit guard's view: one item while the wizard is replying (a turn Claude Code started on its own included). */
  runningItems(): RunningItem[] {
    const run = this.current;
    if (!run || !(run.thread.busy || run.thread.turnActive)) return [];
    return [{ orgId: SETUP_ORG_ID, orgName: t('setup.guard.org'), who: t('setup.speaker'), what: t('guard.what.replying'), startedAt: run.thread.turnStartedAt ?? new Date().toISOString(), kind: 'cos-turn' }];
  }

  /** Stops the run without asking (a confirmed Quit, macOS shutdown). */
  async shutdown(): Promise<void> {
    if (this.current) await this.end(this.current);
  }
}
