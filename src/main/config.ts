// Product constants. No personal paths or names here.
import pkg from '../../package.json';
import { PLAN_TOOL } from '../shared/remote-trigger-name';

/** The app version: the `version` of package.json, inlined by esbuild at build time. */
export const APP_VERSION: string = pkg.version;

/** Claude Code versions this app was tested with. Outside this range the app refuses to start sessions. */
export { SUPPORTED_CLAUDE } from '../shared/claude-update';

/** Set to 1 to start sessions with an unsupported Claude Code version (development only). */
export const ALLOW_UNSUPPORTED_ENV = 'COA_ALLOW_UNSUPPORTED_CLAUDE';

export const PLUGIN_ID = 'ceo-of-agents@ceo-of-agents';
export const PLUGIN_MARKETPLACE_NAME = 'ceo-of-agents';
/** GitHub slug of the plugin's public repo (marketplace source and releases). */
export const PLUGIN_REPO = 'ceo-of-agents/ceo-of-agents-core';
/** GitHub source of the plugin marketplace (public repo). */
export const PLUGIN_MARKETPLACE_SOURCE = PLUGIN_REPO;
/** Public API URL of the plugin's latest GitHub release (no auth needed). */
export const PLUGIN_LATEST_RELEASE_URL = `https://api.github.com/repos/${PLUGIN_REPO}/releases/latest`;
/** GitHub slug of this app's own public repo: its releases carry the .dmg the in-app update installs. */
export const APP_REPO = 'ceo-of-agents/ceo-of-agents-desktop';
/** Oldest plugin version the app works with. */
export const MIN_PLUGIN_VERSION = '0.13.0';
/** First plugin version that accepts the records of scheduled tasks the app writes, so that the app records the results of runs itself. */
export const SCHEDULED_RESULTS_PLUGIN_VERSION = '0.49.1';

/**
 * Until the plugin pre-allows its own skills (plugin issue #62), the app passes this rule. Claude Code already runs common
 * read-only commands and reads inside the working folder without asking, so the app adds no baseline of its own.
 */
export const ALLOWED_TOOLS = ['Skill(ceo-of-agents:*)'];

// Undocumented Claude Code variable that turns on the artifact tools in `claude -p`; checked with Claude Code 2.1.328, re-check on every `SUPPORTED_CLAUDE` move.
export const ARTIFACT_ENV = 'CLAUDE_CODE_ARTIFACT';

/** Env set on every chat session the app starts (not the `/usage` refresher): tells the plugin it runs inside the desktop app. */
export const APP_SESSION_ENV = 'CEO_OF_AGENTS_APP';
export const APP_VERSION_ENV = 'CEO_OF_AGENTS_APP_VERSION';
/** The env entries for an app chat session: the app signal and the app version. */
export const appSessionEnv = (): Record<string, string> => ({ [APP_SESSION_ENV]: '1', [APP_VERSION_ENV]: APP_VERSION });
/**
 * Passed with `--append-system-prompt` on every chat session the app starts. The plugin recognises the line by its prefix
 * `[ceo-of-agents] app session`, so keep the prefix as it is. Never changes between messages, so it never restarts a session.
 * The text names UI labels from `src/shared/strings/en.json` (plugin.update "Update", settings.apply "Apply now", menu.newSession "New Session",
 * orgchart.menu.chat "Open chat", settings.section.connectors) and must change when they change; a test keeps them in sync.
 */
export const APP_SESSION_PROMPT =
  `[ceo-of-agents] app session (app ${APP_VERSION}): this chat runs inside the CEO of Agents desktop app. Write pending items as [title](coa:item/<code>) and decisions as [summary](coa:decision/<number>). Open a reply with [title](coa:chapter/<slug>) when the topic changes: a chapter link goes only on the first line of a reply, alone in its paragraph, never further down, and never in place of a quote line. Only when one reply answers two or more messages you received since your last reply, put a line [a few words of that message](coa:quote/<n>) on its own line directly above the part that answers it, n being that message's number in the order the messages were sent, from 1, a handoff note counting as a message; for example: [the login bug](coa:quote/1), the answer to it, then [the price question](coa:quote/2), the answer to it. Every answered message gets its quote line, and two quote lines never sit together. The user cannot type slash commands here. A message the user starts with ! runs as a shell command in the hq folder after the user confirms. The app restarts chats itself: the Update button in the top bar updates the plugin and restarts the chats, Settings > Apply now restarts them after a settings change, and Chat > New Session starts a fresh session. Connectors are listed in Settings > Connectors. A department chat opens from the org chart (Open chat). Never ask the user to restart Claude Code or to run /plugin, /mcp or claude --agent.`;

