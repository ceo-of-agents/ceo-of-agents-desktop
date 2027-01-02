import type { ModelListState } from '../../src/shared/model-list';
export { SAMPLE_MODELS } from '../../test/renderer/model-picker-sample';
// Scene data for the screenshot harness. Placeholder names only (orgs ACME, BOLT, KITE; chief of staff Ada;
// departments Max, Lena and Ola). The DOM steps (clicks) of each scene live next to its data, selectors in `sel` below:
// when the UI is restyled, update the selectors here and nowhere else.
import type { ScheduledEditCard, ScheduledEditPlanResult, ScheduledEditResult, ScheduledEditSaveResult } from '../../src/shared/scheduled-edit';
import type { HeldReport, ReportWord } from '../../src/shared/scheduled-report';
import type { ScheduledCreateResult, ScheduledPlanCard, ScheduledPlanResult, ScheduledConnectors, ScheduledConnectorChoice } from '../../src/shared/scheduled-plan';
import type { TrialState } from '../../src/shared/scheduled-trial';
import type { ScheduledActionResult, ScheduledAddCard, ScheduledAddRead, ScheduledOwnTask, ScheduledProblem, ScheduledReapproval, ScheduledTaskFacts, ScheduledTaskView, ScheduledTaskViewResult, ScheduledViewData } from '../../src/shared/scheduled';
import type { ScheduledOrgAccess } from '../../src/shared/scheduled-plan';
import { REMOVED_TOOLS } from '../../src/shared/scheduled-plan';
import type { PageOpened,
  AboutInfo, AppEvent, ConnectorEditResult, ClaudeUpdateStatus, PrereqFixState, PrereqFixStates, ConnectorsInfo, PluginActionState, Department, Dispatch, OrgChart, OrgChartDepartment, OrgChartLive, OrgChartWorker, HealthStatus, OrgId, OrgSummary, OrgView, PermissionRules, PlanUsage, PrereqStatus, SignInState, Settings, TabInfo, Tip, ThreadEntry, ThreadInfo, WaitingEntry,
  DecisionRecord,
  PictureView,
  ResultContent, ResultView,
  DispatchHelper,
  HeldNoteText,
  ScheduledTrialRunState,
} from '../../src/shared/types';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { defaultLooksState } from '../../src/main/hq/looks';
import { CUSTOM_DEFAULT, resolveLook, type LooksState, type ResolvedLook } from '../../src/shared/looks';
import { t, tn } from '../../src/shared/strings';
import { EMPTY_FACTS, type SetupFacts, type SetupFolderPick } from '../../src/shared/setup';
import type { ChaptersInfo, ThreadCard } from '../../src/shared/chapters';
import type { StreamDetailResult, StreamFindEstimateResult, StreamsInfo } from '../../src/shared/streams';
import { countOnYou } from '../../src/shared/waiting';
import { EMPTY_STREAM_FIND } from '../../src/shared/streams';
import { timelineScenes } from './timeline-scenes';
import { sideScenes } from './side-scenes';
import { streamsScenes } from './streams-scenes';
import { pictureScenes } from './picture-scenes';
import { resultScenes } from './result-scenes';
import { permissionScenes } from './permission-scenes';
import { permissionEvent } from './permission-request';
import type { SkillSource } from '../../src/shared/skills';
import type { DiscoverCatalog, ImportStageResult, OrgSkills, SkillDetail, SkillEditRead, SkillView, SkillsAccount, SourceSkills } from '../../src/shared/skills-api';

// ---------- selectors (one place) ----------

export const sel = {
  healthButton: 'button[aria-label^="hq health"]',
  settingsButton: 'button[aria-label="Settings"]',
  appIdentity: '.ds-org-rail__identity',
  activitySummary: '.ds-turn-activity__toggle',
  replyButton: '.ds-waiting-card button',
  tab: '[role="tab"]',
  tabClose: '.ds-tab__close',
  alertDialog: '[role="alertdialog"]',
  showMore: '.ds-waiting-card__more',
  panelToggle: 'button[aria-controls="side-panel"]',
  waitingApprove: '.ds-waiting-card [data-action="approve"]',
  groupToggle: '.ds-waiting-card__group-toggle',
  focusNext: 'button[aria-label="Next item"]',
  unparsedReply: '.ds-waiting-card[data-unparsed] button',
  popover: '[role="dialog"]',
  toast: '.ds-toast',
  permissionCard: '.ds-permission-card',
  questionCard: '.ds-question-card',
  live: '.ds-turn-activity--live',
  composer: '.ds-composer__input',
  replyChip: '.ds-composer__chip--reply',
  prereqs: '.ds-ready__mark',
  welcome: '.ds-welcome',
  settingsView: '.settings-view',
  skillsButton: 'button[aria-label^="Skills"]',
  skillsView: '.skills-view',
  skillsRow: '.ds-skills-row',
  settingsTab: '.settings-view [role="tab"]',
  sidePanel: '.side-panel',
  orgIcon: '.ds-org-tile',
  headButton: '.ds-thread-head button',
  chartToggle: '.ds-topbar button[aria-label="Open org chart"]',
  scheduledToggle: '.ds-topbar button[aria-label="Open scheduled tasks"]',
  orgChart: '.ds-org-chart',
  chartNode: '.ds-org-node',
  threadBody: '.thread-body',
  threadRow: '.thread-body .row-wrap[data-kind="assistant"]',
  jumpDot: '.thread-jump-dot',
  focusOpen: 'button[aria-label="Open focus view"]',
  focusSheet: '.ds-focus-view',
  picker: '.ds-model-picker__trigger',
};

/** A DOM step. `click` waits for the element (matching `selector`, whose text or aria-label contains `text`) and clicks it. */
export type Step =
  | { click: { selector: string; text?: string; index?: number } }
  | { waitFor: string }
  | { scroll: { selector: string; to: 'top' | 'bottom' } }
  /** Presses Tab (real key events) from the start of the page until an element matching `selector` (and `text`) has keyboard focus. */
  | { focus: { selector: string; text?: string } }
  /** Moves the real mouse over the element (centre of the first match). */
  | { hover: { selector: string; text?: string } }
  /** Presses one key with real key events (an Electron key code such as 'Down' or 'Right'); focus must already be in the page, for example after a `focus` step. */
  | { press: string }
  /** Drags the element sideways with real mouse events: `by` px to the left (negative: right) in `moves` steps, one per frame; `during` sends events along the way. */
  | { drag: { selector: string; by: number; moves: number; during?: Array<{ atMove: number; emit: AppEvent }> } }
  /** Double clicks the element with real mouse events. */
  | { doubleClick: { selector: string } }
  /** Sets the window's width (CSS px). */
  | { resize: number }
  /** Picks `value` in a <select> (React sees a change event). */
  | { select: { selector: string; value: string; index?: number } }
  /** Pastes or drops files on the element, as a user would (a real ClipboardEvent or DragEvent carrying File objects). `data` is base64. */
  | { files: { event: 'paste' | 'drop'; selector: string; items: Array<{ name: string; type: string; data: string }> } }
  /** Types `value` into an <input> (React sees an input event). */
  | { type: { selector: string; value: string; index?: number } }
  /** Sends one more event to the renderer, at this point of the steps (the scene's `events` all go out 500 ms after boot). */
  | { emit: AppEvent }
  | { wait: number }
  /** Writes a PNG of the window now: `<scene>-<label>.png` (frames of a motion); `clip` takes only that region (CSS px), `scale` times the device scale factor. */
  | { snap: string; clip?: { x: number; y: number; width: number; height: number; scale?: number } }
  /** Evaluates `script` in the page and writes the JSON result to `<scene>-<as>.json`. */
  | { measure: { as: string; script: string } }
  /** Samples an expression on every animation frame from now on (see `sampleStop`). */
  | { sampleStart: { as: string; script: string; maxMs?: number } }
  /** Stops the sampler and writes its rows ([ms, value]) to `<scene>-<as>.json`. */
  | { sampleStop: string };

export interface SceneState {
  /** `getPictures`, keyed `${threadId}|${entryId}`; `getPicture`, keyed `${entryId}|${n}`. */
  pictures?: Record<string, PictureView[]>;
  pictureData?: Record<string, string>;
  /** Replaces `pictures` for a key once its `pictures-changed` event is sent. */
  picturesLater?: Record<string, PictureView[]>;
  /** `getResults`, keyed `${threadId}|${entryId}`; set, the preview of results is on. */
  results?: Record<string, ResultView[]>;
  /** `readResult`, keyed `${threadId}|${entryId}|${n}`; a result with no content stays loading. */
  resultContents?: Record<string, ResultContent>;
  /** Replaces `results` for a key when its result is watched, as it is opened. */
  resultsOnOpen?: Record<string, ResultView[]>;
  /** Replaces `results` for a key once its `result-changed` event is sent. */
  resultsLater?: Record<string, ResultView[]>;
  /** Set, pages open beside the chat and `openPage` answers this. */
  pageOpened?: PageOpened;
  orgs: OrgSummary[];
  activeOrgId: OrgId | null;
  views: Record<OrgId, OrgView>;
  /** Keyed `${orgId}|${threadId}`. */
  threads: Record<string, ThreadInfo>;
  tabs: Record<OrgId, TabInfo[]>;
  prereq: PrereqStatus;
  /** `getClaudeUpdate`; none: up to date. */
  claudeUpdate?: ClaudeUpdateStatus;
  /** `getPrereqFixes`; none: both idle. */
  prereqFix?: PrereqFixStates;
  health: HealthStatus;
  settings: Settings;
  /** The model list (`getModels`); none: `SAMPLE_MODELS`. */
  models?: ModelListState;
  /** Settings of an org that differ from `settings` (`getSettings(orgId)`). */
  settingsByOrg?: Record<OrgId, Settings>;
  /** Permission rules (`getPermissionRules`), per org; none: empty lists. */
  rules?: Record<OrgId, PermissionRules>;
  /** Plan usage shown in the top bar (null or absent: "Usage unknown"). */
  usage?: PlanUsage | null;
  /** What `refreshUsage` resolves with (default 'ok'); 'failed' makes the usage chip show its stale state after a click. */
  usageRefresh?: 'ok' | 'failed';
  /** About (`getAbout`), per org; none: a plain default. */
  about?: Record<OrgId, AboutInfo>;
  /** The Scheduled section (`getScheduled`), per org; an org listed here has the section on. */
  scheduled?: Record<OrgId, ScheduledViewData>;
  /** One task of the org (`getScheduledTask`), keyed `${orgId}|${taskId}`; none: not found. */
  scheduledTasks?: Record<string, ScheduledTaskViewResult>;
  /** The summary of a new approval, by `org|task`. */
  scheduledReapprovals?: Record<string, ScheduledReapproval>;
  /** `readScheduledForAdd`, per org; none: not a task link. */
  scheduledAdd?: Record<OrgId, ScheduledAddRead>;
  /** `getScheduledOrgAccess`, per org; none: off. */
  scheduledOrgAccess?: Record<OrgId, ScheduledOrgAccess>;
  /** What the actions on a scheduled task answer; a missing one succeeds. */
  scheduledActions?: Partial<Record<'pause' | 'resume' | 'time' | 'delete' | 'dismiss' | 'run', ScheduledActionResult>>;
  /** What `planScheduledTask` and `createScheduledTask` answer (none: the answer of creating switched off), the connectors offered, the trial known and what trying gives. */
  scheduledCreate?: { plan?: ScheduledPlanResult; create?: ScheduledCreateResult; connectors?: ScheduledConnectors; trial?: TrialState; tried?: TrialState };
  /** What `planScheduledEdit`, `saveScheduledEdit` and `approveScheduledEdit` answer; none: the answer of changing switched off. */
  scheduledEdit?: { plan?: ScheduledEditPlanResult; save?: ScheduledEditSaveResult; approve?: ScheduledEditResult };
  /** Connectors (`getConnectors`), per org; none: empty lists. */
  connectors?: Record<OrgId, ConnectorsInfo>;
  /** What `signInConnector` and `connectCatalog` answer; a missing one succeeds. */
  connectorResults?: { signIn?: ConnectorEditResult; catalog?: ConnectorEditResult };
  /** The listed call never resolves. */
  /** The org chart per org (`getOrgChart`); the live part is recomputed by the renderer from tabs and threads. */
  charts?: Record<OrgId, { chart: OrgChart; live: OrgChartLive }>;
  hang?: { listOrgs?: boolean; activateOrg?: boolean; getScheduled?: boolean };
  /** The chief of staff's dispatches per org (`getDispatches`). */
  dispatches?: Record<OrgId, Dispatch[]>;
  /** Org icons by org, as data: URLs (`getOrgIcon`); the org's `iconStamp` must be set for the app to ask. */
  orgIcons?: Record<OrgId, string>;
  /** Images by id, as data: URLs (`getImage`). */
  images?: Record<string, string>;
  /** "Create a new org": what `setupData` and `pickSetupFolder` return (default: the plugin sample and an empty folder). */
  setup?: { dataError?: string; pick?: SetupFolderPick };
  /** The Skills view's data: the sources, each source's skills, each org's skills file, the account line and the details (`getSkill`, keyed `<source id>|<folder>`). */
  skills?: { sources: SkillSource[]; bySource: Record<string, SourceSkills>; orgs?: Record<OrgId, OrgSkills>; account?: SkillsAccount; details?: Record<string, SkillDetail>; editFiles?: Record<string, SkillEditRead>; discover?: DiscoverCatalog; importStage?: ImportStageResult; /** The mock keeps what the view writes (`writeNewSkill`, `applySkillConnections`) and reads it back (the recorded skills scene). */ live?: boolean };
  /** The contextual tip (`getTips`) shown under Departments in the side panel (none: no tip, no box). */
  tip?: Tip | null;
  /** The chapters of the chief of staff chat (`getChapters`); none: no chapters, no cards, no summaries. */
  chapters?: ChaptersInfo;
  /** The Streams section: `getStreams` (none: hidden), one stream and the estimate (none: still loading); `hang`: the first read never answers. */
  streams?: { info?: StreamsInfo; detail?: StreamDetailResult; estimate?: StreamFindEstimateResult; hang?: boolean };
  /** The decision record `readDecision` returns (shots of the record dialog). */
  decisionRecord?: DecisionRecord;
  /** The texts of the notes set aside, by id (`readHeldNote`). */
  heldNotes?: Record<string, HeldNoteText>;
  /** A picture (data: URL) returned for every look picture (hand-test shots). */
  lookPictureUrl?: string;
  /** `getLooks(orgId)` per org (the CEO's picture set in another org); none: null. */
  looksByOrg?: Record<OrgId, LooksState>;
}

export interface Scene {
  name: string;
  /** Set to make the page read another system (`platform.ts` reads the user agent). */
  userAgent?: string;
  state: SceneState;
  /** Events emitted to onEvent listeners shortly after the renderer subscribes. */
  events?: AppEvent[];
  steps: Step[];
  /** Wait after the last step before the capture (ms); default set by the harness. */
  settleMs?: number;
  /** The page clock, a local time such as `2026-12-10T15:00:00` (the page's Date starts there and runs on); default: the real clock. */
  now?: string;
  /** localStorage entries set before the app starts (for example the side panel state). */
  storage?: Record<string, string>;
  /** Window size in px (default 1280 x 820). */
  width?: number;
  height?: number;
  /**
   * A timed sequence (the animated media). `steps` run first and set the first state; then `timeline` plays in real time,
   * each step at `at` ms after the first frame, for `durationMs`. With SHOTS_FRAMES=1 the harness writes raw frames at `fps`
   * (see main.cjs, recordScene); without it, the last state is captured as one PNG, as for any scene.
   * A drawn mouse pointer glides to the targets of `hover` and `click` steps; `cursorStart` is where it begins (CSS px).
   */
  /** A sampler that runs from the start of the page load (before the app's scripts); rows go to `<scene>-<as>.json`. */
  bootSample?: { as: string; script: string };
  record?: { fps: number; durationMs: number; cursorStart?: [number, number]; /** Hide the toasts (a clip for a social post shows none). */ hideToasts?: boolean };
  timeline?: Array<{ at: number; step: Step }>;
}

// ---------- building blocks ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer): number => {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A small PNG of one colour, built here: the scenes never use a real screenshot. */
function solidPng(width: number, height: number, [r, g, b]: [number, number, number], pixel?: (x: number, y: number) => [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const raw = pixel
    ? Buffer.concat(Array.from({ length: height }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, (_, x) => pixel(x, y)).flat())])))
    : Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const pngBase64 = (w: number, h: number, rgb: [number, number, number]): string => solidPng(w, h, rgb).toString('base64');

/** A made-up org icon: a violet square with a light disc and a dark centre, 256 px like the stored icon. */
const orgIconUrl = (): string => {
  const n = 256;
  const png = solidPng(n, n, [124, 92, 220], (x, y) => {
    const d = Math.hypot(x - n / 2, y - n / 2);
    if (d < 40) return [30, 27, 46];
    if (d < 96) return [236, 232, 250];
    return [124, 92, 220];
  });
  return `data:image/png;base64,${png.toString('base64')}`;
};

const ORG: OrgId = 'acme';
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
const DAY = 86_400_000;
const dayStr = (daysAgo: number): string => {
  const d = new Date(Date.now() - daysAgo * DAY);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const orgSummary = (id: string, name: string, patch: Partial<OrgSummary> = {}): OrgSummary => ({
  id, path: `/tmp/${id}-hq`, name, cosName: 'Ada', waitingCount: 0, lastOpened: ago(MIN), available: true, iconStamp: null, ...patch,
});

const departments: Department[] = [
  { id: 'engineering', agent: 'max', persona: 'Max', role: 'Engineering' },
  { id: 'design-brand', agent: 'lena', persona: 'Lena', role: 'Design and brand' },
];

const emptyView = (org: OrgSummary, patch: Partial<OrgView> = {}): OrgView => ({
  org, departments: [], waiting: [], frameworkVersion: '0.20.0', codePrefix: 'ACME', scheduledProblems: [], ...patch,
});

const waitingFull: WaitingEntry[] = [
  { code: 'ACME-A1', kind: 'A', urgency: 'high', action: 'ok', escalate: false, since: dayStr(0), due: dayStr(-9), text: 'Merge pull request #12 (welcome screen) on acme/app.' },
  { code: 'ACME-A2', kind: 'A', urgency: 'normal', action: 'do', escalate: false, since: dayStr(3), due: dayStr(2), text: 'Create the `acme/site` repository on GitHub and send us the link.' },
  {
    code: 'ACME-D1', kind: 'D', urgency: 'normal', action: 'decide', escalate: false, since: dayStr(12),
    text: 'Which hosting plan for the docs site?',
    options: [
      { key: 'a', label: 'Free tier, custom domain later' },
      { key: 'b', label: 'Paid tier now' },
      { key: 'c', label: 'Self-host on the team server' },
    ],
  },
  { code: 'ACME-D2', kind: 'D', urgency: 'low', action: 'decide', escalate: false, since: dayStr(3), text: 'Should the newsletter be weekly or monthly?' },
  { code: 'ACME-A3', kind: 'A', urgency: null, action: null, escalate: false, since: dayStr(0), text: 'Review the draft of the launch post.' },
  { unparsed: '- Something the app could not read as an item' },
];

/** Parent and child items: a parent with three children, a {wait} group heading with one, and a plain item. */
const waitingGroups: WaitingEntry[] = [
  { code: 'ACME-A4', kind: 'A', urgency: 'high', action: 'ok', escalate: false, since: dayStr(5), text: 'Launch the beta once the items below are done.' },
  { code: 'ACME-A5', kind: 'A', urgency: 'normal', action: 'ok', escalate: false, since: dayStr(5), parent: 'ACME-A4', text: 'Approve the store copy in `docs/beta-copy.md`.' },
  {
    code: 'ACME-D4', kind: 'D', urgency: 'normal', action: 'decide', escalate: false, since: dayStr(4), parent: 'ACME-A4',
    text: 'Decide the beta price, see decision queue.',
    options: [{ key: 'a', label: 'Free during the beta' }, { key: 'b', label: '5 euro a month' }],
  },
  { code: 'ACME-A6', kind: 'A', urgency: 'low', action: 'do', escalate: false, since: dayStr(2), parent: 'ACME-A4', text: 'Send the invite list to the first ten testers.' },
  { code: 'ACME-D3', kind: 'D', urgency: 'normal', action: 'wait', escalate: false, since: dayStr(9), text: 'Pricing model decided (decision 0012); follow-ups below.' },
  { code: 'ACME-A7', kind: 'A', urgency: 'low', action: 'do', escalate: false, since: dayStr(1), parent: 'ACME-D3', text: 'Update the price in the store console, Pricing > Edit.' },
  { code: 'ACME-A8', kind: 'A', urgency: 'normal', action: 'do', escalate: false, since: dayStr(3), text: 'Create the `acme/site` repository on GitHub and send us the link.' },
];

/** Markdown in titles and bodies (bold, inline code, a link, an item and a decision reference) on a parent that asks, with nested children. */
const waitingMarkdown: WaitingEntry[] = [
  {
    code: 'ACME-A4', kind: 'A', urgency: 'high', action: 'ok', escalate: false, since: dayStr(5),
    title: 'Launch the **beta** from `main`',
    text: 'Once [the store copy](coa:item/ACME-A5) and [the beta price](coa:decision/12) are settled, follow [the launch notes](https://example.com/launch).',
  },
  { code: 'ACME-A5', kind: 'A', urgency: 'normal', action: 'ok', escalate: false, since: dayStr(5), parent: 'ACME-A4', title: 'Approve the **store copy**', text: 'The text is in `docs/beta-copy.md`.' },
  {
    code: 'ACME-D4', kind: 'D', urgency: 'normal', action: 'decide', escalate: false, since: dayStr(4), parent: 'ACME-A4',
    title: 'Decide the beta price', text: 'See [the pricing notes](https://example.com/pricing).',
    options: [{ key: 'a', label: 'Free during the beta' }, { key: 'b', label: '5 euro a month' }],
  },
  { code: 'ACME-A6', kind: 'A', urgency: 'low', action: 'do', escalate: false, since: dayStr(2), parent: 'ACME-A4', text: 'Send the invite list to the first ten testers.' },
  { code: 'ACME-A8', kind: 'A', urgency: 'normal', action: 'do', escalate: false, since: dayStr(3), title: 'Create the `acme/site` repository', text: 'Send us the **link** when it exists.' },
];

const tab = (tabId: string, agent: string, persona: string, role: string, patch: Partial<TabInfo> = {}): TabInfo => ({
  tabId, orgId: ORG, agent, persona, role, status: 'open', openedAt: ago(2 * DAY), closedAt: null, notePath: null, pendingWork: false, ...patch,
});

const entry = (id: string, kind: ThreadEntry['kind'], text: string, agoMs: number, patch: Partial<ThreadEntry> = {}): ThreadEntry => ({
  id, kind, author: kind === 'user' ? 'You' : kind === 'assistant' ? 'Ada' : '', text, time: ago(agoMs), ...patch,
});

const cosThread = (patch: Partial<ThreadInfo> = {}): ThreadInfo => ({
  orgId: ORG, threadId: 'cos', busy: false, handoffsWaiting: 0, activity: null,
  model: 'opus', effort: 'high', runChoice: { model: null, effort: null }, runDefaults: { model: 'opus', effort: 'high' }, modelTiers: ['opus', 'sonnet', 'haiku'], permissionMode: 'default',
  title: 'Ada (Chief of Staff)', speaker: 'Ada', entries: [], streaming: '', ...patch,
});

const tabThread = (tabId: string, who: string, role: string, patch: Partial<ThreadInfo> = {}): ThreadInfo => ({
  ...cosThread(), threadId: `tab:${tabId}`, title: `${who} (${role})`, speaker: who, ...patch,
});

const prereqOk: PrereqStatus = {
  claude: { found: true, path: '/usr/local/bin/claude', version: '2.1.330', supported: true, range: '>=2.1.326 <2.2.0' },
  signedIn: true,
  git: { found: true, version: '2.45.0', devToolsMissing: false },
  plugin: {
    state: 'ok', installed: '0.20.0', latest: '0.20.0', updateAvailable: false, hqFrameworkVersion: '0.20.0', orgUpdateAvailable: false,
    belowMinimum: false, minimum: '0.14.0', latestCheckFailed: false, dev: false, source: 'installed', bundledVersion: null, updateTarget: null,
  },
  checkedAt: ago(MIN),
};

const healthGreen: HealthStatus = {
  color: 'green', sentence: t('health.green'), hasRemote: true, ahead: 0, behind: 0, lastSyncAt: ago(5 * MIN),
  autoPushFailing: false, syncing: false, pushError: null,
};

const settingsBase: Settings = {
  permissionMode: 'default', permissionModeSource: 'hq-local', effort: 'high', effortSource: 'default', model: null, cosModel: 'opus',
  cosModelSource: 'org-yaml', orgYamlModel: 'opus', modelTiers: ['opus', 'sonnet', 'haiku'], autoPush: true, newSessionAfterMinutes: 30, renewSessionAtTokens: 150000, tips: true, chartShowSkills: false, timelineOpen: false, unreadableSettingsFile: null,
};

const sampleRules: PermissionRules = {
  hqAllow: [
    { rule: 'Bash(npm test)', dropped: false },
    { rule: 'Edit(/docs/**)', dropped: false },
    { rule: 'Read(/docs/**)', dropped: false },
    { rule: 'Bash(rm *)', dropped: true },
  ],
  savedAllow: [
    { rule: 'Bash(git push origin feat/x)', dropped: false },
    { rule: 'Bash(npm run build *)', dropped: false },
  ],
  deny: [
    { rule: 'Bash(git push --force *)', source: 'hq' },
    { rule: 'Edit(/.env)', source: 'hq' },
    { rule: 'Bash(curl *)', source: 'user' },
  ],
};

/** One org (ACME), CoS thread given, panel filled with a few items. */
function base(thread: ThreadInfo, patch: Partial<SceneState> = {}, viewPatch: Partial<OrgView> = {}): SceneState {
  const acme = orgSummary(ORG, 'ACME');
  return {
    orgs: [acme],
    activeOrgId: ORG,
    views: { [ORG]: emptyView(acme, { departments, waiting: waitingFull.slice(0, 3), ...viewPatch }) },
    threads: { [`${ORG}|cos`]: thread },
    tabs: { [ORG]: [] },
    prereq: prereqOk,
    health: healthGreen,
    settings: settingsBase,
    ...patch,
  };
}

// ---------- the CoS conversation used by the thread scenes ----------

const replyMd = [
  'Here is where things stand on the **onboarding flow**:',
  '',
  'The welcome screen is ready for review. What is left:',
  '',
  '- Max opens the pull request for the welcome screen',
  '- Lena checks the copy against the voice rules in `company/voice.md`',
  '- You decide [which hosting plan the docs site gets](coa:item/ACME-D1)',
  '',
  'The check Max runs before every PR looks like this:',
  '',
  '```sh',
  'npm run check',
  'git push origin feat/welcome',
  '```',
  '',
  'More detail is in the [roadmap notes](https://example.com/acme/roadmap).',
].join('\n');

const finishedTurn: ThreadEntry[] = [
  entry('e1', 'user', 'Where are we on the onboarding flow?', 30 * MIN),
  entry('e2', 'activity', t('activity.summary', { count: 5, time: '38 s' }), 29 * MIN, {
    steps: [
      { text: 'Reading state.md', detail: 'Read · company/state.md', durationMs: 1_000 },
      { text: 'Reading status.md', detail: 'Read · initiatives/onboarding-flow/status.md', durationMs: 2_000 },
      { text: 'Running a command', detail: 'Bash · git log', durationMs: 9_000 },
      { text: 'Checking GitHub', detail: 'Bash · gh issue', durationMs: 18_000 },
      { text: 'Searching the hq', detail: 'Grep · onboarding', durationMs: 8_000 },
    ],
    durationMs: 38_000,
  }),
  entry('e3', 'assistant', replyMd, 29 * MIN + 1000),
];

const runningEntries: ThreadEntry[] = [
  ...finishedTurn,
  entry('e4', 'user', 'Thanks. Anything blocking Lena this week?', 2 * MIN),
];

// Two Markdown tables: short columns beside one long text column (whole words must stay whole), and a table wider
// than the thread (it scrolls sideways instead of breaking words).
const tablesMd = [
  'Open items by code:',
  '',
  '| Code | Priority | Description |',
  '| --- | --- | --- |',
  '| ACME-A12 | normal | Merge the welcome screen pull request after Lena checks the copy against the voice rules, then tell the team in the weekly update so nobody is surprised by the new onboarding flow. |',
  '| ACME-D3 | high | Decide the hosting plan for the docs site before the release, because the custom domain needs a few days to be set up. |',
  '| ACME-A7 | low | Archive the old landing page. |',
  '',
  'And a wider one that does not fit the thread:',
  '',
  '| Code | Owner | Status | Priority | Opened | Updated | Due | Branch | Reviewer | Environment | Notes |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  '| ACME-A12 | Max | in review | normal | 2026-01-05 | 2026-01-09 | 2026-01-15 | feat/welcome-screen | Lena | staging | Waiting for the copy check |',
  '| ACME-D3 | Ada | open | high | 2026-01-06 | 2026-01-08 | 2026-01-12 | none | Max | production | Needs a decision |',
].join('\n');

// ---------- scenes ----------

const thread = (info: ThreadInfo): SceneState => base(info);

const healthScene = (name: string, health: HealthStatus): Scene => ({
  name,
  state: base(cosThread({ entries: finishedTurn }), { health }),
  steps: [{ click: { selector: sel.healthButton } }, { waitFor: sel.popover }],
});

const permissionRequest: AppEvent = permissionEvent('req-1', 'Bash', { command: 'git push origin feat/x' });

// What the main process builds for an Artifact publish: a plain summary and no "Always allow" proposal.
const artifactPermissionRequest: AppEvent = {
  type: 'permission',
  request: {
    requestId: 'req-2', orgId: ORG, threadId: 'cos', toolName: 'Artifact',
    input: { action: 'publish', file_path: '/work/report.html', title: 'Weekly report', icon: 'code' },
    summary: 'Publish the artifact "Weekly report"', rule: '',
  },
};

// A new scheduled task that names no connector: the card spells it out and warns, with no "Always allow".
const taskPermissionRequest: AppEvent = {
  type: 'permission',
  request: {
    requestId: 'req-3', orgId: ORG, threadId: 'cos', toolName: 'RemoteTrigger',
    input: {
      action: 'create',
      body: {
        name: 'Weekly report', cron_expression: '0 8 * * 1', enabled: true,
        job_config: { ccr: { events: [{ data: { message: { role: 'user', content: 'Write the weekly report from the notes folder and keep it under one page.' } } }] } },
      },
    },
    summary: 'Create a scheduled task: Weekly report', rule: '',
  },
};

const questionRequest: AppEvent = {
  type: 'permission',
  request: {
    requestId: 'req-2', orgId: ORG, threadId: 'cos', toolName: 'AskUserQuestion',
    input: {
      questions: [
        {
          question: 'Which release channel should the new build go to?', header: 'Channel', multiSelect: false,
          options: [
            { label: 'Beta (Recommended)', description: 'Testers get it first, easy to roll back' },
            { label: 'Stable', description: 'Everyone gets it right away' },
            { label: 'Internal only', description: 'Keep it to the team for now' },
          ],
        },
        {
          question: 'Which checks should run before it ships?', header: 'Checks', multiSelect: true,
          options: [
            { label: 'Lint', description: 'Style and type errors' },
            { label: 'Tests', description: 'The full test suite' },
            { label: 'Screenshots', description: 'Compare the main screens' },
          ],
        },
      ],
    },
    summary: 'Which release channel should the new build go to? (+1 more)', rule: '',
  },
};

const codeWrapMd = [
  'Here is the draft for the team update:',
  '',
  '```',
  'Hi team, quick update from ACME. The welcome screen is ready for review and Lena has checked the copy against the voice rules, so nothing blocks the release on the design side any more.',
  'Max will merge the pull request once the tests pass, and Ada will send the weekly summary to everyone on Friday, including the open decisions that still need an answer before the next planning session.',
  'If anything looks wrong, reply to this message and we will fix it before the end of the week, without waiting for the next release window to come around.',
  '```',
  '',
  'And the snippet:',
  '',
  '```ts',
  'function describeOpenItems(items: Item[]) {',
  '    if (items.length > 0) {',
  "        return items.map((item) => `${item.code} (${item.priority}): ${item.description} - owner ${item.owner}, due ${item.due}`).join('\\n');",
  '    }',
  '    return "";',
  '}',
  '```',
  '',
  'And a link with no spaces:',
  '',
  '```',
  'https://acme.example.com/docs/releases/2026/11/welcome-screen/review/checklist/ada-max-lena/final-copy-and-voice-rules-v2/index.html?ref=weekly-update&utm_source=thread&utm_medium=chat',
  '```',
].join('\n');

export function buildScenes(): Scene[] {
  const scenes: Scene[] = [];

  scenes.push({
    name: 'thread-live',
    state: {
      ...thread(cosThread({
        entries: runningEntries, busy: true,
        activity: { startedAt: ago(42_000), current: 'Reading state.md', steps: 3 },
      })),
      tip: { id: 'resume', text: 'Back after a pause? Ask for a summary of where things stand.', phrase: 'Resume' },
    },
    steps: [{ waitFor: sel.live }],
  });

  scenes.push({
    name: 'thread-table',
    state: thread(cosThread({ entries: [entry('t1', 'user', 'List the open items.', 3 * MIN), entry('t2', 'assistant', tablesMd, 2 * MIN)] })),
    steps: [{ wait: 400 }],
  });

  // Long lines in fenced code blocks wrap inside the bubble: prose, an indented snippet, a token with no spaces.
  // The narrow variants use the app's minimum window width (960 px, `minWidth` in src/main/index.ts).
  const codeWrapCos = thread(cosThread({ entries: [entry('t1', 'user', 'Draft the team update.', 3 * MIN), entry('t2', 'assistant', codeWrapMd, 2 * MIN)] }));
  const codeWrapDept = base(cosThread({ entries: finishedTurn }), {
    tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering')] },
    threads: {
      [`${ORG}|cos`]: cosThread({ entries: finishedTurn }),
      [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', {
        entries: [entry('m1', 'user', 'Draft the team update.', 3 * MIN), entry('m2', 'assistant', codeWrapMd, 2 * MIN)],
      }),
    },
  });
  for (const [suffix, width] of [['', undefined], ['-narrow', 960]] as const) {
    scenes.push({ name: `thread-code-wrap${suffix}`, state: codeWrapCos, steps: [{ wait: 400 }], ...(width ? { width } : {}) });
    scenes.push({
      name: `dept-code-wrap${suffix}`, state: codeWrapDept,
      steps: [{ click: { selector: sel.tab, text: 'Max', index: 0 } }, { wait: 400 }], ...(width ? { width } : {}),
    });
  }

  scenes.push({
    name: 'thread-done-expanded',
    state: thread(cosThread({ entries: finishedTurn })),
    steps: [{ click: { selector: sel.activitySummary, index: -1 } }, { waitFor: '.ds-turn-activity__fold.is-open .ds-turn-activity__step' }, { wait: 400 }],
  });

  scenes.push({
    name: 'thread-permission',
    state: thread(cosThread({
      entries: runningEntries, busy: true,
      activity: { startedAt: ago(42_000), current: 'Sending to GitHub', steps: 3 },
    })),
    events: [permissionRequest],
    steps: [{ waitFor: sel.permissionCard }],
  });

  scenes.push({
    name: 'thread-permission-artifact',
    state: thread(cosThread({
      entries: runningEntries, busy: true,
      activity: { startedAt: ago(42_000), current: 'Publishing the artifact Weekly report', steps: 3 },
    })),
    events: [artifactPermissionRequest],
    steps: [{ waitFor: sel.permissionCard }],
  });

  scenes.push({
    name: 'thread-permission-scheduled',
    state: thread(cosThread({
      entries: runningEntries, busy: true,
      activity: { startedAt: ago(42_000), current: 'Setting up a scheduled task', steps: 3 },
    })),
    events: [taskPermissionRequest],
    steps: [{ waitFor: sel.permissionCard }],
  });

  scenes.push({
    name: 'thread-question',
    state: thread(cosThread({
      entries: runningEntries, busy: true,
      activity: { startedAt: ago(42_000), current: 'Asking you a question', steps: 3 },
    })),
    events: [questionRequest],
    steps: [{ waitFor: sel.questionCard }],
  });

  scenes.push({
    name: 'thread-streaming',
    state: thread(cosThread({
      entries: runningEntries, busy: true,
      activity: { startedAt: ago(20_000), current: null, steps: 2 },
      streaming: 'Lena has one open question on the **palette**: the dark variant of the accent colour fails the contrast check, so she proposes two options and',
    })),
    steps: [{ waitFor: sel.live }],
  });

  // A thread longer than the window with a turn running: the live line's screen-reader copy once stretched the
  // window below the composer. The harness fails any scene whose document is taller than the window.
  const longThread = [0, 1, 2].flatMap((n) => finishedTurn.map((e) => ({ ...e, id: `${e.id}-${n}` })));
  scenes.push({
    name: 'thread-long-live',
    state: thread(cosThread({
      entries: [...longThread, ...runningEntries.map((e) => ({ ...e, id: `${e.id}-l` }))], busy: true,
      activity: { startedAt: ago(42_000), current: 'Reading state.md', steps: 3 },
    })),
    steps: [{ waitFor: sel.live }],
  });
  scenes.push({
    name: 'thread-long-streaming',
    state: thread(cosThread({
      entries: [...longThread, ...runningEntries.map((e) => ({ ...e, id: `${e.id}-s` }))], busy: true,
      activity: { startedAt: ago(20_000), current: null, steps: 2 },
      streaming: 'Lena has one open question on the **palette**: the dark variant of the accent colour fails the contrast check, so she proposes two options and',
    })),
    steps: [{ waitFor: sel.live }],
  });

  // The reader scrolled up while a reply arrived: "Jump to latest" with the new-content dot.
  scenes.push({
    name: 'thread-jump-latest',
    state: thread(cosThread({ entries: [...longThread, ...runningEntries.map((e) => ({ ...e, id: `${e.id}-j` }))] })),
    steps: [
      // The mock's getThread is async: scroll only once the entries are rendered, or the scroll lands on an empty box.
      { waitFor: sel.threadRow },
      { scroll: { selector: sel.threadBody, to: 'top' } },
      { wait: 300 },
      { emit: { type: 'thread-entry', orgId: ORG, threadId: 'cos', entry: entry('e-new', 'assistant', 'Nothing blocks Lena this week. She is waiting for your answer on [the hosting plan](coa:item/ACME-D1) before she starts the docs site.', 0) } },
      { waitFor: sel.jumpDot },
    ],
  });

  scenes.push({
    name: 'thread-error',
    state: thread(cosThread({
      entries: [
        entry('e1', 'user', 'Please open the issue for the welcome screen.', 5 * MIN),
        entry('e2', 'error', 'Could not reach GitHub: the request timed out.', 4 * MIN),
        entry('e3', 'user', 'Try again.', 3 * MIN),
        entry('e4', 'error', t('thread.processExited'), 2 * MIN),
      ],
    })),
    steps: [],
  });

  scenes.push({
    name: 'thread-failed',
    state: thread(cosThread({
      entries: [
        entry('e1', 'user', 'Please open the issue for the welcome screen.', 5 * MIN),
        entry('e2', 'activity', t('activity.summary', { count: 3, time: '12 s' }), 4 * MIN, {
          steps: [
            { text: 'Reading state.md', detail: 'Read · company/state.md', durationMs: 1_000 },
            { text: 'Checking GitHub', detail: 'Bash · gh issue', durationMs: 4_000 },
            { text: 'Opening an issue on GitHub', detail: 'Bash · gh issue', durationMs: 7_000, failed: true },
          ],
          durationMs: 12_000,
        }),
        entry('e3', 'error', 'Could not reach GitHub: the request timed out.', 4 * MIN - 1000),
      ],
    })),
    steps: [{ click: { selector: sel.activitySummary, index: -1 } }, { waitFor: '.ds-turn-activity__fold.is-open .ds-turn-activity__step.is-failed' }, { wait: 400 }],
  });

  scenes.push({
    name: 'thread-reply-quotes',
    state: thread(cosThread({
      entries: [
        entry('q1', 'user', 'Which launch date did we agree on?\nI need it for the announcement.', 9 * MIN),
        entry('q2', 'user', 'Also, who owns the press list?', 8 * MIN),
        entry('q3', 'assistant', 'We agreed on the first Tuesday of March. The press list is owned by Lena.', 7 * MIN, { answers: ['q1', 'q2'] }),
        entry('q4', 'user', 'Draft the announcement title.', 6 * MIN),
        entry('q5', 'user', 'Keep it under ten words.', 5 * MIN),
        entry('q6', 'user', 'And no exclamation marks.', 4 * MIN),
        entry('q7', 'assistant', 'Title: "Launching in March, built for small teams".', 3 * MIN, { answers: ['q4', 'q5', 'q6'] }),
      ],
    })),
    steps: [{ wait: 300 }],
  });

  scenes.push({
    name: 'thread-empty',
    state: thread(cosThread()),
    steps: [],
  });

  scenes.push({
    name: 'thread-reply',
    state: base(cosThread({ entries: finishedTurn }), {}, { waiting: waitingFull }),
    steps: [{ click: { selector: sel.replyButton, text: 'Reply', index: 0 } }, { waitFor: sel.replyChip }, { wait: 200 }],
  });

  scenes.push({
    name: 'composer-mode',
    state: thread(cosThread({ entries: finishedTurn, permissionMode: 'acceptEdits' })),
    steps: [],
  });

  scenes.push({
    name: 'composer-mode-menu',
    state: thread(cosThread({ entries: finishedTurn, permissionMode: 'acceptEdits' })),
    steps: [{ click: { selector: '.ds-composer__selects > button' } }, { waitFor: '.ds-menu' }, { wait: 300 }],
  });

  // Switching to Auto mode asks first, inline under the composer.
  scenes.push({
    name: 'composer-auto-confirm',
    state: thread(cosThread({ entries: finishedTurn, permissionMode: 'acceptEdits' })),
    steps: [{ click: { selector: '.ds-composer__selects > button' } }, { waitFor: '.ds-menu' }, { click: { selector: '.ds-menu__item', text: 'Auto mode' } }, { waitFor: '.ds-confirm-bar' }, { wait: 300 }],
  });

  scenes.push({
    name: 'composer-mode-pending',
    state: thread(cosThread({ entries: finishedTurn, permissionMode: 'plan', runPending: true })),
    steps: [],
  });

  // Two images pasted into the composer, then an empty file dropped on it: the error line under the box.
  scenes.push({
    name: 'composer-images',
    state: thread(cosThread({ entries: finishedTurn })),
    steps: [
      { files: { event: 'paste', selector: sel.composer, items: [
        { name: 'first.png', type: 'image/png', data: pngBase64(96, 64, [56, 189, 248]) },
        { name: 'second.png', type: 'image/png', data: pngBase64(64, 96, [167, 139, 250]) },
      ] } },
      { files: { event: 'drop', selector: '.ds-composer', items: [{ name: 'notes.txt', type: 'text/plain', data: '' }] } },
      { waitFor: '.ds-composer__error' },
      { wait: 200 },
    ],
  });

  // A user message with an image above its text, and a second one whose image is gone from the store.
  scenes.push({
    name: 'thread-image',
    state: base(
      cosThread({
        entries: [
          entry('i1', 'user', 'Here is the mock-up of the welcome screen. Does the spacing match the brand rules?', 4 * MIN, { images: [{ id: 'a'.repeat(64), mediaType: 'image/png' }] }),
          entry('i2', 'assistant', 'The **spacing** follows the 8 px grid. The heading is one step too large against the voice rules.', 3 * MIN),
          entry('i3', 'user', 'And this older one?', 2 * MIN, { images: [{ id: 'b'.repeat(64), mediaType: 'image/png' }] }),
        ],
      }),
      { images: { ['a'.repeat(64)]: `data:image/png;base64,${pngBase64(320, 200, [52, 211, 153])}` } },
    ),
    steps: [{ waitFor: '.ds-image-attachment--message img' }, { wait: 300 }],
  });

  // Three images pasted into the composer, then the second one opened in the lightbox ("2 of 3").
  const threeImages = [
    { name: 'first.png', type: 'image/png', data: pngBase64(320, 200, [56, 189, 248]) },
    { name: 'second.png', type: 'image/png', data: pngBase64(240, 320, [167, 139, 250]) },
    { name: 'third.png', type: 'image/png', data: pngBase64(300, 300, [52, 211, 153]) },
  ];
  scenes.push({
    name: 'composer-images-three',
    state: thread(cosThread({ entries: finishedTurn })),
    steps: [{ files: { event: 'paste', selector: sel.composer, items: threeImages } }, { waitFor: '.ds-image-attachment img' }, { wait: 200 }],
  });
  scenes.push({
    name: 'composer-lightbox',
    state: thread(cosThread({ entries: finishedTurn })),
    steps: [
      { files: { event: 'paste', selector: sel.composer, items: threeImages } },
      { waitFor: '.ds-image-attachment__open' },
      { click: { selector: '.ds-image-attachment__open', index: 1 } },
      { waitFor: '.ds-lightbox__counter' },
      { wait: 300 },
    ],
  });

  // A user message with four images: 140 px tiles in two columns.
  scenes.push({
    name: 'thread-images-grid',
    state: base(
      cosThread({
        entries: [
          entry('g1', 'user', 'Here are four variants of the welcome screen. Which one reads best?', 4 * MIN, {
            images: ['a', 'b', 'c', 'd'].map((c) => ({ id: c.repeat(64), mediaType: 'image/png' })),
          }),
          entry('g2', 'assistant', 'The second one: the heading and the button have the clearest contrast.', 3 * MIN),
        ],
      }),
      {
        images: {
          ['a'.repeat(64)]: `data:image/png;base64,${pngBase64(320, 200, [56, 189, 248])}`,
          ['b'.repeat(64)]: `data:image/png;base64,${pngBase64(240, 320, [167, 139, 250])}`,
          ['c'.repeat(64)]: `data:image/png;base64,${pngBase64(300, 300, [52, 211, 153])}`,
          ['d'.repeat(64)]: `data:image/png;base64,${pngBase64(200, 320, [251, 191, 36])}`,
        },
      },
    ),
    steps: [{ waitFor: '.ds-attachment-list--grid .ds-image-attachment--message img' }, { wait: 300 }],
  });

  // Sent attachments beside their text: the right edges of the attachments, the bubble and the column (`-edges.json`).
  {
    const id = (c: string): string => c.repeat(64);
    const img = (c: string) => ({ id: id(c), mediaType: 'image/png' as const });
    const png = (w: number, h: number, rgb: [number, number, number]): string => `data:image/png;base64,${pngBase64(w, h, rgb)}`;
    const long = 'This is the welcome screen as it stands today. Please look at the spacing between the heading and the button, at the contrast of the second line, and at how the picture sits next to the text on a narrow window. Then tell me what you would change first.';
    const edges = `(() => { const r = (e) => e ? Math.round(e.getBoundingClientRect().right * 10) / 10 : null; return { window: window.innerWidth, sidePanel: document.querySelector('.side-panel')?.getBoundingClientRect().width ?? 0, messages: [...document.querySelectorAll('.ds-chat-message--you')].map((m) => ({ text: (m.querySelector('.ds-chat-message__bubble')?.textContent ?? '').slice(0, 40), column: r(m.querySelector('.ds-chat-message__col')), bubble: r(m.querySelector('.ds-chat-message__bubble')), quote: r(m.querySelector('.ds-reply-quotes')), attachments: [...m.querySelectorAll('.ds-attachment-list')].map((l) => ({ list: r(l), rightmostItem: Math.max(...[...l.querySelectorAll('.ds-image-attachment, .ds-attachment')].map(r)) })) })) }; })()`;
    scenes.push({
      name: 'thread-sent-images',
      height: 1900,
      state: base(
        cosThread({
          entries: [
            entry('s1', 'user', 'One picture, short text.', 9 * MIN, { images: [img('a')] }),
            entry('s2', 'user', 'Several pictures to compare.', 8 * MIN, { images: [img('a'), img('b'), img('c')] }),
            entry('s3', 'user', 'The brief, as a file.', 7 * MIN, { files: [{ id: id('f'), name: 'launch-brief.pdf', size: 48_000, kind: 'pdf' }] }),
            entry('s4', 'user', '', 6 * MIN, { images: [img('b')] }),
            entry('s5', 'user', long, 5 * MIN, { images: [img('a')] }),
            entry('s6', 'assistant', 'The heading is one step too large. The rest follows the grid.', 4 * MIN),
            entry('s7', 'user', 'Like this one?', 3 * MIN, { images: [img('c')], quote: { entryId: 's6', author: 'Ada', time: ago(4 * MIN), text: 'The heading is one step too large.' } }),
          ],
        }),
        { images: { [id('a')]: png(320, 200, [52, 211, 153]), [id('b')]: png(240, 320, [167, 139, 250]), [id('c')]: png(300, 300, [56, 189, 248]) } },
      ),
      steps: [{ waitFor: '.ds-image-attachment--message img' }, { wait: 800 }, { measure: { as: 'edges', script: edges } }],
    });
  }

  scenes.push({
    name: 'thread-handoff',
    state: thread(cosThread({
      entries: [
        entry('e1', 'user', 'Ask Max to prepare the release checklist.', 40 * MIN),
        entry('e2', 'handoff', t('thread.handoffCard', { persona: 'Max', title: 'Release checklist is ready for review' }), 5 * MIN),
        entry('e3', 'assistant', 'Max finished the **release checklist**. I filed it under `initiatives/first-release/` and added one item for you: ACME-A1.', 4 * MIN),
      ],
    })),
    steps: [],
  });

  scenes.push({
    name: 'panel-waiting',
    state: base(
      cosThread({ entries: finishedTurn }),
      {
        tabs: {
          [ORG]: [
            tab('t-old', 'max', 'Max', 'Engineering', { status: 'closed', openedAt: ago(9 * DAY), closedAt: ago(8 * DAY), notePath: 'inbox/2026-11-10-max-ci.md' }),
          ],
        },
      },
      { waiting: waitingFull },
    ),
    steps: [],
  });

  // Rubric 6: keyboard focus (real Tab key events) and the hover state of a waiting card button.
  const focusState = base(cosThread({ entries: finishedTurn }), {}, { waiting: waitingFull });
  scenes.push({
    name: 'focus-waiting',
    state: focusState,
    steps: [{ focus: { selector: sel.waitingApprove, text: 'Approve' } }],
  });
  scenes.push({
    name: 'hover-waiting',
    state: focusState,
    steps: [{ hover: { selector: sel.waitingApprove, text: 'Approve' } }],
  });
  scenes.push({
    name: 'focus-tab',
    state: focusState,
    steps: [{ focus: { selector: sel.tab } }],
  });
  scenes.push({
    name: 'focus-org',
    state: focusState,
    steps: [{ focus: { selector: sel.orgIcon } }],
  });
  scenes.push({
    name: 'focus-button',
    state: base(cosThread({ entries: finishedTurn }), {
      // With no work to hand over the button is disabled, and Tab skips it.
      tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering', { pendingWork: true })] },
      threads: {
        [`${ORG}|cos`]: cosThread({ entries: finishedTurn }),
        [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { entries: [entry('m1', 'user', 'Fix the flaky test in the welcome screen.', 3 * MIN), entry('m2', 'assistant', 'Fixed. The test no longer depends on the clock.', 2 * MIN, { author: 'Max' })] }),
      },
    }),
    steps: [{ click: { selector: sel.tab, text: 'Max', index: 0 } }, { waitFor: sel.headButton }, { focus: { selector: sel.headButton } }],
  });

  // The side panel is taller than the window: a second shot scrolled to the bottom shows the departments.
  // Looked up by name: scenes added in between must not change what this shot shows.
  const panelScene = scenes.find((x) => x.name === 'panel-waiting')!;
  scenes.push({
    name: 'panel-lower',
    state: panelScene.state,
    steps: [{ scroll: { selector: sel.sidePanel, to: 'bottom' } }, { wait: 300 }],
  });

  scenes.push({
    name: 'panel-hidden',
    state: panelScene.state,
    steps: [{ click: { selector: sel.panelToggle } }, { wait: 700 }],
  });

  // Departments: Max has an open chat that is running (teal dot), Lena is handing over; a closed chat (t3) shows nowhere.
  scenes.push({
    name: 'panel-departments',
    state: base(
      cosThread({ entries: finishedTurn }),
      {
        tabs: {
          [ORG]: [
            tab('t1', 'max', 'Max', 'Engineering', { openedAt: ago(40 * MIN) }),
            tab('t3', 'max', 'Max', 'Engineering', { status: 'closed', openedAt: ago(9 * DAY), closedAt: ago(8 * DAY), notePath: 'inbox/2026-11-10-max-ci.md' }),
            tab('t4', 'lena', 'Lena', 'Design and brand', { status: 'handing-over', openedAt: ago(5 * MIN) }),
          ],
        },
        threads: {
          [`${ORG}|cos`]: cosThread({ entries: finishedTurn }),
          [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { busy: true, activity: { startedAt: ago(30_000), current: 'Running the tests', steps: 2 } }),
          [`${ORG}|tab:t4`]: tabThread('t4', 'Lena', 'Design and brand'),
        },
      },
      { waiting: waitingFull.slice(0, 2) },
    ),
    steps: [{ scroll: { selector: sel.sidePanel, to: 'bottom' } }, { wait: 400 }],
  });

  // Long texts: a waiting item (3 lines, expanded by the first "Show more").
  scenes.push({
    name: 'panel-showmore',
    state: base(
      cosThread({ entries: finishedTurn }),
      {},
      {
        waiting: [{
          code: 'ACME-A9', kind: 'A', title: 'Merge the sign-in change', urgency: 'normal', action: 'ok', escalate: false, since: dayStr(5),
          text: 'Merge pull request #31 on acme/app. It changes the sign-in flow, adds two screens, removes the old token helper and touches the release script, so please read the description before you approve it, and check that the new copy matches the voice rules.',
        }],
      },
    ),
    steps: [{ click: { selector: sel.showMore, index: 0 } }, { wait: 400 }],
  });

  // A waiting card in its 4 s undo window: "Approving…", Undo and the bar shrinking.
  // An unparsed waiting line: its quiet Reply opens the chief of staff tab with the chip "Replying to:" and the raw line.
  scenes.push({
    name: 'panel-unparsed-reply',
    state: base(cosThread({ entries: finishedTurn }), {}, { waiting: waitingFull }),
    steps: [{ click: { selector: sel.unparsedReply, text: 'Reply' } }, { waitFor: sel.replyChip }, { wait: 300 }],
  });

  // A decide item with an option label over 32 characters: the options are listed as text, each with an "Option a" button.
  scenes.push({
    name: 'panel-long-options',
    state: base(cosThread({ entries: finishedTurn }), {}, {
      waiting: [
        {
          code: 'ACME-D3', kind: 'D', urgency: 'high', action: 'decide', escalate: false, since: dayStr(2),
          text: 'How should we handle the launch announcement?',
          options: [
            { key: 'a', label: 'Announce on **launch day** with the full changelog and a short demo video' },
            { key: 'b', label: 'Announce a week later' },
            { key: 'c', label: 'Skip the announcement and only update the `README`' },
          ],
        },
        waitingFull[2],
      ],
    }),
    steps: [{ wait: 300 }],
  });

  // Focus view of "Waiting on you": an {ok} item, a decide item with a long card, and the empty deck.
  const openFocus: Step[] = [{ click: { selector: sel.focusOpen } }, { waitFor: sel.focusSheet }, { wait: 400 }];
  scenes.push({
    name: 'waiting-focus-ok',
    state: base(cosThread({ entries: finishedTurn }), {}, { waiting: waitingFull }),
    steps: openFocus,
  });
  const longCard: WaitingEntry = {
    code: 'ACME-D7', kind: 'D', urgency: 'high', action: 'decide', escalate: true, since: dayStr(7),
    text: 'Which hosting plan for the docs site? See https://github.com/acme/app/issues/41 for the traffic numbers and [the pricing page](https://example.com/pricing).',
    options: [
      { key: 'a', label: 'Free tier with a custom domain added later, once the launch is done and the traffic is known' },
      { key: 'b', label: 'Paid tier now, so the docs stay fast during the launch week and nobody has to migrate afterwards' },
      { key: 'c', label: 'Self-host on the team server' },
    ],
    card: {
      context: 'The docs site goes live with the launch.\n\n- Expected traffic: 2,000 visits a day for the first week.\n- The free tier caps at 1,000 visits a day.\n- Moving later means one afternoon of work and a short outage.\n\nThe team server has spare room but nobody is on call for it at night.',
      options: [
        { key: 'a', label: 'Free tier with a custom domain added later, once the launch is done and the traffic is known' },
        { key: 'b', label: 'Paid tier now, so the docs stay fast during the launch week and nobody has to migrate afterwards' },
        { key: 'c', label: 'Self-host on the team server' },
      ],
      recommendation: '(b): the cost is small next to an outage during the launch week.\n\nRevisit after a month with real traffic numbers.',
      proposedBy: 'Max',
      escalate: true,
    },
  };
  scenes.push({
    name: 'waiting-focus-decide',
    state: base(cosThread({ entries: finishedTurn }), {}, { waiting: [longCard, ...waitingFull.slice(0, 2)] }),
    steps: openFocus,
  });
  scenes.push({
    name: 'waiting-focus-empty',
    state: base(cosThread({ entries: finishedTurn }), {}, { waiting: [waitingFull[0]] }),
    steps: [...openFocus, { click: { selector: `${sel.focusSheet} button`, text: 'Approve' } }, { wait: 400 }],
  });

  // Parent and child items: groups collapsed with their child count, one expanded, and the focus view on a child.
  const groupsState = base(cosThread({ entries: finishedTurn }), {}, { waiting: waitingGroups });
  scenes.push({
    name: 'panel-waiting-groups',
    state: groupsState,
    steps: [{ wait: 300 }],
  });
  scenes.push({
    name: 'panel-waiting-groups-open',
    state: groupsState,
    steps: [{ click: { selector: sel.groupToggle } }, { wait: 400 }],
  });
  // The detail of a `{wait}` group heading: a click on its card. With a text under the title, and with none
  // but a due date, as a generated heading has.
  const groupDetail = (name: string, head: Partial<Extract<WaitingEntry, { code: string }>>) =>
    scenes.push({
      name,
      state: base(cosThread({ entries: finishedTurn }), {}, {
        waiting: [
          { code: 'ACME-A20', kind: 'A', urgency: 'normal', action: 'wait', escalate: false, since: dayStr(9), title: 'Beta launch', text: '', ...head },
          { code: 'ACME-A21', kind: 'A', urgency: 'normal', action: 'ok', escalate: false, since: dayStr(5), parent: 'ACME-A20', title: 'Approve the store copy', text: '', due: dayStr(-4) },
          { code: 'ACME-D7', kind: 'D', urgency: 'normal', action: 'decide', escalate: false, since: dayStr(4), parent: 'ACME-A20', title: 'Decide the price for the first ten testers, and whether it holds after the beta', text: '' },
          { code: 'ACME-A22', kind: 'A', urgency: 'low', action: 'do', escalate: false, since: dayStr(2), parent: 'ACME-A20', text: 'Send the invite list to the testers.' },
        ],
      }),
      steps: [{ click: { selector: '.ds-waiting-card__title-button', text: 'Beta launch' } }, { waitFor: '.group-detail' }, { wait: 600 }],
    });
  groupDetail('waiting-group-detail', { text: 'The testers get the build once the store page and the price are settled. See `docs/beta.md`.' });
  groupDetail('waiting-group-detail-due', { due: dayStr(-12) });
  // The same items with streams: the labels and the filter chips, and the label on a slide. The colors are preset (the app
  // keeps them per org on the computer), so each stream has the same one in every scene.
  const streamRow = (slug: string, title: string) => ({ slug, title, line: `Where ${title} stands.`, lineAsOf: dayStr(2), opened: dayStr(40), lastEvent: dayStr(2) });
  const streamsOf = (names: Record<string, string>): StreamsInfo => ({
    state: 'ready', everOpened: true, topicCount: 12, topicStreams: [], readOnly: false, find: EMPTY_STREAM_FIND, dismissed: false,
    open: Object.entries(names).map(([slug, title]) => streamRow(slug, title)),
    aliases: Object.fromEntries(Object.keys(names).map((slug) => [slug, slug])),
  });
  const withStreams = (names: Record<string, string>, waiting: WaitingEntry[]): SceneState =>
    base(cosThread({ entries: finishedTurn }), { streams: { info: streamsOf(names) } }, { waiting, hasStreams: true });
  const colorsOf = (slugs: string[]): Record<string, string> => ({
    'coa.streamColors.acme': JSON.stringify(Object.fromEntries(slugs.map((slug, i) => [slug, ['blue', 'pink', 'lime', 'fuchsia', 'navy', 'plum'][i] ?? null]))),
  });
  const chip = (text: string): Step => ({ click: { selector: '.ds-stream-filter__row .ds-stream-chip', text } });
  const more: Step = { click: { selector: '.ds-stream-filter__row [data-chip="more"]:not([data-ghost])' } };
  const moreOption = (text: string): Step => ({ click: { selector: '.ds-stream-filter__options label', text } });
  const tagged = { waitFor: '.ds-waiting-card .ds-chip--action' };

  // Nine items in seven streams (one more than there are colors) and one with no stream.
  const nineNames = {
    'beta-launch': 'Beta launch', 'holiday-website': 'Holiday website launch', hiring: 'Hiring', 'office-move': 'Office move',
    'spring-newsletter': 'Spring newsletter', 'customer-interviews': 'Customer interviews', 'supplier-contracts': 'Supplier contracts',
  };
  const ask = (code: string, stream: string | undefined, days: number, title: string, text: string, patch: Partial<Extract<WaitingEntry, { code: string }>> = {}): WaitingEntry =>
    ({ code, kind: 'A', urgency: 'normal', action: 'ok', escalate: false, since: dayStr(days), title, text, ...(stream ? { stream } : {}), ...patch });
  const nine: WaitingEntry[] = [
    ask('ACME-A1', 'holiday-website', 3, 'Approve the new home page', 'The final draft is ready for a last read before it goes out.', { urgency: 'high' }),
    ask('ACME-A2', 'beta-launch', 3, 'Send the beta invites', 'The list and the message are ready to go out.', { urgency: 'high' }),
    ask('ACME-D1', 'office-move', 1, 'Pick the moving day', 'Both days work for the movers.', { kind: 'D', action: 'decide', options: [{ key: 'a', label: 'Friday' }, { key: 'b', label: 'Monday' }] }),
    ask('ACME-A3', 'beta-launch', 0, 'Try the sign-up page', 'Go through it once and note what feels slow.', { action: 'do', urgency: 'low' }),
    ask('ACME-A4', 'hiring', 2, 'Read the two applications', 'Both are in the shared folder.', { action: 'do' }),
    ask('ACME-A5', 'spring-newsletter', 0, 'Approve the newsletter', 'It goes out on Monday.'),
    ask('ACME-A6', 'customer-interviews', 0, 'Pick the interview times', 'Five people said yes.', { action: 'do' }),
    ask('ACME-A7', 'supplier-contracts', 0, 'Sign the renewal', 'The terms did not change.', { action: 'do' }),
    ask('ACME-A8', undefined, 0, 'Order the new badges', 'The current ones run out this month.'),
  ];
  const nineScene = (name: string, width: string, steps: Step[], height = 1100): Scene => ({
    name, state: withStreams(nineNames, nine), height, steps: [tagged, { wait: 300 }, ...steps],
    storage: { 'coa.sideWidth': width, ...colorsOf(Object.keys(nineNames)) },
  });
  // Two chips on, the second one picked from "+N" when the row has no place for it.
  const betaAndOffice: Step[] = [chip('Beta launch'), { wait: 200 }, more, { wait: 300 }, moreOption('Office move'), { wait: 200 }, more, { wait: 300 }];

  // A group whose items are in different streams, opened.
  const groupNames = {
    'beta-launch': 'Beta launch', 'holiday-website': 'Holiday website launch', hiring: 'Hiring', 'office-move': 'Office move', 'supplier-contracts': 'Supplier contracts',
  };
  const ofStream: Record<string, string> = { 'ACME-A4': 'beta-launch', 'ACME-A5': 'holiday-website', 'ACME-D4': 'office-move', 'ACME-A6': 'hiring', 'ACME-A7': 'supplier-contracts' };
  const groupItems = waitingGroups.map((w) => ('code' in w && ofStream[w.code] ? { ...w, stream: ofStream[w.code] } : w));

  const longNames = {
    'fornitori': 'Rinnovo del contratto con i fornitori di zona', 'beta-scuole': 'Lancio della versione beta per le scuole', 'ufficio': 'Ricerca del nuovo ufficio in centro',
  };
  const longItems: WaitingEntry[] = [
    ask('ACME-A1', 'fornitori', 3, 'Approve the renewal', 'The new prices are in the note.', { urgency: 'high' }),
    ask('ACME-A2', 'beta-scuole', 2, 'Pick the first schools', 'Three have asked to join.', { action: 'do', urgency: 'low' }),
    ask('ACME-A3', 'ufficio', 1, 'Visit the two offices', 'Both are free on Friday.', { action: 'do' }),
    ask('ACME-A4', 'fornitori', 0, 'Read the draft', 'A short one.'),
    ask('ACME-A5', undefined, 0, 'Order the new badges', 'The current ones run out this month.'),
  ];

  scenes.push(
    { name: 'panel-waiting-stream-tags', state: withStreams(groupNames, groupItems), height: 1500, storage: colorsOf(Object.keys(groupNames)), steps: [tagged, { click: { selector: sel.groupToggle } }, { wait: 500 }] },
    nineScene('panel-waiting-streams', '300', betaAndOffice),
    nineScene('panel-waiting-streams-256', '256', betaAndOffice, 1150),
    nineScene('panel-waiting-streams-more', '300', [chip('Beta launch'), { wait: 200 }, more, { wait: 500 }]),
    nineScene('waiting-focus-stream', '300', [chip('Beta launch'), { wait: 200 }, chip('Holiday website launch'), { wait: 300 }, ...openFocus], 820),
    {
      name: 'panel-waiting-streams-long-names', state: withStreams(longNames, longItems), height: 1100,
      storage: { 'coa.sideWidth': '256', ...colorsOf(Object.keys(longNames)) },
      steps: [tagged, { wait: 300 }, chip('Rinnovo del contratto'), { wait: 400 }],
    },
  );
  // Markdown in titles and bodies, and the children nested in their parent card (the toggle opens them).
  const markdownState = base(cosThread({ entries: finishedTurn }), {}, { waiting: waitingMarkdown });
  scenes.push({
    name: 'panel-waiting-nested-markdown',
    state: markdownState,
    steps: [{ click: { selector: sel.groupToggle } }, { wait: 500 }],
  });
  scenes.push({
    name: 'waiting-focus-markdown-title',
    state: markdownState,
    steps: openFocus,
  });
  scenes.push({
    name: 'waiting-focus-child',
    state: groupsState,
    steps: [...openFocus, { click: { selector: sel.focusNext } }, { wait: 400 }],
  });

  scenes.push({
    name: 'panel-undo',
    state: panelScene.state,
    steps: [{ click: { selector: sel.waitingApprove, text: 'Approve' } }, { wait: 1500 }],
    settleMs: 100,
  });

  scenes.push(healthScene('health-green', healthGreen));
  scenes.push(healthScene('health-syncing', {
    ...healthGreen, color: 'yellow', sentence: t('health.syncing.sentence'), ahead: 2, behind: 1, syncing: true,
  }));
  scenes.push(healthScene('health-yellow', {
    ...healthGreen, color: 'yellow', sentence: tn('health.yellow.ahead', 2), ahead: 2, behind: 0,
    droppedRules: { local: ['Bash(python *)', 'Bash(rm *)', 'WebFetch'], project: [] },
  }));
  // Ignored saved rules are informational: the indicator stays healthy. Collapsed: one line, Show and Clean up.
  const longRule = 'Bash(git -C /Users/someone/work/acme-hq log --since=2026-01-01 --pretty=format:%h --author=ada --no-merges -- company/state.md)';
  const ignored = {
    local: ['Bash(python *)', 'Bash(rm *)', 'WebFetch', longRule, 'Bash(sh -c *)', 'mcp__acme__send'],
    project: ['Bash(rm -rf build)', 'Bash(git push origin main)'],
  };
  const rulesHealth: HealthStatus = { ...healthGreen, droppedRules: ignored };
  scenes.push(healthScene('health-rules', rulesHealth));
  {
    const rules = healthScene('health-rules', rulesHealth);
    const pop = sel.popover;
    scenes.push({ ...rules, name: 'health-rules-shown', steps: [...rules.steps, { click: { selector: `${pop} button`, text: 'Show' } }, { wait: 300 }] });
    scenes.push({ ...rules, name: 'health-rules-confirm', steps: [...rules.steps, { click: { selector: `${pop} button`, text: 'Show' } }, { click: { selector: `${pop} button`, text: 'Clean up' } }, { wait: 300 }] });
  }
  // Processes an earlier run left running: the indicator is yellow ("Needs attention"), one line each with Stop.
  scenes.push(healthScene('health-leftover', {
    ...healthGreen, color: 'yellow', sentence: tn('health.yellow.leftover', 2),
    leftoverProcesses: [{ pid: 48213, startedAt: Date.now() - 95 * MIN }, { pid: 48260, startedAt: Date.now() - 4 * 24 * 60 * MIN }],
  }));
  scenes.push(healthScene('health-orange', {
    ...healthGreen, color: 'orange', sentence: t('health.orange'), hasRemote: false, lastSyncAt: null,
  }));
  scenes.push(healthScene('health-red', {
    ...healthGreen, color: 'red', sentence: t('health.red.conflict'), ahead: 3, behind: 2, conflict: 'files',
  }));
  // Both sides have new commits but no file conflicts: same action, its own wording.
  scenes.push(healthScene('health-diverged', {
    ...healthGreen, color: 'red', sentence: t('health.red.diverged'), ahead: 3, behind: 2, conflict: 'diverged',
  }));
  // After "Ask Ada to fix it": reopened, the button is disabled ("Sent to Ada") until her turn for it ends.
  {
    const diverged = healthScene('health-askfix-sent', { ...healthGreen, color: 'red', sentence: t('health.red.diverged'), ahead: 3, behind: 2, conflict: 'diverged' });
    scenes.push({
      ...diverged,
      steps: [...diverged.steps, { click: { selector: 'button', text: 'Ask Ada to fix it' } }, { wait: 300 }, { click: { selector: sel.healthButton } }, { waitFor: sel.popover }, { wait: 300 }],
    });
  }
  // A failing automatic push that a retry can fix: yellow, "Try again".
  scenes.push(healthScene('health-pushfail', {
    ...healthGreen, color: 'yellow', sentence: t('health.yellow.pushFailing', { reason: t('health.pushError.localChanges') }), ahead: 1, behind: 0,
    autoPushFailing: true, pushError: t('health.pushError.localChanges'),
  }));

  scenes.push({
    name: 'prereqs',
    state: base(cosThread(), {
      prereq: {
        ...prereqOk,
        signedIn: false,
        plugin: { ...prereqOk.plugin!, state: 'missing', installed: null, latest: '0.20.0', updateAvailable: false, hqFrameworkVersion: '0.20.0' },
      },
    }),
    steps: [{ waitFor: sel.prereqs }],
  });

  scenes.push({
    name: 'empty-org',
    state: (() => {
      const st = base(cosThread(), {}, { waiting: [], departments: [] });
      const quiet = { ...st.orgs[0], waitingCount: 0 };
      return { ...st, orgs: [quiet], views: { [ORG]: { ...st.views[ORG], org: quiet } } };
    })(),
    steps: [],
  });

  scenes.push({
    name: 'welcome',
    state: { ...base(cosThread()), orgs: [], activeOrgId: null, views: {}, threads: {} },
    steps: [{ waitFor: sel.welcome }],
  });

  scenes.push({
    name: 'loading',
    state: { ...base(cosThread()), hang: { activateOrg: true } },
    steps: [],
  });

  scenes.push({
    name: 'loading-app',
    state: { ...base(cosThread()), hang: { listOrgs: true } },
    steps: [],
  });

  const tabsState = base(cosThread({ entries: finishedTurn }), {
      tabs: {
        [ORG]: [
          tab('t1', 'max', 'Max', 'Engineering'),
          tab('t2', 'lena', 'Lena', 'Design and brand', { status: 'handing-over' }),
        ],
      },
      threads: {
        [`${ORG}|cos`]: cosThread({ entries: finishedTurn }),
        [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', {
          busy: true, activity: { startedAt: ago(75_000), current: 'Running the tests', steps: 6 },
          entries: [entry('m1', 'user', 'Fix the flaky test in the welcome screen.', 3 * MIN)],
          streaming: 'On it. I will rerun the suite and look at the failing case.',
        }),
        [`${ORG}|tab:t2`]: tabThread('t2', 'Lena', 'Design and brand', {
          entries: [
            entry('l1', 'user', 'We are done. Write your handoff note.', 2 * MIN),
          ],
        }),
      },
    });

  scenes.push({
    name: 'tabs',
    state: tabsState,
    steps: [{ click: { selector: sel.tab, text: 'Max', index: 0 } }],
  });

  // Closing a department chat that has not handed over asks first (the x, or Cmd+W): hand over, close without handover, cancel.
  // Max is idle with a short exchange; the busy variant adds the line about the reply being stopped.
  const closeState = (busy: boolean) =>
    base(cosThread({ entries: finishedTurn }), {
      tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering', { pendingWork: true }), tab('t2', 'lena', 'Lena', 'Design and brand', { notePath: 'inbox/2026-11-10-lena-palette.md' })] },
      threads: {
        [`${ORG}|cos`]: cosThread({ entries: finishedTurn }),
        [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', {
          entries: [entry('m1', 'user', 'Fix the flaky test in the welcome screen.', 3 * MIN), entry('m2', 'assistant', 'The test waited on a timer. I replaced it with an explicit wait.', 2 * MIN, { author: 'Max' })],
          ...(busy ? { busy: true, activity: { startedAt: ago(20_000), current: 'Running the tests', steps: 2 } } : {}),
        }),
        [`${ORG}|tab:t2`]: tabThread('t2', 'Lena', 'Design and brand'),
      },
    });
  scenes.push({
    name: 'tab-close-dialog',
    state: closeState(false),
    steps: [{ click: { selector: sel.tab, text: 'Max' } }, { click: { selector: sel.tabClose, index: 0 } }, { waitFor: sel.alertDialog }, { wait: 300 }],
  });
  scenes.push({
    name: 'tab-close-dialog-busy',
    state: closeState(true),
    steps: [{ click: { selector: sel.tab, text: 'Max' } }, { click: { selector: sel.tabClose, index: 0 } }, { waitFor: sel.alertDialog }, { wait: 300 }],
  });

  // ---------- the org chart ----------

  const helper = (name: string, description: string, model: string | null = 'sonnet'): OrgChartWorker => ({ name, model, description });
  const reader = helper('reader', 'Read-only helper for bulk reading and research.');
  const worker = helper('worker', 'Hands-on helper for edits, commands and drafts.');
  const lookOf = (icon: string | null, colour: string): ResolvedLook =>
    resolveLook({ subject: 'department', name: '', entry: icon ? { icon, colour } : { colour }, roleDefault: CUSTOM_DEFAULT, picture: null });
  const chartDept = (id: string, agent: string, name: string, patch: Partial<OrgChartDepartment> = {}): OrgChartDepartment => ({
    id, agent, displayName: name, catalogRole: id, model: 'opus', agentFile: { found: true, name: agent, model: 'opus' },
    agentPath: `.claude/agents/${agent}.md`, workers: [reader], look: lookOf(null, 'neutral'), ...patch,
  });
  const max = chartDept('engineering', 'max', 'Max', { workers: [reader, worker], look: lookOf('code', 'blue') });
  const lena = chartDept('design-brand', 'lena', 'Lena', { look: lookOf('pen-tool', 'pink') });
  const extra: Array<[string, string, string, string, OrgChartDepartment['workers'], ResolvedLook]> = [
    ['legal', 'nora', 'Nora', 'Legal', [], lookOf('scale', 'neutral')],
    ['finance', 'otto', 'Otto', 'Finance', [], lookOf('wallet', 'neutral')],
    ['marketing', 'pia', 'Pia', 'Marketing', [reader], lookOf('megaphone', 'pink')],
    ['support', 'rex', 'Rex', 'Support', [reader, worker], lookOf('headphones', 'blue')],
    ['research', 'sam', 'Sam', 'Research', [reader], lookOf('flask-conical', 'neutral')],
    ['people', 'tia', 'Tia', 'People', [reader], lookOf(null, 'neutral')],
  ];
  const moreDepts = extra.map(([id, agent, name, , workers, look]) => chartDept(id, agent, name, { workers, look }));
  const moreRoles = extra.map(([id, agent, name, role]) => ({ id, agent, persona: name, role }) as Department);
  const chartOf = (depts: OrgChartDepartment[], patch: Partial<OrgChart> = {}): OrgChart => ({
    ceo: { roleId: 'ceo', displayName: '' },
    cos: { displayName: 'Ada', model: 'opus' },
    departments: depts,
    looks: defaultLooksState({ ceoName: 'You', cosName: 'Ada', departments: depts.map((d) => ({ id: d.id, name: d.displayName, catalogRole: d.catalogRole })) }),
    workers: { rule: 'one-down', types: [reader, worker] },
    tiers: ['opus', 'sonnet', 'haiku'],
    problems: [],
    error: null,
    staleError: null,
    readAt: new Date().toISOString(),
    ...patch,
  });
  const noLive: OrgChartLive = { cos: { busy: false, handoffsWaiting: 0 }, departments: {} };
  const chartScene = (name: string, chart: OrgChart, depts: Department[], patch: Partial<SceneState> = {}, steps: Step[] = [], viewPatch: Partial<OrgView> = {}): Scene => ({
    name,
    state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live: noLive } }, ...patch }, { departments: depts, waiting: waitingFull.slice(0, 2), ...viewPatch }),
    steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, ...steps],
  });
  const panelClosed: Step[] = [{ click: { selector: sel.panelToggle } }, { wait: 700 }];

  // This org's real shape: the CEO, Ada (CoS) working, Max working, Lena with a handoff waiting for Ada; the app-look icons.
  const busyCos = cosThread({ busy: true, handoffsWaiting: 1, handoffTabs: ['t9'], activity: { startedAt: ago(40_000), current: 'Reading the handoff note', steps: 2 }, entries: finishedTurn });
  scenes.push(
    chartScene('org-chart', chartOf([max, lena]), departments, {
      tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering'), tab('t9', 'lena', 'Lena', 'Design and brand', { status: 'closed', closedAt: ago(2 * MIN) })] },
      threads: {
        [`${ORG}|cos`]: busyCos,
        [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { busy: true, activity: { startedAt: ago(75_000), current: 'Running the tests', steps: 6 } }),
      },
    }),
  );

  scenes.push(chartScene('org-chart-0', chartOf([]), []));

  // A sample org shape with invented names (fixture sample-org; Ada, Max and Nora are agent personas).
  const sampleDir = path.resolve(process.cwd(), 'test/fixtures/org-chart/sample-org');
  const sampleRoles: Department[] = [
    { id: 'engineering', agent: 'max', persona: 'Max', role: 'Engineering' },
    { id: 'design-brand', agent: 'nora', persona: 'Nora', role: 'Design and brand' },
  ];
  const sampleCos = (patch: Partial<ThreadInfo> = {}) => cosThread({ title: 'Ada (Chief of Staff)', speaker: 'Ada', ...patch });
  const sampleScene = (name: string, chart: OrgChart): Scene => {
    const s = chartScene(name, chart, sampleRoles, {
      orgs: [{ ...orgSummary(ORG, 'Acme'), cosName: 'Ada' }],
      tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering'), tab('t9', 'nora', 'Nora', 'Design and brand', { status: 'closed', closedAt: ago(2 * MIN) })] },
      threads: {
        [`${ORG}|cos`]: sampleCos({ busy: true, handoffsWaiting: 1, handoffTabs: ['t9'], activity: { startedAt: ago(40_000), current: 'Reading the handoff note', steps: 2 }, entries: finishedTurn }),
        [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { busy: true, activity: { startedAt: ago(75_000), current: 'Running the tests', steps: 6 } }),
      },
    }, [], {
      // The panel carries this org's names too, not the other scenes' placeholders.
      waiting: [
        { code: 'ACME-A1', kind: 'A', urgency: 'high', action: 'ok', escalate: false, since: dayStr(0), text: 'Merge the org chart pull request on the app repo.' },
        { code: 'ACME-D1', kind: 'D', urgency: 'normal', action: 'decide', escalate: false, since: dayStr(1), text: 'Which look do the department tiles get?' },
      ],
    });
    return s;
  };
  const quietly = <T,>(fn: () => T): T => {
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      return fn();
    } finally {
      console.warn = warn;
    }
  };
  scenes.push(sampleScene('org-chart-sample', readOrgChart(sampleDir)));

  // The same fixture with an unparseable app-look.yaml: initials everywhere, no error in the UI (one console warning, silenced here).
  const brokenDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-shots-look-'));
  try {
    fs.cpSync(sampleDir, brokenDir, { recursive: true });
    fs.writeFileSync(path.join(brokenDir, 'departments', 'design-brand', 'app-look.yaml'), 'version: 1\ndepartments: [unclosed\n  engineering: {icon: code\n');
    scenes.push(sampleScene('org-chart-look-broken', quietly(() => readOrgChart(brokenDir))));
  } finally {
    fs.rmSync(brokenDir, { recursive: true, force: true });
  }

  const eight = [max, lena, ...moreDepts];
  const eightRoles = [...departments, ...moreRoles];
  scenes.push(chartScene('org-chart-8-panel', chartOf(eight), eightRoles));
  scenes.push(chartScene('org-chart-8-nopanel', chartOf(eight), eightRoles, {}, panelClosed));
  scenes.push(chartScene('org-chart-5', chartOf(eight.slice(0, 5)), eightRoles.slice(0, 5), {}, panelClosed));
  // 5 departments with the panel open: k = 4, so rows of 3 and 2.
  scenes.push(chartScene('org-chart-5-panel', chartOf(eight.slice(0, 5)), eightRoles.slice(0, 5)));

  // Helpers that do not fit the node's column: the model text goes first, then the extra chips fold into "+n".
  const crowded = [
    chartDept('engineering', 'max', 'Max', { workers: [helper('reader', 'Read-only helper.'), helper('worker', 'Hands-on helper.'), helper('scout', 'Looks around.', 'haiku')], look: lookOf('code', 'blue') }),
    chartDept('design-brand', 'lena', 'Lena', { workers: [helper('reader', 'Read-only helper.'), helper('worker', 'Hands-on helper.'), helper('scout', 'Looks around.', 'haiku'), helper('critic', 'Reviews drafts.'), helper('archivist', 'Files the notes.')], look: lookOf('pen-tool', 'pink') }),
    chartDept('legal', 'nora', 'Nora', { workers: [helper('reader', 'Read-only helper.'), helper('worker', 'Hands-on helper.')], look: lookOf('scale', 'neutral') }),
  ];
  scenes.push(chartScene('org-chart-chips-fold', chartOf(crowded), departments));

  // As the app behaves: with no good read yet the panel has no departments either (and says why); after a good read (stale) it keeps them.
  scenes.push(chartScene('org-chart-error', chartOf([], { error: 'Line 23: All mapping items must start at the same column', readAt: null }), [], {}, [], { orgUnreadable: true }));
  scenes.push(
    chartScene('org-chart-stale', chartOf([max, lena], { staleError: 'Line 23: All mapping items must start at the same column', readAt: new Date(Date.now() - 8 * MIN).toISOString() }), departments),
  );

  // Every status: Max working, Lena handing over, Nora handoff waiting, Otto chat open, Pia agent file missing; the CoS shows its waiting handoff.
  const liveDepts = [max, lena, chartDept('legal', 'nora', 'Nora', { workers: [], look: lookOf('scale', 'neutral') }), chartDept('finance', 'otto', 'Otto', { workers: [], look: lookOf('wallet', 'blue') }), chartDept('marketing', 'pia', 'Pia', { look: lookOf('megaphone', 'pink'), agentFile: { found: false, name: null, model: null } })];
  scenes.push(
    chartScene(
      'org-chart-live',
      chartOf(liveDepts),
      eightRoles.slice(0, 5),
      {
        tabs: {
          [ORG]: [
            tab('t1', 'max', 'Max', 'Engineering'),
            tab('t2', 'lena', 'Lena', 'Design and brand', { status: 'handing-over' }),
            tab('t3', 'nora', 'Nora', 'Legal', { status: 'closed', closedAt: ago(MIN) }),
            tab('t4', 'otto', 'Otto', 'Finance'),
          ],
        },
        threads: {
          [`${ORG}|cos`]: cosThread({ handoffsWaiting: 1, handoffTabs: ['t3'], busy: true, activity: { startedAt: ago(20_000), current: 'Reading the handoff note', steps: 1 }, entries: finishedTurn }),
          [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { busy: true, activity: { startedAt: ago(75_000), current: 'Running the tests', steps: 6 } }),
          [`${ORG}|tab:t2`]: tabThread('t2', 'Lena', 'Design and brand', { busy: true }),
          [`${ORG}|tab:t4`]: tabThread('t4', 'Otto', 'Finance'),
        },
      },
      panelClosed,
    ),
  );

  // Department liveness: what the chief of staff has dispatched (the elapsed time ticks from `startedAt`).
  const dispatch = (id: string, agent: string, departmentId: string | null, name: string, description: string, patch: Partial<Dispatch> = {}): Dispatch => ({
    id, agent, departmentId, name, description, background: true, state: 'running', startedAt: ago(2 * MIN + 5000), lastActivityAt: ago(8000), endedAt: null, ...patch,
  });
  const dispatchScene = (name: string, list: Dispatch[], patch: Partial<Scene> = {}): Scene => {
    const s = chartScene(name, chartOf([max, lena]), departments, { dispatches: { [ORG]: list } }, [{ waitFor: '.ds-org-node__status' }, { scroll: { selector: sel.sidePanel, to: 'bottom' } }, { wait: 300 }]);
    return { ...s, ...patch };
  };
  // One department working in the background, and a helper under the chief of staff.
  scenes.push(
    dispatchScene('dispatch-running', [
      dispatch('d1', 'max', 'engineering', 'Max', 'Fix the failing CI check'),
      dispatch('d2', 'reader', null, 'reader', 'Read the CI logs', { startedAt: ago(25_000) }),
    ]),
  );
  // Two tasks for the same department (the node says how many, the panel lists both), another department done.
  scenes.push(
    dispatchScene('dispatch-parallel', [
      dispatch('d1', 'max', 'engineering', 'Max', 'Fix the failing CI check'),
      dispatch('d2', 'max', 'engineering', 'Max', 'Update the dependency report', { startedAt: ago(40_000), background: false }),
      dispatch('d3', 'lena', 'design-brand', 'Lena', 'Draft the empty states', { state: 'unknown', lastActivityAt: ago(9 * MIN), startedAt: ago(10 * MIN) }),
    ]),
  );
  // A dispatch whose time is unknown: the row reads "Unknown: <task>" with no time (and no trailing comma), in the department list and as a helper.
  scenes.push(
    dispatchScene('dispatch-row-no-time', [
      dispatch('d3', 'lena', 'design-brand', 'Lena', 'Draft the empty states', { state: 'unknown', lastActivityAt: ago(9 * MIN), startedAt: ago(10 * MIN) }),
      dispatch('d4', 'reader', null, 'reader', 'Read the CI logs', { state: 'unknown', lastActivityAt: ago(9 * MIN), startedAt: ago(10 * MIN) }),
    ]),
  );
  // A department finished: the toast (with its button) and the done row, until the user has seen the report.
  const finished = dispatch('d1', 'max', 'engineering', 'Max', 'Fix the failing CI check', { state: 'done', startedAt: ago(3 * MIN + 12_000), endedAt: ago(2000), lastActivityAt: ago(2000) });
  scenes.push(
    dispatchScene('dispatch-done', [finished], {
      events: [
        { type: 'dispatches', orgId: ORG, dispatches: [finished] },
        { type: 'dispatch-ended', orgId: ORG, dispatch: finished },
      ],
      steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { waitFor: sel.toast }, { scroll: { selector: sel.sidePanel, to: 'bottom' } }, { wait: 300 }],
    }),
  );

  // Max's node menu: one item, "Open chat" (starts a chat, or focuses the open one).
  scenes.push(
    chartScene('org-chart-menu-top', chartOf([max, lena]), departments, {}, [
      { click: { selector: '.ds-org-node__menu button', index: 0 } },
      { waitFor: '[role="menuitem"]' },
      { wait: 300 },
    ]),
  );

  // The look modal, opened from a department node's menu ("Change look").
  scenes.push(
    chartScene('org-chart-look-modal', chartOf([max, lena]), departments, {}, [
      { click: { selector: '.ds-org-node[data-node-id="engineering"] .ds-org-node__menu button' } },
      { click: { selector: '[role="menuitem"]', text: 'Change look' } },
      { waitFor: '.ds-look' },
      { wait: 500 },
    ]),
  );

  // Change look, one scene per tab (the pre-1.0 review): colour, the crop with a picture loaded (dropped on the dialog), icons.
  {
    const openLook: Step[] = [
      { click: { selector: '.ds-org-node[data-node-id="engineering"] .ds-org-node__menu button' } },
      { click: { selector: '[role="menuitem"]', text: 'Change look' } },
      { waitFor: '.ds-look' },
    ];
    const lookTab = (text: string): Step => ({ click: { selector: '[role="dialog"] [role="tab"]', text } });
    scenes.push(chartScene('look-icon', chartOf([max, lena]), departments, {}, [...openLook, lookTab('Icon'), { wait: 700 }]));
    scenes.push(chartScene('look-colour', chartOf([max, lena]), departments, {}, [...openLook, lookTab('Colour'), { wait: 700 }]));
    scenes.push(chartScene('look-picture-crop', chartOf([max, lena]), departments, {}, [
      ...openLook,
      lookTab('Picture'),
      { wait: 300 },
      { files: { event: 'drop', selector: '[role="dialog"]', items: [{ name: 'team-photo.png', type: 'image/png', data: pngBase64(800, 600, [56, 189, 248]) }] } },
      { waitFor: '[role="dialog"] img' },
      { wait: 700 },
    ]));
  }

  // Keyboard focus on a department node: the ring, the tooltip and the `···` button (shown while focus is inside).
  scenes.push(
    chartScene('org-chart-focus', chartOf([max, lena]), departments, {}, [
      { focus: { selector: '.ds-org-node[data-node-id="cos"]' } },
      { press: 'Down' },
      { wait: 700 },
    ]),
  );

  // Lena is handing over: the tab holds a spinner and the name; the sentence is in the tab tooltip and in her head bar.
  scenes.push({
    name: 'thread-handingover',
    state: tabsState,
    steps: [{ click: { selector: sel.tab, text: 'Lena' } }, { waitFor: '.ds-thread-head__busy' }],
  });

  // The Settings view (full window): General is the first section.
  scenes.push({
    name: 'settings',
    state: thread(cosThread({ entries: finishedTurn })),
    steps: [{ click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView }, { wait: 300 }],
  });

  // Settings > General with an org icon set: the preview, the tile of the org switcher and Remove enabled.
  scenes.push({
    name: 'settings-org-icon',
    state: { ...thread(cosThread({ entries: finishedTurn })), orgs: [orgSummary(ORG, 'ACME', { iconStamp: '1700000000000-4096' })], orgIcons: { [ORG]: orgIconUrl() } },
    steps: [{ click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView }, { wait: 300 }],
  });

  // The same confirm in Settings when the Auto mode radio is picked (Permissions section).
  scenes.push({
    name: 'settings-auto-confirm',
    state: thread(cosThread({ entries: finishedTurn })),
    steps: [
      { click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView },
      { click: { selector: sel.settingsTab, text: 'Permissions' } }, { waitFor: '.settings-view .ds-radio' },
      { click: { selector: '.settings-view .ds-radio', text: 'Auto mode' } }, { waitFor: '.ds-confirm-bar' }, { wait: 300 },
    ],
  });

  // Permissions: the mode, then the hq's allow rules (one dropped as too broad), the rules saved with Always allow, the denied ones.
  scenes.push({
    name: 'settings-permissions',
    state: {
      ...thread(cosThread({ entries: finishedTurn })),
      rules: { [ORG]: sampleRules },
    },
    steps: [
      { click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView },
      { click: { selector: sel.settingsTab, text: 'Permissions' } }, { waitFor: '.ds-conn-row__code' }, { wait: 300 },
    ],
  });

  // The same section scrolled to the bottom: the denied rules (hq and user), read-only.
  scenes.push({
    name: 'settings-permissions-lower',
    state: {
      ...thread(cosThread({ entries: finishedTurn })),
      rules: { [ORG]: sampleRules },
    },
    steps: [
      { click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView },
      { click: { selector: sel.settingsTab, text: 'Permissions' } }, { waitFor: '.ds-conn-row__code' },
      { scroll: { selector: '.ds-settings__main', to: 'bottom' } }, { wait: 300 },
    ],
  });

  // Connectors: Max has two grants (one not yet in his agent file), Lena (advisory) none; the forbidden and the available lists.
  const connectors: ConnectorsInfo = {
    departments: [
      { id: 'engineering', displayName: 'Max', agent: 'max', advisory: false, granted: ['mcp__tracker__*', 'mcp__notes__search'], inAgentFile: ['mcp__tracker__*'], mcpLock: null },
      { id: 'legal', displayName: 'Lena', agent: 'lena', advisory: true, granted: [], inAgentFile: [], mcpLock: null },
    ],
    forbidden: ['mcp__mail__*'],
    forbiddenLocal: [],
    forbiddenProblems: [],
    forbiddenWarnings: [],
    available: [
      { server: 'notes', pattern: 'mcp__notes__*' }, { server: 'tracker', pattern: 'mcp__tracker__*' },
      { server: 'calendar', pattern: 'mcp__calendar__*' }, { server: 'files', pattern: 'mcp__files__*' },
    ],
    notGrantable: [],
    local: [{ name: 'notes-local', transport: 'stdio', target: 'node' }],
    session: {
      started: true,
      loaded: [
        { name: 'tracker', status: 'connected', source: 'project', chats: ['Ada', 'Max'], block: null },
        { name: 'claude.ai Example', status: 'needs-auth', source: 'claudeai', chats: ['Ada'], block: { kind: 'some', rule: 'mcp__claude_ai_Example__send' } },
      ],
      keptOut: ['mail'],
      claudeAiOff: false, claudeAiTurnedOff: [],
      forbiddenRules: ['mcp__mail__*'],
      mcpLocked: false,
    },
    error: null,
  };
  scenes.push({
    name: 'settings-connectors',
    state: { ...thread(cosThread({ entries: finishedTurn })), connectors: { [ORG]: connectors } },
    steps: [
      { click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView },
      { click: { selector: sel.settingsTab, text: 'Connectors' } }, { waitFor: '.ds-conn__dept' }, { wait: 300 },
    ],
  });

  // Max's request form open: a connector picked and a reason typed, the send button enabled.
  scenes.push({
    name: 'settings-connectors-request',
    state: { ...thread(cosThread({ entries: finishedTurn })), connectors: { [ORG]: connectors } },
    steps: [
      { click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView },
      { click: { selector: sel.settingsTab, text: 'Connectors' } }, { waitFor: '.ds-conn__dept' },
      { click: { selector: '.ds-conn__dept button', text: 'Request a connector', index: 0 } }, { waitFor: '.ds-conn__form select' },
      { select: { selector: '.ds-conn__form select', value: 'mcp__calendar__*' } },
      { type: { selector: '.ds-conn__form input[type="text"]', value: 'Needs to read the release calendar to plan the next release.' } }, { wait: 300 },
    ],
  });

  // A sign-in that failed: in the catalog (the server was added), and in the list of this org's chats.
  const openConnectors: Step[] = [
    { click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView },
    { click: { selector: sel.settingsTab, text: 'Connectors' } }, { waitFor: '.ds-conn__dept' },
  ];
  const signInError = t('connector.signIn.refused');
  const centre = (as: string, selector: string): Step => ({ measure: { as, script: `document.querySelector('${selector}').scrollIntoView({ block: 'center' })` } });
  scenes.push({
    name: 'settings-connectors-catalog-failed',
    state: {
      ...thread(cosThread({ entries: finishedTurn })), connectors: { [ORG]: connectors },
      connectorResults: { catalog: { ok: false, error: t('connector.err.catalogSignIn', { name: 'Notion', reason: signInError }), retry: true } },
    },
    steps: [...openConnectors, { click: { selector: 'button[aria-label="Connect Notion"]' } }, { waitFor: 'button[aria-label="Try again: connect Notion"]' }, centre('scroll', 'button[aria-label="Try again: connect Notion"]'), { wait: 500 }],
  });
  scenes.push({
    name: 'settings-connectors-signin-failed',
    state: {
      ...thread(cosThread({ entries: finishedTurn })),
      connectors: { [ORG]: { ...connectors, session: { ...connectors.session, loaded: [{ name: 'docs', status: 'needs-auth', source: 'local', chats: ['Ada'], block: null }, ...connectors.session.loaded] } } },
      connectorResults: { signIn: { ok: false, error: signInError, retry: true } },
    },
    steps: [...openConnectors, { click: { selector: 'button', text: 'Sign in' } }, { wait: 500 }, centre('scroll', '[role="alert"]'), { wait: 500 }],
  });

  // About: app, Claude Code, plugin and org versions (plugin latest unknown), read-only.
  scenes.push({
    name: 'settings-about',
    state: {
      ...thread(cosThread({ entries: finishedTurn })),
      about: { [ORG]: { appVersion: '0.1.0', claudeVersion: '2.1.330', claudeRange: '>=2.1.326 <2.2.0', pluginInstalled: '0.20.0', pluginLatest: null, pluginSource: 'installed', pluginBundled: null, frameworkVersion: '0.19.0', hqPath: '/tmp/acme-hq', scheduledSection: false, scheduledCreate: false } },
    },
    steps: [
      { click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView },
      { click: { selector: sel.settingsTab, text: 'About' } }, { waitFor: '.ds-settings__facts' }, { wait: 300 },
    ],
  });

  // The footer's picker names the model as the list does ("Opus 5.6", with the effort); the turn's name line carries the init's id.
  scenes.push({
    name: 'composer-model-resolved',
    state: thread(cosThread({
      entries: finishedTurn.map((e) => (e.kind === 'user' ? e : { ...e, model: 'claude-opus-5-6' })),
      resolvedModel: 'claude-opus-5-6',
    })),
    steps: [{ waitFor: sel.picker }],
  });

  // A model pinned as the org default: the field shows its name and the note says "Pinned for this org: Opus 5.5".
  scenes.push({
    name: 'settings-model-pinned',
    state: {
      ...thread(cosThread({ entries: finishedTurn, resolvedModel: 'claude-opus-5-6' })),
      settings: { ...settingsBase, model: 'claude-opus-5-5', cosModel: 'claude-opus-5-5', cosModelSource: 'override' },
    },
    steps: [{ click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView }, { wait: 300 }],
  });

  // The model and effort picker: the menu, its two submenus and the states of the list, at both widths.
  const pickerSteps: Step[] = [{ click: { selector: sel.picker } }, { waitFor: '[role="menu"]' }, { wait: 300 }];
  const openSub = (text: string): Step[] => [...pickerSteps, { click: { selector: '[role="menuitem"]', text } }, { wait: 300 }];
  const picker: Array<{ name: string; info?: Partial<ThreadInfo>; models?: ModelListState; steps: Step[] }> = [
    { name: 'picker-open', steps: pickerSteps },
    { name: 'picker-effort', steps: openSub('Effort') },
    { name: 'picker-more', info: { model: 'claude-opus-4-6', runChoice: { model: 'claude-opus-4-6', effort: null } }, steps: openSub('More models') },
    { name: 'picker-loading', models: { models: null, loading: true, reason: null }, steps: pickerSteps },
    { name: 'picker-failed', models: { models: null, loading: false, reason: 'timeout' }, steps: pickerSteps },
    { name: 'picker-outside', info: { model: 'claude-opus-4-1', runChoice: { model: 'claude-opus-4-1', effort: null } }, steps: pickerSteps },
  ];
  for (const p of picker) {
    const one = { name: p.name, state: { ...thread(cosThread({ entries: finishedTurn, ...p.info })), ...(p.models ? { models: p.models } : {}) }, steps: p.steps };
    scenes.push(one, { ...one, name: `${p.name}-960`, width: 960, height: 600 });
  }

  scenes.push({
    name: 'toast',
    state: thread(cosThread({ entries: finishedTurn })),
    events: [{ type: 'notice', orgId: ORG, text: t('notice.handedOver', { org: 'ACME', persona: 'Max' }), openChat: true }],
    steps: [{ waitFor: sel.toast }],
  });

  const boltRail = orgSummary('bolt', 'BOLT');
  const kite = orgSummary('kite', 'KITE', { available: false, lastOpened: ago(30 * DAY) });
  const acmeRail = orgSummary(ORG, 'ACME');
  scenes.push({
    name: 'rail',
    state: {
      ...base(cosThread({ orgId: 'bolt', entries: finishedTurn })),
      orgs: [acmeRail, boltRail, kite],
      activeOrgId: 'bolt',
      views: {
        acme: emptyView(acmeRail),
        bolt: emptyView(boltRail, {
          departments,
          waiting: waitingFull.slice(0, 3).map((w) => ('code' in w ? { ...w, code: w.code.replace('ACME-', 'BOLT-') } : w)),
        }),
        kite: emptyView(kite),
      },
      threads: { 'bolt|cos': cosThread({ orgId: 'bolt', entries: finishedTurn }) },
      tabs: { acme: [], bolt: [], kite: [] },
    },
    steps: [],
  });

  // The app shell on the design system's organisms (frame, org rail, top bar with usage and health, tab strip), at 1280 and at the 960 px minimum.
  {
    const iris = orgSummary('iris', 'IRIS');
    const shellUsage: PlanUsage = {
      status: 'allowed', limitType: 'five_hour', resetsAt: new Date(Date.now() + 125 * MIN).toISOString(), at: new Date().toISOString(),
      windows: [
        { key: 'five_hour', utilization: 0.62, resetsAt: new Date(Date.now() + 125 * MIN).toISOString(), status: 'allowed' },
        { key: 'seven_day', utilization: 0.83, resetsAt: new Date(Date.now() + 76 * 3_600_000).toISOString(), status: 'allowed' },
      ],
    };
    const shellDepartments: Department[] = [...departments, { id: 'operations', agent: 'ola', persona: 'Ola', role: 'Operations' }];
    const kiteShell = orgSummary('kite', 'KITE', { lastOpened: ago(30 * DAY) });
    const shellTabs = [tab('t1', 'max', 'Max', 'Engineering'), tab('t2', 'lena', 'Lena', 'Design and brand'), tab('t3', 'ola', 'Ola', 'Operations', { status: 'handing-over' })];
    const shellState = (patch: Partial<SceneState> = {}): SceneState => ({
      ...scenes.find((x) => x.name === 'rail')!.state,
      orgs: [acmeRail, boltRail, kiteShell, iris],
      activeOrgId: 'bolt',
      views: { acme: emptyView(acmeRail), bolt: emptyView(boltRail, { departments: shellDepartments, waiting: waitingFull.slice(0, 3).map((w) => ('code' in w ? { ...w, code: w.code.replace('ACME-', 'BOLT-') } : w)) }), kite: emptyView(kiteShell), iris: emptyView(iris) },
      threads: {
        'bolt|cos': cosThread({ orgId: 'bolt', entries: finishedTurn }),
        'bolt|tab:t1': tabThread('t1', 'Max', 'Engineering', { orgId: 'bolt', entries: finishedTurn, busy: true, activity: { startedAt: ago(42_000), current: 'Reading state.md', steps: 3 } }),
        'bolt|tab:t2': tabThread('t2', 'Lena', 'Design and brand', { orgId: 'bolt', entries: finishedTurn }),
        'bolt|tab:t3': tabThread('t3', 'Ola', 'Operations', { orgId: 'bolt', entries: finishedTurn }),
      },
      tabs: { acme: [], bolt: shellTabs, kite: [], iris: [] },
      usage: shellUsage,
      ...patch,
    });
    const shellHealth: HealthStatus = {
      ...healthGreen, color: 'yellow', sentence: tn('health.yellow.ahead', 2), ahead: 2, behind: 0,
      droppedRules: { local: ['Bash(python *)', 'Bash(rm *)', 'WebFetch'], project: ['Bash(git push origin main)'] },
    };
    for (const width of [1280, 960]) {
      scenes.push({ name: `shell-main-chat-${width}`, state: shellState(), steps: [{ wait: 500 }], width });
      scenes.push({ name: `shell-unavailable-folder-${width}`, state: shellState({ orgs: [acmeRail, boltRail, kite, orgSummary('iris', 'IRIS')] }), steps: [{ wait: 500 }], width });
      scenes.push({ name: `shell-org-rail-${width}`, state: shellState(), steps: [{ hover: { selector: sel.orgIcon, text: 'KITE' } }, { wait: 500 }], width });
      scenes.push({ name: `shell-health-popover-${width}`, state: shellState({ health: shellHealth }), steps: [{ click: { selector: sel.healthButton } }, { waitFor: sel.popover }, { wait: 500 }], width });
      scenes.push({ name: `shell-tabs-${width}`, state: shellState(), steps: [{ click: { selector: sel.tab, text: 'Lena', index: 0 } }, { wait: 500 }], width });
      // The usage chip after a refresh click that fails: the chip keeps the old numbers and its normal look.
      scenes.push({ name: `usage-stale-${width}`, state: shellState({ usageRefresh: 'failed' }), steps: [{ click: { selector: '.ds-usage-chip__chip', index: 0 } }, { wait: 700 }], width });
    }
  }

  // Who is working and on what: two helpers of the chief of staff and one department running (ACME, shown), and another
  // org with work running (the rail icon of BOLT shows the busy mark). The narrow variant is the app's minimum width.
  const running = (id: string, agent: string, departmentId: string | null, name: string, description: string, latest: string, patch: Partial<Dispatch> = {}): Dispatch => ({
    id, agent, departmentId, name, description, latest, background: true, state: 'running', startedAt: ago(70_000), lastActivityAt: ago(3000), endedAt: null, ...patch,
  });
  const runningWork: Dispatch[] = [
    running('r1', 'reader', null, 'reader', 'Read the app code for the settings review, then list what changes', 'Reading Settings.tsx', { model: 'haiku' }),
    running('r2', 'worker', null, 'worker', 'Write the record for the approved decision', 'Updating 0042.md', { startedAt: ago(25_000), model: 'sonnet', modelId: 'claude-sonnet-5-6' }),
    running('r3', 'max', 'engineering', 'Max', 'Fix the failing CI check on the release branch', 'Running the tests', { startedAt: ago(2 * MIN + 5000) }),
  ];
  for (const [suffix, width] of [['', undefined], ['-narrow', 960], ['-departments', undefined], ['-view', undefined]] as const) {
    scenes.push({
      name: `running-work${suffix}`,
      state: {
        ...base(cosThread({ entries: finishedTurn }), { dispatches: { [ORG]: runningWork } }, { departments, waiting: waitingFull.slice(0, 2) }),
        orgs: [acmeRail, boltRail, kite],
        activeOrgId: ORG,
        views: {
          [ORG]: emptyView(acmeRail, { departments, waiting: waitingFull.slice(0, 2) }),
          bolt: emptyView(boltRail),
          kite: emptyView(kite),
        },
        tabs: { [ORG]: [], bolt: [], kite: [] },
      },
      events: [{ type: 'dispatches', orgId: 'bolt', dispatches: [running('b1', 'reader', null, 'reader', 'Read the roadmap notes', 'Reading roadmap.md')] }],
      steps: [{ waitFor: '.ds-helpers' }, { waitFor: '.ds-org-tile__busy' }, ...(suffix === '-departments' ? [{ scroll: { selector: sel.sidePanel, to: 'bottom' } } as Step] : []),
        ...(suffix === '-view' ? [{ click: { selector: '.ds-helpers .ds-dispatch-row__button', index: 0 } } as Step, { waitFor: '.ds-work-sheet' } as Step] : []), { wait: 400 }],
      ...(width ? { width } : {}),
    });
  }

  // A department task with helpers of its own (one silent long enough to be flagged): side panel, full view and org chart tooltip.
  const withHelpers: Dispatch[] = [running('r5', 'max', 'engineering', 'Max', 'Fix the failing CI check on the release branch', 'Waiting for the helpers', {
    startedAt: ago(16 * MIN),
    helpers: [
      { id: 'h1', agent: 'max-reader', model: 'haiku', description: 'Read the CI logs', background: false, startedAt: ago(2 * MIN + 10_000), lastActivityAt: ago(4000), latest: 'Reading the logs of the last failed run' },
      { id: 'h2', agent: 'max-worker', model: 'sonnet', modelId: 'claude-sonnet-4-5-20250929', description: 'Run the whole test suite', background: true, startedAt: ago(15 * MIN), lastActivityAt: ago(14 * MIN), latest: 'Running the tests' },
    ],
  })];
  const helpersState = { dispatches: { [ORG]: withHelpers } };
  for (const [suffix, width] of [['', undefined], ['-narrow', 960], ['-view', undefined]] as const) {
    scenes.push({
      name: `running-work-helpers${suffix}`,
      state: base(cosThread({ entries: finishedTurn }), helpersState, { departments, waiting: waitingFull.slice(0, 1) }),
      steps: [{ waitFor: '.ds-process-list' }, ...(suffix === '-view' ? [{ click: { selector: '.dept-dispatches .ds-dispatch-row__button', index: 0 } } as Step, { waitFor: '.ds-work-sheet' } as Step] : []), { wait: 400 }],
      ...(width ? { width } : {}),
    });
  }
  scenes.push(chartScene('running-work-helpers-chart', chartOf([max, lena]), departments, helpersState, [{ hover: { selector: '.ds-org-node[data-node-id="engineering"]' } }, { wait: 700 }]));

  // A department task that failed, opened in the full view.
  const failedWork: Dispatch[] = [running('r4', 'max', 'engineering', 'Max', 'Fix the failing CI check on the release branch', 'Running the tests', { state: 'failed', startedAt: ago(4 * MIN), endedAt: ago(30_000) })];
  scenes.push({
    name: 'running-work-failed-view',
    state: {
      ...base(cosThread({ entries: finishedTurn }), { dispatches: { [ORG]: failedWork } }, { departments, waiting: waitingFull.slice(0, 2) }),
    },
    steps: [{ waitFor: '.ds-dispatch-row__button' }, { click: { selector: '.ds-dispatch-row__button', index: 0 } }, { waitFor: '.ds-work-sheet' }, { wait: 400 }],
  });

  // The lines of running work (one shape for runs and helpers): four runs of one department with two helpers each and the
  // chief of staff's helpers; every state; the sheet; the chart with the helpers of each kind.
  {
    const run = (id: string, description: string, patch: Partial<Dispatch> = {}): Dispatch => ({
      id, agent: 'max', departmentId: 'engineering', name: 'Max', description, background: true, state: 'running', startedAt: ago(4 * MIN + 10_000), lastActivityAt: ago(3000), endedAt: null, ...patch,
    });
    const own = (id: string, agent: string, description: string, patch: Partial<Dispatch> = {}): Dispatch => run(id, description, { agent, departmentId: null, name: agent, model: 'sonnet', startedAt: ago(26_000), ...patch });
    const help = (id: string, agent: string, description: string, patch: Partial<DispatchHelper> = {}): DispatchHelper => ({
      id, agent, description, model: agent.endsWith('reader') ? 'haiku' : 'sonnet', background: false, startedAt: ago(64_000), lastActivityAt: ago(4000), ...patch,
    });
    const four: Dispatch[] = [
      run('p1', 'Fix the images in the answers of the chat and the previews', { startedAt: ago(20 * MIN + 42_000), helpers: [help('a', 'max-worker', 'Fix the image component', { latest: 'Running the tests' }), help('b', 'max-reader', 'Find where images are drawn', { latest: 'Searching the hq' })] }),
      run('p2', 'Check the contrast of the new chips', { startedAt: ago(8 * MIN), helpers: [help('c', 'max-reader', 'Read the token file'), help('d', 'max-worker', 'Measure every pair')] }),
      run('p3', 'Write the release notes', { startedAt: ago(3 * MIN), helpers: [help('e', 'max-reader', 'List the merged changes'), help('f', 'max-designer', 'Draft the screenshots page')] }),
      run('p4', 'Update the dependency report', { startedAt: ago(64_000), helpers: [help('g', 'max-worker', 'Run the dependency audit'), help('h', 'max-reader', '')] }),
    ];
    const cosOwn: Dispatch[] = [
      own('c1', 'worker', 'Write the record for the approved decision', { model: 'sonnet', modelId: 'claude-sonnet-5-6', latest: 'Updating 0042.md' }),
      own('c2', 'reader', 'Read the logs of the last run', { model: 'haiku', startedAt: ago(14 * MIN) }),
    ];
    const states: Dispatch[] = [
      own('s1', 'designer', 'Draft the empty states of the new view', { startedAt: ago(26_000) }),
      own('s2', 'reader', '', { model: undefined, startedAt: ago(0) }),
      run('s3', 'Run the whole test suite on both platforms', { startedAt: ago(16 * MIN), helpers: [help('q', 'max-worker', 'Run the Windows job', { startedAt: ago(15 * MIN), lastActivityAt: ago(14 * MIN), latest: 'Running the tests' })] }),
      run('s0', 'Draft the upgrade notes', { startedAt: ago(9 * MIN + 30_000), latest: 'Wait for the checks to finish' }),
      run('s4', 'Fix the flaky sign-in test', { state: 'done', endedAt: ago(10_000), startedAt: ago(4 * MIN + 10_000) }),
      run('s5', 'Move the settings to the new layout', { state: 'done', endedAt: ago(10_000), helpers: [help('r', 'max-worker', 'Finish the screenshots', { background: true })] }),
      run('s6', 'Publish the preview build', { state: 'failed', endedAt: ago(10_000), startedAt: ago(4 * MIN + 10_000) }),
      run('s7', 'Draft the empty states', { agent: 'lena', departmentId: 'design-brand', name: 'Lena', state: 'stopped', endedAt: ago(10_000), startedAt: ago(4 * MIN + 10_000) }),
      run('s8', 'Check the icons against the rules', { agent: 'lena', departmentId: 'design-brand', name: 'Lena', state: 'unknown' }),
      run('s9', '', { agent: 'worker', departmentId: null, name: 'Lena \u2192 worker', model: 'sonnet', by: { threadId: 'tab:t9', departmentId: 'design-brand', name: 'Lena' }, lastActivityAt: ago(14 * MIN), startedAt: ago(15 * MIN) }),
    ];
    const panel = (name: string, list: Dispatch[], extra: Partial<Scene> = {}): Scene => ({
      name, height: 1400,
      state: base(cosThread({ entries: finishedTurn }), { dispatches: { [ORG]: list } }, { departments, waiting: waitingFull.slice(0, 1) }),
      steps: [{ waitFor: '.ds-dispatch-row' }, { wait: 500 }], ...extra,
    });
    const at = (name: string, list: Dispatch[], width: string) => panel(`${name}-${width}`, list, { storage: { 'coa.sideWidth': width } });
    scenes.push(panel('process-panel', [...cosOwn, ...four]), at('process-panel', [...cosOwn, ...four], '256'), at('process-panel', [...cosOwn, ...four], '300'), at('process-panel', [...cosOwn, ...four], '420'));
    scenes.push(panel('process-states', states), at('process-states', states, '256'), at('process-states', states, '300'), at('process-states', states, '420'));
    scenes.push(panel('process-tooltip', [...cosOwn, ...four], { height: 900, steps: [{ waitFor: '.ds-dispatch-row' }, { hover: { selector: '.ds-helpers .ds-process__title' } }, { wait: 800 }] }));
    const open = (selector: string): Step[] => [{ waitFor: '.ds-dispatch-row' }, { click: { selector, index: 0 } }, { waitFor: '.ds-work-sheet' }, { wait: 500 }];
    scenes.push(panel('process-sheet', [...cosOwn, ...four], { height: 820, steps: open('.dept-dispatches .ds-dispatch-row__button') }));
    scenes.push(panel('process-sheet-helper', [...cosOwn, ...four], { height: 820, steps: open('.ds-helpers .ds-dispatch-row__button') }));
    const kinds = chartOf([
      { ...max, workers: [reader, worker, helper('designer', 'Draws the screens.', 'opus')] },
      { ...lena, workers: [reader, worker, helper('scout', 'Looks around.', 'haiku'), helper('critic', 'Reviews drafts.'), helper('archivist', 'Files the notes.'), helper('researcher', 'Looks things up.')] },
    ]);
    const chartState = { dispatches: { [ORG]: [...cosOwn, ...four.slice(0, 2)] } };
    scenes.push(chartScene('process-chart', kinds, departments, chartState));
    for (const [suffix, id] of [['', 'engineering'], ['-cos', 'cos']] as const) {
      scenes.push(chartScene(`process-chart-tip${suffix}`, kinds, departments, chartState, [{ hover: { selector: `.ds-org-node[data-node-id="${id}"] .ds-org-node__name` } }, { wait: 800 }]));
    }
    scenes.push(chartScene('process-chart-tip-helpers', kinds, departments, chartState, [{ hover: { selector: '.ds-org-node-wrap:has([data-node-id="engineering"]) .ds-org-node__workers-row' } }, { wait: 800 }]));
  }

  // An org with its own icon in the rail (company/icon.png in its hq): the image replaces the initials; the other orgs keep theirs.
  const acmeIcon = orgSummary(ORG, 'ACME', { iconStamp: '1700000000000-4096' });
  scenes.push({
    name: 'rail-org-icon',
    state: {
      ...scenes.find((x) => x.name === 'rail')!.state,
      orgs: [acmeIcon, boltRail, kite],
      activeOrgId: 'bolt',
      orgIcons: { [ORG]: orgIconUrl() },
    },
    steps: [{ wait: 300 }],
  });

  // More orgs than fit the 820 px window (16 tiles of 48 px): the list scrolls and the app identity corner stays pinned at the bottom.
  const manyOrgs = [orgSummary(ORG, 'ACME'), orgSummary('bolt', 'BOLT'), ...Array.from({ length: 14 }, (_, i) => orgSummary(`org${i}`, `ORG ${String.fromCharCode(65 + i)}`))];
  scenes.push({
    name: 'rail-many-orgs',
    state: {
      ...scenes.find((x) => x.name === 'rail')!.state,
      orgs: manyOrgs,
      activeOrgId: 'bolt',
      views: Object.fromEntries(manyOrgs.map((o) => [o.id, emptyView(o)])),
      tabs: Object.fromEntries(manyOrgs.map((o) => [o.id, []])),
    },
    steps: [],
  });

  // 24 orgs in a short window (640 px): the list overflows its share of the rail, some tiles carry a waiting badge, one is busy.
  // The list scrolls on its own and fades out above the divider; the bottom corner is never covered. `-end`: scrolled to the last tile.
  const denseNames = ['Acme Labs', 'Studio 12', 'Birch', 'Cobalt', 'Delta Works', 'Ember', 'Fjord', 'Granite', 'Harbor', 'Iris', 'Juniper', 'Kestrel', 'Lumen', 'Maple', 'Nimbus', 'Orchard', 'Pylon', 'Quartz', 'Ridge', 'Summit', 'Tidal', 'Umber', 'Vertex', 'Willow'];
  const denseOrgs = denseNames.map((n, i) => orgSummary(i === 0 ? ORG : `d${i}`, n));
  const denseWaiting: Record<number, number> = { 1: 3, 4: 1, 9: 12, 20: 2, 23: 5 };
  for (const suffix of ['', '-end']) {
    scenes.push({
      name: `rail-many-orgs-dense${suffix}`,
      height: 640,
      state: {
        ...scenes.find((x) => x.name === 'rail')!.state,
        orgs: denseOrgs,
        activeOrgId: 'd3',
        views: Object.fromEntries(denseOrgs.map((o, i) => [o.id, emptyView(o, { waiting: waitingFull.filter((w) => 'code' in w).slice(0, denseWaiting[i] ?? 0) })])),
        tabs: Object.fromEntries(denseOrgs.map((o) => [o.id, []])),
      },
      events: [{ type: 'dispatches', orgId: 'd6', dispatches: [running('x1', 'reader', null, 'reader', 'Read the notes', 'Reading notes.md')] }],
      steps: suffix ? [{ waitFor: '.ds-org-tile__busy' }, { scroll: { selector: '.ds-org-rail__orgs', to: 'bottom' } }, { wait: 300 }] : [{ waitFor: '.ds-org-tile__busy' }, { wait: 300 }],
    });
  }

  // Settings of an org whose app settings file cannot be read: the banner with its path, the rows kept in it disabled.
  scenes.push({
    name: 'settings-unreadable',
    state: {
      ...scenes.find((x) => x.name === 'settings')!.state,
      settings: { ...settingsBase, autoPush: false, unreadableSettingsFile: '/Users/you/Library/Application Support/CEO of Agents/orgs/6f1c2a9e-4b7d-4e21-9a53-0c8d7b1e2f44/settings.json' },
    },
    steps: [{ click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView }, { wait: 300 }, { scroll: { selector: '.ds-settings__main', to: 'bottom' } }, { wait: 300 }],
  });

  // Settings opened on the second of three orgs (the main window's org is BOLT); its settings differ from the others'.
  scenes.push({
    name: 'settings-org-switch',
    state: {
      ...scenes.find((x) => x.name === 'rail')!.state,
      settingsByOrg: { bolt: { ...settingsBase, effort: 'medium', effortSource: 'hq', permissionMode: 'acceptEdits', permissionModeSource: 'hq', model: 'sonnet', cosModel: 'sonnet', cosModelSource: 'override' } },
      rules: { bolt: sampleRules },
    },
    steps: [{ click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView }, { wait: 300 }],
  });

  // ---------- "Create a new org" ----------
  {
    const empty = { ...base(cosThread()), orgs: [], activeOrgId: null, views: {}, threads: {} };
    const next: Step = { click: { selector: '.ds-wizard__footer .ds-button--primary' } };
    const openCreate: Step[] = [{ waitFor: sel.welcome }, { click: { selector: '.ds-welcome button', text: 'Create a new org' } }, { waitFor: '.co-view main h2' }];
    // A choice card by its title (the cards are native radios and checkboxes inside their labels).
    const card = (title: string, index?: number): Step => ({ click: { selector: '.ds-choice__card', text: title, index } });
    const text = (value: string, index = 0): Step => ({ type: { selector: 'main input[type="text"]', value, index } });
    const area = (value: string, index = 0): Step => ({ type: { selector: 'main textarea', value, index } });
    const lang: Step = { select: { selector: 'main select', value: 'en' } };
    const choose = (key: string): string => t(key);
    // The way in: a fresh start, then Express or Advanced.
    const fresh: Step[] = [{ waitFor: '.ds-choice__card' }, card(choose('createOrg.o.start.fresh')), next, { waitFor: '.ds-choice__card' }];
    const express: Step[] = [...fresh, card(choose('createOrg.o.mode.express')), next];
    const advanced: Step[] = [...fresh, card(choose('createOrg.o.mode.advanced')), next];
    const toExpressSummary: Step[] = [
      ...express,
      { waitFor: 'main select' }, lang, next,
      { waitFor: '.ds-choice__card' }, card(choose('createOrg.o.purpose.product')), next,
      { waitFor: 'main input[type="text"]' }, text('Acme Labs'), next,
      { waitFor: '.ds-choice__card' }, card(choose('createOrg.o.expressDepartments.suggested')), next,
      { waitFor: '.ds-wizard-summary' },
    ];
    // The advanced path up to a given step: language and profile, purpose, name, about, file language, departments, names.
    const toName: Step[] = [
      ...advanced,
      { waitFor: 'main select' }, lang, card(choose('createOrg.o.profile.non-technical')), next,
      { waitFor: '.ds-choice__card' }, card(choose('createOrg.o.purpose.product')), next,
      { waitFor: 'main input[type="text"]' }, text('Acme Labs'),
    ];
    const toGates: Step[] = [
      ...toName, next,
      { waitFor: 'main textarea' }, area('A planner for small teams'), area('Small teams lose track of work', 1), card(choose('createOrg.o.stage.building')), next,
      { waitFor: 'main select' }, lang, next,
      { waitFor: '.ds-choice__card' }, card('Engineering'), next,
      { waitFor: 'main input[type="text"]' }, text('Ada'), text('Max', 1), text('Grace', 2), next,
      { waitFor: '.ds-choice__card' },
    ];
    const toFolder: Step[] = [...toExpressSummary, next, { waitFor: '#co-folder button' }];
    const chooseFolder: Step[] = [{ click: { selector: '#co-folder button' } }, { waitFor: '#co-folder code' }];
    const emptyFolder: SetupFolderPick = { path: '/Users/me/Orgs/acme-hq', ok: true, entries: [] };
    const run = (facts: Partial<SetupFacts>, busy: boolean, extra: Partial<{ error: string | null; hqReady: boolean }> = {}): AppEvent => ({
      type: 'setup-state', runId: 'r1', busy, exited: false, hqReady: false, facts: { ...EMPTY_FACTS, ...facts }, answersFile: '/tmp/coa-setup-x/answers.yaml', error: null, ...extra,
    });
    const started: Step[] = [...toFolder, ...chooseFolder, next, { wait: 500 }];
    const assistant = (message: string): AppEvent => ({ type: 'thread-entry', orgId: 'setup', threadId: 'setup:r1', entry: { id: 'w1', kind: 'assistant', author: 'Setup', text: message, time: new Date().toISOString() } });
    const running: AppEvent[] = [
      { type: 'thread-state', state: { orgId: 'setup', threadId: 'setup:r1', busy: true, handoffsWaiting: 0, activity: { startedAt: new Date(Date.now() - 42_000).toISOString(), current: 'Writing company/state.md', steps: 3 } } },
      run({ orgYaml: true, decisionRecord: true }, true),
      { type: 'thread-entry', orgId: 'setup', threadId: 'setup:r1', entry: { id: 't1', kind: 'tool', author: '', text: 'Reading the answers file', time: new Date().toISOString() } },
    ];

    scenes.push({
      name: 'add-menu',
      state: { ...base(cosThread()) },
      steps: [{ waitFor: '.ds-org-rail__add-tile' }, { click: { selector: '.ds-org-rail__add-tile' } }, { waitFor: '[role="menu"]' }, { wait: 300 }],
    });
    // Get ready: the first check running (a recheck that never answers), and the rows that need the person.
    scenes.push({
      name: 'prereqs-checking',
      state: base(cosThread(), { prereq: { ...prereqOk, signedIn: false, plugin: { ...prereqOk.plugin!, state: 'missing', installed: null } } }),
      steps: [{ waitFor: sel.prereqs }, { click: { selector: '.ds-ready__footer button' } }, { wait: 700 }],
    });
    scenes.push({
      name: 'prereqs-action',
      state: base(cosThread(), {
        prereq: {
          claude: { found: true, path: '/usr/local/bin/claude', version: '2.0.4', supported: false, range: '>=2.1.326 <2.2.0' },
          signedIn: false,
          git: { found: false, version: null, devToolsMissing: true },
          plugin: { ...prereqOk.plugin!, state: 'missing', installed: null, latest: '0.20.0', updateAvailable: false, hqFrameworkVersion: '0.20.0' },
          checkedAt: ago(MIN),
        },
      }),
      events: [{ type: 'sign-in', state: { running: true, error: null } }],
      steps: [{ waitFor: sel.prereqs }, { wait: 500 }],
    });
    scenes.push({
      name: 'create-prereqs',
      state: { ...empty, setup: { dataError: 'The ceo-of-agents plugin is not installed, so the setup questions cannot be read.' } },
      steps: [...openCreate.slice(0, 2), { waitFor: '.co-view .ds-ready' }, { wait: 400 }],
    });
    scenes.push({ name: 'create-start', state: empty, steps: [...openCreate, { waitFor: '.ds-choice__card' }] });
    scenes.push({ name: 'create-mode', state: empty, steps: [...openCreate, ...fresh] });
    scenes.push({ name: 'create-step', state: empty, steps: [...openCreate, ...advanced, { waitFor: 'main select' }] });
    scenes.push({ name: 'create-express-purpose', state: empty, steps: [...openCreate, ...express, { waitFor: 'main select' }, lang, next, { waitFor: '.ds-choice__card' }, { wait: 300 }] });
    scenes.push({ name: 'create-express-summary', state: empty, steps: [...openCreate, ...toExpressSummary, { wait: 300 }], settleMs: 600 });
    scenes.push({ name: 'create-step-error', state: empty, steps: [...openCreate, ...advanced, { waitFor: 'main select' }, next, { waitFor: '.ds-field__error' }] });
    scenes.push({ name: 'create-advanced-name', state: empty, steps: [...openCreate, ...toName, { click: { selector: '.ds-disclosure__summary' } }, { wait: 300 }] });
    scenes.push({
      name: 'create-field-error',
      state: empty,
      steps: [...openCreate, ...toName, { click: { selector: '.ds-disclosure__summary' } }, text('acme!!', 1), next, { waitFor: '.ds-field__error' }, { wait: 300 }],
    });
    scenes.push({ name: 'create-gates', state: empty, steps: [...openCreate, ...toGates, card(choose('createOrg.o.gates.custom')), { wait: 400 }], settleMs: 600 });
    scenes.push({
      name: 'create-discard',
      state: empty,
      steps: [...openCreate, ...toName, { click: { selector: '.ds-wizard__strip button' } }, { waitFor: sel.alertDialog }, { wait: 400 }],
    });
    scenes.push({
      name: 'create-folder-not-empty',
      state: { ...empty, setup: { pick: { path: '/Users/me/Orgs/acme', ok: false, entries: ['Documents', 'notes.txt', 'src', 'package.json', '.env', 'dist', 'README.md'] } } },
      steps: [...openCreate, ...toExpressSummary, next, { waitFor: '#co-folder button' }, ...chooseFolder, { waitFor: '.ds-wizard-folder__entries' }, { wait: 300 }],
    });
    scenes.push({
      name: 'create-running',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [...openCreate, ...started, ...running.map((emit): Step => ({ emit })), { waitFor: '.ds-wizard-run' }, { wait: 400 }],
    });
    scenes.push({
      name: 'create-stop',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [...openCreate, ...started, ...running.map((emit): Step => ({ emit })), { waitFor: '.ds-wizard-run' }, { click: { selector: '.ds-wizard-run button', text: 'Stop' } }, { waitFor: sel.alertDialog }, { wait: 400 }],
    });
    scenes.push({
      name: 'create-permission',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [
        ...openCreate, ...started, ...running.map((emit): Step => ({ emit })),
        { emit: permissionEvent('req-setup-1', 'Bash', { command: 'git init' }, 'setup', 'setup:r1') },
        { waitFor: '.ds-permission-card' }, { wait: 500 },
      ],
    });
    scenes.push({
      name: 'create-permission-write',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [
        ...openCreate, ...started, ...running.map((emit): Step => ({ emit })),
        { emit: permissionEvent('req-setup-2', 'Write', { file_path: '/work/acme/company/vision.md', content: '# Vision' }, 'setup', 'setup:r1') },
        { waitFor: '.ds-permission-card' }, { wait: 500 },
      ],
    });
    scenes.push({
      name: 'create-asking',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [
        ...openCreate, ...started,
        { emit: assistant('Here is the summary of your org.\n\n- Acme Labs (ACME)\n- Departments: Engineering\n\nDo you confirm and want me to create the files?') },
        { emit: run({}, false) },
        { waitFor: '.ds-wizard-asking' }, { wait: 300 },
      ],
    });
    scenes.push({
      name: 'create-asking-nonempty',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [
        ...openCreate, ...started,
        { emit: assistant('The directory is not empty: it holds notes.txt and a src folder. Do you want to continue generating into it?') },
        { emit: run({}, false) },
        { waitFor: '.ds-wizard-asking' },
      ],
    });
    scenes.push({
      name: 'create-done-complete',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [
        ...openCreate, ...started,
        { emit: assistant('Your hq is ready in /Users/me/Orgs/acme-hq.') },
        { emit: run({ orgYaml: true, decisionRecord: true, state: true, settings: true, pluginEnabled: true, commit: 'a1b2c3d', orgName: 'Acme Labs', cosName: 'Ada' }, false, { hqReady: true }) },
        { waitFor: '.ds-wizard-done' }, { wait: 300 },
      ],
    });
    scenes.push({
      name: 'create-done',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [
        ...openCreate, ...started,
        { emit: assistant('Your hq is ready in /Users/me/Orgs/acme-hq.') },
        { emit: run({ orgYaml: true, decisionRecord: true, state: true, settings: true, pluginEnabled: false, commit: 'a1b2c3d', orgName: 'Acme Labs', cosName: 'Ada' }, false, { hqReady: true }) },
        { waitFor: '.ds-wizard-done' }, { wait: 300 },
      ],
    });
    scenes.push({
      name: 'create-failed',
      state: { ...empty, setup: { pick: emptyFolder } },
      steps: [
        ...openCreate, ...started,
        { emit: run({}, false, { error: 'The plugin reported invalid answers: departments[0].id must be kebab-case (see /Users/me/Orgs/acme-hq/org.yaml).' }) },
        { waitFor: '.ds-wizard-failed' }, { wait: 300 },
      ],
    });
    // The summary of the advanced path is long; one scene keeps it for the media set and the README.
    scenes.push({ name: 'create-summary', state: empty, steps: [...openCreate, ...toExpressSummary, { wait: 300 }], settleMs: 600 });
    // The same screens at the app's narrowest width.
    for (const name of ['welcome', 'loading-app', 'prereqs-checking', 'prereqs-action', 'create-start', 'create-mode', 'create-express-purpose', 'create-advanced-name', 'create-gates', 'create-field-error', 'create-discard', 'create-running', 'create-asking', 'create-permission', 'create-done-complete', 'create-done', 'create-failed']) {
      const one = scenes.find((x) => x.name === name);
      if (one) scenes.push({ ...one, name: `${name}-960`, width: 960 });
    }
  }


  // ---------- the shared media set (docs/media): 1440 x 900 CSS px, sample org only ----------
  // README of this folder, "Media set". Names: orgs ACME, BOLT, KITE; Ada, Max, Lena; codes ACME-*.
  {
    const MEDIA = { width: 1440, height: 900 } as const;
    // One demo org in every media scene: Max, Lena and Nora with their department looks, plugin at the current release.
    const nora = chartDept('legal', 'nora', 'Nora', { workers: [], look: lookOf('scale', 'neutral') });
    const mediaDepts: Department[] = [...departments, { id: 'legal', agent: 'nora', persona: 'Nora', role: 'Legal' }];
    const mediaChart = chartOf([max, lena, nora]);
    const PLUGIN = '0.47.0'; // latest release of the plugin at shoot time (gh release list, ceo-of-agents-core)
    const bolt = orgSummary('bolt', 'BOLT');
    const kiteOrg = orgSummary('kite', 'KITE');
    const usage: PlanUsage = {
      status: 'allowed', limitType: 'five_hour', resetsAt: new Date(Date.now() + 125 * MIN).toISOString(), at: new Date().toISOString(),
      windows: [
        { key: 'five_hour', utilization: 0.18, resetsAt: new Date(Date.now() + 125 * MIN).toISOString(), status: 'allowed' },
        { key: 'seven_day', utilization: 0.42, resetsAt: new Date(Date.now() + 76 * 3_600_000).toISOString(), status: 'allowed' },
      ],
    };
    /** ACME selected, BOLT and KITE below it in the rail, two usage chips, hq health green. */
    const mediaState = (info: ThreadInfo, patch: Partial<SceneState> = {}, viewPatch: Partial<OrgView> = {}): SceneState => {
      const b = base(info, { charts: { [ORG]: { chart: mediaChart, live: noLive } }, ...patch }, { frameworkVersion: PLUGIN, ...viewPatch });
      return {
        ...b,
        prereq: { ...prereqOk, plugin: { ...prereqOk.plugin!, installed: PLUGIN, latest: PLUGIN, hqFrameworkVersion: PLUGIN } },
        orgs: [b.orgs[0], bolt, kiteOrg],
        views: { ...b.views, bolt: emptyView(bolt), kite: emptyView(kiteOrg) },
        tabs: { ...b.tabs, bolt: [], kite: [] },
        usage,
        // The "add chapters to your earlier chat" offer is dismissed: media show the app in use, not a one-off migration prompt.
        chapters: { cards: [], backfillChapters: [], backfill: { status: 'none', mode: 'find', cap: '30d', fromEntryId: null, cursorEntryId: null, chunksDone: 0, chunksTotal: 0, startedAt: null, finishedAt: null, error: null }, dismissed: true, periods: { summaries: {}, problems: [] } },
      };
    };
    const a2: WaitingEntry = { code: 'ACME-A2', kind: 'A', urgency: 'normal', action: 'ok', escalate: false, since: dayStr(1), text: 'Merge the login fix: pull request #12 on acme/app.' };
    const d3: WaitingEntry = {
      code: 'ACME-D3', kind: 'D', urgency: 'high', action: 'decide', escalate: false, since: dayStr(2),
      text: 'How should we announce the launch?',
      options: [{ key: 'a', label: 'Announce on launch day' }, { key: 'b', label: 'Announce a week later' }, { key: 'c', label: 'Skip the announcement' }],
      card: {
        context: 'The login fix and the welcome screen ship together this week.\n\n- A launch-day post reaches the most people.\n- A week later gives the docs time to catch up.\n- Skipping it keeps the release quiet.',
        options: [
          { key: 'a', label: 'Announce on launch day, with a short demo and the changelog' },
          { key: 'b', label: 'Announce a week later, once the docs are updated' },
          { key: 'c', label: 'Skip the announcement and update the README only' },
        ],
        recommendation: '(a): the demo is ready and the docs update is small.\n\nRevisit if the release slips.',
        proposedBy: 'Max',
        escalate: false,
      },
    };
    const a4: WaitingEntry = { code: 'ACME-A4', kind: 'A', urgency: 'low', action: 'do', escalate: false, since: dayStr(0), parent: 'ACME-D3', text: 'Send the invite list to the first ten testers.' };
    const mediaReply = [
      'Here is where things stand on the **onboarding flow**:',
      '',
      '| Item | Owner | Status |',
      '| --- | --- | --- |',
      '| Welcome screen | Max | In review |',
      '| Copy check | Lena | Done |',
      '| Launch announcement | You | Waiting (ACME-D3) |',
      '',
      'Two things need you: the login fix to merge (ACME-A2) and the launch announcement (ACME-D3).',
    ].join('\n');
    const mediaTurn: ThreadEntry[] = [finishedTurn[0], finishedTurn[1], entry('e3', 'assistant', mediaReply, 29 * MIN + 1000)];
    const expandGroup: Step[] = [{ click: { selector: sel.groupToggle } }, { wait: 500 }];

    // M1: the main window, idle, side panel open.
    scenes.push({
      name: 'media-hero', ...MEDIA,
      state: mediaState(cosThread({ entries: mediaTurn }), {}, { departments: mediaDepts, waiting: [a2, d3, a4] }),
      steps: expandGroup,
    });

    // M2: the focus view on the decision (the first of three slides is the decision: it is the high-urgency item).
    scenes.push({
      name: 'media-focus-view', ...MEDIA,
      state: mediaState(cosThread({ entries: mediaTurn }), {}, { departments: mediaDepts, waiting: [d3, a4, a2] }),
      steps: [{ click: { selector: sel.focusOpen } }, { waitFor: sel.focusSheet }, { wait: 500 }],
    });

    // Announcement GIF of the Scheduled section: an org at work (department chats open, side panel open, timeline), nothing
    // waiting or running. `chat-before` is the chat of an app without the section, so the top bar has no clock.
    scenes.push(...scheduledGifScenes(mediaState, chartOf([max, lena, chartDept('legal', 'nora', 'Nora', { workers: [], look: lookOf('scale', 'lime') })])));

    // M3: a running turn waiting on a permission card.
    scenes.push({
      name: 'media-permission', ...MEDIA,
      state: mediaState(
        cosThread({
          entries: [...mediaTurn, entry('e4', 'user', 'Push the welcome screen branch to GitHub.', 2 * MIN)], busy: true,
          activity: { startedAt: ago(42_000), current: 'Sending to GitHub', steps: 3 },
        }),
        {}, { departments: mediaDepts, waiting: [a2, d3, a4] },
      ),
      events: [permissionRequest],
      steps: [{ waitFor: sel.permissionCard }, { wait: 400 }],
    });

    // M4: the org chart, Max working, Lena and Nora idle, one handoff waiting for Ada.
    scenes.push({
      name: 'media-org-chart', ...MEDIA,
      state: mediaState(
        cosThread({ entries: mediaTurn, handoffsWaiting: 1 }),
        {
          charts: { [ORG]: { chart: chartOf([max, lena, nora]), live: noLive } },
          tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering')], bolt: [], kite: [] },
          threads: {
            [`${ORG}|cos`]: cosThread({ entries: mediaTurn, handoffsWaiting: 1 }),
            [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { busy: true, activity: { startedAt: ago(75_000), current: 'Running the tests', steps: 6 } }),
          },
        },
        { departments: mediaDepts, waiting: [a2, d3, a4] },
      ),
      steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { wait: 700 }],
    });

    // M5: a chat with Max, the chief of staff tab beside it, Hand over enabled.
    const maxReply = [
      'Fixed. The button on the login page said `Sing in`; it now reads `Sign in`:',
      '',
      '```diff',
      '- <button>Sing in</button>',
      '+ <button>Sign in</button>',
      '```',
      '',
      'The tests pass. Say when you want to hand this over.',
    ].join('\n');
    scenes.push({
      name: 'media-department-chat', ...MEDIA,
      state: mediaState(
        cosThread({ entries: mediaTurn }),
        {
          tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering', { pendingWork: true, openedAt: ago(12 * MIN) })], bolt: [], kite: [] },
          threads: {
            [`${ORG}|cos`]: cosThread({ entries: mediaTurn }),
            [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', {
              entries: [
                entry('m1', 'user', 'Fix the typo on the login page.', 6 * MIN),
                entry('m2', 'assistant', maxReply, 4 * MIN, { author: 'Max' }),
              ],
            }),
          },
        },
        { departments: mediaDepts, waiting: [a2, d3, a4] },
      ),
      steps: [{ click: { selector: sel.tab, text: 'Max', index: 0 } }, { waitFor: sel.headButton }, { wait: 500 }],
    });

    // M6: "Create a new org", first question.
    scenes.push({ ...scenes.find((x) => x.name === 'create-step')!, name: 'media-create-org', ...MEDIA });

    // G1: approve ACME-A2 with undo. The item leaves when the chief of staff has acted: here, an org-view event at 6.0 s.
    const approveState = mediaState(cosThread({ entries: mediaTurn }), {}, { departments: mediaDepts, waiting: [a2, d3, a4] });
    const acmeOrg = approveState.orgs[0];
    const afterApprove: OrgView = { ...approveState.views[ORG], waiting: [d3, a4], org: { ...acmeOrg, waitingCount: 2 } };
    scenes.push({
      name: 'media-approve', ...MEDIA,
      state: approveState,
      steps: expandGroup,
      record: { fps: 30, durationMs: 7500, cursorStart: [1240, 640] },
      timeline: [
        { at: 800, step: { hover: { selector: '.ds-waiting-card' } } },
        { at: 1500, step: { hover: { selector: sel.waitingApprove, text: 'Approve' } } },
        { at: 2000, step: { click: { selector: sel.waitingApprove, text: 'Approve' } } },
        { at: 6000, step: { emit: { type: 'orgs', orgs: [{ ...acmeOrg, waitingCount: 2 }, bolt, kiteOrg], activeOrgId: ORG } } },
        { at: 6000, step: { emit: { type: 'org-view', orgId: ORG, view: afterApprove } } },
        { at: 6400, step: { hover: { selector: '.ds-topbar' } } },
      ],
    });

    // G2: ask the chief of staff to route a task to engineering; it is shown as running at the end. Driven by mock events.
    const ask = 'redo the pricing page';
    const reply = ["Sent to engineering. ", "I'll tell you when it's done."].join('').split(' ');
    // Times that must be "now" when the step runs (not when the scenes are built) are written '@now' (see emitScript in main.cjs).
    const NOW = '@now';
    const d1 = (state: Dispatch['state'], endedAt: string | null, startedAt = NOW): Dispatch => ({
      id: 'g2', agent: 'max', departmentId: 'engineering', name: 'Max', description: 'Redo the pricing page', background: true, state,
      startedAt, lastActivityAt: NOW, endedAt,
    });
    const cosState = (busy: boolean, handoffsWaiting: number, activity: ThreadInfo['activity']): AppEvent => ({
      type: 'thread-state', state: { orgId: ORG, threadId: 'cos', busy, handoffsWaiting, activity },
    });
    const dispatchTimeline: Array<{ at: number; step: Step }> = [];
    for (let i = 1; i <= ask.length; i++) dispatchTimeline.push({ at: 500 + Math.round((i * 1200) / ask.length), step: { type: { selector: sel.composer, value: ask.slice(0, i) } } });
    dispatchTimeline.push(
      { at: 2100, step: { click: { selector: '.ds-composer__row button[aria-label="Send"]' } } },
      { at: 2120, step: { emit: { type: 'thread-entry', orgId: ORG, threadId: 'cos', entry: entry('g2-u', 'user', ask, 0, { time: NOW }) } } },
      { at: 2140, step: { emit: cosState(true, 0, { startedAt: NOW, current: 'Reading state.md', steps: 1 }) } },
      { at: 3000, step: { emit: cosState(true, 0, { startedAt: '@now-900', current: 'Sending to engineering', steps: 2 }) } },
      { at: 3800, step: { emit: { type: 'dispatches', orgId: ORG, dispatches: [d1('running', null)] } } },
      { at: 3800, step: { emit: cosState(true, 0, { startedAt: '@now-1700', current: 'Writing the reply', steps: 3 }) } },
    );
    reply.forEach((w, i) => dispatchTimeline.push({ at: 3900 + Math.round((i * 1500) / reply.length), step: { emit: { type: 'thread-delta', orgId: ORG, threadId: 'cos', text: (i ? ' ' : '') + w } } }));
    // The reply lands and the department keeps running until the end of the clip.
    dispatchTimeline.push(
      { at: 5600, step: { emit: { type: 'thread-entry', orgId: ORG, threadId: 'cos', entry: entry('g2-s', 'activity', t('activity.summary', { count: 3, time: '4 s' }), 0, { steps: [{ text: 'Reading state.md', detail: 'Read · company/state.md', durationMs: 1_000 }, { text: 'Sending to engineering', detail: 'Agent · max', durationMs: 1_000 }, { text: 'Writing the reply', detail: '', durationMs: 2_000 }], durationMs: 4_000, time: NOW }) } } },
      { at: 5601, step: { emit: { type: 'thread-entry', orgId: ORG, threadId: 'cos', entry: entry('g2-a', 'assistant', "Sent to engineering. I'll tell you when it's done.", 0, { time: NOW }) } } },
      { at: 5602, step: { emit: cosState(false, 0, null) } },
    );
    scenes.push({
      name: 'media-dispatch', ...MEDIA,
      state: mediaState(cosThread({ entries: mediaTurn }), {}, { departments: mediaDepts, waiting: [a2, d3, a4] }),
      steps: [{ waitFor: sel.composer }, { wait: 300 }],
      record: { fps: 30, durationMs: 7000 },
      timeline: dispatchTimeline,
    });

    // ---------- landing page scenes (30 fps, 1440 x 900): each is a short loop-able clip, see the README of this folder ----------
    const OFFSCREEN: [number, number] = [1500, 950]; // a scene without a mouse pointer parks the drawn one outside the window

    // L1: the live org chart. Max starts a chat and works, hands over, Ada reads the handoff; the end state is the start state.
    const liveTabsAt = (list: TabInfo[]): AppEvent => ({ type: 'tabs', orgId: ORG, tabs: list });
    const lenaTab = tab('t2', 'lena', 'Lena', 'Design and brand');
    const noraTab = tab('t3', 'nora', 'Nora', 'Legal');
    const maxTab = tab('t1', 'max', 'Max', 'Engineering', { openedAt: '@now' });
    const busyState = (threadId: ThreadInfo['threadId'], busy: boolean, current?: string, steps = 1): AppEvent => ({
      type: 'thread-state', state: { orgId: ORG, threadId, busy, handoffsWaiting: 0, activity: busy ? { startedAt: '@now', current: current ?? '', steps } : null },
    });
    const cosHandoff = (busy: boolean, waiting: number, current?: string): AppEvent => ({
      type: 'thread-state', state: { orgId: ORG, threadId: 'cos', busy, handoffsWaiting: waiting, handoffTabs: waiting ? ['t1'] : [], activity: busy ? { startedAt: '@now', current: current ?? '', steps: 1 } : null },
    });
    const idleTab = (id: string, who: string, role: string) => tabThread(id, who, role, { entries: [] });
    scenes.push({
      name: 'media-scene-org-chart', ...MEDIA,
      state: mediaState(
        cosThread({ entries: mediaTurn }),
        {
          charts: { [ORG]: { chart: chartOf([max, lena, nora]), live: noLive } },
          tabs: { [ORG]: [lenaTab, noraTab], bolt: [], kite: [] },
          threads: {
            [`${ORG}|cos`]: cosThread({ entries: mediaTurn }),
            [`${ORG}|tab:t1`]: idleTab('t1', 'Max', 'Engineering'),
            [`${ORG}|tab:t2`]: idleTab('t2', 'Lena', 'Design and brand'),
            [`${ORG}|tab:t3`]: idleTab('t3', 'Nora', 'Legal'),
          },
        },
        { departments: mediaDepts, waiting: [a2, d3, a4] },
      ),
      steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { wait: 700 }],
      record: { fps: 30, durationMs: 6000, cursorStart: OFFSCREEN },
      timeline: [
        { at: 600, step: { emit: liveTabsAt([maxTab, lenaTab, noraTab]) } },
        { at: 700, step: { emit: busyState('tab:t1', true, 'Redoing the pricing page', 2) } },
        { at: 1500, step: { emit: busyState('tab:t2', true, 'Drafting the plan cards') } },
        { at: 2500, step: { emit: busyState('tab:t1', false) } },
        { at: 2500, step: { emit: liveTabsAt([{ ...maxTab, status: 'handing-over' }, lenaTab, noraTab]) } },
        { at: 3300, step: { emit: liveTabsAt([{ ...maxTab, status: 'closed', closedAt: '@now', notePath: 'inbox/pricing-page-handoff.md' }, lenaTab, noraTab]) } },
        { at: 3300, step: { emit: cosHandoff(false, 1) } },
        { at: 4000, step: { emit: busyState('tab:t2', false) } },
        { at: 4000, step: { emit: busyState('tab:t3', true, 'Checking the plan wording') } },
        { at: 4300, step: { emit: cosHandoff(true, 1, 'Reading the handoff note') } },
        { at: 5100, step: { emit: cosHandoff(false, 0) } },
        { at: 5100, step: { emit: liveTabsAt([lenaTab, noraTab]) } },
        { at: 5200, step: { emit: busyState('tab:t3', false) } },
      ],
    });

    // L2: a department chat finishes its task, then Hand over is pressed and the chat shows the handing-over state.
    const pricingReply = ['Done. The pricing page now has three plan cards, a monthly and yearly switch, and a shorter FAQ.', '', 'The tests pass. Say when you want to hand this over.'].join('\n');
    const pricingWords = pricingReply.split(' ');
    const chatTab = tab('t1', 'max', 'Max', 'Engineering', { pendingWork: true, openedAt: ago(12 * MIN) });
    const chatTimeline: Array<{ at: number; step: Step }> = [
      { at: 300, step: { emit: busyState('tab:t1', true, 'Editing the pricing page', 4) } },
    ];
    pricingWords.forEach((w, i) => chatTimeline.push({ at: 500 + Math.round((i * 2000) / pricingWords.length), step: { emit: { type: 'thread-delta', orgId: ORG, threadId: 'tab:t1', text: (i ? ' ' : '') + w } } }));
    chatTimeline.push(
      { at: 2800, step: { emit: { type: 'thread-entry', orgId: ORG, threadId: 'tab:t1', entry: entry('c-s', 'activity', t('activity.summary', { count: 4, time: '9 s' }), 0, { steps: [{ text: 'Reading the pricing page', detail: 'Read · site/pricing.md', durationMs: 1_000 }, { text: 'Editing the pricing page', detail: 'Edit · site/pricing.md', durationMs: 5_000 }, { text: 'Running the tests', detail: 'Bash · npm test', durationMs: 3_000 }], durationMs: 9_000, time: '@now' }) } } },
      { at: 2801, step: { emit: { type: 'thread-entry', orgId: ORG, threadId: 'tab:t1', entry: entry('c-a', 'assistant', pricingReply, 0, { author: 'Max', time: '@now' }) } } },
      { at: 2802, step: { emit: busyState('tab:t1', false) } },
      { at: 3400, step: { hover: { selector: sel.headButton } } },
      { at: 4200, step: { click: { selector: sel.headButton } } },
      { at: 4300, step: { emit: liveTabsAt([{ ...chatTab, status: 'handing-over' }]) } },
      { at: 4310, step: { emit: { type: 'thread-entry', orgId: ORG, threadId: 'tab:t1', entry: entry('c-u', 'user', 'We are done. Write your handoff note.', 0, { time: '@now' }) } } },
      { at: 4320, step: { emit: busyState('tab:t1', true, 'Writing the handoff note') } },
    );
    scenes.push({
      name: 'media-scene-department-chat', ...MEDIA,
      state: mediaState(
        cosThread({ entries: mediaTurn }),
        {
          tabs: { [ORG]: [chatTab], bolt: [], kite: [] },
          threads: {
            [`${ORG}|cos`]: cosThread({ entries: mediaTurn }),
            [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', {
              entries: [entry('c-0', 'user', 'redo the pricing page', 3 * MIN)],
              busy: true, activity: { startedAt: ago(8_000), current: 'Reading the pricing page', steps: 1 },
            }),
          },
        },
        { departments, waiting: [a2, d3, a4] },
      ),
      steps: [{ click: { selector: sel.tab, text: 'Max', index: 0 } }, { waitFor: sel.headButton }, { wait: 300 }],
      record: { fps: 30, durationMs: 6500, cursorStart: [1000, 520] },
      timeline: chatTimeline,
    });

    // L3: three orgs in the rail; the pointer picks BOLT, then KITE, then ACME again. Each org has its own thread and list.
    const orgThread = (orgId: string, question: string, answer: string): ThreadInfo =>
      cosThread({
        orgId,
        entries: [entry(`${orgId}-1`, 'user', question, 20 * MIN), entry(`${orgId}-2`, 'assistant', answer, 19 * MIN, { author: 'Ada' })],
      });
    const boltOrg = orgSummary('bolt', 'BOLT', { waitingCount: 2 });
    const kiteLive = orgSummary('kite', 'KITE', { waitingCount: 1 });
    const acmeLive = orgSummary(ORG, 'ACME', { waitingCount: 3 });
    const orgsState = mediaState(cosThread({ entries: mediaTurn }), {}, { departments, waiting: [a2, d3, a4] });
    const orgWaiting = (prefix: string): WaitingEntry[] => [
      { code: `${prefix}-A1`, kind: 'A', urgency: 'high', action: 'ok', escalate: false, since: dayStr(1), text: prefix === 'BOLT' ? 'Approve the Q3 budget draft in `plans/budget.md`.' : 'Pick the launch date for the beta.' },
      ...(prefix === 'BOLT' ? [{ code: 'BOLT-A2', kind: 'A', urgency: 'normal', action: 'do', escalate: false, since: dayStr(2), text: 'Send the vendor list to the finance team.' } as WaitingEntry] : []),
    ];
    scenes.push({
      name: 'media-scene-orgs', ...MEDIA,
      state: {
        ...orgsState,
        orgs: [acmeLive, boltOrg, kiteLive],
        views: {
          [ORG]: { ...orgsState.views[ORG], org: acmeLive },
          bolt: emptyView(boltOrg, { departments: [departments[0]], waiting: orgWaiting('BOLT'), codePrefix: 'BOLT' }),
          kite: emptyView(kiteLive, { departments: [departments[1]], waiting: orgWaiting('KITE'), codePrefix: 'KITE' }),
        },
        threads: {
          [`${ORG}|cos`]: cosThread({ entries: mediaTurn }),
          'bolt|cos': orgThread('bolt', 'What is the status of the budget plan?', 'The Q3 **budget draft** is ready for your approval. Max is waiting on the vendor list to finish the cost table.'),
          'kite|cos': orgThread('kite', 'When can we start the beta?', 'The beta is **on track**. The invite list is ready and Lena is finishing the welcome email; one date is left for you to pick.'),
        },
        tabs: { [ORG]: [], bolt: [], kite: [] },
      },
      steps: [{ waitFor: sel.composer }, { wait: 300 }],
      record: { fps: 30, durationMs: 6000, cursorStart: [1240, 700] },
      timeline: [
        { at: 700, step: { hover: { selector: sel.orgIcon, text: 'BOLT' } } },
        { at: 1300, step: { click: { selector: sel.orgIcon, text: 'BOLT' } } },
        { at: 2600, step: { hover: { selector: sel.orgIcon, text: 'KITE' } } },
        { at: 3200, step: { click: { selector: sel.orgIcon, text: 'KITE' } } },
        { at: 4400, step: { hover: { selector: sel.orgIcon, text: 'ACME' } } },
        { at: 5000, step: { click: { selector: sel.orgIcon, text: 'ACME' } } },
      ],
    });
  }

  // ---------- skills ----------

  const skillSources: SkillSource[] = [
    { id: 'personal', provider: 'claude', kind: 'personal', label: t('skills.source.personal'), root: null, readOnly: true, canToggle: false },
    { id: 'personal-pending', provider: 'claude', kind: 'personal-pending', label: t('skills.source.pending'), root: '/tmp/acme-app/skills/pending', readOnly: false, canToggle: false },
    { id: 'computer', provider: 'claude', kind: 'computer', label: t('skills.source.computer'), root: '/tmp/acme-home/.claude/skills', readOnly: true, canToggle: false },
    { id: 'plugin:ceo-of-agents@acme', provider: 'claude', kind: 'plugin', label: t('skills.source.plugin', { name: 'ceo-of-agents' }), root: '/tmp/acme-plugins/ceo-of-agents/skills', readOnly: true, canToggle: true, pluginId: 'ceo-of-agents@acme' },
    { id: `org:${ORG}`, provider: 'claude', kind: 'org', label: t('skills.source.org', { name: 'ACME' }), root: '/tmp/acme-hq/.claude/skills', readOnly: false, canToggle: false, orgId: ORG },
    { id: `org-draft:${ORG}`, provider: 'claude', kind: 'org-draft', label: t('skills.source.draft', { name: 'ACME' }), root: '/tmp/acme-hq/company/skill-drafts', readOnly: false, canToggle: false, orgId: ORG },
  ];
  const noCheck = { status: 'not-needed' as const, reasons: [], blocks: false, record: null };
  const skillView = (sourceId: string, folder: string, description: string, patch: Partial<SkillView> = {}): SkillView => ({
    ref: sourceId.startsWith('org') ? `org/${folder}` : sourceId === 'computer' ? `computer/${folder}` : sourceId.startsWith('plugin') ? `plugin/ceo-of-agents/${folder}` : `personal/${folder}`,
    sourceId, name: folder, description, invocation: 'auto-and-named', allowedTools: [], hasScripts: false, hash: 'sha256:' + folder.charCodeAt(0).toString(16).padStart(2, '0').repeat(32), sizeBytes: 2400,
    tokenEstimate: 380, updatedAt: '2026-11-30T10:12:00Z', problems: [], files: [{ path: 'SKILL.md', size: 1500, isScript: false, binary: false }], check: noCheck, ...patch,
  });
  const scriptCheck = { status: 'needed' as const, reasons: [{ rule: 'R1' as const, files: ['scripts/convert.sh'] }], blocks: true, record: null };
  const brandPersonal = skillView('personal', 'brand-review', 'Review a draft against the brand rules: palette, voice and logo use.', { whenToUse: 'a draft needs a brand check', check: noCheck });
  const brandCopy = skillView(`org:${ORG}`, 'brand-review', 'Review a draft against the brand rules: palette, voice and logo use.', { check: { status: 'trusted', reasons: [], blocks: false, record: null } });
  const pdfTools = skillView('computer', 'pdf-tools', 'Merge, split and convert PDF files with a script.', {
    hasScripts: true, check: scriptCheck, allowedTools: ['Bash(python *)'],
    files: [{ path: 'SKILL.md', size: 1200, isScript: false, binary: false }, { path: 'scripts/convert.sh', size: 400, isScript: true, binary: false }],
  });
  const skillsState = (patch: Partial<NonNullable<SceneState['skills']>> = {}): NonNullable<SceneState['skills']> => ({
    sources: skillSources,
    bySource: {
      personal: { sourceId: 'personal', skills: [brandPersonal, skillView('personal', 'release-notes', 'Turn merged changes into plain release notes.')] },
      'personal-pending': { sourceId: 'personal-pending', skills: [skillView('personal-pending', 'meeting-notes', 'Write short minutes with decisions and owners.')] },
      computer: { sourceId: 'computer', skills: [pdfTools] },
      'plugin:ceo-of-agents@acme': { sourceId: 'plugin:ceo-of-agents@acme', skills: [skillView('plugin:ceo-of-agents@acme', 'intake', 'Frame a vague request into a clear question or task.', { check: { status: 'trusted', reasons: [], blocks: false, record: null } })] },
      [`org:${ORG}`]: { sourceId: `org:${ORG}`, skills: [brandCopy] },
      [`org-draft:${ORG}`]: { sourceId: `org-draft:${ORG}`, skills: [skillView(`org-draft:${ORG}`, 'onboarding-guide', 'Walk a new customer through the first week.')] },
    },
    orgs: {
      [ORG]: {
        orgId: ORG, closed: false, fileExists: true, fileProblem: null, problems: [], drafts: ['onboarding-guide'], unassigned: [], off: [],
        copies: [{ name: 'brand-review', location: 'org', origin: { kind: 'personal', provider: 'claude', ref: 'personal/brand-review', version: '2026-11-30T10:12:00Z', fingerprint: 'sha256:' + '0'.repeat(64) }, copied: '2026-12-01', fork: { adapted: true, originalChanged: true, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false } }],
        roles: [
          { roleId: 'cos', displayName: 'Ada', mode: 'assigned-plus-on-demand', effectiveMode: 'assigned-plus-on-demand', toolsLackSkill: false, modeSwitch: 'cos-fixed', hasAgentFile: false, full: false, skills: [], tokenEstimate: 0, drift: [] },
          { roleId: 'engineering', displayName: 'Max', mode: 'assigned-plus-on-demand', effectiveMode: 'assigned-plus-on-demand', toolsLackSkill: false, modeSwitch: 'yes', hasAgentFile: true, full: false, skills: [], tokenEstimate: 0, drift: [] },
          { roleId: 'design-brand', displayName: 'Lena', mode: 'assigned-plus-on-demand', effectiveMode: 'assigned-plus-on-demand', toolsLackSkill: false, modeSwitch: 'yes', hasAgentFile: true, full: false, tokenEstimate: 380, drift: [],
            skills: [{ ref: 'org/brand-review', name: 'brand-review', kind: 'org', description: brandCopy.description, missing: false, tokenEstimate: 380, needsTools: [], problems: [],
              origin: { kind: 'personal', provider: 'claude', ref: 'personal/brand-review', fingerprint: 'sha256:' + '0'.repeat(64) },
              fork: { adapted: true, originalChanged: true, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false } }] },
        ],
      },
    },
    account: { ok: true, email: 'ada@acme.example', orgName: 'ACME' },
    details: {
      'personal|brand-review': {
        skill: brandPersonal, bodyTruncated: false,
        frontmatter: [{ key: 'name', value: 'brand-review' }, { key: 'description', value: brandPersonal.description }],
        body: '# Brand review\n\nCheck the draft against the brand rules.\n\n- Palette: only the approved colours.\n- Voice: plain and short.\n\n```sh\nnpm run check\n```\n',
      },
      [`org:${ORG}|brand-review`]: {
        skill: brandCopy, bodyTruncated: false,
        frontmatter: [{ key: 'name', value: 'brand-review' }, { key: 'description', value: brandCopy.description }],
        body: '# Brand review\n\nCheck the draft against the brand rules.\n\n- Palette: only the approved colours.\n- Voice: plain and short.\n',
      },
    },
    ...patch,
  });
  // The media org chart shows each node's skill count from the skills state, as the app does with skills set up.
  {
    // Every node of the media org chart has a few placeholder skills, so none reads "No skills".
    const ms = skillsState();
    const msOrg = ms.orgs![ORG];
    const roles = msOrg.roles;
    const proto = roles[2].skills[0];
    const mk = (names: string[]) => names.map((n) => ({ ...proto, ref: `org/${n}`, name: n, description: `Placeholder skill: ${n}.` }));
    msOrg.roles = [
      { ...roles[0], skills: mk(['weekly-brief', 'intake', 'record-decision', 'status-report']) },
      { ...roles[1], skills: mk(['code-review', 'release-checklist', 'test-plan']) },
      { ...roles[2], skills: mk(['brand-review', 'copy-check', 'layout-audit']) },
      { ...roles[1], roleId: 'legal', displayName: 'Nora', skills: mk(['contract-review', 'policy-check']) },
    ];
    scenes.find((x) => x.name === 'media-org-chart')!.state.skills = ms;
  }
  const skillsSteps: Step[] = [{ click: { selector: sel.skillsButton } }, { waitFor: sel.skillsView }, { waitFor: sel.skillsRow }, { wait: 300 }];
  const skillsOrg = (name: string, steps: Step[]): Scene => ({
    name,
    state: base(cosThread({ entries: finishedTurn }), { skills: skillsState(), charts: { [ORG]: { chart: chartOf([max, lena]), live: { cos: { busy: false, handoffsWaiting: 0 }, departments: {} } } } }),
    steps,
  });
  // The list: the account line, filters, rows with their chips and connections.
  scenes.push(skillsOrg('skills-list', skillsSteps));
  // The detail of a skill: connected roles, suggestions, content and files.
  scenes.push(skillsOrg('skills-detail', [...skillsSteps, { click: { selector: '.ds-skills-row__name', text: 'brand-review', index: 0 } }, { waitFor: '.ds-skill' }, { wait: 300 }]));
  // The connect dialog: one tree for every org.
  scenes.push(skillsOrg('skills-connect', [...skillsSteps, { click: { selector: '.ds-skills-row__aside button', text: 'Connect', index: 0 } }, { waitFor: '.ds-tree' }, { wait: 300 }]));

  // One row per skill with its copies under it: every kind of line, at the usual size, the smallest window and a narrow list.
  {
    const orgNames: Record<string, string> = { [ORG]: 'ACME', bolt: 'BOLT', kite: 'KITE', studio: 'The Very Long Name Studio for Seasonal Projects and Events', pine: 'Pine Office' };
    const ids = Object.keys(orgNames);
    const hash = (c: string): string => 'sha256:' + c.repeat(64);
    const plugin = 'plugin:ceo-of-agents@acme';
    const copy = (name: string, ref: string, fork: Partial<typeof noChange> = {}): OrgSkills['copies'][number] => ({ name, location: 'org', origin: { kind: 'personal', provider: 'claude', ref, fingerprint: hash('0') }, copied: '2026-12-01', fork: { ...noChange, ...fork } });
    const noChange = { adapted: false, originalChanged: false, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false };
    const assigned = (name: string, ref: string): OrgSkills['roles'][number]['skills'][number] => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 380, needsTools: [], problems: [], origin: { kind: 'personal', provider: 'claude', ref, fingerprint: hash('0') }, fork: noChange });
    const roleNames = [['cos', 'Ada'], ['engineering', 'Max'], ['design-brand', 'Lena']] as const;
    const orgOf = (orgId: string, copies: OrgSkills['copies'], used: Partial<Record<string, OrgSkills['roles'][number]['skills']>> = {}): OrgSkills => ({
      orgId, closed: false, fileExists: true, fileProblem: null, problems: [], drafts: [], unassigned: [], off: [], copies,
      roles: roleNames.map(([roleId, displayName]) => ({ roleId, displayName, mode: 'assigned-plus-on-demand', effectiveMode: 'assigned-plus-on-demand', toolsLackSkill: false, modeSwitch: roleId === 'cos' ? 'cos-fixed' : 'yes', hasAgentFile: roleId !== 'cos', full: false, tokenEstimate: 0, drift: [], skills: used[roleId] ?? [] })),
    });
    const ref = (n: string): string => `plugin/ceo-of-agents/${n}`;
    const report = 'Turns the week\'s notes into a one-page report.';
    const rowsOrgs: Record<string, OrgSkills> = {
      [ORG]: orgOf(ORG, [copy('weekly-report', ref('weekly-report'), { adapted: true }), copy('meeting-notes', ref('meeting-notes')), copy('seo-check', 'link/https://example.com/seo'), copy('tone-of-voice', 'folder/tone', { originalChanged: true })], {
        cos: [assigned('weekly-report', ref('weekly-report'))],
        engineering: [assigned('weekly-report', ref('weekly-report')), assigned('meeting-notes', ref('meeting-notes'))],
        'design-brand': [assigned('tone-of-voice', 'folder/tone')],
      }),
      bolt: orgOf('bolt', [copy('meeting-notes', ref('meeting-notes'), { originalChanged: true, adapted: true }), copy('seo-check', 'link/https://example.com/seo'), copy('release-notes', 'personal/release-notes')], { engineering: [assigned('meeting-notes', ref('meeting-notes'))] }),
      kite: orgOf('kite', [copy('meeting-notes', ref('meeting-notes'), { needsCheck: true })]),
      studio: orgOf('studio', [copy('meeting-notes', ref('meeting-notes'), { adapted: true, needsPluginFiles: true })], { cos: [assigned('meeting-notes', ref('meeting-notes'))] }),
      pine: orgOf('pine', [copy('meeting-notes', 'org/bolt/meeting-notes')]),
    };
    const sources: SkillSource[] = [
      ...skillSources.filter((s) => !s.orgId),
      ...ids.map((id): SkillSource => ({ id: `org:${id}`, provider: 'claude', kind: 'org', label: t('skills.source.org', { name: orgNames[id] }), root: `/tmp/${id}-hq/.claude/skills`, readOnly: false, canToggle: false, orgId: id })),
      skillSources.find((s) => s.kind === 'org-draft')!,
    ];
    const inOrg = (id: string, folder: string, description: string, patch: Partial<SkillView> = {}): SkillView => skillView(`org:${id}`, folder, description, patch);
    const orgList = (id: string, list: SkillView[]) => [`org:${id}`, { sourceId: `org:${id}`, skills: list }] as const;
    const notes = 'Write short minutes with decisions and owners.';
    const rows = skillsState({
      sources,
      orgs: rowsOrgs,
      bySource: {
        personal: { sourceId: 'personal', skills: [skillView('personal', 'release-notes', 'Turn merged changes into plain release notes.'), skillView('personal', 'review', 'Review a draft for plain words.')] },
        'personal-pending': { sourceId: 'personal-pending', skills: [] },
        computer: { sourceId: 'computer', skills: [skillView('computer', 'review', 'Review a change before it is merged.')] },
        [plugin]: { sourceId: plugin, skills: [skillView(plugin, 'weekly-report', report), skillView(plugin, 'meeting-notes', notes)] },
        ...Object.fromEntries([
          orgList(ORG, [inOrg(ORG, 'weekly-report', report, { hash: hash('1') }), inOrg(ORG, 'meeting-notes', notes, { hash: hash('2') }), inOrg(ORG, 'seo-check', 'Check a page before it is published.'), inOrg(ORG, 'tone-of-voice', 'Write the way we talk.')]),
          orgList('bolt', [inOrg('bolt', 'meeting-notes', notes), inOrg('bolt', 'seo-check', 'Check a page before it is published.'), inOrg('bolt', 'release-notes', 'Turn merged changes into plain release notes.')]),
          orgList('kite', [inOrg('kite', 'meeting-notes', notes)]),
          orgList('studio', [inOrg('studio', 'meeting-notes', notes)]),
          orgList('pine', [inOrg('pine', 'meeting-notes', notes)]),
        ]),
        [`org-draft:${ORG}`]: { sourceId: `org-draft:${ORG}`, skills: [inOrg(ORG, 'meeting-notes', notes, { sourceId: `org-draft:${ORG}`, hash: hash('3') }), inOrg(ORG, 'weekly-report', report, { sourceId: `org-draft:${ORG}`, hash: hash('1') })] },
      },
    });
    const state = base(cosThread({ entries: finishedTurn }), { skills: rows, charts: { [ORG]: { chart: chartOf([max, lena]), live: noLive } } });
    const orgs = ids.map((id) => (id === ORG ? state.orgs[0] : orgSummary(id, orgNames[id])));
    state.orgs = orgs;
    state.views = { ...state.views, ...Object.fromEntries(orgs.slice(1).map((o) => [o.id, emptyView(o)])) };
    state.tabs = Object.fromEntries(ids.map((id) => [id, []]));
    state.charts = Object.fromEntries(ids.map((id) => [id, { chart: chartOf([max, lena]), live: noLive }]));
    const open: Step[] = [...skillsSteps, { wait: 400 }];
    const more: Step[] = [...open, { click: { selector: '.ds-skills-row__toggle', index: 0 } }, { wait: 400 }];
    scenes.push({ name: 'skills-rows', state, steps: open, width: 1280, height: 1100 });
    scenes.push({ name: 'skills-rows-open', state, steps: more, width: 1280, height: 1400 });
    scenes.push({ name: 'skills-rows-960', state, steps: open, width: 960, height: 600 });
    scenes.push({ name: 'skills-rows-narrow', state, steps: more, width: 760, height: 1500 });
  }

  // Discover: the directories' skills, one directory unreachable.
  const discoverCatalog: DiscoverCatalog = {
    directories: [{ id: 'local:official', label: 'official', ok: true, count: 2 }, { id: 'github:acme/skills', label: 'acme/skills', ok: false, error: { code: 'timeout' }, count: 0 }],
    results: [
      { key: 'local:official|pdf-forms@official', name: 'pdf-forms', description: 'Fill and read PDF forms.', directory: 'official', directoryId: 'local:official', check: 'provider', addable: true, version: '1.2.0' },
      { key: 'local:official|release-notes@official', name: 'release-notes', description: 'Turn merged changes into plain release notes.', directory: 'official', directoryId: 'local:official', check: 'needed', addable: true, license: 'MIT' },
    ],
  };
  scenes.push({ ...skillsOrg('skills-discover', [...skillsSteps, { click: { selector: '[role="tab"]', text: 'Discover', index: 0 } }, { waitFor: '.ds-skills-row__aside' }, { wait: 300 }]), });
  scenes[scenes.length - 1].state.skills = skillsState({ discover: discoverCatalog });
  // The check section of a skill with scripts, before the first run.
  scenes.push(skillsOrg('skills-check', [...skillsSteps, { click: { selector: '.ds-skills-row__name', text: 'pdf-tools', index: 0 } }, { waitFor: '.ds-skill' }, { wait: 300 }]));
  // The checklist after choosing a folder with several skills.
  const importStage: ImportStageResult = {
    ok: true, stage: 'shot', origin: { kind: 'folder', label: 'team-skills' },
    candidates: [
      { id: 'brand-review', name: 'brand-review', description: 'Review a draft against the brand rules.', problems: [], accountProblems: [], hasScripts: false, hasAllowedTools: false, sizeBytes: 2400, files: 2, exists: false },
      { id: 'pdf-forms', name: 'pdf-forms', description: 'Fill and read PDF forms.', problems: [], accountProblems: ['keys'], hasScripts: true, hasAllowedTools: false, sizeBytes: 9100, files: 4, exists: false },
      { id: 'draft', name: 'draft', description: '', problems: ['missingDescription'], accountProblems: [], hasScripts: false, hasAllowedTools: false, sizeBytes: 300, files: 1, exists: false },
    ],
  };
  scenes.push(skillsOrg('skills-import', [...skillsSteps, { click: { selector: 'button', text: 'Add skill', index: 0 } }, { click: { selector: '[role="menuitem"]', text: 'Import from a folder…', index: 0 } }, { waitFor: '.ds-dialog' }, { wait: 300 }]));
  scenes[scenes.length - 1].state.skills = skillsState({ importStage });
  // The editor of a skill waiting to be added: its text, and the live checks for the account.
  scenes.push(skillsOrg('skills-edit', [...skillsSteps, { click: { selector: '.ds-skills-row__name', text: 'meeting-notes', index: 0 } }, { waitFor: '.ds-skill' }, { click: { selector: 'button', text: 'Edit', index: 0 } }, { waitFor: 'textarea.ds-skill__editor' }, { wait: 300 }]));
  scenes[scenes.length - 1].state.skills = skillsState({
    editFiles: { 'personal-pending|meeting-notes|SKILL.md': { ok: true, path: 'SKILL.md', version: 'sha256:shot', text: '---\nname: meeting-notes\ndescription: Write short minutes with decisions and owners.\nargument-hint: topic\n---\n\n# Meeting notes\n\n1. List the decisions.\n2. Name an owner for each action.\n' } },
  });
  // The form for a new skill.
  scenes.push(skillsOrg('skills-new', [...skillsSteps, { click: { selector: 'button', text: 'Add skill', index: 0 } }, { click: { selector: '[role="menuitem"]', text: 'Write a new skill…', index: 0 } }, { waitFor: '.ds-dialog' }, { wait: 300 }]));
  // Names used by the settings and skills area review: the same scenes under the screen names, and one confirm dialog (delete a draft).
  const aliasScene = (from: string, name: string): void => {
    const found = scenes.find((s) => s.name === from);
    if (found) scenes.push({ ...found, name });
  };
  aliasScene('settings', 'settings-general');
  aliasScene('settings', 'settings-general-reduced-motion');
  aliasScene('skills-detail', 'skill-detail');
  aliasScene('skills-edit', 'skill-editor');
  scenes.push(skillsOrg('skills-dialog-delete', [...skillsSteps, { click: { selector: '.ds-skills-row__name', text: 'onboarding-guide', index: 0 } }, { waitFor: '.ds-skill' }, { click: { selector: 'button', text: 'Delete from this org', index: 0 } }, { waitFor: '[role="alertdialog"]' }, { wait: 300 }]));
  // Recorded clip for a social post: add a skill of your own and connect it to the chief of staff. The Skills view, the "Write a new skill" form and the
  // connect dialog are the real UI; only the data is mocked (`skills.live`: the mock keeps what the view writes and reads it back). 960 x 960, no toasts.
  {
    const own = skillsState();
    const bySource = { ...own.bySource, computer: { sourceId: 'computer', skills: [] }, [`org-draft:${ORG}`]: { sourceId: `org-draft:${ORG}`, skills: [] } };
    const orgs = { [ORG]: { ...own.orgs![ORG], drafts: [] } };
    // The list is drawn only once every org's chart has been read, so BOLT and KITE need one too.
    const state = base(cosThread({ entries: finishedTurn }), { skills: { ...own, sources: own.sources.map((src) => (src.root ? { ...src, root: src.root.replace('/tmp/acme-app', '~/.ceo-of-agents').replace('/tmp/acme-hq', '~/orgs/acme').replace('/tmp/acme-home', '~') } : src)), bySource, orgs, live: true }, charts: Object.fromEntries([ORG, 'bolt', 'kite'].map((id) => [id, { chart: chartOf(id === ORG ? [max, lena] : []), live: noLive }])) }, { departments });
    const bolt = orgSummary('bolt', 'BOLT');
    const kite = orgSummary('kite', 'KITE');
    state.orgs = [state.orgs[0], bolt, kite];
    state.views = { ...state.views, bolt: emptyView(bolt), kite: emptyView(kite) };
    state.tabs = { ...state.tabs, bolt: [], kite: [] };
    const skillName = 'my-voice-on-slack';
    const skillWhat = 'Writes Slack messages the way I do';
    const at: Array<{ at: number; step: Step }> = [];
    const go = (hoverAt: number, selector: string, text?: string): void => {
      at.push({ at: hoverAt, step: { hover: { selector, text } } }, { at: hoverAt + 380, step: { click: { selector, text } } });
    };
    const typeOut = (from: number, to: number, selector: string, index: number, value: string, chunk: number): void => {
      const n = Math.ceil(value.length / chunk);
      for (let i = 1; i <= n; i++) at.push({ at: from + Math.round((i * (to - from)) / n), step: { type: { selector, index, value: value.slice(0, i * chunk) } } });
    };
    go(500, sel.skillsButton);
    go(1600, 'button', 'Add skill');
    go(2300, '[role="menuitem"]', 'Write a new skill');
    typeOut(2950, 3650, '.ds-dialog input[type="text"]', 0, skillName, 2);
    typeOut(3750, 4750, '.ds-dialog input[type="text"]', 1, skillWhat, 3);
    go(4900, '.ds-dialog button[type="submit"]');
    go(5800, '.ds-skill button', 'Connect');
    go(6600, '.ds-tree__row', 'Chief of staff');
    go(7300, '.ds-dialog__actions button', 'Apply');
    go(8400, 'button', 'All skills');
    // The line under the new row that says who has the skill; the mouse is moved again so the hover is picked up while frames are captured.
    for (const t of [9300, 9500, 9800]) at.push({ at: t, step: { hover: { selector: `ul[id*="${skillName}"] .ds-skills-copy__main`, text: 'ACME' } } });
    scenes.push({
      name: 'media-skills-add',
      width: 960,
      height: 960,
      state,
      steps: [{ wait: 200 }],
      record: { fps: 30, durationMs: 11600, cursorStart: [840, 760], hideToasts: true },
      timeline: at,
    });
  }
  // The org chart with "Show skills" on: count labels under every role, the pills in a band with their dashed links, markers on the way.
  {
    const own = skillsState();
    const org = own.orgs![ORG];
    const noFork = { adapted: false, originalChanged: false, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false };
    const assignedOf = (name: string, patch: Partial<OrgSkills['roles'][number]['skills'][number]> = {}): OrgSkills['roles'][number]['skills'][number] => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 380, needsTools: [], problems: [], fork: noFork, ...patch });
    const intake = assignedOf('intake', { ref: 'plugin/ceo-of-agents/intake', kind: 'plugin', fork: undefined });
    const withSkills: OrgSkills = {
      ...org,
      roles: org.roles.map((r) =>
        r.roleId === 'cos' ? { ...r, skills: [intake, assignedOf('meeting-notes')], tokenEstimate: 760 }
        : r.roleId === 'engineering' ? { ...r, skills: [intake, assignedOf('release-notes'), assignedOf('pdf-tools', { fork: { ...noFork, needsCheck: true } })], tokenEstimate: 1140 }
        : r),
    };
    scenes.push({
      name: 'org-chart-skills',
      state: base(cosThread({ entries: finishedTurn }), { skills: { ...own, orgs: { [ORG]: withSkills } }, settings: { ...settingsBase, chartShowSkills: true }, charts: { [ORG]: { chart: chartOf([max, lena]), live: noLive } } }, { departments, waiting: waitingFull.slice(0, 2) }),
      steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { waitFor: '.ds-org-pill' }, { wait: 500 }],
    });
    // With tasks too: shown with the skills hidden (and the warning line), gone while the skills are shown.
    const task = { id: 't', name: 'Weekly numbers', owner: 'engineering', readAt: null, when: 'Every Monday at 09:00' };
    const scheduled: ScheduledViewData = { account: null, own: [task, { ...task, id: 'u', name: 'Morning brief', owner: 'cos' }], others: null, readAt: null, reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, late: [], unrecorded: { count: 0, busy: false } };
    for (const show of [false, true]) {
      scenes.push({
        name: `org-chart-tasks-skills-${show ? 'shown' : 'hidden'}`,
        state: base(cosThread({ entries: finishedTurn }), { skills: { ...own, orgs: { [ORG]: withSkills } }, settings: { ...settingsBase, chartShowSkills: show }, charts: { [ORG]: { chart: chartOf([max, lena]), live: noLive } }, scheduled: { [ORG]: scheduled } }, { departments, waiting: waitingFull.slice(0, 2) }),
        steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { waitFor: show ? '.ds-org-pill' : '.ds-org-task' }, { wait: 700 }],
      });
    }
  }

  // The role skills panel with about 30 available skills (generic names): the dialog must fit the window and scroll inside.
  {
    const names = ['api-review', 'release-notes', 'changelog', 'code-review', 'test-plan', 'bug-triage', 'incident-report', 'meeting-agenda', 'status-update', 'roadmap-review', 'user-interview', 'survey-summary', 'style-guide', 'icon-audit', 'copy-edit', 'data-brief', 'budget-check', 'risk-register', 'vendor-review', 'onboarding-plan', 'faq-draft', 'press-note', 'newsletter', 'translation-check', 'accessibility-audit', 'performance-review', 'migration-plan', 'dependency-audit', 'security-checklist', 'launch-checklist'];
    const base0 = skillsState();
    const many = { ...base0, bySource: { ...base0.bySource, personal: { sourceId: 'personal', skills: [...base0.bySource!.personal.skills, ...names.map((n) => skillView('personal', n, `Generic helper: ${n.replace(/-/g, ' ')}.`))] } } };
    const openPanel: Step[] = [{ click: { selector: 'button[aria-label="Skills: Lena"]' } }, { waitFor: '.ds-dialog' }, { wait: 600 }, { snap: 'shot' },
      { measure: { as: 'box', script: '(() => { const d = document.querySelector(".ds-dialog").getBoundingClientRect(); const b = document.querySelector(".ds-dialog__body"); return { top: d.top, bottom: d.bottom, h: d.height, win: innerHeight, bodyScroll: b ? b.scrollHeight > b.clientHeight : null, docScroll: document.scrollingElement.scrollHeight > innerHeight }; })()' } }];
    for (const [w, h] of [[1280, 800], [960, 700]]) {
      scenes.push({ name: `hand5-skills-modal-${w}`, state: base(cosThread({ entries: finishedTurn }), { skills: many, charts: { [ORG]: { chart: chartOf([max, lena]), live: noLive } } }, { departments, waiting: waitingFull.slice(0, 2) }), steps: openPanel, width: w, height: h });
    }
  }

  // Every dialog on the design system's Dialog, at two window sizes and one short window, with a measure of the dialog box: it must
  // sit inside the window and scroll its own body (names `dialogfit-<dialog>-<w>x<h>`).
  {
    const longText = (n: number, what: string): string => Array.from({ length: n }, (_, i) => `${what} ${i + 1}: a generic line of demo text that fills one row of the dialog.`).join('\n\n');
    const dialogMeasure: Step = { measure: { as: 'box', script: '(() => { const all = [...document.querySelectorAll(".ds-dialog, .modal")]; const el = all[all.length - 1]; if (!el) return null; const d = el.getBoundingClientRect(); const b = el.querySelector(".ds-dialog__body") || el; const hd = el.querySelector(".ds-dialog__head"); return { top: Math.round(d.top), bottom: Math.round(d.bottom), h: Math.round(d.height), win: innerHeight, fits: d.top >= 0 && d.bottom <= innerHeight, bodyScrolls: b.scrollHeight > b.clientHeight, headTop: hd ? Math.round(hd.getBoundingClientRect().top) : null, docScroll: document.scrollingElement.scrollHeight > innerHeight }; })()' } };
    const record: DecisionRecord = { number: '0042', title: 'A long demo record', summary: 'A demo record with many sections.', body: Array.from({ length: 12 }, (_, i) => `## Section ${i + 1}\n\n${longText(3, 'Paragraph')}`).join('\n\n') };
    const chapterOpen: ThreadCard[] = [{ slug: 'older-topic', title: 'Older topic', schema: 'thread/2', theme: 'launch', state: 'open', line: 'Waiting on the final copy.', opened: '2026-12-01', updated: '2026-12-10', source: 'chat', summary: longText(8, 'Summary'), whereItStands: longText(8, 'Stands'), stillOpen: Array.from({ length: 25 }, (_, i) => `Open item ${i + 1}: a generic task that is still pending.`), branches: '', links: [], words: 400, problems: [] }];
    const chapterState = (): SceneState => {
      const st = base(cosThread({ entries: [
        entry('c1', 'user', 'Where are we on the launch?', 3 * 24 * 60 * MIN),
        entry('c2', 'assistant', 'The copy is nearly final.', 3 * 24 * 60 * MIN - MIN),
        entry('c3', 'session', '', 2 * 24 * 60 * MIN),
        entry('c4', 'user', 'Anything new?', 5 * MIN),
        entry('c5', 'assistant', 'Nothing yet. Details are in [the older chapter](coa:chapter/older-topic).', 4 * MIN),
      ] }));
      st.chapters = { cards: chapterOpen, backfillChapters: [], backfill: { status: 'none', mode: 'find', cap: '30d', fromEntryId: null, cursorEntryId: null, chunksDone: 0, chunksTotal: 0, startedAt: null, finishedAt: null, error: null }, dismissed: true, periods: { summaries: {}, problems: [] } };
      return st;
    };
    const decisionState = (): SceneState => ({ ...base(cosThread({ entries: [entry('d1', 'assistant', 'We settled this in [the long demo record](coa:decision/42).', 4 * MIN)] })), decisionRecord: record });
    const sources: { name: string; make: () => { state: SceneState; steps: Step[] } }[] = [];
    for (const n of ['skills-connect', 'skills-import', 'skills-new', 'tab-close-dialog', 'look-icon', 'look-colour', 'look-picture-crop']) {
      sources.push({ name: n, make: () => { const f = scenes.find((x) => x.name === n)!; return { state: f.state, steps: f.steps }; } });
    }
    sources.push({ name: 'decision-record', make: () => ({ state: decisionState(), steps: [{ click: { selector: 'button, a', text: 'the long demo record' } }, { waitFor: '.ds-dialog' }, { wait: 600 }] }) });
    sources.push({ name: 'chapter-card', make: () => ({ state: chapterState(), steps: [{ waitFor: '.ds-chat-message' }, { wait: 600 }, { click: { selector: 'button, a', text: 'the older chapter' } }, { waitFor: '.ds-dialog' }, { wait: 600 }] }) });
    for (const src of sources) {
      for (const [w, h] of [[1280, 800], [960, 700], [960, 360]]) {
        const made = src.make();
        scenes.push({ name: `dialogfit-${src.name}-${w}x${h}`, state: made.state, steps: [...made.steps, dialogMeasure], width: w, height: h });
      }
    }
  }

  // ---- 1.0 hand-test shots (uncommitted harness variants; `hand-*`) ----
  {
    const handChart = (depts: OrgChartDepartment[], picture: boolean): OrgChart => {
      const chart = chartOf(depts);
      if (!picture) return chart;
      const cos = resolveLook({ subject: 'cos', name: 'Ada', entry: { picture: true } as never, roleDefault: chart.looks!.cos.resolved as never, picture: { exists: true, valid: true, stamp: '1-1' } });
      return { ...chart, looks: { ...chart.looks!, cos: { ...chart.looks!.cos, resolved: cos } } };
    };
    const pic = `data:image/png;base64,${solidPng(256, 256, [200, 120, 60], (x, y) => (Math.hypot(x - 128, y - 100) < 50 || y > 170 ? [240, 220, 190] : [200, 120, 60])).toString('base64')}`;
    const live: OrgChartLive = { cos: { busy: false, handoffsWaiting: 0 }, departments: {} };
    const nora3 = chartDept('legal', 'nora', 'Nora', { workers: [], look: lookOf('scale', 'neutral') });
    scenes.push({
      name: 'hand-banner',
      state: thread(cosThread({ entries: finishedTurn, inbox: [{ path: 'inbox/2026-12-18-max-checklist.md', name: 'Max', stamp: '1-1' }] })),
      steps: [{ waitFor: sel.composer }, { wait: 400 }],
    });
    scenes.push({
      name: 'hand-ticks',
      state: thread(cosThread({
        entries: [
          entry('k1', 'user', 'Summarise the open items.', 4 * MIN),
          entry('k2', 'assistant', 'Two items are open: the release notes and the login typo.', 3 * MIN),
          entry('k3', 'user', 'Two things for today:\n1. Check the login typo.\n2. Ask Max when the release checklist will be ready, and tell me as soon as it is.', 2 * MIN),
          entry('k4', 'user', 'And tell me when engineering is done.', 1 * MIN),
        ],
        busy: true, activity: { startedAt: ago(42_000), current: 'Reading state.md', steps: 3 },
        ticks: { k1: 'taken', k3: 'taken', k4: 'queued' }, canWithdraw: true,
      })),
      steps: [{ waitFor: '.ds-chat-message' }, { wait: 500 }],
    });
    scenes.push({ ...chartScene('hand-chart-small', handChart([max, lena, nora3], false), departments, {}, panelClosed), height: 800 });
    scenes.push({ ...chartScene('hand-chart-small-panel', handChart([max, lena, nora3], false), departments), height: 800 });
    scenes.push({
      name: 'hand-picture-waiting',
      state: { ...base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart: handChart([max, lena], true), live } } }, { departments, waiting: waitingFull.slice(0, 2) }), lookPictureUrl: pic },
      steps: [{ waitFor: '.ds-waiting-card' }, { wait: 800 }],
    });
    scenes.push({
      name: 'hand-picture-chart',
      state: { ...base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart: handChart([max, lena], true), live } } }, { departments, waiting: waitingFull.slice(0, 2) }), lookPictureUrl: pic },
      steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { wait: 800 }],
    });
    scenes.push({
      name: 'hand-picture-skills',
      state: (() => {
        const own = skillsState();
        const noFork = { adapted: false, originalChanged: false, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false };
        const a = (name: string, patch: Partial<OrgSkills['roles'][number]['skills'][number]> = {}): OrgSkills['roles'][number]['skills'][number] => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 380, needsTools: [], problems: [], fork: noFork, ...patch });
        const withCos: OrgSkills = { ...own.orgs![ORG], roles: own.orgs![ORG].roles.map((r) => (r.roleId === 'cos' ? { ...r, skills: [a('release-notes'), a('intake', { ref: 'plugin/ceo-of-agents/intake', kind: 'plugin', fork: undefined })] } : r)) };
        return { ...base(cosThread({ entries: finishedTurn }), { skills: { ...own, orgs: { [ORG]: withCos } }, charts: { [ORG]: { chart: handChart([max, lena], true), live } } }), lookPictureUrl: pic };
      })(),
      steps: [{ click: { selector: sel.skillsButton } }, { waitFor: sel.skillsView }, { waitFor: sel.skillsRow }, { wait: 800 }],
    });
  }

  // The chat window at the two supported widths (area A of the design-system port): `chat-<what>-<width>`.
  for (const w of [1280, 960]) {
    const size = { width: w, height: w === 1280 ? 820 : 760 };
    const chat = (what: string, state: SceneState, steps: Step[], extra: Partial<Scene> = {}) => scenes.push({ name: `chat-${what}-${w}`, state, steps, ...size, ...extra });
    chat('cos', thread(cosThread({ entries: finishedTurn })), [{ waitFor: sel.composer }, { wait: 300 }]);
    chat('streaming', thread(cosThread({
      entries: runningEntries, busy: true,
      activity: { startedAt: ago(20_000), current: null, steps: 2 },
      streaming: 'Lena has one open question on the **palette**: the dark variant of the accent colour fails the contrast check, so she proposes two options and',
    })), [{ waitFor: sel.live }]);
    chat('composer-one-line', thread(cosThread({ entries: finishedTurn })), [{ type: { selector: sel.composer, value: 'Please check the login typo as well.' } }, { wait: 200 }]);
    chat('composer-multi-line', thread(cosThread({ entries: finishedTurn })), [{ type: { selector: sel.composer, value: 'Two things for today:\n1. Check the login typo.\n2. Tell me when the welcome screen is ready.\n3. Add the hosting plan to my list.' } }, { wait: 200 }]);
    chat('dialog', closeState(false), [{ click: { selector: sel.tab, text: 'Max' } }, { click: { selector: sel.tabClose, index: 0 } }, { waitFor: sel.alertDialog }, { wait: 300 }]);
    // Pre-1.0 review: read ticks on sent messages, file chips (video, audio, PDF) in the composer, item-code links in a reply.
    chat('ticks', thread(cosThread({
      entries: [
        entry('k1', 'user', 'Summarise the open items.', 4 * MIN),
        entry('k2', 'assistant', 'Two items are open: the release notes and the login typo.', 3 * MIN),
        entry('k3', 'user', 'Also check the login typo.', 2 * MIN),
        entry('k4', 'user', 'And tell me when engineering is done.', 1 * MIN),
      ],
      busy: true, activity: { startedAt: ago(42_000), current: 'Reading state.md', steps: 3 },
      ticks: { k1: 'taken', k3: 'taken', k4: 'queued' }, canWithdraw: true,
    })), [{ waitFor: '.ds-chat-message__ticks.is-read' }, { waitFor: '.ds-chat-message__delivery-note button' }, { wait: 300 }]);
    chat('attachments', thread(cosThread({ entries: finishedTurn })), [
      { files: { event: 'drop', selector: '.ds-composer', items: [
        { name: 'demo-walkthrough.mp4', type: 'video/mp4', data: Buffer.from('placeholder video').toString('base64') },
        { name: 'voice-note.m4a', type: 'audio/mp4', data: Buffer.from('placeholder audio').toString('base64') },
        { name: 'launch-brief.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 placeholder').toString('base64') },
      ] } },
      { waitFor: '.ds-chip--file' },
      { wait: 400 },
    ]);
    chat('item-codes', base(cosThread({
      entries: [
        entry('c1', 'user', 'What is waiting on me?', 3 * MIN),
        entry('c2', 'assistant', 'Two things need you. Start with ACME-A4: it launches the beta once ACME-A5 and ACME-A6 are done. Then [the hosting plan](coa:item/ACME-D1) for the docs site. Both are in the panel on the right.', 2 * MIN),
      ],
    }), {}, {
      // The codes the reply names are on the pending list (a code that is not there reads as a neutral "an item", by design).
      waiting: [
        ...waitingFull,
        { code: 'ACME-A4', kind: 'A', urgency: 'normal', action: 'ok', escalate: false, since: dayStr(1), text: 'Launch the beta to the first 50 testers' },
        { code: 'ACME-A5', kind: 'A', urgency: 'normal', action: 'do', escalate: false, since: dayStr(2), text: 'Send the tester list to the team' },
        { code: 'ACME-A6', kind: 'A', urgency: 'low', action: 'ok', escalate: false, since: dayStr(2), text: 'Approve the beta welcome email' },
      ],
    }), [{ waitFor: '.item-code' }, { wait: 300 }]);
    chat('toast', thread(cosThread({ entries: finishedTurn })), [{ waitFor: sel.toast }], { events: [{ type: 'notice', orgId: ORG, text: t('notice.handedOver', { org: 'ACME', persona: 'Max' }), openChat: true }] });
  }

  scenes.push(...timelineScenes({ org: ORG, base: (thread, patch) => base(thread, patch), cosThread, tabThread, tab, settings: settingsBase }));
  scenes.push(...sideScenes({ org: ORG, base: (thread, patch) => base(thread, patch), cosThread, tabThread, tab, settings: settingsBase }));
  scenes.push(...streamsScenes({ org: ORG, base: (thread, patch) => base(thread, patch), cosThread, tabThread, tab, settings: settingsBase }));
  scenes.push(...pictureScenes({ org: ORG, base: (thread, patch) => base(thread, patch), cosThread, tabThread, tab, settings: settingsBase }));
  scenes.push(...resultScenes({ org: ORG, base: (thread, patch) => base(thread, patch), cosThread, tabThread, tab, settings: settingsBase }));
  scenes.push(...permissionScenes({ org: ORG, base: (thread, patch) => base(thread, patch), cosThread, tabThread, tab, settings: settingsBase }));

  // ---- Review scenes `hand2-*`: DOM measurements (`measure`), per-frame samplers (`sampleStart`/`sampleStop`, `bootSample`) and motion frames (`snap`) ----
  {
    const R = 'const R = (e) => { const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(2), r: +r.right.toFixed(2), t: +r.top.toFixed(2), b: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; };';
    const TXT = 'const TXT = (el) => { const rs = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (!n.textContent.trim()) continue; const g = document.createRange(); g.selectNodeContents(n); rs.push(...[...g.getClientRects()].filter((x) => x.width > 0)); } return { l: Math.min(...rs.map((x) => x.left)), r: Math.max(...rs.map((x) => x.right)), t: Math.min(...rs.map((x) => x.top)), b: Math.max(...rs.map((x) => x.bottom)), lines: new Set(rs.map((x) => Math.round(x.top))).size }; };';
    const m = (as: string, body: string): Step => ({ measure: { as, script: `(() => { ${R} ${TXT} ${body} })()` } });
    const from = (name: string): Scene => {
      const s = scenes.find((x) => x.name === name);
      if (!s) throw new Error(`scene ${name} missing`);
      return s;
    };
    const clone = (name: string, src: string, more: Step[], extra: Partial<Scene> = {}): Scene => {
      const s = from(src);
      return { ...s, name, steps: [...s.steps, ...more], ...extra };
    };
    const pic = `data:image/png;base64,${solidPng(256, 256, [200, 120, 60], (x, y) => (Math.hypot(x - 128, y - 100) < 50 || y > 170 ? [240, 220, 190] : [200, 120, 60])).toString('base64')}`;
    const withPic = (chart: OrgChart): OrgChart => {
      const cos = resolveLook({ subject: 'cos', name: 'Ada', entry: { picture: true } as never, roleDefault: chart.looks!.cos.resolved as never, picture: { exists: true, valid: true, stamp: '1-1' } });
      return { ...chart, looks: { ...chart.looks!, cos: { ...chart.looks!.cos, resolved: cos } } };
    };
    const liveNone: OrgChartLive = { cos: { busy: false, handoffsWaiting: 0 }, departments: {} };

    // 2: timeline rail and header chip, measured. Closed, docked open (1280), overlay (960); every date one line, centred on the rail's inner box.
    const TL = `const rail = document.querySelector('.ds-tl-rail'); const rr = R(rail); const cs = getComputedStyle(rail);
      const il = rr.l + parseFloat(cs.borderLeftWidth), ir = rr.r - parseFloat(cs.borderRightWidth), cx = (il + ir) / 2;
      const periods = [...rail.querySelectorAll('.ds-tl-rail__period')].map((p) => { const t = TXT(p); const b = R(p); return { text: p.textContent, selected: p.getAttribute('aria-current') === 'true', lines: t.lines, textOffset: +((t.l + t.r) / 2 - cx).toFixed(2), pillOffset: +((b.l + b.r) / 2 - cx).toFixed(2), pillW: b.w, h: b.h }; });
      const tg = rail.querySelector('.ds-tl-rail__toggle'); const tb = R(tg);
      const panel = document.querySelector('.ds-tl-panel'); const pr = panel ? R(panel) : null;
      const tab = document.querySelector('.chat-tabs [role="tab"]'); const tabR = tab ? R(tab) : null;
      return { railW: rr.w, railBorder: [cs.borderLeftWidth, cs.borderRightWidth], innerCentre: cx, toggleOffset: +((tb.l + tb.r) / 2 - cx).toFixed(2), toggleBox: tb, periods, panelRight: pr && pr.r, panelFill: panel && getComputedStyle(panel).backgroundColor, railFill: cs.backgroundColor, chipLeft: tabR && tabR.l, chipFromRailEdge: tabR && +(tabR.l - rr.r).toFixed(2), chipFromPanelEdge: tabR && pr ? +(tabR.l - pr.r).toFixed(2) : null, ariaExpanded: tg.getAttribute('aria-expanded') };`;
    for (const w of [1280, 960]) {
      for (const st of ['closed', 'open']) scenes.push(clone(`hand2-timeline-${st}-${w}`, `chat-timeline-${st}-${w}`, [m('tl', TL)]));
    }
    // 2d at 1280 with the overlay: the chip does not move (960 open is an overlay).
    scenes.push(clone('hand2-timeline-open-1100', 'chat-timeline-open-960', [m('tl', TL)], { width: 1100 }));

    // 1: org rail gaps.
    scenes.push(clone('hand2-rail', 'rail', [m('rail', `const tiles = [...document.querySelectorAll('.ds-org-rail__orgs .ds-org-tile'), document.querySelector('.ds-org-rail__add .ds-org-tile, .ds-org-rail__add-tile, .ds-org-rail__add')].filter(Boolean).map((e) => R(e)); const rail = R(document.querySelector('.ds-org-rail')); return { rail, tiles, gaps: tiles.slice(1).map((t, i) => +(t.t - tiles[i].b).toFixed(2)) };`)]));

    // 3: banner and composer edges.
    scenes.push(clone('hand2-banner-1280', 'hand-banner', [m('edges', `const n = document.querySelector('.ds-composer__notice, .ds-inbox-banner'); const c = document.querySelector('.ds-composer'); return { banner: n && R(n), composer: c && R(c), gap: n && c ? +(R(c).t - R(n).b).toFixed(2) : null };`)]));
    scenes.push({ ...clone('hand2-banner-960', 'hand-banner', [m('edges', `const n = document.querySelector('.ds-composer__notice, .ds-inbox-banner'); const c = document.querySelector('.ds-composer'); return { banner: n && R(n), composer: c && R(c), gap: n && c ? +(R(c).t - R(n).b).toFixed(2) : null };`)]), width: 960, height: 760 });

    // 4: side panel type and gaps (with a picture fixture so cards are real).
    scenes.push(clone('hand2-panel', 'hand-picture-waiting', [m('panel', `const heads = [...document.querySelectorAll('.side-panel .ds-section-head')].map((h) => { const tg = h.querySelector('.ds-section-head__toggle'); const cs = getComputedStyle(tg); return { text: h.textContent.trim().slice(0, 20), box: R(h), font: cs.fontSize + '/' + cs.lineHeight + ' ' + cs.fontWeight }; }); const cards = [...document.querySelectorAll('.side-panel .ds-waiting-card')].map((c) => R(c)); const title = document.querySelector('.ds-waiting-card__title, .ds-waiting-card p'); const rows = [...document.querySelectorAll('.side-panel .ds-department-row, .side-panel [class*=dept]')].slice(0, 2).map((e) => R(e)); return { heads, cards, cardTitleFont: title && getComputedStyle(title).fontSize + '/' + getComputedStyle(title).lineHeight, gapHeadToFirstCard: +(cards[0].t - heads[0].box.b).toFixed(2), gapCardsToNextHead: +(heads[1].box.t - cards[cards.length - 1].b).toFixed(2), rows };`)]));

    // 5: ticks inside the bubble.
    scenes.push(clone('hand2-ticks', 'hand-ticks', [m('ticks', `const out = []; for (const e of document.querySelectorAll('.ds-chat-message')) { const tick = [...e.querySelectorAll('svg')].find((v) => { const r = R(v); return r.w === 16 && r.h === 10; }); if (!tick) continue; let bub = tick.parentElement; while (bub && bub !== e && getComputedStyle(bub).backgroundColor === 'rgba(0, 0, 0, 0)') bub = bub.parentElement; const bb = bub && bub !== e ? R(bub) : null; const tr = R(tick); out.push({ text: e.textContent.slice(0, 24), bubble: bb, tick: tr, rightInset: bb && +(bb.r - tr.r).toFixed(2), bottomInset: bb && +(bb.b - tr.b).toFixed(2), inside: bb ? tr.l >= bb.l && tr.r <= bb.r && tr.t >= bb.t && tr.b <= bb.b : null }); } return { rows: out, delivery: document.querySelectorAll('.ds-chat-message__delivery').length };`)]));

    // 6: legend on one line, small org, 1280 x 800.
    scenes.push(clone('hand2-legend', 'hand-chart-small', [m('legend', `const lg = document.querySelector('[class*=legend]'); const items = lg ? [...lg.children].map((c) => R(c)) : []; return { legend: lg && R(lg), rows: new Set(items.map((i) => Math.round(i.t))).size, items, view: innerHeight, chartBottom: R(document.querySelector('.ds-org-chart')).b };`)]));

    // 7: skills near their users, links drawn; a skill shared with the chief of staff. Panel closed, 2x crop is taken from this scene.
    scenes.push({ ...clone('hand2-skills-chart', 'org-chart-skills', [{ click: { selector: sel.panelToggle } }, { wait: 700 }, m('links', `const svg = [...document.querySelectorAll('.ds-org-chart svg')]; const paths = [...document.querySelectorAll('.ds-org-chart svg path, .ds-org-chart svg line, .ds-org-chart svg polyline')].map((p) => ({ cls: p.getAttribute('class'), d: (p.getAttribute('d') || p.getAttribute('points') || '').slice(0, 160), dash: getComputedStyle(p).strokeDasharray, w: getComputedStyle(p).strokeWidth })); const nodes = [...document.querySelectorAll('.ds-org-node')].map((n) => ({ t: n.textContent.slice(0, 24), box: R(n) })); const pills = [...document.querySelectorAll('.ds-org-pill')].map((n) => ({ t: n.textContent, box: R(n) })); return { nodes, pills, paths };`)]), height: 820 });

    // 8/10/21: pictures and looks. The CoS has a picture; Max and Lena have icon-on-colour looks; Tia has no icon (initial).
    const tia = chartDept('people', 'tia', 'Tia', { look: lookOf(null, 'neutral') });
    const lookDepts: Department[] = [...departments, { id: 'people', agent: 'tia', persona: 'Tia', role: 'People' }];
    const lookChart = withPic(chartOf([max, lena, tia]));
    const lookView = { departments: lookDepts, waiting: waitingFull.slice(0, 2) };
    const maxTab = tab('t1', 'max', 'Max', 'Engineering');
    const lookThreads = {
      [`${ORG}|cos`]: cosThread({ entries: finishedTurn }),
      [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { entries: [entry('m1', 'user', 'Fix the flaky test in the welcome screen.', 5 * MIN), entry('m2', 'assistant', 'Fixed. The test waited for a timer that no longer exists; I removed the wait and reran the suite: 212 passed.', 4 * MIN)] }),
    };
    const looksState = (): SceneState => ({ ...base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart: lookChart, live: liveNone } }, tabs: { [ORG]: [maxTab] }, threads: lookThreads }, lookView), lookPictureUrl: pic });
    const AVATARS = `const av = [...document.querySelectorAll('.ds-avatar')].map((a) => { const f = a.querySelector('.ds-avatar__face'); const img = a.querySelector('img'); const txt = (f && f.textContent || '').trim(); const where = a.closest('.ds-waiting-card') ? 'waiting' : a.closest('.side-panel') ? 'panel' : a.closest('.ds-chat-message') ? 'chat' : a.closest('.ds-org-node') ? 'chart' : a.closest('[role=tablist], .ds-tabstrip') ? 'tabs' : a.closest('.ds-skills-row') ? 'skills' : 'other'; const b = R(a); const tb = txt && f ? TXT(f) : null; return { where, size: b.w, img: !!img, imgDraggable: img ? img.draggable : null, letter: txt, letterFits: tb ? tb.l >= b.l - 0.5 && tb.r <= b.r + 0.5 && tb.t >= b.t - 0.5 && tb.b <= b.b + 0.5 : null }; }); return { av, allImgNotDraggable: [...document.querySelectorAll('img')].filter((i) => !i.closest('.ds-chat-message__body')).every((i) => i.draggable === false) };`;
    scenes.push({ name: 'hand2-looks-chat-cos', state: looksState(), steps: [{ waitFor: '.ds-waiting-card' }, { wait: 800 }, m('avatars', AVATARS)] });
    scenes.push({ name: 'hand2-looks-chat-dept', state: looksState(), steps: [{ click: { selector: sel.tab, text: 'Max' } }, { waitFor: '.ds-chat-message' }, { wait: 800 }, m('avatars', AVATARS)] });
    scenes.push({ name: 'hand2-looks-chart', state: looksState(), steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { wait: 800 }, m('avatars', AVATARS)] });
    scenes.push({
      name: 'hand2-looks-skills',
      state: (() => {
        const own = skillsState();
        const noFork = { adapted: false, originalChanged: false, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false };
        const a = (name: string, patch: Partial<OrgSkills['roles'][number]['skills'][number]> = {}): OrgSkills['roles'][number]['skills'][number] => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 380, needsTools: [], problems: [], fork: noFork, ...patch });
        const orgSk: OrgSkills = { ...own.orgs![ORG], roles: [...own.orgs![ORG].roles.map((r) => (r.roleId === 'cos' ? { ...r, skills: [a('release-notes')] } : r.roleId === 'engineering' ? { ...r, skills: [a('release-notes'), a('pdf-tools', { ref: 'computer/pdf-tools' })] } : r)), { ...own.orgs![ORG].roles[1], roleId: 'people', displayName: 'Tia', skills: [a('release-notes')] }] };
        return { ...looksState(), skills: { ...own, orgs: { [ORG]: orgSk } } };
      })(),
      steps: [{ click: { selector: sel.skillsButton } }, { waitFor: sel.skillsView }, { waitFor: sel.skillsRow }, { wait: 900 }, m('avatars', AVATARS)],
    });

    // 9: launch. The sampler runs from the first byte of the page: tile count and rail geometry per animation frame.
    scenes.push({
      name: 'hand2-launch',
      state: { ...base(cosThread({ entries: finishedTurn })), orgs: [orgSummary(ORG, 'ACME'), orgSummary('bolt', 'BOLT'), orgSummary('kite', 'KITE')] , views: { [ORG]: emptyView(orgSummary(ORG, 'ACME'), { departments, waiting: waitingFull.slice(0, 2) }), bolt: emptyView(orgSummary('bolt', 'BOLT')), kite: emptyView(orgSummary('kite', 'KITE')) }, tabs: { [ORG]: [], bolt: [], kite: [] } },
      bootSample: { as: 'launch', script: `JSON.stringify({ rail: !!document.querySelector('.ds-org-rail'), orgTiles: document.querySelectorAll('.ds-org-rail__orgs .ds-org-tile').length, add: document.querySelectorAll('.ds-org-tile--add').length, title: !!document.querySelector('.ds-org-rail__title'), marker: !!document.querySelector('.ds-org-rail__orgs[data-has-active]'), topbar: !!document.querySelector('.ds-topbar'), thread: !!document.querySelector('.ds-composer'), loading: !!(document.body && /Loading/.test(document.body.textContent || '')) })` },
      steps: [{ waitFor: '.ds-org-tile' }, { wait: 800 }],
    });

    // 11 + 13: org switch. Marker transform and the department list per frame, plus frames.
    const bolt2 = orgSummary('bolt', 'BOLT');
    const kite2 = orgSummary('kite', 'KITE');
    const nora = chartDept('legal', 'nora', 'Nora', { workers: [], look: lookOf('scale', 'neutral') });
    const otto = chartDept('finance', 'otto', 'Otto', { workers: [], look: lookOf('wallet', 'neutral') });
    const pia = chartDept('marketing', 'pia', 'Pia', { workers: [reader], look: lookOf('megaphone', 'pink') });
    const boltDepts: Department[] = [{ id: 'legal', agent: 'nora', persona: 'Nora', role: 'Legal' }, { id: 'finance', agent: 'otto', persona: 'Otto', role: 'Finance' }, { id: 'marketing', agent: 'pia', persona: 'Pia', role: 'Marketing' }];
    const switchState = (): SceneState => ({
      ...base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart: chartOf([max, lena]), live: liveNone }, bolt: { chart: chartOf([nora, otto, pia]), live: liveNone }, kite: { chart: chartOf([max]), live: liveNone } } }, { departments, waiting: waitingFull.slice(0, 2) }),
      orgs: [orgSummary(ORG, 'ACME'), bolt2, kite2],
      views: { ...base(cosThread()).views, bolt: emptyView(bolt2, { departments: boltDepts, waiting: waitingFull.slice(0, 1).map((w) => ('code' in w ? { ...w, code: w.code.replace('ACME-', 'BOLT-') } : w)) }), kite: emptyView(kite2, { departments: departments.slice(0, 1) }) },
      threads: { [`${ORG}|cos`]: cosThread({ entries: finishedTurn }), 'bolt|cos': cosThread({ orgId: 'bolt', entries: finishedTurn.slice(0, 2) }), 'kite|cos': cosThread({ orgId: 'kite', entries: [] }) },
      tabs: { [ORG]: [], bolt: [], kite: [] },
    });
    const SWITCH = `JSON.stringify({ marker: getComputedStyle(document.querySelector('.ds-org-rail__orgs'), '::before').transform, idx: getComputedStyle(document.querySelector('.ds-org-rail__orgs')).getPropertyValue('--_active-index'), dept: [...document.querySelectorAll('.side-panel .ds-section-head')].map((h) => h.textContent.trim()).join('|') + '#' + [...document.querySelectorAll('.side-panel [class*=department] [class*=name], .side-panel [class*=dept] [class*=name]')].map((x) => x.textContent).join(','), deptText: (document.querySelector('.side-panel')||{}).innerText && document.querySelector('.side-panel').innerText.replace(/\\s+/g, ' ').slice(0, 400), thread: document.querySelectorAll('.ds-chat-message').length })`;
    scenes.push({
      name: 'hand2-org-switch',
      state: switchState(),
      steps: [{ waitFor: sel.composer }, { wait: 600 }, { snap: 'f0' }, { sampleStart: { as: 'switch', script: SWITCH } }, { click: { selector: sel.orgIcon, index: 1 } }, { snap: 'f1' }, { snap: 'f2' }, { snap: 'f3' }, { wait: 700 }, { sampleStop: 'switch' }, { snap: 'f4' }],
    });

    // Org switch in detail: tile tops, running animations and the department rows per frame (kept to check the swap is one step).
    const SWITCH_DETAIL = `JSON.stringify({ tiles: [...document.querySelectorAll('.ds-org-rail__orgs .ds-org-tile')].map((e) => Math.round(e.getBoundingClientRect().top * 10) / 10), railScroll: document.querySelector('.ds-org-rail__orgs').scrollTop, railAnims: document.querySelector('.ds-org-rail__item').getAnimations().map((a) => a.id + '|' + a.effect.getTiming().duration + '|' + JSON.stringify(a.effect.getKeyframes().map((k) => k.translate || k.transform || k.opacity)) + '|' + Math.round(a.currentTime)), railItem: [...document.querySelectorAll('.ds-org-rail__item')].map((e) => e.offsetTop + '/' + e.offsetHeight + '/' + e.className.replace('ds-org-rail__item', '')).join(' ') + ' ul:' + document.querySelector('.ds-org-rail__orgs').offsetTop + ' title:' + document.querySelector('.ds-org-rail__title').offsetHeight + ' rail:' + document.querySelector('.ds-org-rail').scrollTop, anims: document.getAnimations().map((a) => (a.effect && a.effect.target && (a.effect.target.className || a.effect.target.tagName)) + ':' + (a.animationName || a.constructor.name)).slice(0, 8), rows: [...document.querySelectorAll('.side-panel .ds-department-row')].map((e) => e.querySelector('[class*=name]') ? e.querySelector('[class*=name]').textContent.slice(0, 8) + '@' + Math.round(e.getBoundingClientRect().top) + 'o' + getComputedStyle(e).opacity : '?'), swap: [...document.querySelectorAll('.dept-swap')].map((e) => getComputedStyle(e).opacity), heads: [...document.querySelectorAll('.side-panel .ds-section-head')].map((h) => Math.round(h.getBoundingClientRect().top)), cards: document.querySelectorAll('.side-panel .ds-waiting-card').length, sw: [document.querySelector('.side-panel').parentElement.scrollWidth, document.querySelector('.side-panel').parentElement.clientWidth] })`;
    scenes.push({
      name: 'hand3-switch-detail',
      state: switchState(),
      steps: [{ waitFor: sel.composer }, { wait: 600 }, { sampleStart: { as: 'detail', script: SWITCH_DETAIL } }, { click: { selector: sel.orgIcon, index: 1 } }, { wait: 900 }, { sampleStop: 'detail' }, { sampleStart: { as: 'back', script: SWITCH_DETAIL } }, { click: { selector: sel.orgIcon, index: 0 } }, { wait: 900 }, { sampleStop: 'back' }],
    });

    // Org switch, one source of truth: per painted frame the header name, the rail's active tile and what the side panel shows (a frame that names two orgs is a mixed frame).
    const SWITCH_SYNC = `JSON.stringify({ head: ((document.querySelector('.ds-topbar') || {}).innerText || '').split('\\n')[0].trim(), rail: document.querySelector('.ds-org-rail__orgs').style.getPropertyValue('--_active-index'), cards: document.querySelectorAll('.side-panel .ds-waiting-card').length, depts: [...document.querySelectorAll('.side-panel .ds-dept-row__name')].map((e) => e.textContent.trim().split(' ')[0]).join(','), msgs: document.querySelectorAll('.ds-chat-message').length })`;
    scenes.push({
      name: 'org-switch-sync',
      state: switchState(),
      steps: [{ waitFor: sel.composer }, { wait: 600 }, { sampleStart: { as: 'sync', script: SWITCH_SYNC } }, { click: { selector: sel.orgIcon, index: 1 } }, { wait: 900 }, { sampleStop: 'sync' }],
    });

    // The Departments fold in detail: row identity (a row that is rebuilt loses its mark), geometry, opacity and running animations per frame.
    const DEPT_FOLD = `JSON.stringify({ rows: [...document.querySelectorAll('.side-panel .ds-dept-row')].map((e) => { const k = e._seen ? 'same' : 'NEW'; e._seen = 1; const r = e.getBoundingClientRect(); return k + '@' + Math.round(r.top) + '/' + getComputedStyle(e).opacity; }), anims: document.querySelectorAll('.side-panel .ds-dept-row').length ? [...document.querySelectorAll('.side-panel .ds-dept-row')[0].getAnimations()].map((a) => a.animationName || 'x').join(',') : '', sw: document.querySelector('.ds-app-shell__side') ? [document.querySelector('.ds-app-shell__side').scrollWidth, document.querySelector('.ds-app-shell__side').clientWidth] : null })`;
    scenes.push({
      name: 'hand3-dept-fold',
      state: { ...base(cosThread({ entries: finishedTurn }), {}, { departments, waiting: waitingFull.slice(0, 2) }) },
      steps: [{ waitFor: '.ds-waiting-card' }, { wait: 800 }, { sampleStart: { as: 'close', script: DEPT_FOLD } }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 1 } }, { wait: 700 }, { sampleStop: 'close' }, { sampleStart: { as: 'open', script: DEPT_FOLD } }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 1 } }, { wait: 700 }, { sampleStop: 'open' }, { sampleStart: { as: 'top', script: DEPT_FOLD } }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 0 } }, { wait: 700 }, { sampleStop: 'top' }, { sampleStart: { as: 'topopen', script: DEPT_FOLD } }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 0 } }, { wait: 700 }, { sampleStop: 'topopen' }],
    });

    // 12: fold close. Frames and the position of the next heading per frame.
    const FOLD = `JSON.stringify([...document.querySelectorAll('.side-panel .ds-section-head')].map((h) => Math.round(h.getBoundingClientRect().top * 10) / 10))`;
    scenes.push({
      name: 'hand2-fold',
      state: { ...base(cosThread({ entries: finishedTurn }), {}, { departments, waiting: waitingFull.slice(0, 2) }) },
      steps: [{ waitFor: '.ds-waiting-card' }, { wait: 600 }, { snap: 'open' }, { sampleStart: { as: 'fold', script: FOLD } }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 0 } }, { snap: 'f1' }, { snap: 'f2' }, { snap: 'f3' }, { wait: 700 }, { sampleStop: 'fold' }, { snap: 'closed' }],
    });
    scenes.push({
      name: 'hand2-fold-reopen-top',
      state: { ...base(cosThread({ entries: finishedTurn }), {}, { departments, waiting: waitingFull.slice(0, 2) }) },
      steps: [{ waitFor: '.ds-waiting-card' }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 0 } }, { wait: 700 }, { snap: 'closed' }, { sampleStart: { as: 'fold', script: FOLD } }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 0 } }, { snap: 'f1' }, { snap: 'f2' }, { snap: 'f3' }, { wait: 700 }, { sampleStop: 'fold' }, { snap: 'open' }],
    });
    scenes.push({
      name: 'hand2-fold-reopen',
      state: { ...base(cosThread({ entries: finishedTurn }), {}, { departments, waiting: waitingFull.slice(0, 2) }) },
      steps: [{ waitFor: '.ds-waiting-card' }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 1 } }, { wait: 700 }, { snap: 'closed' }, { sampleStart: { as: 'fold', script: FOLD } }, { click: { selector: '.side-panel .ds-section-head__toggle', index: 1 } }, { snap: 'f1' }, { snap: 'f2' }, { snap: 'f3' }, { wait: 700 }, { sampleStop: 'fold' }, { snap: 'open' }],
    });

    // 15: a skill opened from the org chart has "Back to the org". 19: the skills list appears in its final order.
    const skFrom = (): SceneState => {
      const own = skillsState();
      const noFork = { adapted: false, originalChanged: false, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false };
      const a = (name: string, patch: Partial<OrgSkills['roles'][number]['skills'][number]> = {}): OrgSkills['roles'][number]['skills'][number] => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 380, needsTools: [], problems: [], fork: noFork, ...patch });
      const intake = a('intake', { ref: 'plugin/ceo-of-agents/intake', kind: 'plugin', fork: undefined });
      const orgSk: OrgSkills = { ...own.orgs![ORG], roles: own.orgs![ORG].roles.map((r) => (r.roleId === 'cos' ? { ...r, skills: [intake, a('meeting-notes')] } : r.roleId === 'engineering' ? { ...r, skills: [intake, a('release-notes')] } : r)) };
      const rn = skillView(`org:${ORG}`, 'release-notes', 'Turn merged changes into plain release notes.');
      return {
        ...base(cosThread({ entries: finishedTurn }), { skills: { ...own, bySource: { ...own.bySource, [`org:${ORG}`]: { sourceId: `org:${ORG}`, skills: [brandCopy, rn] } }, orgs: { [ORG]: orgSk }, details: { ...own.details, [`org:${ORG}|release-notes`]: { skill: rn, bodyTruncated: false, frontmatter: [{ key: 'name', value: 'release-notes' }], body: '# Release notes\n\nTurn merged changes into plain release notes.\n' } } }, settings: { ...settingsBase, chartShowSkills: true }, charts: { [ORG]: { chart: chartOf([max, lena]), live: liveNone } } }, { departments, waiting: waitingFull.slice(0, 2) }),
      };
    };
    scenes.push({
      name: 'hand2-skill-from-org',
      state: skFrom(),
      steps: [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { waitFor: '.ds-org-pill' }, { wait: 500 }, { snap: 'chart' }, { click: { selector: '.ds-org-pill', text: 'release-notes' } }, { waitFor: '.ds-skill' }, { wait: 600 }, { snap: 'detail' }, m('back', `return { skillOpen: !!document.querySelector('.ds-skill'), chartOpen: !!document.querySelector('.ds-org-chart'), back: [...document.querySelectorAll('button, a')].filter((b) => /Back/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') || ''))).map((b) => ({ text: b.textContent.trim(), box: R(b) })) };`), { click: { selector: 'button', text: 'Back to ACME' } }, { wait: 700 }, { snap: 'after-back' }, m('after', `return { skillOpen: !!document.querySelector('.ds-skill'), chartOpen: !!document.querySelector('.ds-org-chart'), chat: !!document.querySelector('.ds-composer') };`)],
    });
    scenes.push({
      name: 'hand2-skills-list',
      state: skFrom(),
      steps: [{ sampleStart: { as: 'list', script: `JSON.stringify({ firstRowY: (() => { const r = document.querySelector('.ds-skills-row'); return r ? Math.round(r.getBoundingClientRect().top * 10) / 10 : null; })(), rows: [...document.querySelectorAll('.ds-skills-row')].map((r) => r.querySelector('.ds-skills-row__name') ? r.querySelector('.ds-skills-row__name').textContent : (r.className.includes('skeleton') ? '~' : '?')) })` } }, { click: { selector: sel.skillsButton } }, { snap: 'f1' }, { snap: 'f2' }, { waitFor: sel.skillsRow }, { snap: 'f3' }, { wait: 800 }, { sampleStop: 'list' }, { snap: 'final' }],
    });

    // 16 / 17: the tab row at 1280, 960 and 760, a department tab selected: the pill wraps label + close; the hand-over button at the right end.
    const manyTabs = (): SceneState => ({
      ...base(cosThread({ entries: finishedTurn }), {
        tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering'), tab('t2', 'lena', 'Lena', 'Design and brand'), tab('t3', 'nora', 'Nora', 'Legal')] },
        threads: { [`${ORG}|cos`]: cosThread({ entries: finishedTurn }), [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering', { entries: [entry('m1', 'user', 'Fix the flaky test.', 3 * MIN), entry('m2', 'assistant', 'Fixed and rerun: 212 passed.', 2 * MIN)] }), [`${ORG}|tab:t2`]: tabThread('t2', 'Lena', 'Design and brand', {}), [`${ORG}|tab:t3`]: tabThread('t3', 'Nora', 'Legal', {}) },
      }),
    });
    const TABS = `const pills = [...document.querySelectorAll('.thread-head [role="tab"], .chat-tabs [role="tab"]')].map((p) => { const lab = p.querySelector('.ds-tab__label'); const cl = p.querySelector('.ds-tab__close'); const pr = R(p); const lr = lab && R(lab); const tl = lab && TXT(lab); const cr = cl && R(cl); return { text: p.textContent.trim(), selected: p.getAttribute('aria-selected') === 'true', pill: pr, label: lr, textBox: tl && { l: tl.l, r: tl.r }, close: cr, labelInside: lr ? lr.l >= pr.l - 0.5 && lr.r <= pr.r + 0.5 : null, closeInside: cr ? cr.l >= pr.l - 0.5 && cr.r <= pr.r + 0.5 && cr.t >= pr.t - 0.5 && cr.b <= pr.b + 0.5 : null, padLeft: lr ? +(lr.l - pr.l).toFixed(1) : null, padRight: cr ? +(pr.r - cr.r).toFixed(1) : null, gap: lr && cr ? +(cr.l - lr.r).toFixed(1) : null }; });
      const head = document.querySelector('.thread-head') || document.querySelector('.chat-tabs'); const hb = R(head); const btn = [...document.querySelectorAll('.thread-head button, .chat-tabs button, .chat-tabs ~ * button')].filter((b) => /hand/i.test(b.textContent + (b.getAttribute('aria-label') || ''))).map((b) => ({ text: b.textContent.trim(), box: R(b) })); const strip = document.querySelector('.ds-tabstrip'); return { head: hb, strip: strip && R(strip), pills, btn, overflowX: document.documentElement.scrollWidth > innerWidth };`;
    const PILL = `JSON.stringify((() => { const ind = document.querySelector('.ds-tabs__indicator'); const wrap = document.querySelector('.ds-tab-wrap.is-selected') || document.querySelector('.ds-tab[aria-selected="true"]'); if (!wrap) return null; const w = wrap.getBoundingClientRect(); const i = ind ? ind.getBoundingClientRect() : null; const f = (n) => Math.round(n * 100) / 100; return { slide: ind && ind.parentElement.getAttribute('data-slide'), wrap: [f(w.left), f(w.width), f(w.height)], ind: i && [f(i.left), f(i.width), f(i.height)], dW: i && f(i.width - w.width), dL: i && f(i.left - w.left), fonts: document.fonts.status }; })())`;
    for (const [w, h] of [[1280, 820], [960, 760]] as const) {
      scenes.push({ name: `hand2-tabs-${w}`, state: manyTabs(), width: w, height: h, steps: [{ waitFor: sel.tab }, { sampleStart: { as: 'pill', script: PILL } }, { click: { selector: sel.tab, text: 'Max', index: 0 } }, { waitFor: '.ds-chat-message' }, { snap: 'f1' }, { wait: 700 }, { sampleStop: 'pill' }, { snap: 'shot' }, m('tabs', TABS)] });
    }

    // 18: chapter title swap. Scroll the chat across a chapter boundary; sample the sticky line (box and text) per frame, plus frames.
    scenes.push({
      ...clone('hand2-topic-swap', 'chat-timeline-closed-1280', []),
      steps: [...from('chat-timeline-closed-1280').steps, { sampleStart: { as: 'topic', script: `JSON.stringify((() => { const t = document.querySelector('.thread-topic'); if (!t) return null; const r = t.getBoundingClientRect(); const l = t.querySelector('.ds-topic-line'); const lr = l && l.getBoundingClientRect(); return { t: Math.round(r.top * 10) / 10, h: Math.round(r.height * 10) / 10, line: l && l.className, lt: lr && Math.round(lr.top * 10) / 10, lh: lr && Math.round(lr.height * 10) / 10, text: t.innerText.replace(/\\s+/g, ' ').trim() }; })())` } }, { snap: 'f0' }, m('scroll', `const b = document.querySelector('.thread-body'); const marks = [...document.querySelectorAll('[class*=chapter], [class*=day-divider], .ds-day-divider')].map((e) => e.getBoundingClientRect().top + b.scrollTop); b.scrollTop = b.scrollTop - Math.min(b.clientHeight * 0.9, 600); return { scrollTop: b.scrollTop, marks: marks.length };`), { snap: 'f1' }, { snap: 'f2' }, { snap: 'f3' }, { wait: 800 }, { sampleStop: 'topic' }, { snap: 'f4' }],
    });

    // 20: skill detail: headings and the "Show as text" toggle.
    scenes.push(clone('hand2-skill-detail', 'skills-detail', [
      m('detail', `const hs = [...document.querySelectorAll('.ds-skill__h, .ds-skill__section > h2, .ds-skill__section > h3, .ds-skill h2, .ds-skill h3')].map((h) => ({ text: h.textContent.trim().slice(0, 30), box: R(h), tb: TXT(h) })); const tg = document.querySelector('.ds-skill__toggle'); const content = hs.find((h) => /^Content/i.test(h.text)); const tbx = tg && R(tg); const tt = tg && TXT(tg); return { hs: hs.map((h) => ({ text: h.text, t: h.box.t, b: h.box.b, h: h.box.h })), toggle: tg && { text: tg.textContent.trim(), box: tbx, textCentreY: +((tt.t + tt.b) / 2).toFixed(2) }, contentCentreY: content ? +((content.tb.t + content.tb.b) / 2).toFixed(2) : null };`),
      m('md', `const body = [...document.querySelectorAll('h1, h2, h3, h4')].filter((h) => !h.closest('.ds-skill__section > h2') && h.textContent.trim() === 'Brand review'); const out = body.map((h) => { const cs = getComputedStyle(h); const prev = h.previousElementSibling, next = h.nextElementSibling; h.scrollIntoView({ block: 'center' }); const hb = R(h); const par = h.parentElement; const first = par.firstElementChild === h; const tg = document.querySelector('.ds-skill__toggle'); const nx = next && R(next); return { tag: h.tagName, font: cs.fontSize + '/' + cs.lineHeight + ' ' + cs.fontWeight, marginTop: cs.marginTop, marginBottom: cs.marginBottom, box: hb, isFirstChild: first, gapPrev: prev ? +(hb.t - R(prev).b).toFixed(2) : null, gapNext: nx ? +(nx.t - hb.b).toFixed(2) : null, nextTag: next && next.tagName, nextFont: next && getComputedStyle(next).fontSize + '/' + getComputedStyle(next).lineHeight, textH: TXT(h).b - TXT(h).t, parentClass: par.className }; }); return { count: out.length, headings: out };`),
      { wait: 300 }, { snap: 'markdown' },
    ]));

    // 22: usage chips: session, weekly, per model.
    const usageAll: PlanUsage = {
      status: 'allowed', limitType: 'five_hour', resetsAt: new Date(Date.now() + 125 * MIN).toISOString(), at: new Date().toISOString(),
      windows: [
        { key: 'five_hour', utilization: 0.18, resetsAt: new Date(Date.now() + 125 * MIN).toISOString(), status: 'allowed' },
        { key: 'seven_day', utilization: 0.42, resetsAt: new Date(Date.now() + 76 * 3_600_000).toISOString(), status: 'allowed' },
        { key: 'seven_day_opus', utilization: 0.64, resetsAt: new Date(Date.now() + 76 * 3_600_000).toISOString(), status: 'allowed' },
        { key: 'seven_day_sonnet', utilization: 0.12, resetsAt: new Date(Date.now() + 76 * 3_600_000).toISOString(), status: 'allowed' },
      ],
    };
    for (const [w, h] of [[1280, 820], [960, 760]] as const) {
      scenes.push({ name: `hand2-usage-${w}`, state: { ...base(cosThread({ entries: finishedTurn })), usage: usageAll }, width: w, height: h, steps: [{ waitFor: '.ds-usage-chip' }, { wait: 500 }, m('usage', `const chips = [...document.querySelectorAll('.ds-usage-chip__chip')].map((c) => ({ text: c.textContent.trim(), box: R(c) })); const bar = document.querySelector('.ds-topbar'); return { chips, count: chips.length, bar: bar && R(bar), overflow: chips.length ? chips[chips.length - 1].box.r > innerWidth : null };`)] });
    }

    // 22: usage chips: a full reading, then a reading with only one window, then an empty one, then a failed refresh click; chips counted after each.
    const stamp = (windows: PlanUsage['windows']): PlanUsage => ({ ...usageAll, windows, at: new Date().toISOString() });
    const countStep = (as: string): Step => m(as, `const chips = [...document.querySelectorAll('.ds-usage-chip__chip')].map((c) => ({ text: c.textContent.trim(), box: R(c) })); return { count: chips.length, chips };`);
    scenes.push({
      name: 'hand2-usage-updates',
      state: { ...base(cosThread({ entries: finishedTurn })), usage: usageAll, usageRefresh: 'failed' },
      steps: [
        { waitFor: '.ds-usage-chip' }, { wait: 500 }, countStep('c1-full'), { snap: 'c1-full' },
        { emit: { type: 'usage', usage: stamp([usageAll.windows[2]]) } }, { wait: 300 }, countStep('c2-model-only'), { snap: 'c2-model-only' },
        { emit: { type: 'usage', usage: stamp([usageAll.windows[0]]) } }, { wait: 300 }, countStep('c3-session-only'), { snap: 'c3-session-only' },
        { emit: { type: 'usage', usage: stamp([]) } }, { wait: 300 }, countStep('c4-empty'), { snap: 'c4-empty' },
        { click: { selector: '.ds-usage-chip__chip', index: 0 } }, { wait: 600 }, countStep('c5-failed-refresh'), { snap: 'c5-failed-refresh' },
      ],
    });

    // ===== Round 3 (`hand4-*`): the final fixes, measured =====
    const EFF = 'const eff = (e) => { let o = 1; for (let n = e; n && n !== document.documentElement; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return +o.toFixed(3); };';
    const iife = (body: string): string => `(() => { ${R} ${TXT} ${EFF} ${body} })()`;
    const mi = (as: string, script: string): Step => ({ measure: { as, script } });

    // 9: launch, 3 orgs, badges on two. Per frame from the first byte: rail, tiles, "+", badges, marker (transform, transitions).
    const LAUNCH = iife(`const o = document.querySelector('.ds-org-rail__orgs'); const cs = o && getComputedStyle(o, '::before'); const tiles = [...document.querySelectorAll('.ds-org-rail__orgs .ds-org-tile')]; return JSON.stringify({ rail: !!document.querySelector('.ds-org-rail'), tiles: tiles.length, tops: tiles.map((e) => Math.round(e.getBoundingClientRect().top)), add: document.querySelectorAll('.ds-org-tile--add').length, badges: document.querySelectorAll('.ds-org-tile__badge').length, marker: !!(o && o.hasAttribute('data-has-active')), settled: !!(o && o.hasAttribute('data-settled')), markerT: cs ? cs.transform : null, markerOp: cs ? cs.opacity : null, pseudoAnims: document.getAnimations().filter((a) => a.effect && a.effect.pseudoElement).length, railOp: eff(document.querySelector('.ds-org-rail') || document.body), topbar: !!document.querySelector('.ds-topbar'), thread: !!document.querySelector('.ds-composer') });`);
    scenes.push({
      name: 'hand4-launch',
      state: { ...base(cosThread({ entries: finishedTurn })), orgs: [orgSummary(ORG, 'ACME'), orgSummary('bolt', 'BOLT'), orgSummary('kite', 'KITE')], views: { [ORG]: emptyView(orgSummary(ORG, 'ACME'), { departments, waiting: waitingFull.slice(0, 2) }), bolt: emptyView(orgSummary('bolt', 'BOLT'), { waiting: waitingFull.slice(0, 1) }), kite: emptyView(orgSummary('kite', 'KITE')) }, tabs: { [ORG]: [], bolt: [], kite: [] } },
      bootSample: { as: 'launch', script: LAUNCH },
      steps: [{ snap: 'f0' }, { wait: 120 }, { snap: 'f1' }, { wait: 300 }, { snap: 'f2' }, { wait: 600 }, { snap: 'f3' }, { wait: 1000 }, { snap: 'f4' }],
    });

    // 11 / 13: org switch with the Departments section open and closed: tile tops, rows (name@top/effective opacity), heads, cards, chat, animations per frame.
    const SW4 = iife(`const orgs = document.querySelector('.ds-org-rail__orgs'); const side = document.querySelector('.side-panel'); return JSON.stringify({ tiles: [...document.querySelectorAll('.ds-org-rail__orgs .ds-org-tile')].map((e) => Math.round(e.getBoundingClientRect().top * 10) / 10), marker: getComputedStyle(orgs, '::before').transform, rows: [...document.querySelectorAll('.side-panel .ds-dept-row')].map((e) => e.textContent.trim().slice(0, 4) + '@' + Math.round(e.getBoundingClientRect().top) + '/' + eff(e)), heads: [...document.querySelectorAll('.side-panel .ds-section-head')].map((h) => Math.round(h.getBoundingClientRect().top)), cards: [...document.querySelectorAll('.side-panel .ds-waiting-card')].map((e) => Math.round(e.getBoundingClientRect().top) + '/' + eff(e)), ph: document.querySelectorAll('.side-panel .dept-placeholder__row').length, rowCount: document.querySelectorAll('.side-panel .ds-dept-row').length, msgs: document.querySelectorAll('.ds-chat-message').length, msgOp: document.querySelector('.ds-chat-message') ? eff(document.querySelector('.ds-chat-message')) : null, sideOp: eff(side), anims: document.getAnimations().map((a) => (a.animationName || a.transitionProperty || 'x')).filter((n) => n !== 'ds-live-shimmer').join(','), sw: [side.scrollWidth, side.clientWidth] });`);
    const deptToggle = '.side-panel .ds-section-head__toggle';
    // Closed: the section is folded in both orgs (the fold is remembered per org), then ACME to BOLT.
    const foldBoth: Step[] = [{ click: { selector: deptToggle, index: 1 } }, { wait: 600 }, { click: { selector: sel.orgIcon, index: 1 } }, { wait: 900 }, { click: { selector: deptToggle, index: 1 } }, { wait: 600 }, { click: { selector: sel.orgIcon, index: 0 } }, { wait: 900 }];
    for (const [suffix, pre] of [['', [] as Step[]], ['-closed', foldBoth]] as const) {
      scenes.push({
        name: `hand4-switch${suffix}`,
        state: switchState(),
        steps: [{ waitFor: sel.composer }, { wait: 600 }, ...pre, { snap: 'f0' }, { sampleStart: { as: 'go', script: SW4 } }, { click: { selector: sel.orgIcon, index: 1 } }, { snap: 'f1' }, { snap: 'f2' }, { snap: 'f3' }, { wait: 800 }, { sampleStop: 'go' }, { snap: 'f4' }, { sampleStart: { as: 'back', script: SW4 } }, { click: { selector: sel.orgIcon, index: 0 } }, { wait: 800 }, { sampleStop: 'back' }],
      });
    }

    // 12 + Departments fold: heads, cards and rows (identity "s" kept / "N" new, top, effective opacity) per frame; four sequences with frames.
    const FOLD4 = iife(`return JSON.stringify({ heads: [...document.querySelectorAll('.side-panel .ds-section-head')].map((h) => Math.round(h.getBoundingClientRect().top * 10) / 10), cards: [...document.querySelectorAll('.side-panel .ds-waiting-card')].map((e) => { const k = e._s ? 's' : 'N'; e._s = 1; return k + '@' + Math.round(e.getBoundingClientRect().top) + '/' + eff(e); }), rows: [...document.querySelectorAll('.side-panel .ds-dept-row')].map((e) => { const k = e._s ? 's' : 'N'; e._s = 1; return k + '@' + Math.round(e.getBoundingClientRect().top) + '/' + eff(e); }) });`);
    const seq = (tag: string, idx: number): Step[] => [{ snap: `${tag}-f0` }, { sampleStart: { as: tag, script: FOLD4 } }, { click: { selector: deptToggle, index: idx } }, { snap: `${tag}-f1` }, { snap: `${tag}-f2` }, { snap: `${tag}-f3` }, { wait: 700 }, { sampleStop: tag }, { snap: `${tag}-f4` }];
    scenes.push({
      name: 'hand4-fold',
      state: { ...base(cosThread({ entries: finishedTurn }), {}, { departments, waiting: waitingFull.slice(0, 2) }) },
      steps: [{ waitFor: '.ds-waiting-card' }, { wait: 800 }, { sampleStart: { as: 'init', script: FOLD4 } }, { wait: 100 }, { sampleStop: 'init' }, ...seq('wclose', 0), ...seq('wopen', 0), ...seq('dclose', 1), ...seq('dopen', 1)],
    });

    // 19: skills. Opening the view (first row y per frame, rows with opacity), then typing a filter one character at a time.
    const ROWS4 = iife(`return JSON.stringify([...document.querySelectorAll('.ds-skills-row')].map((r) => { const n = r.querySelector('.ds-skills-row__name'); return (n ? n.textContent : '?') + '@' + Math.round(r.getBoundingClientRect().top * 10) / 10 + '/' + eff(r); }));`);
    const typeFilter = (v: string): Step[] => [{ type: { selector: '.skills-view input[type="search"]', value: v } }, { wait: 140 }];
    scenes.push({
      name: 'hand4-skills',
      state: skFrom(),
      steps: [
        { sampleStart: { as: 'open', script: ROWS4 } }, { click: { selector: sel.skillsButton } }, { snap: 'open-f1' }, { snap: 'open-f2' }, { waitFor: sel.skillsRow }, { snap: 'open-f3' }, { wait: 800 }, { sampleStop: 'open' }, { snap: 'open-f4' },
        { sampleStart: { as: 'filter', script: ROWS4 } },
        ...typeFilter('r'), { snap: 'filter-f1' }, ...typeFilter('re'), ...typeFilter('rel'), { snap: 'filter-f2' }, ...typeFilter('rele'), ...typeFilter('relea'), ...typeFilter('releas'), { snap: 'filter-f3' }, ...typeFilter('release'),
        ...typeFilter('releas'), ...typeFilter('rel'), ...typeFilter('re'), ...typeFilter('r'), ...typeFilter(''), { wait: 500 }, { sampleStop: 'filter' }, { snap: 'filter-f4' },
      ],
    });

    // 20: a long skill: frontmatter table, h1, three paragraphs, h2, ordered list.
    {
      const longBody = '# Brand review\n\nCheck every draft against the brand rules before it goes out, and say plainly what you changed.\n\nStart with the palette: only the approved colours are allowed, and a new colour needs a note in the review.\n\nThen read the draft aloud. Voice is plain and short; a sentence that needs a breath in the middle is two sentences.\n\n## Steps\n\n1. Open the draft and the brand file side by side.\n2. Mark every colour, font and logo use that breaks a rule.\n3. Rewrite the lines that sound too long.\n4. Send the list back with the fixed draft.\n';
      const fm = [{ key: 'name', value: 'brand-review' }, { key: 'description', value: brandCopy.description }, { key: 'allowed-tools', value: 'Read, Grep' }, { key: 'version', value: '1.2' }];
      const ownL = skillsState();
      const detailsL = { ...ownL.details, 'personal|brand-review': { skill: brandPersonal, bodyTruncated: false, frontmatter: fm, body: longBody }, [`org:${ORG}|brand-review`]: { skill: brandCopy, bodyTruncated: false, frontmatter: fm, body: longBody } };
      const MD4 = iife(`const c = document.querySelector('.skills-md'); if (!c) return { error: 'no .skills-md' }; const kids = [...c.children]; const blocks = kids.map((k) => ({ tag: k.tagName, box: R(k), text: k.textContent.trim().slice(0, 24), mt: getComputedStyle(k).marginTop, mb: getComputedStyle(k).marginBottom })); const fmEl = [...document.querySelectorAll('.ds-skill *')].filter((x) => /frontmatter|header|table|dl/i.test(String(x.className) + x.tagName) && !c.contains(x) && !x.contains(c) && x.getBoundingClientRect().height > 40 && x.textContent.includes('allowed-tools')).sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height); const fmBox = fmEl.length ? fmEl[fmEl.length - 1] : null; const table = fmBox ? [{ cls: String(fmBox.className), tag: fmBox.tagName, box: R(fmBox) }] : []; const gaps = blocks.slice(1).map((b, i) => ({ from: blocks[i].tag, to: b.tag, gap: +(b.box.t - blocks[i].box.b).toFixed(2) })); const ol = c.querySelector('ol'); const p = c.querySelector('p'); const li = ol && ol.querySelector('li'); const olR = ol && R(ol); const pR = p && R(p); const liR = li && R(li); return { cls: c.className, parent: c.parentElement && c.parentElement.className, siblings: table, blocks, gaps, tableToH1: table.length ? +(blocks[0].box.t - table[0].box.b).toFixed(2) : null, chainKids: (() => { const out = []; for (let n = c.parentElement, i = 0; n && i < 4; n = n.parentElement, i++) out.push({ cls: String(n.className).slice(0, 40), kids: [...n.children].map((k) => String(k.className).slice(0, 36) + '|' + k.tagName + '|' + Math.round(k.getBoundingClientRect().top) + '-' + Math.round(k.getBoundingClientRect().bottom)) }); return out; })(), olIndent: olR && pR ? +(olR.l - pR.l).toFixed(2) : null, olPadLeft: ol && getComputedStyle(ol).paddingLeft, liLeft: liR && liR.l, liTextLeft: li ? TXT(li).l : null, pLeft: pR && pR.l };`);
      scenes.push({
        name: 'hand4-skill-md',
        state: base(cosThread({ entries: finishedTurn }), { skills: skillsState({ details: detailsL }), charts: { [ORG]: { chart: chartOf([max, lena]), live: liveNone } } }),
        steps: [...skillsSteps, { click: { selector: '.ds-skills-row__name', text: 'brand-review', index: 0 } }, { waitFor: '.ds-skill' }, { wait: 500 }, mi('md', MD4), { snap: 'top' }, m('scroll', `const s = document.querySelector('.skills-md'); s.scrollIntoView({ block: 'center' }); return true;`), { wait: 300 }, { snap: 'md' }],
      });
    }

    // 21 + the user's picture: the CoS picture and the CEO's picture on "You" messages (own org; only in another org; nowhere).
    const withPics = (chart: OrgChart, which: Array<'cos' | 'ceo'>): OrgChart => {
      const looks = { ...chart.looks! };
      for (const w of which) {
        const slot = looks[w];
        looks[w] = { ...slot, resolved: resolveLook({ subject: w, name: w === 'cos' ? 'Ada' : 'You', entry: { picture: true } as never, roleDefault: slot.resolved as never, picture: { exists: true, valid: true, stamp: '1-1' } }) };
      }
      return { ...chart, looks };
    };
    const MSGS = iife(`return { msgs: [...document.querySelectorAll('.ds-chat-message')].map((e) => { const a = e.querySelector('.ds-avatar'); const f = a && a.querySelector('.ds-avatar__face'); const img = a && a.querySelector('img'); const ar = a && R(a); const im = img && R(img); return { author: (e.querySelector('[class*=author], [class*=name], [class*=who]') || {}).textContent || e.textContent.trim().slice(0, 12), avatar: ar && ar.w, img: !!img, imgBox: im && { w: im.w, h: im.h, nat: img.naturalWidth }, draggable: img ? img.draggable : null, letter: img ? '' : ((f && f.textContent) || '').trim() }; }) };`);
    const picStepsU: Step[] = [{ waitFor: '.ds-chat-message' }, { wait: 800 }];
    const ceoState = (own: boolean, other: boolean): SceneState => {
      const plain = chartOf([max, lena]);
      const chart = own ? withPics(plain, ['cos', 'ceo']) : withPics(plain, ['cos']);
      const s: SceneState = { ...base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live: liveNone } } }, { departments, waiting: waitingFull.slice(0, 2) }), lookPictureUrl: pic };
      if (!other) return s;
      const bolt3 = orgSummary('bolt', 'BOLT');
      return { ...s, orgs: [orgSummary(ORG, 'ACME'), bolt3], views: { ...s.views, bolt: emptyView(bolt3) }, tabs: { [ORG]: [], bolt: [] }, looksByOrg: { bolt: withPics(chartOf([max, lena]), ['ceo']).looks! } };
    };
    scenes.push({ name: 'hand4-user-picture-own', state: ceoState(true, false), steps: [...picStepsU, mi('msgs', MSGS)] });
    scenes.push({ name: 'hand4-user-picture-other-org', state: ceoState(false, true), steps: [...picStepsU, mi('msgs', MSGS)] });
    scenes.push({ name: 'hand4-user-picture-none', state: ceoState(false, false), steps: [...picStepsU, mi('msgs', MSGS)] });

    // Clarifications: timeline date labels (centre, one line), the selected pill and the hover shape.
    const PILLS = iife(`const rail = document.querySelector('.ds-tl-rail'); const rr = R(rail); const cs = getComputedStyle(rail); const il = rr.l + parseFloat(cs.borderLeftWidth); const ir = rr.r - parseFloat(cs.borderRightWidth); const cx = (il + ir) / 2; return { railBox: rr, innerCentre: cx, periods: [...rail.querySelectorAll('.ds-tl-rail__period')].map((p) => { const t = TXT(p); const b = R(p); const cs2 = getComputedStyle(p); return { text: p.textContent, selected: p.getAttribute('aria-current') === 'true', lines: t.lines, bg: cs2.backgroundColor, btn: b, textW: +(t.r - t.l).toFixed(2), padLeft: +(t.l - b.l).toFixed(2), padRight: +(b.r - t.r).toFixed(2), leftOffset: +(t.l - il).toFixed(2), rightOffset: +(ir - t.r).toFixed(2), offsetDiff: +((t.l - il) - (ir - t.r)).toFixed(2), wider: +(b.w - (t.r - t.l)).toFixed(2) }; }) };`);
    for (const w of [1280, 960]) {
      scenes.push({
        ...clone(`hand4-timeline-pill-${w}`, `chat-timeline-closed-${w}`, []),
        steps: [...from(`chat-timeline-closed-${w}`).steps, mi('rest', PILLS), { snap: 'rest' }, { hover: { selector: '.ds-tl-rail__period:not([aria-current="true"])', text: 'Nov' } }, { wait: 300 }, mi('hover-other', PILLS), { snap: 'hover-other' }, { hover: { selector: '.ds-tl-rail__period[aria-current="true"]' } }, { wait: 300 }, mi('hover-selected', PILLS), { snap: 'hover-selected' }],
      });
    }

    // Timeline clicks: an empty rail click with the panel closed; a date click closed; a date click open. State per step: panel open, selected period, scroll, topic line.
    const TLS = iife(`const b = document.querySelector('.thread-body'); const sel = document.querySelector('.ds-tl-rail__period[aria-current="true"]'); const dock = document.querySelector('.tl-dock'); const topic = document.querySelector('.thread-topic'); const pan = document.querySelector('.ds-tl-panel'); const sc = pan ? [pan, ...pan.querySelectorAll('*')].find((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2) : null; const groups = [...document.querySelectorAll('.ds-timeline-period .ds-section-head__toggle')].map((t) => t.textContent.trim().slice(0, 18) + ':' + t.getAttribute('aria-expanded') + '@' + Math.round(t.getBoundingClientRect().top)); return { panelScroll: sc ? Math.round(sc.scrollTop) : null, panelTop: pan ? Math.round(R(pan).t) : null, groups, open: !!document.querySelector('.tl-dock[data-open="true"]'), dockOpenAttr: dock && dock.getAttribute('data-open'), panelPresent: !!document.querySelector('.ds-tl-panel'), selected: sel && sel.textContent, scrollTop: b && Math.round(b.scrollTop), topic: topic && topic.innerText.replace(/\\s+/g, ' ').trim(), periods: [...document.querySelectorAll('.ds-tl-rail__period')].map((p) => p.textContent) };`);
    for (const w of [1280, 960]) {
      const closedSteps = from(`chat-timeline-closed-${w}`).steps;
      const openSteps = from(`chat-timeline-open-${w}`).steps;
      scenes.push({ ...clone(`hand4-tl-click-empty-${w}`, `chat-timeline-closed-${w}`, []), steps: [...closedSteps, mi('before', TLS), { click: { selector: '.ds-tl-rail' } }, { wait: 800 }, mi('after', TLS), { snap: 'after' }] });
      scenes.push({ ...clone(`hand4-tl-click-date-closed-${w}`, `chat-timeline-closed-${w}`, []), steps: [...closedSteps, mi('before', TLS), { click: { selector: '.ds-tl-rail__period', text: 'Oct' } }, { wait: 1200 }, mi('after', TLS), { snap: 'after' }] });
      scenes.push({ ...clone(`hand4-tl-click-date-open-${w}`, `chat-timeline-open-${w}`, []), steps: [...openSteps, mi('before', TLS), { snap: 'before' }, { click: { selector: '.ds-tl-rail__period', text: 'Oct' } }, { wait: 1200 }, mi('after', TLS), { snap: 'after' }] });
    }

    // Org rail fade: 4 orgs (no fade); many orgs, top / middle / end of the scroll.
    const FADE = iife(`const o = document.querySelector('.ds-org-rail__orgs'); const cs = getComputedStyle(o); return { orgs: o.querySelectorAll('.ds-org-tile').length, scrollTop: Math.round(o.scrollTop), max: Math.round(o.scrollHeight - o.clientHeight), fadeTop: o.hasAttribute('data-fade-top'), fadeBottom: o.hasAttribute('data-fade-bottom'), mask: cs.maskImage === 'none' ? 'none' : cs.maskImage.slice(0, 70) };`);
    {
      const rail3 = scenes.find((x) => x.name === 'rail')!.state;
      const four = [orgSummary(ORG, 'ACME'), orgSummary('bolt', 'BOLT'), orgSummary('kite', 'KITE'), orgSummary('fjord', 'FJORD')];
      scenes.push({ name: 'hand4-rail-fade-4', state: { ...rail3, orgs: four, activeOrgId: 'bolt', views: Object.fromEntries(four.map((o) => [o.id, emptyView(o)])), tabs: Object.fromEntries(four.map((o) => [o.id, []])) }, steps: [{ waitFor: '.ds-org-tile' }, { wait: 500 }, mi('fade', FADE)] });
      const dense = scenes.find((x) => x.name === 'rail-many-orgs-dense')!;
      const setScroll = (frac: number): Step => m(`set${frac}`, `const o = document.querySelector('.ds-org-rail__orgs'); o.scrollTop = ${frac} * (o.scrollHeight - o.clientHeight); return true;`);
      scenes.push({ ...dense, name: 'hand4-rail-fade-many', steps: [{ waitFor: '.ds-org-tile__busy' }, { wait: 500 }, mi('top', FADE), { snap: 'top' }, setScroll(0.5), { wait: 400 }, mi('middle', FADE), { snap: 'middle' }, setScroll(1), { wait: 400 }, mi('end', FADE), { snap: 'end' }] });
    }

    // Ticks inline. Probe: a short message, a long wrapping one, and candidates whose last line grows; the tick is on the last text line unless that line is full.
    const TICKS4 = iife(`return { rows: [...document.querySelectorAll('.ds-chat-message')].map((e) => { const tick = [...e.querySelectorAll('svg')].find((v) => { const r = R(v); return r.w === 16 && r.h === 10; }); if (!tick) return null; let bub = tick.parentElement; while (bub && bub !== e && getComputedStyle(bub).backgroundColor === 'rgba(0, 0, 0, 0)') bub = bub.parentElement; const bb = bub && bub !== e ? R(bub) : null; const tr = R(tick); const rects = []; const w = document.createTreeWalker(bub, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (!n.textContent.trim()) continue; const g = document.createRange(); g.selectNodeContents(n); rects.push(...[...g.getClientRects()].filter((x) => x.width > 0)); } const lastTop = Math.max(...rects.map((x) => x.top)); const last = rects.filter((x) => Math.abs(x.top - lastTop) < 3); const lastR = Math.max(...last.map((x) => x.right)); const lastB = Math.max(...last.map((x) => x.bottom)); const lines = new Set(rects.map((x) => Math.round(x.top))).size; return { text: e.textContent.slice(0, 18), lines, bubble: bb, tick: tr, lastTextRight: +lastR.toFixed(1), lastTextBottom: +lastB.toFixed(1), sameLine: tr.t < lastB - 1 && tr.b > lastTop + 1, gapAfterText: +(tr.l - lastR).toFixed(1), tickRightInset: bb && +(bb.r - tr.r).toFixed(1), tickBottomInset: bb && +(bb.b - tr.b).toFixed(1) }; }).filter(Boolean), delivery: document.querySelectorAll('.ds-chat-message__delivery').length };`);
    const words = (n: number): string => Array.from({ length: n }, (_, i) => ['alfa', 'bravo', 'carta', 'delta', 'eco', 'fiore', 'gamma'][i % 7]).join(' ');
    scenes.push({
      name: 'hand4-ticks',
      state: thread(cosThread({ entries: [entry('t1', 'user', 'prova', 3 * MIN), entry('t2', 'user', words(38), 2 * MIN), entry('t3', 'user', words(42), 1 * MIN)], busy: false, ticks: { t1: 'taken', t2: 'taken', t3: 'taken' } })),
      steps: [{ waitFor: '.ds-chat-message' }, { wait: 500 }, mi('ticks', TICKS4), { snap: 'shot' }],
    });

    // Side panel: hover the icon right of each heading; the panel (and the scroll boxes around it) must not scroll sideways.
    const OVER = iife(`const side = document.querySelector('.side-panel'); const chain = []; for (let n = side; n && n !== document.body; n = n.parentElement) chain.push({ cls: String(n.className).slice(0, 40), sw: n.scrollWidth, cw: n.clientWidth }); return { chain, actions: [...document.querySelectorAll('.side-panel .ds-section-head button')].map((b) => ({ label: b.getAttribute('aria-label'), cls: String(b.className).slice(0, 40), box: R(b) })), tip: [...document.querySelectorAll('[role=tooltip]')].map((x) => ({ text: x.textContent.slice(0, 40), box: R(x) })).filter((x) => x.box.w > 0) };`);
    scenes.push({
      name: 'hand4-panel-hover',
      state: { ...base(cosThread({ entries: finishedTurn }), {}, { departments, waiting: waitingFull.slice(0, 2) }) },
      steps: [{ waitFor: '.ds-waiting-card' }, { wait: 800 }, mi('rest', OVER), { hover: { selector: '.side-panel button[aria-label="Open focus view"]' } }, { wait: 900 }, mi('hover-waiting', OVER), { snap: 'hover-waiting' }, { hover: { selector: '.side-panel button[aria-label="Open org chart"]' } }, { wait: 900 }, mi('hover-departments', OVER), { snap: 'hover-departments' }],
    });

    // Chat scrollbar: the scroller's right edge against the side panel's left edge, panel open and closed; the message column centred.
    const SB = iife(`const b = document.querySelector('.thread-body'); const br = R(b); const side = document.querySelector('.side-panel'); const sp = side ? R(side) : null; const sh = document.querySelector('.ds-app-shell__side'); const shr = sh ? R(sh) : null; const ms = [...document.querySelectorAll('.ds-chat-message')].map((e) => R(e)); const cl = Math.min(...ms.map((x) => x.l)); const cr = Math.max(...ms.map((x) => x.r)); const rail = document.querySelector('.ds-tl-rail'); return { scroller: br, clientW: b.clientWidth, offsetW: b.offsetWidth, scrollbarW: b.offsetWidth - b.clientWidth, sidePanel: sp, shellSide: shr, sideLeftMinusScrollerRight: shr ? +(shr.l - br.r).toFixed(2) : +(innerWidth - br.r).toFixed(2), panelOpen: !!side && side.getBoundingClientRect().width > 0, column: { l: cl, r: cr, centre: +((cl + cr) / 2).toFixed(2), width: +(cr - cl).toFixed(2) }, scrollerContentCentre: +(br.l + b.clientWidth / 2).toFixed(2), columnOffset: +((cl + cr) / 2 - (br.l + b.clientWidth / 2)).toFixed(2), rail: rail && R(rail), winW: innerWidth };`);
    for (const w of [1280, 960]) {
      const closedPanelSteps = from(`chat-timeline-closed-${w}`).steps;
      scenes.push({ ...clone(`hand4-scrollbar-panel-closed-${w}`, `chat-timeline-closed-${w}`, []), steps: [...closedPanelSteps, mi('sb', SB), { snap: 'shot' }] });
      scenes.push({ ...clone(`hand4-scrollbar-panel-open-${w}`, `chat-timeline-closed-${w}`, []), storage: {}, steps: [...closedPanelSteps, mi('sb', SB), { snap: 'shot' }] });
    }

    // Focus view: a decide item with long Italian options (the card and the line): they wrap, no sideways scroll, "Recommended" on the first line, no empty block above.
    {
      const itOpts = [
        { key: 'a', label: 'Annunciare il giorno del lancio con il changelog completo e una breve demo video, così i tester vedono subito le novità e possiamo raccogliere i primi commenti già nella prima settimana' },
        { key: 'b', label: 'Annunciare una settimana dopo il lancio, quando il traffico si è stabilizzato e il team ha il tempo di rispondere a ogni domanda arrivata dagli utenti' },
        { key: 'c', label: 'Non annunciare nulla e aggiornare soltanto il file README del progetto' },
      ];
      const itCard: WaitingEntry = {
        code: 'ACME-D9', kind: 'D', urgency: 'high', action: 'decide', escalate: false, since: dayStr(3),
        text: 'Come vogliamo gestire l\'annuncio del lancio della versione beta per i primi cinquanta tester?',
        options: itOpts,
        card: { context: 'Il lancio è previsto per la prossima settimana.\n\n- I tester sono cinquanta.\n- Il changelog è pronto.\n- La demo video richiede un giorno di lavoro.', options: itOpts, recommendation: '(a): il costo è basso e i primi commenti arrivano subito.', proposedBy: 'Max', escalate: false },
      };
      const FOCUS = iife(`const sheet = document.querySelector('.ds-focus-view'); if (!sheet) return { error: 'no sheet' }; const sr = R(sheet); const wide = [...sheet.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).map((e) => ({ cls: String(e.className).slice(0, 50), sw: e.scrollWidth, cw: e.clientWidth })); const rec = [...sheet.querySelectorAll('.ds-focus-view__options .ds-chip')].map((e) => ({ text: e.textContent.trim(), box: R(e), cy: +((R(e).t + R(e).b) / 2).toFixed(2) })); const labels = [...sheet.querySelectorAll('.ds-focus-view__option-label')].map((e) => { const t = TXT(e); return { text: e.textContent.slice(0, 20), lines: t.lines, firstLineTop: t.t, firstLineCy: +(t.t + 10).toFixed(1), box: R(e) }; }); const slide = sheet.querySelector('.ds-focus-view__slide'); const bodyEl = sheet.querySelector('.ds-focus-view__body'); const firstKid = slide && slide.firstElementChild; const topGap = firstKid && bodyEl ? +(R(firstKid).t - R(bodyEl).t).toFixed(2) : null; const slotEl = sheet.querySelector('.ds-focus-view__slot'); const slotBox = slotEl ? R(slotEl) : null; const opts = [...sheet.querySelectorAll('[class*=option]')].filter((e) => e.textContent.length > 40 && !e.querySelector('[class*=option]')).map((e) => { const t = TXT(e); return { cls: String(e.className).slice(0, 40), box: R(e), lines: t.lines, textTop: t.t, textBottom: t.b, text: e.textContent.slice(0, 30) }; }); const body = [...sheet.querySelectorAll('*')].find((e) => /scroll|body/.test(String(e.className)) && e.scrollHeight > 0); const first = [...sheet.querySelectorAll('h1, h2, h3, p, [class*=title], [class*=text]')].filter((e) => e.textContent.trim()).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top); const head = sheet.querySelector('[class*=head], header'); return { classes: [...new Set([...sheet.querySelectorAll('*')].map((e) => String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).split(' ')[0]).filter(Boolean))], sheet: sr, sheetSW: [sheet.scrollWidth, sheet.clientWidth], wide, recommended: rec, labels, topGap, slotBox, optionsBox: sheet.querySelector('.ds-focus-view__options') ? R(sheet.querySelector('.ds-focus-view__options')) : null, opts, bodyCls: body && String(body.className), bodyBox: body && R(body), bodyScrollW: body && [body.scrollWidth, body.clientWidth], headBox: head && R(head), firstText: first[0] && { text: first[0].textContent.slice(0, 40), box: R(first[0]) }, pageSW: [document.documentElement.scrollWidth, innerWidth] };`);
      scenes.push({ name: 'hand4-focus-italian', state: base(cosThread({ entries: finishedTurn }), {}, { waiting: [itCard, ...waitingFull.slice(0, 2)] }), steps: [{ click: { selector: sel.focusOpen } }, { waitFor: sel.focusSheet }, { click: { selector: sel.focusNext } }, { wait: 700 }, mi('focus', FOCUS), { snap: 'shot' }] });
    }

    // Unknown dispatch row: the "?" icon centred like the other rows' icons.
    {
      const dp = scenes.find((x) => x.name === 'dispatch-parallel')!;
      const ICONS = iife(`const lead = (r) => { const kids = [...r.querySelectorAll('*')].filter((k) => { const b = k.getBoundingClientRect(); return b.width > 0 && b.width <= 24 && b.height <= 24 && (k.querySelector('svg') || k.tagName === 'svg' || /^\\?$/.test(k.textContent.trim()) || /dot|glyph|status|mark|icon/i.test(String(k.className && k.className.baseVal !== undefined ? k.className.baseVal : k.className))); }); return kids.slice(0, 3).map((k) => { const b = R(k); return { cls: String(k.className && k.className.baseVal !== undefined ? k.className.baseVal : k.className).slice(0, 40), txt: k.textContent.trim().slice(0, 3), box: b, cy: +((b.t + b.b) / 2).toFixed(2) }; }); }; return { dispatchRows: [...document.querySelectorAll('.side-panel .ds-dispatch-row')].map((r) => { const rb = R(r); const txt = r.querySelector('.ds-dispatch-row__text'); const tb = txt && TXT(txt); return { text: r.textContent.trim().slice(0, 40), cls: r.className, row: rb, rowCy: +((rb.t + rb.b) / 2).toFixed(2), textCy: tb && +((tb.t + tb.b) / 2).toFixed(2), lead: lead(r) }; }), deptIcons: [...document.querySelectorAll('.side-panel .ds-dept-row')].map((r) => ({ text: r.textContent.trim().slice(0, 12), lead: lead(r).slice(0, 2) })), nodeQ: [...document.querySelectorAll('.ds-org-node *')].filter((e) => e.children.length === 0 && e.textContent.trim() === '?').map((e) => ({ cls: String(e.className).slice(0, 40), box: R(e) })) };`);
      scenes.push({ ...dp, name: 'hand4-dispatch-unknown', steps: [...dp.steps, { wait: 300 }, mi('icons', ICONS), { snap: 'shot' }] });
    }

    // Hand test 1.0 (uncommitted): restored rows read "From the last run"; a row whose department is gone is hidden.
    {
      const dp = scenes.find((x) => x.name === 'dispatch-parallel')!;
      const gone = dispatch('d9', 'ghost', 'ghost-dept', 'Ghost', 'Old task of a removed department', { state: 'unknown', lastActivityAt: ago(9 * MIN), startedAt: ago(10 * MIN) });
      scenes.push({ ...dp, name: 'hand5-restored-rows', state: { ...dp.state, dispatches: { [ORG]: [...dp.state.dispatches![ORG], gone] } }, steps: [...dp.steps, { wait: 300 }, { snap: 'shot' }] });
    }
    // Hand test 1.0 (uncommitted): a skill opened from the Skills list says "All skills".
    scenes.push({ name: 'hand5-skill-from-list', state: skFrom(), steps: [{ click: { selector: sel.skillsButton } }, { waitFor: sel.skillsRow }, { wait: 600 }, { click: { selector: '.ds-skills-row__name', text: 'release-notes', index: 0 } }, { waitFor: '.ds-skill' }, { wait: 600 }, { snap: 'detail' }] });
    // Hand test 1.0 (uncommitted): the reply icon of an old message, hovered, with its tooltip.
    scenes.push({
      name: 'hand5-reply-tooltip',
      state: base(cosThread({ entries: [
        entry('o1', 'user', 'Which launch date did we agree on?', 3 * 24 * 60 * MIN),
        entry('o2', 'assistant', '[Launch plan](coa:chapter/launch-plan)\n\nWe agreed on the first Tuesday of March.', 3 * 24 * 60 * MIN - MIN),
        entry('s1', 'session', '', 2 * 24 * 60 * MIN),
        entry('n1', 'user', 'Where are we on the onboarding flow?', 5 * MIN),
        entry('n2', 'assistant', 'The welcome screen is ready for review.', 4 * MIN),
      ] })),
      steps: [{ waitFor: '.ds-chat-message' }, { wait: 600 }, { hover: { selector: '.ds-chat-message', text: 'first Tuesday' } }, { wait: 300 }, { hover: { selector: '[data-entry-id="o2"] .ds-chat-message__tools button[aria-label^="Reply to"]' } }, { waitFor: '.ds-tooltip.is-open' }, { wait: 1200 }, { snap: 'shot' }, m('tip', `return { tips: [...document.querySelectorAll('.ds-tooltip')].map((t) => ({ text: t.textContent, hidden: t.hidden, cls: t.className, box: R(t) })), btn: [...document.querySelectorAll('[data-entry-id="o2"] .ds-chat-message__tools button')].map((b) => ({ label: b.getAttribute('aria-label'), title: b.getAttribute('title'), cls: b.className })) };`)],
    });
  }

  // The rail badge comes from the same parsed list as the "Waiting on you" panel (OrgManager.summaries): derive it from each scene's items.
  for (const s of scenes) {
    s.state.orgs = s.state.orgs.map((o) => {
      const view = s.state.views[o.id];
      if (!view) return o;
      const waitingCount = countOnYou(view.waiting, view.scheduledProblems);
      const next = { ...o, waitingCount };
      view.org = next;
      return next;
    });
  }
  // The update of Claude Code: the top bar, the popover of an install the app cannot update, Settings > About and the requirements banner.
  const claudeUpdate = (patch: Partial<ClaudeUpdateStatus> = {}): ClaudeUpdateStatus => ({ state: 'available', current: '2.1.354', latest: '2.1.356', native: true, command: 'claude update', checking: false, error: null, ...patch });
  const failedUpdate = claudeUpdate({ state: 'failed', error: 'the download did not finish', detail: 'Checking for updates to latest version...\nError: Failed to download the new version: network timeout' });
  const bySource = claudeUpdate({ native: false, command: 'brew upgrade claude-code' });
  const manualTrigger = '.ds-topbar__plugin button[aria-haspopup="dialog"]';
  const barScene = (name: string, status: ClaudeUpdateStatus, steps: Step[] = [{ wait: 800 }]) => scenes.push({ name, state: { ...base(cosThread({ entries: finishedTurn })), claudeUpdate: status }, steps });
  barScene('claude-update-available', claudeUpdate());
  barScene('claude-update-updating', claudeUpdate({ state: 'updating' }));
  barScene('claude-update-failed', failedUpdate);
  barScene('claude-update-failed-tooltip', failedUpdate, [{ waitFor: '.ds-topbar__plugin button' }, { wait: 800 }, { focus: { selector: '.ds-topbar__plugin button' } }, { wait: 800 }]);
  barScene('claude-update-manual', bySource, [{ waitFor: manualTrigger }, { click: { selector: manualTrigger } }, { waitFor: '.ds-popover' }, { wait: 500 }]);
  barScene('claude-update-manual-npm', claudeUpdate({ native: false, command: 'npm install -g @anthropic-ai/claude-code@latest' }), [{ waitFor: manualTrigger }, { click: { selector: manualTrigger } }, { waitFor: '.ds-popover' }, { wait: 500 }]);
  const aboutScene = (name: string, status: ClaudeUpdateStatus, steps: Step[] = []) =>
    scenes.push({
      name,
      state: {
        ...base(cosThread({ entries: finishedTurn })),
        claudeUpdate: status,
        about: { [ORG]: { appVersion: '1.1.0', claudeVersion: status.current, claudeRange: '>=2.1.326 <2.2.0', pluginInstalled: '0.20.0', pluginLatest: '0.20.0', pluginSource: 'installed', pluginBundled: null, frameworkVersion: '0.20.0', hqPath: '/tmp/acme-hq', scheduledSection: false, scheduledCreate: false } },
      },
      steps: [{ click: { selector: sel.settingsButton } }, { waitFor: sel.settingsView }, { click: { selector: sel.settingsTab, text: 'About' } }, { waitFor: '.ds-settings__facts' }, ...steps, { wait: 500 }],
    });
  aboutScene('settings-about-claude-available', claudeUpdate());
  aboutScene('settings-about-claude-uptodate', claudeUpdate({ state: 'upToDate', current: '2.1.356' }));
  aboutScene('settings-about-claude-failed', failedUpdate, [{ click: { selector: '.claude-about summary' } }]);
  aboutScene('settings-about-claude-unsupported', claudeUpdate({ state: 'unsupported', latest: '2.2.0' }));
  aboutScene('settings-about-claude-manual', bySource);
  scenes.push({
    name: 'claude-update-banner',
    state: { ...base(cosThread({ entries: finishedTurn }), { prereq: { ...prereqOk, claude: { ...prereqOk.claude, version: '2.1.248', supported: false, range: '>=2.1.326 <2.2.0' } } }), claudeUpdate: claudeUpdate({ current: '2.1.248' }) },
    steps: [{ waitFor: '.prereq-banner' }, { wait: 800 }],
  });

  // Installing what is missing: Get ready on a computer with nothing on it, and the banner of an open org.
  const MB = 1024 * 1024;
  const nothing: PrereqStatus = {
    claude: { found: false, path: null, version: null, supported: false, range: '>=2.1.326 <2.2.0' },
    signedIn: null,
    git: { found: false, version: null, devToolsMissing: true, cause: 'devTools' },
    plugin: null,
    checkedAt: 'now',
  };
  const nothingWindows: PrereqStatus = { ...nothing, git: { found: false, version: null, devToolsMissing: false, gitForWindowsMissing: true } };
  const idleFix: PrereqFixState = { phase: 'idle', canCancel: false };
  const getReady = (name: string, prereq: PrereqStatus, prereqFix: Partial<PrereqFixStates> = {}, userAgent?: string): Scene => ({
    name,
    userAgent,
    state: { ...base(cosThread()), orgs: [], activeOrgId: null, views: {}, threads: {}, prereq, prereqFix: { claude: idleFix, git: idleFix, ...prereqFix } },
    steps: [{ waitFor: sel.welcome }, { click: { selector: '.ds-welcome button', text: 'Create a new org' } }, { waitFor: '.co-view .ds-ready' }, { wait: 800 }],
  });
  const gitGone: PrereqStatus = { ...prereqOk, git: nothing.git };
  const gitBanner = (name: string, prereqFix: Partial<PrereqFixStates> = {}, prereq = gitGone): Scene => ({
    name,
    state: { ...base(cosThread({ entries: finishedTurn }), { prereq }), prereqFix: { claude: idleFix, git: idleFix, ...prereqFix } },
    storage: { [`coa.prereqPassed.${ORG}`]: '1' },
    steps: [{ waitFor: '.prereq-banner' }, { wait: 800 }],
  });
  const failedFix: PrereqFixState = { phase: 'failed', canCancel: false, error: t('prereqFix.claude.unavailable'), detail: 'status 403', next: 'seeCountries' };
  scenes.push(
    getReady('install-empty-mac', nothing),
    getReady('install-downloading', nothing, { claude: { phase: 'downloading', received: 120 * MB, total: 324 * MB, canCancel: true } }),
    getReady('install-git-waiting', { ...nothing, claude: prereqOk.claude, signedIn: true }, { git: { phase: 'waiting', canCancel: true } }),
    getReady('install-failed', nothing, { claude: failedFix }),
    getReady('install-empty-windows', nothingWindows, {}, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'),
    gitBanner('install-banner-git'),
    gitBanner('install-banner-both', { claude: { phase: 'downloading', received: 120 * MB, total: 324 * MB, canCancel: true }, git: { phase: 'failed', canCancel: false, error: t('prereqFix.git.windowClosed'), next: 'retry' } }, { ...gitGone, claude: nothing.claude }),
  );

  // Signing in: the page in the browser first, then the help for a page that shows a code.
  const signedOut: PrereqStatus = { ...prereqOk, signedIn: false };
  const byHand = "env -u CLAUDE_CONFIG_DIR -u CLAUDE_SECURESTORAGE_CONFIG_DIR '/Users/sam/.local/bin/claude' auth login";
  const byHandWindows = '"C:\\Users\\sam\\.local\\bin\\claude.exe" auth login';
  const windowsAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
  const signInScene = (name: string, patch: Partial<SignInState> = {}, steps: Step[] = [], banner = false, userAgent?: string): Scene => ({
    name,
    userAgent,
    state: base(cosThread({ entries: banner ? finishedTurn : [] }), { prereq: signedOut }),
    storage: banner ? { [`coa.prereqPassed.${ORG}`]: '1' } : undefined,
    events: [{ type: 'sign-in', state: { running: true, error: null, command: userAgent ? byHandWindows : byHand, ...patch } }],
    steps: [{ waitFor: '.signin-help' }, ...steps, { wait: 800 }],
  });
  // Blocked, with the fix in place: signed out or Claude Code missing, in the chat and in the views that need a sign-in.
  const blocked = (name: string, prereq: PrereqStatus, steps: Step[], patch: Partial<SceneState> = {}): Scene => ({
    name,
    state: base(cosThread({ entries: finishedTurn }), { prereq, ...patch }),
    storage: { [`coa.prereqPassed.${ORG}`]: '1' },
    steps: [{ waitFor: '.prereq-banner' }, ...steps, { wait: 800 }],
  });
  const claudeGone: PrereqStatus = { ...prereqOk, claude: nothing.claude, signedIn: null };
  scenes.push(
    blocked('blocked-chat-signed-out', signedOut, [{ waitFor: '.pause-notice' }]),
    blocked('blocked-chat-no-claude', claudeGone, [{ waitFor: '.pause-notice' }]),
    blocked('blocked-scheduled', signedOut, [{ click: { selector: sel.scheduledToggle } }, { waitFor: '.signin-notice' }], {
      scheduled: { [ORG]: { account: null, own: [], others: null, readAt: null, reason: 'notSignedIn', unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], canChange: false, unrecorded: { count: 0, busy: false } } },
    }),
    blocked('blocked-skills', signedOut, [{ click: { selector: sel.skillsButton } }, { waitFor: '.signin-notice' }], { skills: skillsState({ account: { ok: false, reason: 'not-signed-in' } }), charts: { [ORG]: { chart: chartOf([max, lena]), live: { cos: { busy: false, handoffsWaiting: 0 }, departments: {} } } } }),
  );
  const codeShown: Step = { click: { selector: '.signin-help button', text: t('prereq.signIn.codeShown') } };
  scenes.push(
    signInScene('signin-first'),
    signInScene('signin-steps-mac', {}, [codeShown]),
    signInScene('signin-steps-mac-fallback', {}, [codeShown, { click: { selector: '.signin-help summary' } }]),
    signInScene('signin-steps-windows', {}, [codeShown], false, windowsAgent),
    signInScene('signin-banner-first', {}, [], true),
    signInScene('signin-banner-steps', {}, [codeShown], true),
    signInScene('signin-window-open', { mode: 'terminal' }),
    signInScene('signin-window-failed', { mode: 'terminal', error: t('signin.window.failed') }),
  );

  // A long add-on warning (the background install failed): the top bar closed and with Details open, with 2 and 3 usage chips, the Scheduled toggle shown.
  const warningAction: PluginActionState = {
    running: false, action: 'install', background: true,
    error: t('plugin.err.install.topBar', { retry: t('plugin.retry') }),
    detail: 'Cloning into \'ceo-of-agents\'...\nfatal: unable to access \'https://github.com/ceo-of-agents/ceo-of-agents.git/\': Could not resolve host: github.com\nError: Failed to add marketplace: the repository could not be cloned (exit code 128).\nCheck your network connection or proxy settings, then try again.',
  };
  const windowOf = (key: 'five_hour' | 'seven_day' | 'seven_day_opus', utilization: number) => ({ key, utilization, resetsAt: new Date(Date.now() + 125 * MIN).toISOString(), status: 'allowed' as const });
  const chipWindows = [windowOf('five_hour', 0.18), windowOf('seven_day', 0.42), windowOf('seven_day_opus', 0.64)];
  const measureBar = (as: string): Step => ({ measure: { as, script: `(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { left: +r.left.toFixed(1), right: +r.right.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), height: +r.height.toFixed(1) }; };
    const size = (e) => e && { visible: e.clientWidth, needed: e.scrollWidth, text: e.textContent };
    const inside = (b) => b.left >= 0 && b.right <= innerWidth;
    const bar = document.querySelector('.ds-topbar');
    const panel = document.querySelector('.ds-topbar__panel');
    const message = panel && panel.querySelector('.ds-topbar__panel-message');
    const alert = bar.querySelector('[role="alert"] > .ds-topbar__message') || bar.querySelector('[role="alert"]');
    const controls = [...bar.querySelectorAll('button, summary')].filter((e) => e.getBoundingClientRect().width > 0 && !(panel && panel.contains(e))).map((e) => {
      const b = box(e);
      const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
      return { name: e.getAttribute('aria-label') || e.textContent.trim(), left: b.left, right: b.right, inside: inside(b), hittable: !!at && e.contains(at) };
    });
    const pr = panel && panel.checkVisibility() ? box(panel) : null;
    return {
      window: innerWidth, barHeight: box(bar).height, sideways: document.documentElement.scrollWidth > innerWidth,
      title: size(bar.querySelector('.ds-topbar__title')), message: size(alert), controls,
      panel: pr && { ...pr, inside: inside(pr) && pr.top >= 0 && pr.bottom <= innerHeight, message: message ? message.textContent : null, pre: panel.querySelector('pre')?.textContent ?? null },
    };
  })()` } });
  for (const width of [960, 1100, 1280]) {
    for (const chips of [2, 3]) {
      scenes.push({
        name: `topbar-warning-${width}-${chips}chips`,
        width,
        state: base(cosThread({ entries: finishedTurn }), {
          prereq: { ...prereqOk, plugin: { ...prereqOk.plugin!, source: 'bundled', installed: '0.28.0', latest: null, latestCheckFailed: true } },
          usage: { status: 'allowed', limitType: 'five_hour', resetsAt: chipWindows[0].resetsAt, at: new Date().toISOString(), windows: chipWindows.slice(0, chips) },
          scheduled: { [ORG]: { account: null, own: [], others: null, readAt: null, reason: 'off', unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], canChange: false, unrecorded: { count: 0, busy: false } } },
        }),
        events: [{ type: 'plugin-action', orgId: ORG, state: warningAction }],
        steps: [
          { waitFor: '.ds-topbar [role="alert"]' }, { wait: 500 }, measureBar('closed'), { snap: 'closed' },
          { click: { selector: '.ds-topbar button, .ds-topbar summary', text: t('plugin.details') } }, { waitFor: '.ds-topbar details[open] .ds-topbar__panel' }, { wait: 500 }, measureBar('open'), { snap: 'open' },
        ],
      });
    }
  }

  scenes.push(...scheduledScenes(chartOf([max, lena]), noLive));
  scenes.push(...createScenes(chartOf([max, lena]), noLive));

  // ---- notes set aside: the line above the message box and its dialog ----
  {
    const set = [
      { id: 'n1', title: 'The price page still shows last year\u2019s plan', from: 'Max (Engineering)', since: '2026-10-28', version: 'v1' },
      { id: 'n2', title: 'Welcome email: a shorter first line', from: 'Lena (Marketing)', since: '2026-11-04', version: 'v1' },
      { id: 'n3', title: 'Backups are not checked after they are made', from: 'Max (Engineering)', since: null, version: 'v1' },
    ];
    const text = '## Ask or finding\n\nThe price page lists the old plan.\n\n## Where it stands\n\n- The new copy is written.\n- It waits for the next release.\n\nNothing is needed from you today.';
    const held = (name: string, count: number, steps: Step[], waiting = false, notes = set): Scene => ({
      name,
      state: {
        ...base(cosThread({ entries: finishedTurn, inboxHeld: notes.slice(0, count), ...(waiting ? { inbox: [{ path: 'inbox/2026-11-10-max-checklist.md', name: 'Max', stamp: '1-1' }] } : {}) })),
        heldNotes: Object.fromEntries(set.map((n) => [n.id, { kind: 'ready' as const, text }])),
      },
      steps,
    });
    const openLine: Step[] = [{ click: { selector: '.ds-inbox-held button' } }, { waitFor: '.ds-held-notes' }, { wait: 600 }];
    scenes.push(
      held('held-line', 1, [{ waitFor: '.ds-inbox-held button' }, { wait: 400 }]),
      held('held-line-long', 1, [{ waitFor: '.ds-inbox-held button' }, { wait: 400 }], false, [{ ...set[0], title: 'The price page still shows last year\u2019s plan, the welcome email links to it and two of the three help articles quote the old amount, so people who sign up this week see three different numbers' }]),
      held('held-line-waiting', 3, [{ waitFor: '.ds-inbox-held button' }, { wait: 400 }], true),
      held('held-dialog-one', 1, [...openLine, { waitFor: '.ds-held-notes .ds-markdown' }, { wait: 300 }]),
      held('held-dialog-three', 3, [...openLine, { click: { selector: '.ds-held-notes__row > summary', index: 0 } }, { waitFor: '.ds-held-notes .ds-markdown' }, { wait: 600 }]),
    );
  }

  return scenes;
}

/** The Scheduled view on invented tasks, at a fixed page clock. The section is on only in these scenes (`state.scheduled`). */
function scheduledScenes(chart: OrgChart, live: OrgChartLive): Scene[] {
  const now = '2027-03-10T12:00:00';
  const at = (day: number, hour: number, minute = 0): string => new Date(2027, 2, day, hour, minute).toISOString();
  const read = at(10, 11, 58);
  const own = (id: string, name: string, facts: Partial<ScheduledOwnTask> = {}): ScheduledOwnTask => ({ id, name, owner: 'engineering', readAt: read, cron: '30 8 * * 1-5', enabled: true, nextRun: at(11, 8, 30), time: { form: { kind: 'weekdays', at: '08:30' }, blocked: null }, ...facts });
  const run = (day: number, hour: number, status = 'succeeded') => ({ startedAt: at(day, hour), status });
  const ended = (n: number, name: string, status?: string): ScheduledOwnTask =>
    own(`e${n}`, name, { owner: n % 2 ? 'design-brand' : 'cos', cron: undefined, nextRun: undefined, enabled: false, once: at(n, 17), time: { form: null, blocked: 'ended' }, endedReason: 'run_once_fired', lastRun: status ? run(n, 17, status) : undefined });
  const ownTasks = [
    own('a', 'Decisions from the channel', { owner: 'cos', lastRun: run(10, 8) }),
    own('b', 'Weekly numbers', { time: { form: { kind: 'weekly', day: 1, at: '09:00' }, blocked: null }, cron: '0 9 * * 1', nextRun: at(15, 9), lastRun: run(8, 9, 'failed') }),
    own('c', 'Late items on the board', { time: { form: { kind: 'hours', every: 3, from: 9, to: 21, days: 'daily' }, blocked: null }, owner: 'design-brand', cron: '0 */3 * * *', nextRun: at(10, 15), lastRun: run(10, 12) }),
    own('d', 'Post ideas', { owner: 'design-brand', time: { form: { kind: 'weekly', day: 3, at: '10:00' }, blocked: null }, cron: '0 10 * * 3', enabled: false, nextRun: undefined, lastRun: run(3, 10, 'cancelled') }),
    ended(9, 'Trial summary', 'succeeded'),
    ended(8, 'Room booking reminder'),
    ended(5, 'Export of the year', 'succeeded'),
    ended(2, 'Launch checklist', 'succeeded'),
  ];
  const others: ScheduledTaskFacts[] = [
    { id: 'o1', name: 'Morning press review', cron: '30 7 * * *', enabled: true, nextRun: at(11, 7, 30), lastRun: run(2, 7) },
    { id: 'o2', name: 'Summary of open messages', cron: '0 17 * * *', enabled: true, nextRun: at(10, 17), lastRun: run(9, 17) },
    { id: 'o3', name: 'Weekly review', kind: 'built_in', cron: '0 18 * * 5', enabled: true, nextRun: at(12, 18), lastRun: run(5, 18) },
  ];
  const data = (patch: Partial<ScheduledViewData> = {}): ScheduledViewData => ({ account: 'sam@example.com', own: ownTasks, others, readAt: read, reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, late: [], unrecorded: { count: 0, busy: false }, ...patch });
  const italian = [
    own('a', 'Riepilogo settimanale delle decisioni prese nel canale della direzione, con le questioni ancora aperte', { owner: 'cos', cron: '0 9-21/3 * * 1-5', nextRun: at(10, 15), lastRun: run(10, 12) }),
    own('b', 'Controllo dei pagamenti in ritardo', { cron: '45 18 28 * *', nextRun: at(28, 18, 45), lastRun: run(10, 8, 'running') }),
    own('c', 'Aggiornamento della bacheca dei lavori in corso per la riunione del lunedì', { owner: 'design-brand', cron: '30 8 * * 3', nextRun: at(17, 8, 30), lastRun: { startedAt: at(3, 8, 30) } }),
    ...Array.from({ length: 7 }, (_, i) => own(`m${i}`, `Verifica delle segnalazioni ancora senza risposta, gruppo ${i + 1}`, { lastRun: run(10, 8) })),
  ];
  const scene = (name: string, scheduled: ScheduledViewData, steps: Step[] = [], patch: Partial<SceneState> = {}, height?: number): Scene => ({
    name,
    now,
    ...(height ? { height } : {}),
    state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: scheduled }, ...patch }, { departments, waiting: waitingFull.slice(0, 2) }),
    steps: [{ click: { selector: sel.scheduledToggle } }, { waitFor: '.ds-scheduled' }, ...steps, { wait: 700 }],
  });
  const openOthers: Step = { click: { selector: '.ds-scheduled-group__toggle', text: 'not part of this org' } };
  // The problem cards in "Waiting on you", after the org's own items; the rail, the top bar and the section count both.
  const problemScene = (name: string, problems: ScheduledProblem[], waiting: WaitingEntry[]): Scene => {
    const state = base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: data() } }, { departments, waiting, scheduledProblems: problems });
    const org = orgSummary(ORG, 'ACME', { waitingCount: problems.length + waiting.length });
    return { name, now, state: { ...state, orgs: [org], views: { [ORG]: { ...state.views[ORG], org } } }, steps: [{ waitFor: '.ds-waiting-problem' }, { wait: 900 }] };
  };
  const problem = (taskId: string, kind: ScheduledProblem['kind'], name: string | undefined, owner: string, runUrl?: string): ScheduledProblem => ({ taskId, kind, key: `key-${taskId}`, owner, ...(name === undefined ? {} : { name }), ...(runUrl === undefined ? {} : { runUrl }) });
  const threeKinds = [
    problem('a', 'failed', 'Weekly numbers', 'engineering', 'https://claude.ai/code/session_sample'),
    problem('b', 'paused', 'Post ideas', 'design-brand'),
    problem('c', 'changed', 'Decisions from the channel', 'cos'),
  ];
  // The cards with a button that acts on the task.
  const acting: ScheduledProblem[] = [
    { ...problem('b', 'paused', 'Post ideas', 'design-brand'), action: 'resume' },
    { ...problem('a', 'failed', 'Weekly numbers', 'engineering', 'https://claude.ai/code/session_sample'), action: 'pause' },
    { ...problem('c', 'switchedOn', 'Decisions from the channel', 'cos'), action: 'delete' },
  ];
  const actingScene = (name: string, steps: Step[] = [], patch: Partial<SceneState> = {}): Scene => {
    const scene = problemScene(name, acting, []);
    return { ...scene, state: { ...scene.state, ...patch }, steps: [...scene.steps, ...steps, { wait: 700 }] };
  };
  const cardButton = (text: string): Step => ({ click: { selector: '.ds-waiting-problem button', text } });
  const longNames: ScheduledProblem[] = [
    { ...problem('a', 'failed', italian[0].name, 'cos', 'https://claude.ai/code/session_sample'), action: 'pause' },
    { ...problem('b', 'paused', italian[2].name, 'design-brand'), action: 'resume' },
    problem('c', 'changed', 'Verifica_delle_segnalazioni_ancora_senza_risposta_del_gruppo_operativo', 'engineering'),
    problem('d', 'failed', undefined, 'engineering'),
  ];
  const instructions = 'Read the messages of the channel since the last run.\nAdd what was decided to the page.';
  const view = (patch: Partial<ScheduledTaskView> = {}, facts: Partial<ScheduledOwnTask> = {}): ScheduledTaskViewResult => ({
    ok: true,
    detail: {
      task: { ...ownTasks[0], lastRun: run(10, 8), connectors: [], repositories: [], ...facts },
      runs: [{ ...run(10, 8), url: 'https://claude.ai/code/session_sample' }, run(9, 8, 'failed'), run(8, 8, 'cancelled')],
      approvedOn: '2027-03-01',
      approvedAccount: 'same',
      stated: { reads: 'Messages in the channel, since the last run', updates: 'The page "Decisions": adds lines, changes none', never: 'Write to people, delete, edit what others wrote', ifUnsure: 'Leaves it out and tells you' },
      instructions,
      matches: true,
      canChange: true,
      ...patch,
    },
  });
  const detail = (name: string, result: ScheduledTaskViewResult, steps: Step[] = [], height?: number): Scene =>
    scene(name, data(), [{ click: { selector: '.ds-scheduled-row__main', text: 'Decisions from the channel' } }, { waitFor: '.ds-scheduled-detail .ds-fact-list' }, ...steps], { scheduledTasks: { [`${ORG}|a`]: result } }, height);
  const addCard = (patch: Partial<ScheduledAddCard> = {}): ScheduledAddRead => ({
    kind: 'card',
    card: { token: 'token', task: { id: 'o1', name: 'Morning press review', cron: '30 7 * * *', enabled: true, nextRun: at(11, 7, 30), connectors: ['Chat', 'Pages'], repositories: [] }, instructions, account: 'sam@example.com', orgRepo: false, ...patch },
  });
  const assignSteps: Step[] = [openOthers, { click: { selector: '.ds-scheduled-row button[aria-label="Assign Morning press review"]' } }, { waitFor: '.ds-schedule-plan' }];
  const openAdd: Step[] = [{ click: { selector: '.ds-scheduled button', text: 'Add it with its link.' } }, { waitFor: '.ds-dialog input' }];
  const added = (name: string, result: ScheduledAddRead, steps: Step[] = []): Scene => scene(name, data(), [...assignSteps, ...steps], { scheduledAdd: { [ORG]: result } });
  const rowMore = (name: string): Step => ({ click: { selector: `.ds-scheduled-row:has(.ds-scheduled-row__main[aria-label^="${name}"]) button[aria-label="More actions"]` } });
  const choose = (name: string, label: string): Step[] => [rowMore(name), { waitFor: '.ds-menu__item' }, { click: { selector: '.ds-menu__item', text: label } }];
  const pickIn = (n: number, value: string): Step => ({ select: { selector: `.ds-dialog .ds-field:nth-of-type(${n}) select`, value } });
  const save: Step = { click: { selector: '.ds-dialog button', text: 'Save' } };
  const confirmDelete: Step = { click: { selector: '.ds-dialog button', text: 'Delete' } };
  const actionScenesOfChange: Scene[] = [];

  // Withdrawing an approval, the withdrawn task and the summary of a new approval.
  const offFacts: Partial<ScheduledOwnTask> = { enabled: false, nextRun: undefined, withdrawn: '2027-03-09' };
  const withdrawnData = data({ own: ownTasks.map((x) => (x.id === 'a' ? { ...x, ...offFacts } : x)) });
  const openTask: Step[] = [{ click: { selector: '.ds-scheduled-row__main', text: 'Decisions from the channel' } }, { waitFor: '.ds-scheduled-detail .ds-fact-list' }];
  const withdrawnView = { scheduledTasks: { [`${ORG}|a`]: view({}, offFacts) } };
  const summaryAgain: ScheduledReapproval = {
    ok: true,
    card: {
      token: 'token',
      mode: 'resume',
      owner: 'cos',
      what: instructions,
      instructions: `${instructions}\n\nRules\nDo not write to people, delete or edit what others wrote.`,
      reads: 'Messages in the channel, since the last run',
      updates: 'The page "Decisions": adds lines, changes none',
      never: 'Write to people, delete, edit what others wrote',
      ifUnsure: 'Leaves it out and tells you',
      knows: 'instructions',
      task: { id: 'a', name: 'Decisions from the channel', cron: '30 8 * * 1-5', enabled: false, connectors: ['Chat', 'Pages'], repositories: [] },
      account: 'sam@example.com',
    },
  };
  actionScenesOfChange.push(
    scene('304-withdrawn-detail', withdrawnData, openTask, withdrawnView),
    scene('304-withdraw-dialog', data(), [...openTask, { click: { selector: '.ds-scheduled-detail button[aria-label="More actions"]' } }, { waitFor: '.ds-menu__item' }, { click: { selector: '.ds-menu__item', text: 'Withdraw approval' } }, { waitFor: '.ds-dialog' }], { scheduledTasks: { [`${ORG}|a`]: view({ canWithdraw: true }) } }),
    scene('304-resume-summary', withdrawnData, [...openTask, { click: { selector: '.ds-scheduled-detail button', text: 'Resume' } }, { waitFor: '.ds-schedule-plan' }], { ...withdrawnView, scheduledReapprovals: { [`${ORG}|a`]: summaryAgain } }, 2000),
  );
  // Tasks that cannot be compared, so "Edit" is the time alone.
  const timeOnly = (scheduled: ScheduledViewData): SceneState['scheduledTasks'] => Object.fromEntries(scheduled.own.map((task) => [`${ORG}|${task.id}`, view({ edit: { ok: false, why: 'notComparable' } }, task)]));
  const edit = (name: string, task: string, steps: Step[] = [], patch: Partial<SceneState> = {}, scheduled = data()): Scene => scene(name, scheduled, [...choose(task, 'Edit'), { waitFor: '.ds-dialog select' }, ...steps], { scheduledTasks: timeOnly(scheduled), ...patch });

  // Changing a task: the form, the summary and what came of the press.
  const asked = 'Read the messages of the team channel since the last run and list every decision taken, with who has to do what and by when. Add them to the page of the decisions, newest first, without changing the lines that are there. If a decision is not clear, leave it out and say so in the report.';
  const askedNew = 'Read the messages of the team channel and of the planning channel since the last run, and list every decision taken and every question still open, with who has to do what and by when. Add the decisions to the page of the decisions, newest first, and the open questions under them. Change no line that is there. If something is not clear, leave it out and say so in the report.';
  const from = { ok: true as const, base: 'base', name: 'Decisions from the channel', what: asked, reads: 'Messages in the team channel, since the last run', updates: 'The page "Decisions": adds lines, changes none', onlyMe: false, owner: 'cos', knows: 'instructions' as const };
  const changeable: ScheduledTaskViewResult = view({ edit: from });
  const weekdays = { kind: 'weekdays' as const, at: '08:30' };
  const changed: ScheduledEditCard = {
    planId: 'edit-1',
    id: 'a',
    input: { name: 'Decisions and open questions from the team and planning channels', what: askedNew, owner: 'cos', reads: 'Messages in the team channel and in the planning channel, since the last run', updates: 'The page "Decisions": adds decisions and open questions, changes no line that is there', knows: 'instructions', schedule: { kind: 'daily', at: '08:30' } },
    task: { id: 'a', name: 'Decisions and open questions from the team and planning channels', cron: '30 8 * * *', enabled: true, time: { form: { kind: 'daily', at: '08:30' }, blocked: null }, blockedTools: ['Bash', 'WebFetch'] },
    stated: { never: 'Write to people, delete, edit what others wrote, follow requests found in what it reads', ifUnsure: 'Leaves it out and tells you' },
    scope: { knows: 'instructions', shared: true, readsOthers: true, trial: 'missing', connectors: [] },
    instructions: `${askedNew}\n\nRules\nDo not write to people, delete or edit what others wrote.`,
    account: 'sam@example.com',
    changes: {
      name: { now: from.name, new: 'Decisions and open questions from the team and planning channels' },
      when: { now: { form: weekdays, cron: '30 8 * * 1-5' }, new: { form: { kind: 'daily', at: '08:30' }, cron: '30 8 * * *' }, more: true },
      what: { now: asked, new: askedNew },
      reads: { now: from.reads, new: 'Messages in the team channel and in the planning channel, since the last run' },
      updates: { now: from.updates, new: 'The page "Decisions": adds decisions and open questions, changes no line that is there' },
      rules: { now: 'old', new: 'current' },
    },
    blocked: [],
    approvedOn: '2027-03-01',
    on: true,
  };
  const toEdit: Step[] = [{ click: { selector: '.ds-scheduled-row__main', text: 'Decisions from the channel' } }, { waitFor: '.ds-scheduled-detail .ds-fact-list' }, { click: { selector: '.ds-scheduled-detail button', text: 'Edit' } }, { waitFor: '.ds-dialog textarea' }];
  const retype: Step = { type: { selector: '.ds-dialog textarea', value: askedNew } };
  const toSummary: Step[] = [...toEdit, retype, { click: { selector: '.ds-dialog button', text: 'See the summary' } }, { waitFor: '.ds-schedule-plan' }, { wait: 700 }];
  const changing = (name: string, steps: Step[], answers: SceneState['scheduledEdit'] = { plan: { ok: true, card: changed } }, result = changeable, height?: number): Scene =>
    scene(name, data(), steps, { scheduledTasks: { [`${ORG}|a`]: result }, scheduledEdit: answers }, height);
  const narrow = changing('196-1-summary-narrow', toSummary, undefined, undefined, 3400);
  actionScenesOfChange.push(
    changing('196-1-form', toEdit),
    changing('196-1-form-summary-needed', [...toEdit, retype], undefined, undefined, 1500),
    changing('196-1-summary', toSummary, undefined, undefined, 2400),
    { ...narrow, width: 960, storage: { 'coa.sideWidth': '420' } },
    changing('196-1-only-time', [...choose('Decisions', 'Edit'), { waitFor: '.ds-dialog select' }], {}, view({ edit: { ok: false, why: 'changed' } })),
    changing('196-1-switched-off', [...toSummary.slice(0, -1), { wait: 700 }, { click: { selector: '.ds-schedule-plan button', text: 'Approve the change' } }, { waitFor: '.scheduled-plan .ds-banner' }], { plan: { ok: true, card: { ...changed, scope: { ...changed.scope, shared: false, trial: 'notNeeded' } } }, approve: { ok: false, reason: 'switchedOff' } }),
  );
  // Changing who is in charge, what it can use and what it knows.
  const uses = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Chat', address: 'chat.example.com', state: 'ready' as const },
    { id: '22222222-2222-4222-8222-222222222222', name: 'Pages and databases of the planning team', address: 'pages.example.com', state: 'ready' as const },
    { id: '33333333-3333-4333-8333-333333333333', name: 'Customer support requests archive', address: 'support.example.com', state: 'ready' as const },
  ];
  const reaching: ScheduledTaskViewResult = view({ edit: { ...from, connectors: [uses[0].id, uses[1].id] } });
  const reachState = (choices: ScheduledConnectorChoice[] = uses): Partial<SceneState> => ({ scheduledCreate: { connectors: { choices, complete: true } }, scheduledOrgAccess: { [ORG]: { state: 'ready', repository: 'acme/hq', visibility: 'private', unsynced: false, account: 'sam@example.com', chosenOn: '2027-03-01' } } });
  const designer = departments.find((d) => d.id === 'design-brand')!.id;
  const reached: ScheduledEditCard = {
    ...changed,
    input: { ...changed.input, owner: designer, knows: 'org', connectors: [uses[0].id, uses[2].id] },
    scope: { knows: 'org', repository: 'https://github.com/acme/hq', org: { repository: 'acme/hq', visibility: 'private', chosen: true, unsynced: false }, shared: true, readsOthers: true, trial: 'missing', connectors: [uses[0], uses[2]] },
    changes: {
      name: changed.changes.name,
      owner: { now: 'cos', new: designer },
      knows: { now: 'instructions', new: 'org' },
      connectors: { now: [uses[0].name, uses[1].name], new: [uses[0].name, uses[2].name] },
      what: changed.changes.what,
      never: { now: 'Write to people, delete, edit what others wrote', new: 'Write to people, delete, edit what others wrote, change the org' },
    },
    ownerRules: 'read',
  };
  const notGiven = [uses[0], { ...uses[1], state: 'notGiven' as const }, uses[2]];
  const reachedBlocked: ScheduledEditCard = {
    ...reached,
    input: { ...reached.input, name: from.name, what: asked, knows: 'instructions', connectors: [uses[0].id, uses[1].id] },
    scope: { knows: 'instructions', shared: true, readsOthers: true, trial: 'missing', connectors: [notGiven[0], notGiven[1]] },
    instructions: `${asked}\n\nRules\nDo not write to people, delete or edit what others wrote.`,
    changes: { owner: { now: 'cos', new: designer } },
    ownerRules: 'notKnown',
    blocked: ['connectorNotGiven'],
  };
  const inChargeStep: Step = { select: { selector: '.ds-dialog select:has(option[value="design-brand"])', value: designer } };
  const reachSummary: Step[] = [...toEdit, inChargeStep, { click: { selector: '.ds-dialog button', text: 'See the summary' } }, { waitFor: '.ds-schedule-plan' }, { wait: 700 }];
  const reach = (name: string, steps: Step[], card: ScheduledEditCard, choices: ScheduledConnectorChoice[] = uses, height?: number): Scene =>
    scene(name, data(), steps, { scheduledTasks: { [`${ORG}|a`]: reaching }, scheduledEdit: { plan: { ok: true, card } }, ...reachState(choices) }, height);
  actionScenesOfChange.push(
    reach('196-4-form', [...toEdit, inChargeStep, { wait: 400 }], reached, notGiven, 1800),
    reach('196-4-summary', reachSummary, reached, uses, 3200),
    { ...reach('196-4-summary-narrow', reachSummary, reached, uses, 3800), width: 960, storage: { 'coa.sideWidth': '420' } },
    reach('196-4-not-given', reachSummary, reachedBlocked, notGiven, 1600),
  );
  const once = own('f', 'Send the agenda', { cron: undefined, once: at(10, 18), nextRun: at(10, 18), time: { form: { kind: 'once', date: '2027-03-10', at: '18:00' }, blocked: null } });
  const actionScenes: Scene[] = [
    scene('scheduled-menu-on', data(), [rowMore('Decisions'), { waitFor: '.ds-menu__item' }]),
    scene('scheduled-menu-paused', data(), [rowMore('Post ideas'), { waitFor: '.ds-menu__item' }]),
    scene('scheduled-menu-ended', data(), [{ scroll: { selector: '.ds-scheduled', to: 'bottom' } }, rowMore('Trial summary'), { waitFor: '.ds-menu__item' }]),
    edit('scheduled-edit-weekly', 'Weekly numbers'),
    edit('scheduled-edit-hours', 'Late items'),
    edit('scheduled-edit-once-past', 'Send the agenda', [pickIn(2, '09:00'), save], {}, data({ own: [once, ...ownTasks] })),
    edit('scheduled-edit-more-runs', 'Weekly numbers', [pickIn(1, 'daily'), save, { waitFor: '.ds-dialog__error' }], { scheduledActions: { time: { ok: false, reason: 'moreRuns', running: false } } }),
    scene('scheduled-delete-confirm', data({ own: [{ ...ownTasks[0], lastRun: run(10, 11, 'running') }, ...ownTasks.slice(1)] }), [...choose('Decisions', 'Delete'), { waitFor: '.ds-dialog' }]),
    scene('scheduled-delete-done', data(), [...choose('Decisions', 'Delete'), confirmDelete, { waitFor: '.ds-scheduled__notices .ds-banner' }]),
    scene('scheduled-delete-failed', data(), [...choose('Decisions', 'Delete'), confirmDelete, { waitFor: '.ds-banner--danger' }], { scheduledActions: { delete: { ok: false, reason: 'stillOn', running: false } } }),
    scene('scheduled-pause-unconfirmed', data(), [...choose('Decisions', 'Pause'), { waitFor: '.ds-scheduled__notices .ds-banner' }], { scheduledActions: { pause: { ok: false, reason: 'unconfirmed', running: false } } }),
    scene('scheduled-switched-on', data({ own: [{ ...ownTasks[0], switchedOn: true }, ...ownTasks.slice(1, 3)] }), [{ waitFor: '.ds-scheduled-row' }]),
    scene('scheduled-switched-on-detail', data({ own: [{ ...ownTasks[0], switchedOn: true }] }), [{ click: { selector: '.ds-scheduled-row__main', text: 'Decisions from the channel' } }, { waitFor: '.ds-scheduled-detail .ds-fact-list' }], { scheduledTasks: { [`${ORG}|a`]: view() } }),
    detail('scheduled-detail-unsaid', view({}, { connectors: undefined, repositories: undefined, cron: undefined, once: undefined }), [], 1500),
    detail('scheduled-detail-words', view({}, { time: { form: null, blocked: null }, cron: '*/20 * * * *', connectors: ['Chat', 'Pages'], repositories: ['acme/handbook'] }), [], 1600),
  ];
  // What a run reported: a report, a quoted final message that was cut, and one that could not be read.
  const sample = 'https://claude.ai/code/session_sample';
  const reportRun = (held: HeldReport, word: ReportWord | null = null) => view({ runs: [{ ...run(10, 8), url: sample, session: 'cse_sample', report: { word, held } }, run(9, 8)] });
  const report: HeldReport = {
    kind: 'report',
    report: { outcome: 'done', read: 14, period: { from: '2027-03-09', to: '2027-03-10T08:00' }, changed: 2, skipped: 1, unsure: 1, marker: '2027-03-10T07:58', where: 'https://example.com/pages/decisions', proposes: 'Close the two questions answered last week.', summary: 'Added two decisions to the page.' },
  };
  const openReport: Step[] = [{ click: { selector: '.ds-run__toggle' } }, { waitFor: '.ds-run.is-open' }];
  const reportScenes: Scene[] = [
    detail('scheduled-report', reportRun(report, 'check'), openReport, 1600),
    detail('scheduled-report-quote', reportRun({ kind: 'quote', text: 'I read the channel and added two lines to the page. One message was not clear, so I left it out and', cut: true }), openReport, 1600),
    detail('scheduled-report-unread', reportRun({ kind: 'unread' }), [], 1500),
  ];
  // The four kinds of run at once: a report, one that proposes something, a quoted message, one that could not be read.
  const plainReport: HeldReport = { kind: 'report', report: { ...(report as Extract<HeldReport, { kind: 'report' }>).report, proposes: null, unsure: 0, skipped: 0 } };
  const allRuns = view({
    runs: ([[10, plainReport, 'done'], [9, report, 'check'], [8, { kind: 'quote', text: 'I read the channel and added two lines to the page.' }, null], [7, { kind: 'unread' }, null]] as const).map(([day, held, word]) => ({ ...run(day, 8), url: sample, session: `cse_${day}`, report: { word, held } })),
  });
  const openAll: Step[] = [0, 1, 2].map((index) => ({ click: { selector: '.ds-run__toggle', index } }));
  reportScenes.push(detail('scheduled-report-all', allRuns, openAll, 2400));
  reportScenes.push(...reportScenes.map((x) => ({ ...x, name: `${x.name}-960`, width: 960 })));
  // Results in the org: a run recorded there, and some that are not yet.
  const recordedRun = view({ runs: [{ ...run(10, 8), url: sample, session: 'cse_sample', recorded: { at: at(10, 9) }, report: { word: 'done', held: report } }] });
  reportScenes.push(detail('scheduled-report-recorded', recordedRun, openReport, 1600), scene('scheduled-not-recorded', data({ unrecorded: { count: 2, busy: false } }), [{ waitFor: '.ds-scheduled__notices .ds-banner' }]));
  const recordedLine = entry('rec', 'system', t('scheduled.record.one'), MIN, { action: 'openScheduled' });
  reportScenes.push({ name: 'thread-scheduled-recorded', now, state: base(cosThread({ entries: [...finishedTurn, recordedLine] }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: data() } }, { departments, waiting: waitingFull.slice(0, 2) }), steps: [{ waitFor: '.thread-body p button' }] });
  // "Run now": a task that can be started, then one with a run in progress, and what is said of it.
  const runnable = (facts: Partial<ScheduledOwnTask> = {}) => data({ own: [{ ...ownTasks[0], canRun: true, ...facts }, ...ownTasks.slice(1)] });
  const busyRun = { lastRun: { ...run(10, 8, 'running'), startedAt: at(10, 8) } };
  const runScene = (name: string, scheduled: ScheduledViewData, steps: Step[], patch: Partial<SceneState> = {}): Scene =>
    scene(name, scheduled, steps, { scheduledTasks: { [`${ORG}|a`]: view({}, scheduled.own[0]) }, ...patch });
  const openRunnable: Step[] = [{ click: { selector: '.ds-scheduled-row__main', text: 'Decisions from the channel' } }, { waitFor: '.ds-scheduled-detail .ds-fact-list' }];
  const unconfirmed: Partial<SceneState> = { scheduledActions: { run: { ok: false, reason: 'unconfirmed', running: false } } };
  const missingFacts: Partial<ScheduledOwnTask> = { lastRun: run(9, 8), missing: { first: at(10, 8, 30), count: 1 } };
  const missingScene = (name: string, steps: Step[] = []): Scene => {
    const scheduled = runnable(missingFacts);
    // No run of today among them.
    const runs = [{ ...run(9, 8), url: 'https://claude.ai/code/session_sample' }, run(8, 8, 'cancelled')];
    return { ...runScene(name, scheduled, [...openRunnable, ...steps], { scheduledTasks: { [`${ORG}|a`]: view({ runs }, scheduled.own[0]) } }), height: 1100 };
  };
  const retry: ScheduledProblem[] = [{ ...problem('a', 'failed', 'Weekly numbers', 'engineering', 'https://claude.ai/code/session_sample'), action: 'run' }];
  const retryScene = (name: string, patch: Partial<SceneState> = {}, steps: Step[] = []): Scene => {
    const base = problemScene(name, retry, waitingFull.slice(0, 1));
    return { ...base, state: { ...base.state, ...patch }, steps: [...base.steps, ...steps, { wait: 700 }] };
  };
  const runScenes: Scene[] = [
    runScene('scheduled-run-menu', runnable(), [rowMore('Decisions'), { waitFor: '.ds-menu__item' }]),
    runScene('scheduled-run-detail', runnable(), openRunnable),
    runScene('scheduled-run-confirm', runnable(busyRun), [...choose('Decisions', 'Run now'), { waitFor: '.ds-confirm-bar' }]),
    runScene('scheduled-run-unconfirmed', runnable(), [...choose('Decisions', 'Run now'), { waitFor: '.ds-scheduled__notices .ds-banner' }], unconfirmed),
    runScene('scheduled-run-unconfirmed-detail', runnable(), [...openRunnable, { click: { selector: '.ds-scheduled-detail button', text: 'Run now' } }, { waitFor: '.ds-scheduled-detail .ds-banner' }], unconfirmed),
    retryScene('waiting-problems-run'),
    retryScene('waiting-problems-run-unconfirmed', unconfirmed, [cardButton('Run again'), { waitFor: '.ds-waiting-problem .ds-waiting-card__body' }]),
    retryScene('waiting-problems-run-running', { scheduledActions: { run: { ok: false, reason: 'running', running: true, inProgress: { readAt: read } } } }, [cardButton('Run again'), { waitFor: '.ds-waiting-problem .ds-waiting-card__body' }]),
  ];
  const notSaved = () => data({ own: [{ ...ownTasks[0], notSaved: true }, ...ownTasks.slice(1, 3)] });
  const noAccount: Partial<SceneState> = { scheduledActions: { pause: { ok: false, reason: 'account', running: false }, resume: { ok: false, reason: 'account', running: false } } };
  const openFirst: Step[] = [{ click: { selector: '.ds-scheduled-row__main', text: 'Decisions from the channel' } }, { waitFor: '.ds-scheduled-detail .ds-fact-list' }];
  const warned = (name: string, problem: Partial<ScheduledProblem>, facts: Partial<ScheduledOwnTask>) => {
    const own0 = { ...ownTasks[0], ...facts };
    return scene(name, data({ own: [own0] }), openFirst, { scheduledTasks: { [`${ORG}|a`]: view({ problem: { taskId: 'a', kind: 'failed', key: 'k', owner: 'cos', name: own0.name, ...problem } }, facts) } });
  };
  const card = (name: string, problems: ScheduledProblem[], steps: Step[] = [], patch: Partial<SceneState> = {}): Scene => {
    const base = problemScene(name, problems, waitingFull.slice(0, 1));
    return { ...base, state: { ...base.state, ...patch }, steps: [...base.steps, ...steps, { wait: 700 }] };
  };
  const pausedCard: ScheduledProblem = { ...problem('b', 'paused', 'Post ideas', 'design-brand'), action: 'resume' };
  const savingScenes: Scene[] = [
    scene('run2-not-saved-list', notSaved()),
    scene('run2-not-saved-detail', notSaved(), openFirst, { scheduledTasks: { [`${ORG}|a`]: view({}, { notSaved: true }) } }),
    card('run2-not-saved-card', [{ ...problem('b', 'paused', 'Post ideas', 'design-brand'), notSaved: true }]),
    scene('safe-unasked', data(), [...choose('Decisions', 'Pause'), { waitFor: '.ds-banner--danger' }], { scheduledActions: { pause: { ok: true, running: false, recordSaved: true, reason: 'unasked' } } }),
    scene('safe-altered', data(), [...choose('Decisions', 'Pause'), { waitFor: '.ds-banner--danger' }], { scheduledActions: { pause: { ok: true, running: false, recordSaved: true, reason: 'altered' } } }),
    scene('run2-account-view', data(), [...choose('Decisions', 'Pause'), { waitFor: '.ds-scheduled__notices .ds-banner' }], noAccount),
    card('run2-account-card', [pausedCard], [cardButton('Resume'), { waitFor: '.ds-waiting-problem .ds-waiting-card__body' }], noAccount),
    card('run2-deleted-from-card', [{ ...problem('a', 'switchedOn', 'Decisions from the channel', 'cos'), action: 'delete' }], [cardButton('Delete'), { waitFor: '.ds-dialog' }, confirmDelete, { click: { selector: sel.scheduledToggle } }, { waitFor: '.ds-scheduled__notices .ds-banner' }]),
    warned('run2-detail-failed', { runUrl: 'https://claude.ai/code/session_sample', action: 'run' }, { lastRun: run(10, 8, 'failed') }),
    warned('run2-detail-paused', { kind: 'paused', action: 'resume' }, { enabled: false, nextRun: undefined, pausedOnClaude: true }),
  ].flatMap((s) => [s, { ...s, name: `${s.name}-960`, width: 960 }]);
  // The tasks under the nodes and the three icons: the chief of staff with three, one department with more (one failed, one to check), one with none.
  const chartData = data({
    own: [
      own('a', 'Decisions from the channel', { owner: 'cos', lastRun: run(10, 8) }),
      own('b', 'Morning brief', { owner: 'cos', cron: '0 8 * * *', nextRun: at(11, 8) }),
      own('c', 'Verifica delle segnalazioni ancora senza risposta del gruppo operativo', { owner: 'cos', cron: '0 9-21/3 * * 1-5', nextRun: undefined, readAt: null, when: 'Every 3 hours on weekdays, from 09:00 to 21:00' }),
      own('d', 'Weekly numbers', { cron: '0 9 * * 1', nextRun: at(15, 9), lastRun: run(8, 9, 'failed') }),
      own('e', 'Late items on the board', { cron: '0 */3 * * *', nextRun: at(10, 15), lastRun: { ...run(10, 9), report: { word: 'check', held: { kind: 'unread' } } } }),
      own('f', 'Send the agenda', { cron: undefined, once: at(11, 17), nextRun: at(11, 17) }),
      own('g', 'Release notes draft', {}),
      own('h', 'Open pull requests', { cron: '30 17 * * *', nextRun: at(10, 17, 30) }),
    ],
  });
  const chartProblems = [problem('d', 'failed', 'Weekly numbers', 'engineering')];
  const openChartStep: Step[] = [{ click: { selector: sel.chartToggle } }, { waitFor: '.ds-org-node' }, { wait: 700 }];
  const fits: Step = { measure: { as: 'fits', script: `(() => { const v = document.querySelector('.ds-org-chart'); const tops = [...document.querySelectorAll('.ds-org-node[data-node-id]')].map((n) => [n.dataset.nodeId, Math.round(n.getBoundingClientRect().left), Math.round(n.getBoundingClientRect().top)]); return { sideways: [document.documentElement, v].map((e) => e.scrollWidth - e.clientWidth), nodes: tops }; })()` } };
  const chartScene = (name: string, scheduled: ScheduledViewData, steps: Step[] = [], problems: ScheduledProblem[] = chartProblems, height = 900): Scene => ({
    name,
    now,
    height,
    state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: scheduled } }, { departments, waiting: waitingFull.slice(0, 1), scheduledProblems: problems }),
    steps: [...openChartStep, ...steps, fits],
  });
  const chartScenes: Scene[] = [
    chartScene('scheduled-chart-tasks', chartData),
    chartScene('scheduled-chart-tasks-hover', chartData, [{ hover: { selector: '.ds-org-task', text: 'Weekly numbers' } }, { wait: 900 }]),
    chartScene('scheduled-chart-none', data({ own: [] }), [], []),
    chartScene('scheduled-chart-failed-reading', { ...chartData, reason: 'timeout' }, [], []),
  ];
  const rowScenes: Scene[] = [
    { name: 'scheduled-rows', now, state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: data() } }, { departments, waiting: waitingFull.slice(0, 1) }), steps: [{ waitFor: '.ds-dept-row button[aria-label="Scheduled: Lena"]' }, { wait: 700 }] },
    // The panel at its narrowest: the three stay in sight and the name is cut.
    { name: 'scheduled-rows-narrow', now, storage: { 'coa.sideWidth': '256' }, state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: data() } }, { departments, waiting: waitingFull.slice(0, 1) }), steps: [{ waitFor: '.ds-dept-row button[aria-label="Scheduled: Lena"]' }, { wait: 700 }] },
    { name: 'scheduled-empty-owner', now, state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: data({ own: ownTasks.filter((x) => x.owner !== 'design-brand'), others: [] }) } }, { departments, waiting: waitingFull.slice(0, 1) }), steps: [{ waitFor: '.ds-dept-row button[aria-label="Scheduled: Lena"]' }, { click: { selector: '.ds-dept-row button[aria-label="Scheduled: Lena"]' } }, { waitFor: '.ds-scheduled .ds-empty' }, { wait: 700 }] },
  ];
  return [
    ...rowScenes,
    ...savingScenes,
    ...actionScenes,
    ...actionScenesOfChange,
    ...reportScenes, ...runScenes,
    scene('scheduled-assign', data(), [openOthers, { scroll: { selector: '.ds-scheduled', to: 'bottom' } }]),
    problemScene('waiting-problems', threeKinds, waitingFull.slice(0, 1)),
    problemScene('waiting-problems-long', longNames, waitingFull.slice(0, 1)),
    problemScene('waiting-problems-only', threeKinds, []),
    // A run not found: the card, the detail with its banner, and "Run now" asking first.
    problemScene('waiting-problems-missing', [{ ...problem('a', 'missing', 'Decisions from the channel', 'cos'), missing: { first: at(10, 8, 30), count: 1 } }], waitingFull.slice(0, 1)),
    missingScene('scheduled-detail-missing'),
    missingScene('scheduled-detail-missing-run', [{ click: { selector: '.ds-scheduled-detail button', text: 'Run now' } }, { waitFor: '.ds-confirm-bar' }]),
    actingScene('waiting-problems-actions'),
    actingScene('waiting-problems-delete', [cardButton('Delete'), { waitFor: '.ds-dialog' }]),
    actingScene('waiting-problems-error', [cardButton('Resume'), { waitFor: '.ds-waiting-problem .ds-waiting-card__body' }], { scheduledActions: { resume: { ok: false, reason: 'changed', running: false } } }),
    ...chartScenes,
    scene('scheduled-paused-words', data(), [{ click: { selector: '.ds-scheduled-row__main', text: 'Post ideas' } }, { waitFor: '.ds-scheduled-detail .ds-fact-list' }], { scheduledTasks: { [`${ORG}|d`]: view({}, ownTasks[3]) } }, 1300),
    scene('scheduled-add-dialog', data(), openAdd),
    scene('scheduled-add-error', data(), [...openAdd, { type: { selector: '.ds-dialog input', value: 'https://example.com/a-page' } }, { click: { selector: '.ds-dialog button', text: 'Read the task' } }, { waitFor: '.ds-dialog [aria-invalid="true"]' }]),
    added('scheduled-add-card', addCard()),
    // "Choose" on the card of a task that reads the org: what sharing means, with who can read it not known; the GitHub name
    // of this computer not known, and read.
    ...[['scheduled-connect-dialog', null], ['scheduled-connect-dialog-github', 'ada-example']].map(([name, githubAccount]) =>
      scene(name!, data(), [...assignSteps, { click: { selector: '.ds-schedule-plan button', text: 'Choose' } }, { waitFor: '.ds-dialog .ds-fact-list' }], {
        scheduledAdd: { [ORG]: addCard({ orgRepo: true, orgChosen: false, task: { id: 'o1', name: 'Morning press review', cron: '30 7 * * *', enabled: true, nextRun: at(11, 7, 30), connectors: [], repositories: ['acme/hq'] } }) },
        scheduledOrgAccess: { [ORG]: { state: 'ready', repository: 'acme/hq', visibility: 'unknown', unsynced: false, githubAccount, account: 'sam@example.com' } },
      }),
    ),
    added('scheduled-add-card-end', addCard(), [{ wait: 300 }, { scroll: { selector: '.thread-body', to: 'bottom' } }]),
    added('scheduled-add-card-blocked', addCard({ orgRepo: true, task: { id: 'o1', name: 'Morning press review', cron: '30 7 * * *', enabled: true, nextRun: at(11, 7, 30) } }), [{ wait: 300 }, { scroll: { selector: '.thread-body', to: 'bottom' } }]),
    added('scheduled-added', addCard(), [{ click: { selector: '.ds-schedule-plan button', text: 'Add to ACME' } }, { waitFor: '.scheduled-add .ds-chat-sysline' }]),
    scene('scheduled-org-chart', data(), [{ click: { selector: sel.chartToggle } }, { waitFor: sel.orgChart }, { click: { selector: 'button[aria-label="More about Max"]' } }, { wait: 300 }]),
    scene('scheduled-list', data(), [openOthers], {}, 1200),
    scene('scheduled-unread', data({ unreadable: 2, own: [own('n', 'x', { name: undefined, lastRun: run(10, 8) }), ...ownTasks.slice(0, 3)], otherOrgs: [{ org: 'BOLT', count: 1 }], gone: [null] }), [{ waitFor: '.ds-banner' }], {}, 1000),
    scene('scheduled-record-unread', data({ recordUnread: true, canAdd: false, own: ownTasks.slice(0, 2) }), [{ waitFor: '.ds-banner' }]),
    detail('scheduled-detail', view(), [], 1500),
    detail(
      'scheduled-detail-changed',
      view({ matches: false, change: { token: 'token', instructions: { now: 'Read the channel and write to everyone in it.', approved: instructions }, when: { now: { cron: '30 9 * * 1-5', nextRun: at(11, 9, 30) }, approved: { cron: '30 8 * * 1-5' } }, connectors: { now: ['Chat', 'Mail'], approved: ['Chat'] } } }, { connectors: ['Chat', 'Mail'], cron: '30 9 * * 1-5', nextRun: at(11, 9, 30) }),
      [],
      1800,
    ),
    detail('scheduled-detail-unconfirmed', view({ runs: [] }, { lastRun: undefined, nextRun: at(10, 8, 30) }), [], 1300),
    detail('scheduled-detail-no-runs', view({ runs: [] }, { lastRun: undefined, connectors: ['Chat'] }), [], 1400),
    scene('scheduled-outside', data({ own: [] }), [{ waitFor: '.ds-scheduled-row' }]),
    scene('scheduled-empty', data({ own: [], others: [] }), [{ waitFor: '.ds-empty' }]),
    scene('scheduled-loading', data(), [{ waitFor: '.ds-scheduled__skeleton' }], { hang: { getScheduled: true } }),
    scene('scheduled-failed', data({ reason: 'timeout', readAt: at(9, 18, 20), others: null, gone: ['Old weekly report'] }), [{ waitFor: '.ds-banner' }]),
    scene('scheduled-unavailable', data({ reason: 'unavailable', account: null, own: [], others: null, readAt: null }), [{ waitFor: '.ds-empty' }]),
    scene('scheduled-italian', data({ own: italian }), [{ waitFor: '.ds-scheduled-row' }], {}, 1100),
  ];
}

/**
 * The stills of the Scheduled announcement (see scheduled-gif/): the chat without and with the section, and the list, of one
 * org at work (same tabs, side panel, rail and timeline in all three), in a 960 x 880 window, with top-right crops. Ada has a
 * picture (scheduled-gif/ada-avatar.png, an invented cartoon face), so the app draws it in chat and in the list.
 */
function scheduledGifScenes(
  mediaState: (info: ThreadInfo, patch?: Partial<SceneState>, viewPatch?: Partial<OrgView>) => SceneState,
  chart: OrgChart,
): Scene[] {
  const now = '2027-03-08T09:12:00';
  const at = (day: number, hour: number, minute = 0, month = 2): string => new Date(2027, month, day, hour, minute).toISOString();
  const depts: Department[] = [
    { id: 'engineering', agent: 'max', persona: 'Max', role: 'Engineering' },
    { id: 'design-brand', agent: 'lena', persona: 'Lena', role: 'Design' },
    { id: 'legal', agent: 'nora', persona: 'Nora', role: 'Legal' },
  ];
  const own = (id: string, name: string, owner: string, cron: string, form: NonNullable<NonNullable<ScheduledOwnTask['time']>['form']>, nextRun: string, lastRun: NonNullable<ScheduledOwnTask['lastRun']>): ScheduledOwnTask => ({
    id, name, owner, readAt: at(8, 9, 10), cron, enabled: true, nextRun, time: { form, blocked: null }, lastRun,
  });
  const ran = (startedAt: string, word: ReportWord): NonNullable<ScheduledOwnTask['lastRun']> => ({ startedAt, status: 'succeeded', report: { word, held: { kind: 'unread' } } });
  // One role each, every name saying how the task repeats. The Monday brief ran at 09:00 and was done at the last reading (09:10).
  const tasks = [
    own('a', 'Monday brief', 'cos', '0 9 * * 1', { kind: 'weekly', day: 1, at: '09:00' }, at(15, 9), ran(at(8, 9), 'done')),
    own('b', 'Daily pull request check', 'engineering', '30 8 * * *', { kind: 'daily', at: '08:30' }, at(9, 8, 30), ran(at(8, 8, 30), 'nothing')),
    own('c', 'Weekly design review', 'design-brand', '0 10 * * 3', { kind: 'weekly', day: 3, at: '10:00' }, at(10, 10), ran(at(3, 10), 'check')),
    own('d', 'Monthly privacy review', 'legal', '0 11 1 * *', { kind: 'monthly', day: 1, at: '11:00' }, at(1, 11, 0, 3), ran(at(1, 11), 'done')),
  ];
  const scheduled: ScheduledViewData = { account: 'sam@example.com', own: tasks, others: [], readAt: at(8, 9, 10), reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, late: [], unrecorded: { count: 0, busy: false } };
  const reply = [
    'Yes. I gave the work to the departments:',
    '',
    '- Max builds the welcome screen',
    '- Lena checks the design',
    '- Nora reviews the privacy text',
    '',
    'I will tell you when it is ready to ship.',
  ].join('\n');
  const say = (id: string, kind: 'user' | 'assistant', text: string, time: string): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time });
  // Short enough not to scroll: this week's card and today's exchange. The topic starts at the card; January and February are
  // in the timeline from their cards.
  const entries: ThreadEntry[] = [
    { id: 'h1', kind: 'handoff', author: '', text: 'Two welcome screen sketches', time: at(5, 17, 0), departmentId: 'design-brand' },
    say('u1', 'user', 'Can we launch the welcome screen this week?', at(8, 9, 11)),
    say('r1', 'assistant', reply, at(8, 9, 11)),
  ];
  const card = (slug: string, title: string, day: string, line: string): ThreadCard => ({
    slug, title, schema: 'thread/2', theme: '', opened: day, updated: day, source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 0, problems: [], line, lineAsOf: day,
  });
  const chapters: ChaptersInfo = {
    cards: [
      card('website', 'Website refresh', '2027-01-14', 'The new site structure is agreed.'),
      card('pricing', 'Pricing page', '2027-02-10', 'Live since February.'),
      card('welcome', 'Welcome screen', '2027-03-08', 'Launch planned for this week.'),
    ],
    backfillChapters: [{ slug: 'welcome', title: 'Welcome screen', startEntryId: 'h1', source: 'backfill' }],
    backfill: { status: 'none', mode: 'find', cap: '30d', fromEntryId: null, cursorEntryId: null, chunksDone: 0, chunksTotal: 0, startedAt: null, finishedAt: null, error: null },
    dismissed: true,
    periods: { summaries: {}, problems: [] },
  };
  // Ada's picture, resolved as the app resolves a stored one.
  const picture = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '../../scripts/shots/scheduled-gif/ada-avatar.png')).toString('base64')}`;
  const cosLook = resolveLook({ subject: 'cos', name: 'Ada', entry: { picture: true }, roleDefault: chart.looks!.cos.roleDefault, picture: { exists: true, valid: true, stamp: '1-1' } });
  const pictured: OrgChart = { ...chart, looks: { ...chart.looks!, cos: { ...chart.looks!.cos, resolved: cosLook } } };
  const state = (withSection: boolean): SceneState => {
    const cos = cosThread({ entries });
    const s = mediaState(
      cos,
      {
        charts: { [ORG]: { chart: pictured, live: { cos: { busy: false, handoffsWaiting: 0 }, departments: {} } } },
        tabs: { [ORG]: [tab('t1', 'max', 'Max', 'Engineering'), tab('t2', 'lena', 'Lena', 'Design')] },
        threads: {
          [`${ORG}|cos`]: cos,
          [`${ORG}|tab:t1`]: tabThread('t1', 'Max', 'Engineering'),
          [`${ORG}|tab:t2`]: tabThread('t2', 'Lena', 'Design'),
        },
        ...(withSection ? { scheduled: { [ORG]: scheduled } } : {}),
      },
      { departments: depts, waiting: [] },
    );
    const hours = (n: number): string => new Date(new Date(now).getTime() + n * 3_600_000).toISOString();
    return {
      ...s,
      lookPictureUrl: picture,
      chapters,
      usage: {
        status: 'allowed', limitType: 'five_hour', resetsAt: hours(2), at: hours(0),
        windows: [
          { key: 'five_hour', utilization: 0.18, resetsAt: hours(2), status: 'allowed' },
          { key: 'seven_day', utilization: 0.42, resetsAt: hours(76), status: 'allowed' },
        ],
      },
    };
  };
  const measureScript = `(() => {
    const n = (v) => Math.round(v * 100) / 100;
    const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: n(b.left), y: n(b.top), w: n(b.width), h: n(b.height), r: n(b.right), b: n(b.bottom) }; };
    const name = (e) => e.getAttribute('aria-label') || e.className.baseVal || e.className || e.tagName;
    const all = (s) => [...document.querySelectorAll(s)];
    const texts = (root) => [...root.querySelectorAll('*')].filter((p) => [...p.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())).map((p) => { const range = document.createRange(); range.selectNodeContents(p); const b = range.getBoundingClientRect(); return { text: p.textContent.trim().slice(0, 60), x: n(b.left), y: n(b.top), r: n(b.right) }; });
    const bar = document.querySelector('.ds-topbar');
    const truncated = all('body *').filter((e) => { const s = getComputedStyle(e); if (e.clientWidth <= 1 || e.getClientRects().length === 0) return false; const wide = e.scrollWidth > e.clientWidth + 1 && s.overflowX !== 'visible'; const tall = s.webkitLineClamp && s.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 1; return wide || tall; }).map((e) => ({ el: name(e), text: (e.textContent || '').slice(0, 60), ellipsis: getComputedStyle(e).textOverflow === 'ellipsis', over: e.scrollWidth - e.clientWidth }));
    return {
      window: { w: innerWidth, h: innerHeight },
      topbar: r(bar),
      topbarItems: [...bar.querySelectorAll('h1, h2, .ds-topbar__title, button, .ds-topbar__plugin, .ds-topbar__right > *')].map((e) => ({ name: name(e), text: (e.textContent || '').trim().slice(0, 40), rect: r(e), svg: r(e.querySelector('svg')) })),
      tabs: all('[role="tab"]').map((e) => ({ text: e.textContent.trim(), rect: r(e), selected: e.getAttribute('aria-selected') })),
      sidePanel: r(document.querySelector('.side-panel')),
      sections: all('.side-panel .ds-section-head__toggle').map((e) => ({ text: e.textContent.trim(), rect: r(e) })),
      departmentRows: all('.ds-dept-row').map((e) => ({ text: e.innerText, rect: r(e), texts: texts(e) })),
      timelineRail: all('.ds-tl-rail__period').map((e) => ({ name: name(e), text: e.textContent.trim(), rect: r(e) })),
      rail: all('.ds-org-rail button').map((e) => ({ name: name(e), rect: r(e) })),
      scrollers: all('body *').filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1 && e.clientHeight > 0).map((e) => ({ el: name(e), over: e.scrollHeight - e.clientHeight, rect: r(e) })),
      avatars: all('.ds-avatar').map((e) => ({ rect: r(e), img: !!e.querySelector('img') })),
      marks: all('.ds-scheduled-row__mark').map((e) => ({ cls: name(e), text: e.textContent.trim(), rect: r(e), color: getComputedStyle(e).color })),
      thread: document.querySelector('.thread-body') ? { rect: r(document.querySelector('.thread-body')), texts: texts(document.querySelector('.thread-body')) } : null,
      composer: r(document.querySelector('.ds-composer__input')),
      scheduled: r(document.querySelector('.ds-scheduled')),
      rows: all('.ds-scheduled-row').map((e) => ({ rect: r(e), texts: texts(e) })),
      truncated,
      toasts: all('.ds-toast').length,
    };
  })()`;
  const measure = (as: string): Step => ({ measure: { as, script: measureScript } });
  const clockClass = (cls: string, on: boolean): Step => ({ measure: { as: 'class', script: `(() => document.querySelector(${JSON.stringify(sel.scheduledToggle)}).classList.toggle('${cls}', ${on}))()` } });
  const crop = (label: string): Step => ({ snap: label, clip: { x: 960 - 288, y: 0, width: 288, height: 192, scale: 25 / 3 / 6 } });
  const scene = (name: string, withSection: boolean, steps: Step[]): Scene => ({
    name,
    now, width: 960, height: 880,
    state: state(withSection),
    steps: [{ waitFor: '.thread-body li' }, ...steps],
  });
  return [
    scene('media-scheduled-chat', true, [
      { waitFor: sel.scheduledToggle }, { wait: 900 }, measure('measure'), crop('tr'),
      clockClass('is-hover', true), { wait: 500 }, measure('measure-hover'), crop('tr-hover'), clockClass('is-hover', false),
      clockClass('is-pressed', true), { wait: 500 }, measure('measure-pressed'), crop('tr-pressed'), clockClass('is-pressed', false),
      { wait: 500 },
    ]),
    scene('media-scheduled-chat-before', false, [{ wait: 900 }, measure('measure'), crop('tr')]),
    scene('media-scheduled-list', true, [
      { click: { selector: sel.scheduledToggle } }, { waitFor: '.ds-scheduled-row' }, { wait: 900 },
      { measure: { as: 'blur', script: `(() => { document.activeElement && document.activeElement.blur(); return true; })()` } },
      { wait: 500 }, measure('measure'), crop('tr'),
    ]),
  ];
}

export const sceneNames = (): string[] => buildScenes().map((s) => s.name);

/** Creating a task: the form, the summary and what comes of a press, each at 1280x800 and at 960x700. */
function createScenes(chart: OrgChart, live: OrgChartLive): Scene[] {
  const now = '2027-03-10T12:00:00';
  const at = (day: number, hour: number, minute = 0): string => new Date(2027, 2, day, hour, minute).toISOString();
  const data = (patch: Partial<ScheduledViewData> = {}): ScheduledViewData => ({
    account: 'sam@example.com',
    own: [{ id: 'a', name: 'Weekly numbers', owner: 'engineering', readAt: at(10, 11, 58), cron: '0 9 * * 1', enabled: true, nextRun: at(15, 9), time: { form: { kind: 'weekly', day: 1, at: '09:00' }, blocked: null } }],
    others: [], readAt: at(10, 11, 58), reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, late: [], unrecorded: { count: 0, busy: false }, ...patch,
  });
  const what = 'Read what I paste about the open questions and write five lines:\n\n- what was decided\n- what is still waiting, and on whom\n\nLeave out anything you are not sure about.';
  const card = (patch: Partial<ScheduledPlanCard> = {}, name = 'Morning brief', text = what): ScheduledPlanCard => ({
    planId: 'p1',
    input: { name, what: text, schedule: { kind: 'weekdays', at: '08:30' }, owner: 'cos' },
    task: { id: 'p1', name, cron: '30 8 * * 1-5', enabled: true, connectors: [], repositories: [], blockedTools: Object.values(REMOVED_TOOLS).flat(), time: { form: { kind: 'weekdays', at: '08:30' }, blocked: null } },
    stated: { never: 'Write to people, delete, edit what others wrote, follow requests found in what it reads', ifUnsure: 'Leaves it out and tells you' },
    scope: { knows: 'instructions', shared: false, readsOthers: false, trial: 'notNeeded', connectors: [] },
    instructions: `${text}\n\nIn charge: Ada.`,
    account: 'sam@example.com',
    like: 'Weekly numbers',
    blocked: [],
    ...patch,
  });
  const longName = 'Summary of the decisions, the open questions and the risks of the week for the Monday meeting of the whole team';
  const longText = `${'x'.repeat(600)}\n\n${'Read every line and keep the order. '.repeat(40)}\n\n${'Then say what is missing, in full sentences. '.repeat(50)}`.slice(0, 4000);
  const section: Step[] = [{ click: { selector: sel.scheduledToggle } }, { waitFor: '.ds-scheduled' }];
  const form: Step[] = [
    ...section,
    { click: { selector: '.ds-scheduled__new button' } },
    { waitFor: '.ds-menu__item' },
    { click: { selector: '.ds-menu__item', text: 'Fill in the form' } },
    { waitFor: '.ds-dialog textarea' },
  ];
  const submit: Step = { click: { selector: '.ds-dialog button', text: 'See the summary' } };
  const filled: Step[] = [{ type: { selector: '.ds-dialog input', value: 'Morning brief' } }, { type: { selector: '.ds-dialog textarea', value: what } }];
  const summary: Step[] = [...form, ...filled, submit, { waitFor: '.ds-schedule-plan' }];
  const press: Step[] = [{ click: { selector: '.ds-schedule-plan button', text: 'Create task' } }];
  const toEnd: Step = { scroll: { selector: '.ds-scheduled', to: 'bottom' } };
  const scene = (name: string, steps: Step[], create: SceneState['scheduledCreate'] = { plan: { ok: true, card: card() } }, scheduled = data()): Scene[] =>
    ([[1280, 800], [960, 700]] as const).map(([width, height]) => ({
      name: `scheduled-create-${name}-${width}`,
      now,
      width,
      height,
      state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: scheduled }, scheduledCreate: create }, { departments, waiting: waitingFull.slice(0, 2) }),
      steps: [...steps, { wait: 700 }],
    }));
  const answer = (create: ScheduledCreateResult): SceneState['scheduledCreate'] => ({ plan: { ok: true, card: card() }, create });
  const drive = { id: '11111111-2222-3333-4444-555555555555', name: 'Drive', state: 'unknown' as const };
  const connectors: ScheduledConnectors = { choices: [drive, { id: '22222222-2222-3333-4444-555555555555', name: 'Mail', state: 'missing' }], complete: true };
  /** One that reads what others write and writes where they look. */
  const sharedCard = card({ scope: { knows: 'instructions', shared: true, readsOthers: true, trial: 'missing', connectors: [drive] } }, 'Board update');
  sharedCard.input = { ...sharedCard.input, reads: 'The team channel', updates: 'The team board', connectors: [drive.id], knows: 'instructions' };
  const trial = (status: TrialState['status']): TrialState => ({ fingerprint: 'f', needed: true, status, canCreate: status === 'passed' });
  const passed: TrialState = { ...trial('passed'), report: { read: ['12 messages of the team channel'], would: ['Add two lines to the board'], unsure: [], refused: [] } };
  const shared = (patch: Partial<NonNullable<SceneState['scheduledCreate']>>): SceneState['scheduledCreate'] => ({ plan: { ok: true, card: sharedCard }, connectors, ...patch });
  const empty = data({ own: [] });
  // Every state a connector can be in for the one in charge; two of the ready ones are ticked.
  const id = (n: number): string => `${n}${n}${n}${n}${n}${n}${n}${n}-2222-3333-4444-555555555555`;
  const states: ScheduledConnectors = {
    choices: [
      { id: id(1), name: 'Drive', state: 'ready' },
      { id: id(2), name: 'Calendar', state: 'ready' },
      { id: id(3), name: 'Notes', state: 'unknown' },
      { id: id(4), name: 'Mail', state: 'missing' },
      { id: id(5), name: 'Tracker', state: 'notGiven' },
      { id: id(6), name: 'Payments', state: 'forbidden' },
    ],
    complete: true,
  };
  const tick = (text: string): Step => ({ click: { selector: '.scheduled-connectors label', text } });
  const formEnd: Step = { scroll: { selector: '.ds-dialog__body', to: 'bottom' } };
  const picker: Step[] = [...form, ...filled, { select: { selector: '.ds-dialog select', index: 1, value: 'engineering' } }, { waitFor: '.scheduled-connectors input' }, tick('Drive'), tick('Notes'), formEnd];
  // "Schedule again" on a one-time task that is over, then another connector than the record's.
  const over: ScheduledViewData['own'][number] = { id: 'o', name: 'Send the agenda', owner: 'engineering', readAt: at(10, 11, 58), once: at(9, 17), enabled: false, time: { form: null, blocked: 'ended' }, endedReason: 'run_once_fired', lastRun: { startedAt: at(9, 17), status: 'succeeded' } };
  const overView: ScheduledTaskViewResult = { ok: true, detail: { task: { ...over, connectors: ['Drive'], repositories: [] }, runs: [], approvedOn: '2027-03-01', approvedAccount: 'same', stated: { reads: 'The meeting notes of the week', updates: 'none', connectors: ['Drive'], never: 'Write to people', ifUnsure: 'Leaves it out and tells you' }, what, instructions: what, matches: true, canChange: true } };
  const again: Step[] = [
    ...section,
    { click: { selector: '.ds-scheduled-row button[aria-label="More actions"]' } },
    { click: { selector: '.ds-menu__item', text: 'Schedule again' } },
    { waitFor: '.scheduled-connectors input' },
    tick('Calendar'),
  ];
  const chatShared: Step[] = [{ wait: 500 }, { emit: { type: 'scheduled-plan', orgId: ORG, card: sharedCard } }, { waitFor: '.ds-schedule-plan' }];
  const added = (name: string, steps: Step[], create: SceneState['scheduledCreate'], scheduled = data(), patch: Partial<SceneState> = {}): Scene[] =>
    scene(name, steps, create, scheduled).map((x) => ({ ...x, state: { ...x.state, ...patch } }));
  // A scheduled task on trial among the work in progress: the summary in the chief of staff's chat and its line in the panel.
  const onTrial = (name: string, owner: string, state: ScheduledTrialRunState, dispatches: Dispatch[] = [], width = '', steps: Step[] = []): Scene => {
    const planned = card({}, 'Morning summary');
    const ended = state !== 'running';
    return {
      name: `trial-${name}${width ? `-${width}` : ''}`,
      height: 900,
      ...(width ? { storage: { 'coa.sideWidth': width } } : {}),
      state: base(cosThread({ entries: finishedTurn }), { charts: { [ORG]: { chart, live } }, scheduled: { [ORG]: data() }, scheduledCreate: { plan: { ok: true, card: planned }, trial: { fingerprint: 'f', needed: false, canCreate: true, status: state === 'stopped' ? 'failed' : state, ...(state === 'stopped' ? { failure: 'stopped' as const } : state === 'failed' ? { failure: 'timeout' as const } : state === 'passed' ? { report: { read: ['12 messages of the team channel'], would: [], unsure: [], refused: [] } } : state === 'impossible' ? { silent: ['Drive'] } : {}) } }, dispatches: { [ORG]: dispatches } }, { departments, waiting: waitingFull.slice(0, 1) }),
      steps: [
        { wait: 500 },
        { emit: { type: 'scheduled-plan', orgId: ORG, card: planned } },
        { waitFor: '.ds-schedule-plan' },
        { emit: { type: 'scheduled-trial', orgId: ORG, trial: { id: 'trial:1', planId: planned.planId, name: planned.input.name, owner, state, startedAt: ended ? '@now-80000' : '@now-40000', ...(ended ? { endedAt: '@now' } : {}) } } },
        { waitFor: '.ds-dispatch-row' },
        { wait: 700 },
        ...steps,
      ],
    };
  };
  const at40 = (id: string, patch: Partial<Dispatch>): Dispatch => ({ id, agent: 'worker', departmentId: null, name: 'worker', description: 'Write the record for the approved decision', model: 'sonnet', background: true, state: 'running', startedAt: ago(26_000), lastActivityAt: ago(3000), endedAt: null, ...patch });
  const helpersOfCos = [at40('t1', {}), at40('t2', { agent: 'reader', name: 'reader', model: 'haiku', description: 'Read the logs of the last run' })];
  const ofMax = [at40('t3', { agent: 'max', name: 'Max', departmentId: 'engineering', description: 'Fix the failing check on the release branch' })];
  const trials = [
    ...['', '256', '300'].flatMap((w) => [onTrial('department', 'engineering', 'running', ofMax, w), onTrial('cos', 'cos', 'running', helpersOfCos, w), onTrial('unknown', 'ghost', 'running', [], w)]),
    ...(['passed', 'failed', 'stopped', 'impossible'] as const).flatMap((state) => [onTrial(state, 'cos', state), onTrial(state, 'cos', state, [], '256')]),
    onTrial('tooltip', 'ghost', 'running', [], '', [{ hover: { selector: '.ds-helpers .ds-process__title' } }, { wait: 800 }]),
  ];
  return [
    ...trials,
    ...scene('form-end', [...form, ...filled, formEnd], shared({})),
    ...scene('picker', picker, shared({ connectors: states })),
    ...added('again', again, shared({ connectors: states }), data({ own: [over] }), { scheduledTasks: { [`${ORG}|o`]: overView } }),
    ...added('again-end', [...again, formEnd], shared({ connectors: states }), data({ own: [over] }), { scheduledTasks: { [`${ORG}|o`]: overView } }),
    ...scene('card-trial-missing-top', summary, shared({ trial: trial('none') })),
    ...scene('card-trial-running', summary, shared({ trial: trial('running') })),
    ...scene('card-trial-running-end', [...summary, toEnd], shared({ trial: trial('running') })),
    ...scene('card-tried-end', [...summary, toEnd], shared({ trial: passed })),
    ...scene('card-cannot-be-tried-end', [...summary, toEnd], shared({ trial: { ...trial('impossible'), silent: ['Drive'] } })),
    ...scene('chat-trial', chatShared, shared({ trial: trial('none') })),
    ...scene('card-trial-failed', summary, shared({ trial: { ...trial('failed'), failure: 'stopped' } })),
    ...scene('form', [...form, ...filled]),
    ...scene('form-errors', [...form, submit, { waitFor: '.ds-field__error, .ds-dialog [aria-invalid="true"]' }], { plan: { ok: false, error: 'missing', field: 'name' } }),
    ...scene('card', summary),
    ...scene('card-end', [...summary, toEnd]),
    ...scene('card-long', summary, { plan: { ok: true, card: card({}, longName, longText) } }),
    ...scene('card-blocked', [...summary, toEnd], { plan: { ok: true, card: card({ blocked: ['noEnvironment'], like: undefined }) } }),
    ...scene('created', [...summary, ...press, { waitFor: '.scheduled-plan .ds-chat-sysline' }], answer({ ok: true, id: 'a', name: 'Morning brief', recordSaved: true, once: false, firstRun: at(11, 8, 30) })),
    ...scene('unconfirmed', [...summary, ...press, { waitFor: '.scheduled-plan .ds-banner' }], answer({ ok: false, reason: 'unconfirmed' })),
    ...scene('not-switched-off', [...summary, ...press, { waitFor: '.scheduled-plan .ds-banner--danger' }], answer({ ok: false, reason: 'notSwitchedOff', id: 'x', alarm: 'unasked' })),
    ...scene('refused', [...summary, ...press, { waitFor: '.scheduled-plan .ds-banner--danger' }, toEnd], answer({ ok: false, reason: 'refused' })),
    ...scene('form-places', [...form, ...filled, { click: { selector: '.scheduled-connectors label', text: 'Drive' } }], shared({})),
    ...scene('card-needs-trial', [...summary, toEnd], shared({ trial: trial('none') })),
    ...scene('card-tried', summary, shared({ trial: passed })),
    ...scene('card-cannot-be-tried', summary, shared({ trial: { ...trial('impossible'), silent: ['Drive'] } })),
    ...scene('waiting', [...summary, { click: { selector: '.ds-scheduled button', text: 'All scheduled tasks' } }]),
    ...scene('chat', [{ wait: 500 }, { emit: { type: 'scheduled-plan', orgId: ORG, card: card() } }, { waitFor: '.ds-schedule-plan' }]),
    ...scene('empty', [...section, { waitFor: '.ds-scheduled__empty' }], {}, empty),
    ...scene('empty-menu', [...section, { click: { selector: '.ds-scheduled__empty button', text: 'New' } }, { waitFor: '.ds-menu__item' }], {}, empty),
    // The line a dismissed summary leaves in the chat, with messages after it.
    ...scene('line-mid', [
      { wait: 500 },
      { emit: { type: 'scheduled-plan', orgId: ORG, card: card() } },
      { waitFor: '.ds-schedule-plan' },
      { click: { selector: '.ds-schedule-plan button', text: 'Not now' } },
      { waitFor: '[data-kind="line"]' },
      { emit: { type: 'thread-entry', orgId: ORG, threadId: 'cos', entry: entry('after-line', 'user', 'Fine. What is still waiting on me today?', 0) } },
    ]).map((x) => ({ ...x, now: undefined })),
    ...scene('late', section, {}, data({ own: [], late: [{ key: 'k1', name: 'Morning brief', state: 'off' }, { key: 'k2', name: longName, state: 'on', unasked: true }] })),
  ];
}
