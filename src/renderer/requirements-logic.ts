// The requirements screen: every thing the app needs, all at once, each with what it is for, its status and what to do.
// Pure: it turns a prerequisite check into rows of i18n keys; the screen (Prereqs.tsx) draws them.
import { checkAgainVars } from '../shared/button-labels';
import { claudeFit, rangeMinimum, updateCommandFor, type UpdateCommand } from '../shared/claude-update';
import type { SetupDataErrorCode } from '../shared/setup';
import { t } from '../shared/strings';
import type { PluginActionState, PrereqStatus, SignInState } from '../shared/types';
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
  /** A link that fixes it (opened in the browser). */
  link: { url: string; labelKey: string } | null;
  /** Claude Code only, when it is installed but too old (or its version is unreadable): the command that updates it. */
  update?: UpdateCommand;
  /** "Update for me": a version that is too old on an install the app can update (it refuses one it cannot read). */
  canRun?: boolean;
  /** Replaces the status words of the mark (for example "Waits for Claude Code"). */
  statusKey?: string;
  /** The row is waiting only because Claude Code is not ready: it is not a fix of its own and does not count as a thing left. */
  waitsOnClaude?: boolean;
  /** The wizard's add-on row failed: the row offers "Try again" (the same check as "Check again"). */
  retry?: boolean;
  /** The raw technical reason of a failed add-on row, shown behind "Show details" and copied by "Copy details". */
  detail?: string | null;
  /** The failed add-on row also offers "Download the app" (a copy of the app that cannot set the add-on up by itself). */
  download?: boolean;
}

/** The text key of a failed add-on row by cause. Claude Code causes never reach it (the row waits for Claude Code first). */
export function pluginFailedKey(code: PluginReady['code']): string {
  if (code === 'offline') return 'req.plugin.offline';
  if (code === 'installFailed' || code === 'missing') return 'req.plugin.installFailed';
  return code === 'check' ? 'req.plugin.check' : 'req.plugin.unreadable';
}

export const CLAUDE_INSTALL_URL = 'https://code.claude.com/docs/en/setup';
export const CLAUDE_UPDATE_URL = 'https://code.claude.com/docs/en/setup#update-claude-code';
export const APP_DOWNLOAD_URL = 'https://ceo-of-agents.github.io';
export const GIT_WINDOWS_URL = 'https://git-scm.com/download/win';

function claudeRow(p: PrereqStatus, windows: boolean): Pick<Requirement, 'textKey' | 'textVars' | 'link' | 'update' | 'canRun'> {
  const { claude } = p;
  const link = { url: CLAUDE_INSTALL_URL, labelKey: 'req.claude.link' };
  const check = checkAgainVars();
  const fit = claudeFit(claude);
  if (fit === 'missing') return { textKey: claude.shimOnly ? (windows ? 'req.claude.shim.windows' : 'req.claude.shim') : windows ? 'req.claude.missing.windows' : 'req.claude.missing', textVars: { ...check, guide: t(link.labelKey) }, link };
  // Installed but outside the supported range: too new means the app is behind, so Claude Code is not told to update.
  if (fit === 'tooNew') return { textKey: 'claude.tooNew', textVars: { version: claude.version ?? '?', ...check }, link: null };
  const updateLink = { url: CLAUDE_UPDATE_URL, labelKey: 'req.claude.updateLink' };
  const update = updateCommandFor(claude.path, claude.realPath);
  if (fit === 'unreadable') return { textKey: 'claude.unreadable', textVars: check, link: updateLink, update };
  if (fit === 'tooOld') return { textKey: 'claude.unsupported', textVars: { version: claude.version ?? '?', minimum: rangeMinimum(claude.range) ?? '?', ...check }, link: updateLink, update, canRun: update.native };
  return { textKey: 'prereq.claude.ok', textVars: { version: claude.version ?? '?' }, link: null };
}

function gitRow(p: PrereqStatus, windows: boolean): Pick<Requirement, 'textKey' | 'textVars' | 'link'> {
  const { git } = p;
  if (git.cause === 'license') return { textKey: 'req.git.license', textVars: checkAgainVars(), link: null };
  if (git.cause === 'failed') return git.detail ? { textKey: 'req.git.failed', textVars: { detail: git.detail, ...checkAgainVars() }, link: null } : { textKey: 'req.git.failed.noDetail', textVars: checkAgainVars(), link: null };
  if (git.found && !git.devToolsMissing) return { textKey: 'prereq.git.ok', textVars: { version: git.version ?? '?' }, link: null };
  if (git.gitForWindowsMissing || (windows && !git.found)) return { textKey: 'req.git.missing.windows', textVars: { ...checkAgainVars(), download: t('req.git.link') }, link: { url: GIT_WINDOWS_URL, labelKey: 'req.git.link' } };
  if (git.devToolsMissing) return { textKey: 'git.devToolsMissing', textVars: checkAgainVars(), link: null };
  return { textKey: 'req.git.missing', textVars: checkAgainVars(), link: null };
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
    { id: 'claude', optional: false, mark: mark('claude'), purposeKey: 'req.claude.purpose', ...claudeRow(i.prereq, i.windows) },
    {
      id: 'signin',
      optional: false,
      mark: mark('signin'),
      purposeKey: 'req.signin.purpose',
      // While a sign-in runs there is no sign-in button to name.
      textKey: signedIn === true ? 'prereq.signedIn.ok' : signedIn === false ? (i.signIn.running ? 'req.signin.no.noButton' : 'req.signin.no') : claudeFit(i.prereq.claude) === 'missing' ? 'prereq.signedIn.unknown' : 'req.signin.unknownUpdate',
      textVars: { signIn: t(signInKey(i.signIn)) },
      link: null,
      ...(mark('signin') === 'waiting' && claudeFit(i.prereq.claude) !== 'ok' ? { waitsOnClaude: true } : {}),
    },
    { id: 'git', optional: false, mark: mark('git'), purposeKey: 'req.git.purpose', ...gitRow(i.prereq, i.windows) },
    { id: 'plugin', optional: false, purposeKey: 'req.plugin.purpose', link: null, ...plugin },
    { id: 'github', optional: true, mark: 'optional', purposeKey: 'req.github.purpose', textKey: 'req.github.later', textVars: {}, link: null },
  ];
}

/** True when every required row is done (GitHub never counts). */
export const requirementsMet = (rows: readonly Requirement[]): boolean => rows.every((r) => r.optional || r.mark === 'done');

/** The required rows that are not done yet, in order: the screen can say "2 things left". It counts fixes: a row that only waits for Claude Code is cleared by fixing Claude Code, so it is not counted (it still keeps `requirementsMet` false). */
export const requirementsLeft = (rows: readonly Requirement[]): Requirement[] => rows.filter((r) => !r.optional && r.mark !== 'done' && !r.waitsOnClaude);