/** Added after `APP_SESSION_PROMPT` in the chief of staff's chat and in department chats, which show the pictures an answer names (#272). */
export const PICTURES_PROMPT =
  'When a picture is asked for or says more than words (a trend, a comparison, a flow, a visual choice), save an SVG or PNG with large text and no outside files, in pictures/ if it only explains, and write ![what it shows, with the key figures](path "short name") alone on a line, alternatives on consecutive lines. Only pictures inside the org folder or its registered repos are shown: copy one made anywhere else (a screenshot, a temporary folder) into pictures/ first. Otherwise use words.';

/**
 * Added after it in the same chats while the preview of results is on (`resultPreviewEnabled`): naming `coa:result` is what
 * makes the plugin write the link form (its rule for results is its own).
 */
export const RESULTS_PROMPT = 'Write a finished result file as [title](coa:result/<path>).';

/** Added after `APP_SESSION_PROMPT` while a task can be created from the app: in the chief of staff's chat. */
export const SCHEDULED_COS_PROMPT = `When the user asks for a scheduled task (recurring, or to run later), ask for what is missing, then call ${PLAN_TOOL}; do not use RemoteTrigger to create one. The task has no web, files or commands and only the connectors you name; nothing is created until the user presses the button, and the card may ask for a trial first.`;
/** The same, in a department chat. */
export const SCHEDULED_DEPARTMENT_PROMPT = "Scheduled tasks (recurring, or to run later) are prepared in the chief of staff's chat: send the user there.";

/**
 * The Scheduled section (the user's cloud scheduled tasks) as a whole. On. Set to false, its reader
 * (`scheduled/service.ts`) starts no process, and the renderer learns it is off from `AboutInfo.scheduledSection`.
 * The reader has not been checked against the real service: what fails must fail safely and visibly.
 */
export const SCHEDULED_SECTION: boolean = true;

/**
 * Creating a scheduled task from the app. On; it has effect only with the section on. Set to false, nothing of it is
 * offered, and the renderer learns it is off from `AboutInfo.scheduledCreate`.
 * Creating has not been checked against the real service: what fails must fail safely and visibly.
 */
export const SCHEDULED_CREATE: boolean = true;

/** Whether a task that writes in a shared place needs a trial before it is created. */
export const SCHEDULED_TRIAL: 'required' | 'offered' = 'required';

/**
 * The preview flag, off for users, for two things: the results of answers, the files an answer declares (`coa:result/`,
 * src/main/answer-results/), and the isolated view that shows a page made by an agent (src/main/preview/). The chat shows
 * the results as cards; nothing shows a page yet. With the flag off no result is read, the chats are not told of the mark and
 * the app changes no start setting.
 */
export const RESULT_PREVIEW: boolean = false;
/** Development runs only (ignored in a packaged build): `1` switches the flag on. */
export const RESULT_PREVIEW_ENV = 'COA_RESULT_PREVIEW';
/** `packaged` is `isPackagedBuild(...)`, not `app.isPackaged`: the latter is false in the shipped Mac app. */
export function resultPreviewEnabled(packaged: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  return RESULT_PREVIEW || (!packaged && env[RESULT_PREVIEW_ENV] === '1');
}
/** Where pages may be shown. Windows waits until the hostile-page test passes there. */
export const resultPagesSupported = (platform: NodeJS.Platform): boolean => platform === 'darwin';
/** Whether the side area shows pages. Off until it does: a page's card only shows the file in its folder. */
export const RESULT_PAGES_IN_PANEL: boolean = false;

/** Development overrides, read from the environment. */
export const DEV = {
  /** Path to the claude binary. */
  claudeBin: process.env.COA_CLAUDE_BIN || null,
  /** --model for every session (for example haiku in live checks). */
  model: process.env.COA_MODEL || null,
  /** --plugin-dir for every session (hq copies where the plugin is not installed for the folder). */
  pluginDir: process.env.COA_PLUGIN_DIR || null,
  /** Data folder override (live checks use a temp folder). */
  userData: process.env.COA_USER_DATA || null,
  /** Folder searched at first launch instead of the home folder (live checks point it at a temp folder). */
  scanRoot: process.env.COA_SCAN_ROOT || null,
};
