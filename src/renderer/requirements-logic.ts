// The requirements screen: every thing the app needs, all at once, each with what it is for, its status and what to do.
// Pure: it turns a prerequisite check into rows of i18n keys; the screen (Prereqs.tsx) draws them.
import { checkAgainVars } from '../shared/button-labels';
import { claudeFit, rangeMinimum, updateCommandFor, type ClaudeInstallMethod } from '../shared/claude-update';
import type { SetupDataErrorCode } from '../shared/setup';
import { t } from '../shared/strings';
import type { PluginActionState, PrereqFixId, PrereqStatus, SignInState } from '../shared/types';
import type { PrereqId } from './logic';
import { prereqMark, type PrereqMark } from './panel-logic';

export type RequirementId = PrereqId | 'github';

/**
 * Where the plugin stands when no org is open (the create wizard): judged by whether its catalog could be read. `ok: false`
 * carries the raw reason (for the details) and the cause; `'check'` means the check itself failed. No code reads as unreadable.
 */
export interface PluginReady {
  ok: boolean;
  error: string | null;
  code?: PluginFailCode;
  /** The app is installing the add-on by itself: a neutral "Getting the add-on ready…", no error, no retry. */
  installing?: boolean;
}

/** Why the add-on row failed: a read cause, a failed check, or the result of the automatic install. */
export type PluginFailCode = SetupDataErrorCode | 'check' | 'offline' | 'installFailed';

export interface RequirementInput {
  prereq: PrereqStatus;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  /** A recheck is running: rows that are not done say "Checking…". */
  rechecking: boolean;
  windows: boolean;
  /** Neither macOS nor Windows: the app installs no Git there. */
  linux?: boolean;
  /** Set when no org is open. `null`: still being read. Absent: the plugin status of an open org is used. */
  pluginReady?: PluginReady | null;
  /** The label key of the screen's install button, when it is not "Install". */
  installKey?: string;
}

/** The sign-in button's label key: after a failure it reads as a retry. */
export const signInKey = (signIn: SignInState): string => (signIn.error ? 'prereq.signIn.again' : 'prereq.signIn');

/** The label of the "Try again" a failed add-on row of the wizard offers. */
export const pluginRetryVars = () => ({ retry: t('prereq.plugin.tryAgain') });

export interface Requirement {
  id: RequirementId;
  /** GitHub only: nothing is blocked by it. */
  optional: boolean;
  mark: PrereqMark | 'optional';
  /** The one line on what it is for. */
  purposeKey: string;
  /** What is wrong or fine, with its values. */
  textKey: string;
  textVars: Record<string, string | number>;
  /** Lines under the text that say what the row's button does (filled with `textVars`). */
  hintKeys?: string[];
  /** What the app can install to fix the row, and the label key of that button. */
  fix?: PrereqFixId;
  fixKey?: string;
  /** Claude Code only, installed but too old or unreadable: the command that updates it, shown only behind "Show details". */
  command?: string;
  /** "Update for me": a version that is too old on an install the app can update (it refuses one it cannot read). */
  canRun?: boolean;
  /** Replaces the status words of the mark (for example "Waits for Claude Code"). */
  statusKey?: string;
  /** The row is waiting only because Claude Code is not ready: it is not a fix of its own and does not count as a thing left. */
  waitsOnClaude?: boolean;
  /** The wizard's add-on row failed: the row offers "Try again" (the same check as "Check again"). */
  retry?: boolean;
  /** The raw technical reason of a failed add-on or Git row, shown behind "Show details" and copied by "Copy details". */
  detail?: string | null;
  /** The row also offers "Download the app": a copy of the app that cannot set the add-on up by itself, or one too old for Claude Code. */
  download?: boolean;
}

/** The text key of a failed add-on row by cause. Claude Code causes never reach it (the row waits for Claude Code first). */
export function pluginFailedKey(code: PluginReady['code']): string {
  if (code === 'offline') return 'req.plugin.offline';
  if (code === 'installFailed' || code === 'missing') return 'req.plugin.installFailed';
  return code === 'check' ? 'req.plugin.check' : 'req.plugin.unreadable';
}

export const APP_DOWNLOAD_URL = 'https://ceo-of-agents.github.io';

type ToolRow = Pick<Requirement, 'textKey' | 'textVars' | 'hintKeys' | 'fix' | 'fixKey' | 'command' | 'canRun' | 'detail' | 'download'>;

/** What the installer does with a copy already there: it leaves Homebrew's and WinGet's, it may replace any other. */
const copyHint = (method: ClaudeInstallMethod): string => (method === 'brew' || method === 'winget' ? 'req.claude.keepCopy' : 'req.claude.replaceCopy');

/** A Claude Code row whose button installs it; `copy` says what happens to the one already on the computer. */
function claudeInstall(textKey: string, fixKey: string, vars: Record<string, string>, copy?: string): ToolRow {
  return { textKey, textVars: { ...vars, install: t(fixKey) }, hintKeys: ['req.claude.howInstall', ...(copy ? [copy] : [])], fix: 'claude', fixKey };
}

function claudeRow(p: PrereqStatus): ToolRow {
  const { claude } = p;
  const fit = claudeFit(claude);
  if (fit === 'missing') {
    return claude.shimOnly ? claudeInstall('req.claude.shim', 'req.claude.install', {}, 'req.claude.replaceCopy') : claudeInstall('req.claude.missing', 'req.claude.install', {});
  }
  // Installed but outside the supported range: too new means the app is behind, so Claude Code is not told to update.
  if (fit === 'tooNew') return { textKey: 'claude.tooNew', textVars: { version: claude.version ?? '?', ...checkAgainVars() }, download: true };
  if (fit === 'ok') return { textKey: 'prereq.claude.ok', textVars: { version: claude.version ?? '?' } };
  const update = updateCommandFor(claude.path, claude.realPath);
  if (fit === 'unreadable') return { ...claudeInstall('req.claude.unreadable', 'req.claude.installAgain', {}, copyHint(update.method)), command: update.command };
  const vars = { version: claude.version ?? '?', minimum: rangeMinimum(claude.range) ?? '?' };
  if (update.native) return { textKey: 'req.claude.old', textVars: { ...vars, update: t('req.claude.updateForMe') }, hintKeys: ['req.claude.howUpdate'], command: update.command, canRun: true };
  return { ...claudeInstall('req.claude.old', 'req.claude.installLatest', vars, copyHint(update.method)), command: update.command };
}

/** A Git row whose button installs it; `raw` is what git itself said. */
function gitInstall(textKey: string, fixKey: string, windows: boolean, raw?: string | null): ToolRow {
  return { textKey, textVars: { install: t(fixKey) }, hintKeys: [windows ? 'req.git.howWindows' : 'req.git.howMac'], fix: 'git', fixKey, ...(raw ? { detail: raw } : {}) };
}

function gitRow(p: PrereqStatus, windows: boolean, linux: boolean): ToolRow {
  const { git } = p;
  const usable = git.found && !git.devToolsMissing && !git.cause;
  if (usable) return { textKey: 'prereq.git.ok', textVars: { version: git.version ?? '?' } };
  if (linux) {
    if (git.cause === 'failed') return git.detail ? { textKey: 'req.git.failed', textVars: { detail: git.detail, ...checkAgainVars() } } : { textKey: 'req.git.failed.noDetail', textVars: checkAgainVars() };
    return { textKey: 'req.git.missing', textVars: checkAgainVars() };
  }
  if (git.cause === 'license') return gitInstall('req.git.license', 'req.git.install', windows, git.detail);
  if (git.cause === 'failed') return gitInstall('req.git.broken', 'req.git.installAgain', windows, git.detail);
  return gitInstall('req.git.notInstalled', 'req.git.install', windows);
}

function pluginRow(i: RequirementInput): Pick<Requirement, 'textKey' | 'textVars' | 'mark' | 'statusKey' | 'waitsOnClaude' | 'retry' | 'detail' | 'download'> {
  const { prereq: p, pluginAction } = i;
  if (i.pluginReady !== undefined) {
    // Without a working Claude Code the add-on cannot be read, and whatever error that gives is not the add-on's.
    const fit = claudeFit(p.claude);
    if (fit !== 'ok') return { textKey: fit === 'missing' ? 'prereq.plugin.waiting' : 'req.plugin.waitingUpdate', textVars: {}, mark: 'waiting', statusKey: 'req.plugin.waitsForClaude', waitsOnClaude: true };
    if (i.pluginReady === null) return { textKey: 'prereq.plugin.reading', textVars: {}, mark: 'checking' };
    if (i.pluginReady.ok) return { textKey: 'req.plugin.ready', textVars: {}, mark: 'done' };
    if (i.pluginReady.installing) return { textKey: 'req.plugin.installing', textVars: {}, mark: 'checking' };
    const code = i.pluginReady.code;
    const textKey = pluginFailedKey(code);
    // No connection: nothing to copy and nothing to download, only Try again once it is back.
    if (code === 'offline') return { textKey, textVars: pluginRetryVars(), mark: 'failed', retry: true, detail: null };
    return { textKey, textVars: pluginRetryVars(), mark: 'failed', retry: true, detail: i.pluginReady.error || null, ...(code === 'installFailed' || code === 'missing' ? { download: true } : {}) };
  }
  const mark = prereqMark('plugin', p, i.signIn, pluginAction, i.rechecking);
  const plugin = p.plugin;
  const textKey = !plugin
    ? 'prereq.plugin.none'
    : plugin.state === 'ok'
      ? plugin.source === 'bundled'
        ? 'prereq.plugin.bundled'
        : 'prereq.plugin.ok'
      : plugin.state === 'missing'
        ? 'prereq.plugin.missing'
        : plugin.state === 'enabled-not-installed'
          ? 'prereq.plugin.enabledNotInstalled'
          : 'prereq.plugin.unknown';
  return { textKey, textVars: textKey === 'prereq.plugin.missing' ? { install: t(i.installKey ?? 'prereq.plugin.install') } : {}, mark, ...(mark === 'waiting' && claudeFit(p.claude) !== 'ok' ? { waitsOnClaude: true } : {}) };
}

/** The rows of the requirements screen, in the order the person meets them. GitHub is last and optional. */
export function requirementRows(i: RequirementInput): Requirement[] {
  const mark = (id: PrereqId): PrereqMark => prereqMark(id, i.prereq, i.signIn, i.pluginAction, i.rechecking);
  const signedIn = i.prereq.signedIn;
  const plugin = pluginRow(i);
  return [
    { id: 'claude', optional: false, mark: mark('claude'), purposeKey: 'req.claude.purpose', ...claudeRow(i.prereq) },
    {
      id: 'signin',
      optional: false,
      mark: mark('signin'),
      purposeKey: 'req.signin.purpose',
      // While a sign-in runs there is no sign-in button to name.
      textKey: signedIn === true ? 'prereq.signedIn.ok' : signedIn === false ? (i.signIn.running ? 'req.signin.no.noButton' : 'req.signin.no') : claudeFit(i.prereq.claude) === 'missing' ? 'prereq.signedIn.unknown' : 'req.signin.unknownUpdate',
      textVars: { signIn: t(signInKey(i.signIn)) },
      ...(mark('signin') === 'waiting' && claudeFit(i.prereq.claude) !== 'ok' ? { waitsOnClaude: true } : {}),
    },
    { id: 'git', optional: false, mark: mark('git'), purposeKey: 'req.git.purpose', ...gitRow(i.prereq, i.windows, !!i.linux) },
    // Only when it fails: a part of the app is missing, and only a new copy of the app brings it back.
    ...(i.prereq.python
      ? [{ id: 'python' as const, optional: false, mark: mark('python'), purposeKey: 'req.python.purpose', textKey: 'req.python.damaged', textVars: {}, detail: i.prereq.python.detail, download: true }]
      : []),
    { id: 'plugin', optional: false, purposeKey: 'req.plugin.purpose', ...plugin },
    { id: 'github', optional: true, mark: 'optional', purposeKey: 'req.github.purpose', textKey: 'req.github.later', textVars: {} },
  ];
}

/** True when every required row is done (GitHub never counts). */
export const requirementsMet = (rows: readonly Requirement[]): boolean => rows.every((r) => r.optional || r.mark === 'done');

/** The required rows that are not done yet, in order: the screen can say "2 things left". It counts fixes: a row that only waits for Claude Code is cleared by fixing Claude Code, so it is not counted (it still keeps `requirementsMet` false). */
export const requirementsLeft = (rows: readonly Requirement[]): Requirement[] => rows.filter((r) => !r.optional && r.mark !== 'done' && !r.waitsOnClaude);
