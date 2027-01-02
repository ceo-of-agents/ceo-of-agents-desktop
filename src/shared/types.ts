// Shared contract between the main process and the renderer.
// The renderer never spawns processes: everything goes through the API below (see src/preload.ts).

import type { PermissionDetails } from './permission-card';
import type { ResultKind } from './results';
import type { ScheduledActionResult, ScheduledAddRead, ScheduledAddSource, ScheduledProblem, ScheduledProblemRef, ScheduledReapproval, ScheduledTaskViewResult, ScheduledTimeInput, ScheduledViewData, ScheduledWriteResult } from './scheduled';
import type { ScheduledConnectors, ScheduledOrgAccess, ScheduledOrgChoiceResult, ScheduledOrgVisibility, ScheduledCreateResult, ScheduledPlanCard, ScheduledPlanInput, ScheduledPlanResult } from './scheduled-plan';
import type { ScheduledEditInput, ScheduledEditPlanResult, ScheduledEditResult, ScheduledEditSaveResult } from './scheduled-edit';
import type { TrialState } from './scheduled-trial';
import type { ModelListState } from './model-list';
import type { PlanUsage } from './usage';
import type { UiLanguageInfo } from './ui-language';
import type { BackfillCap, BackfillMode, BackfillProgress, ChapterBackfillEstimateResult, ChapterBackfillResult, ChaptersInfo, ResumeResult } from './chapters';
import type { StreamCloseResult, StreamCreateResult, StreamDetailResult, PendingStreamClose, StreamFind, StreamFindEstimateResult, StreamFindResult, StreamsInfo } from './streams';
import type { LookEntry, LookSaveResult, LooksState, LookTarget, LookWriteOptions, ResolvedLook } from './looks';
export type { PlanUsage, UsageWindow } from './usage';
import type { SkillSource } from './skills';
import type { RoleMode } from './skills-yaml';
import type {
  AllowResult,
  CheckRunResult,
  ConnectRequest,
  ConnectResult,
  ConnectionPlan,
  DisconnectRequest,
  DisconnectResult,
  DiscoverAddResult,
  DiscoverCatalog,
  ImportCommitResult,
  ImportStageResult,
  OrgApplyResult,
  OrgSkills,
  PluginToggleResult,
  SetModeResult,
  SimpleResult,
  SkillDetail,
  SkillFileRead,
  SkillEditRead,
  SkillSaveResult,
  NewSkillRequest,
  NewSkillResult,
  SkillsAccount,
  SourceSkills,
} from './skills-api';
import type { ExpressAnswers, NotesFolderPick, SetupAnswers, SetupData, SetupDataError, SetupFolderPick, SetupPluginInstall, SetupRetry, SetupStart, SetupState } from './setup';

export type OrgId = string;

/** One org (an hq folder: a folder with org.yaml and CLAUDE.md) known to the app. */
export interface OrgSummary {
  id: OrgId;
  path: string;
  name: string;
  /** Display name of the chief of staff (cos.display_name in org.yaml), "Chief of Staff" if empty. */
  cosName: string;
  /** Number of parsed items in "Waiting on the CEO" (state.md). */
  waitingCount: number;
  lastOpened: string | null;
  /** False when the folder no longer exists or is no longer an hq. */
  available: boolean;
  /** `<mtimeMs>-<size>` of the org's icon file (`company/icon.png` in the hq), null when there is none or the org is unavailable. It changes when the icon does. */
  iconStamp: string | null;
}

/** The outcome of picking an org icon: saved, or why not. */
export type OrgIconResult = { ok: true } | { ok: false; error: 'tooLarge' | 'unsupported' | 'writeFailed' | 'notAFile' };
/** The outcome of picking the source image of an org icon: its bytes (base64) for the renderer to decode, or why not. */
export type OrgIconPick = { ok: true; mediaType: ImageMediaType; data: string } | { ok: false; error: 'tooLarge' | 'unsupported' | 'writeFailed' | 'notAFile' };

export interface Department {
  id: string;
  /** Agent name, passed as `claude --agent <agent>`. */
  agent: string;
  /** display_name in org.yaml (persona or role name). */
  persona: string;
  /** Role from the CLAUDE.md routing table, else derived from the department id. */
  role: string;
}

export type Urgency = 'high' | 'normal' | 'low';

export interface WaitingItem {
  code: string;
  kind: 'A' | 'D' | 'T';
  urgency: Urgency | null;
  /** The short title the line starts with (`**Title**: text`), or for a D item the title of its decision card; absent on older lines. `text` is what follows it. */
  title?: string;
  text: string;
  /** T items (company/todo.md): the free-text status after ". Status:", null when absent. */
  status?: string | null;
  since: string | null;
  /** A items: the raw owner marker of the line, `(since 2026-12-01; by engineering)` gives `engineering` (a department id or `cos`, not checked here). Absent without a marker. */
  owner?: string;
  /** The raw due marker of the line, `(due 2026-Q1)` gives `2026-Q1` (a day, a month, a quarter or a year). Absent without a valid marker. */
  due?: string;
  /** The stream the item belongs to (plugin schema `stream/1`): `(since 2026-12-01; stream on-call)` gives `on-call`, in any order with `by <owner>`. Absent without a valid slug. Not checked against `streams/`. */
  stream?: string;
  /** Text after " [escalate: holding]" and similar tags is kept in text; this flags the tag. */
  escalate: boolean;
  /** Kind tag after the urgency (plugin 0.14.0+): {ok} approval, {do} a task for the user, {decide} a decision, {wait} a group heading. Null on older lines. */
  action: WaitingAction | null;
  /** A child item (plugin schemas state/1 and todo/1, "Parent and child items"): the code of its parent, the nearest top-level item above it. Absent on a top-level item, and on an orphan or wrongly indented child (it shows as a top-level item). */
  parent?: string;
  /** The place of a top-level item named in company/pending-order.md, lower comes first. Absent otherwise. */
  rank?: number;
  /** Options of the matching decision card (D items, when the card lists at least two lettered options). */
  options?: DecisionOption[];
  /** D items: the matching card of the decision queue (context, options, recommendation, who proposed it); absent when the queue has no card for the code. */
  card?: DecisionCard;
}

/** A decision card of `company/decision-queue.md`. Context and recommendation are Markdown source, empty when the card lacks the section. */
export interface DecisionCard {
  /** The `- title:` field of the card, absent when the card has none. */
  title?: string;
  context: string;
  /** Every lettered option of the card (a card with one is still listed here). */
  options: DecisionOption[];
  recommendation: string;
  proposedBy: string | null;
  /** The `- needs analysis by:` field (a department id); absent when the card has none. */
  analysisBy?: string | null;
  /** `escalate: holding` on the card. */
  escalate: boolean;
}

/** One decision record (`decisions/NNNN-<slug>.md`) for the read-only view: the title of its heading, its `- Summary:` line (null in older records) and the rest as Markdown source. */
export interface DecisionRecord {
  number: string;
  title: string;
  summary: string | null;
  body: string;
}

export interface DecisionOption {
  key: string;
  label: string;
}

/** `wait`: a parent kept as a group heading while its children are open; it asks nothing and is not counted. */
export type WaitingAction = 'ok' | 'do' | 'decide' | 'wait';

export interface UnparsedLine {
  unparsed: string;
}

export type WaitingEntry = WaitingItem | UnparsedLine;

export interface OrgView {
  org: OrgSummary;
  departments: Department[];
  waiting: WaitingEntry[];
  /** framework_version in org.yaml, null if missing. */
  frameworkVersion: string | null;
  /** `org.id` of org.yaml: the prefix of the org's pending-item codes (`ACME` in `ACME-A12`). Empty when org.yaml has none. */
  codePrefix: string;
  /** org.yaml cannot be read and no earlier good read is known (the panel says so; the chart shows the error plate). While an earlier good read is known, `departments` is that one, as in the chart. */
  orgUnreadable?: boolean;
  /** `company/state.md` cannot be read: `waiting` then says nothing about what waits. */
  waitingUnreadable?: boolean;
  /** `org.status: closed` in org.yaml. */
  closed?: boolean;
  /** The hq has streams (`streams/README.md`): before the first read of them, only such an org shows the section. */
  hasStreams?: boolean;
  /** The problem cards of the org's scheduled tasks (`ScheduledProblem`); empty with the section off. */
  scheduledProblems: ScheduledProblem[];
  /** The trial of a scheduled task running now, on this computer. */
  scheduledTrial?: ScheduledTrialRun;
}

export type ScheduledTrialRunState = 'running' | 'passed' | 'failed' | 'stopped' | 'impossible';

/** A trial of a scheduled task before it is created, as a line of running work. In memory only. */
export interface ScheduledTrialRun {
  /** One for each trial that began. */
  id: string;
  /** The summary it was asked from. */
  planId: string;
  name: string;
  /** `cos` or a department id, as the summary was asked for. */
  owner: string;
  state: ScheduledTrialRunState;
  startedAt: string;
  endedAt?: string;
}

// ---------- org chart ----------

/** A worker type an agent may spawn: the name, the model it runs on and the first sentence of its description. */
export interface OrgChartWorker {
  name: string;
  /** Its own `model:` frontmatter, else derived from `models.workers` (one-down or same); null when neither gives one. */
  model: string | null;
  /** First sentence of the agent file's `description`; empty when missing. */
  description: string;
}

export interface OrgChartDepartment {
  id: string;
  /** Agent name: the persona in lowercase, or the id (`agent` in org.yaml). */
  agent: string;
  /** `display_name`, else the id. */
  displayName: string;
  /** `from_catalog` (a catalog id, "custom" or "own"); empty when missing. */
  catalogRole: string;
  /** The department's own `model`, else `models.departments`, else null. */
  model: string | null;
  /** The agent file `.claude/agents/<agent>.md`: whether it exists and its frontmatter `name` and `model`. */
  agentFile: { found: boolean; name: string | null; model: string | null };
  /** The agent file's path inside the hq, for example `.claude/agents/max.md`. */
  agentPath: string;
  /** The worker types named in `Agent(...)` on the `tools:` line of its agent file. Empty: no `Agent` tool, no chips. */
  workers: OrgChartWorker[];
  /** What its tile shows (`looks.departments[id].resolved`): picture, icon or initials on a colour. */
  look: ResolvedLook;
}

/** The static shape of an org, read from org.yaml and `.claude/agents/`. Live status is `OrgChartLive`. */
export interface OrgChart {
  ceo: { roleId: string; displayName: string };
  cos: { displayName: string; model: string | null };
  departments: OrgChartDepartment[];
  /** The looks (icon, colour, picture) of the CEO, the chief of staff and every department, resolved. Refreshed when a look file or picture changes. */
  looks: LooksState;
  /** `rule` is `models.workers` (for example "one-down"); `types` are the agent files that are not a department's (the chief of staff's helpers). */
  workers: { rule: string | null; types: OrgChartWorker[] };
  tiers: string[];
  /** Non-fatal issues, as plain sentences. */
  problems: string[];
  /** Fatal at first load: org.yaml is missing, unreadable or not valid. The chart is then empty. The parser detail only, for example `Line 23: bad indentation`. */
  error: string | null;
  /** org.yaml became unreadable after a good read: this chart is the last good one, and this is the detail of the failure. */
  staleError: string | null;
  /** ISO time of the last good read of org.yaml; null when there was none. */
  readAt: string | null;
}

export interface OrgChartLiveDepartment {
  /** A chat of this department has a turn in flight. */
  running: boolean;
  /** The open (or handing-over) chat of this department, if any. */
  openTabId: string | null;
  /** That chat is handing over to the chief of staff. */
  handingOver: boolean;
  /** A handoff of one of its chats is waiting for the chief of staff. */
  handoffWaiting: boolean;
}

/** What the app knows right now about the chart's nodes. Changes with chats, not with files. */
export interface OrgChartLive {
  cos: { busy: boolean; handoffsWaiting: number };
  /** By department id. */
  departments: Record<string, OrgChartLiveDepartment>;
}

// ---------- threads ----------

/** `cos`, a department tab (`tab:<id>`), or a "Create a new org" run (`setup:<runId>`, org id `setup`). */
export type ThreadId = 'cos' | `tab:${string}` | `setup:${string}`;

export type ThreadEntryKind =
  | 'user'
  | 'assistant'
  | 'tool' // a short "using <tool>" line
  | 'activity' // one summary of the steps of a finished turn, before the answer
  | 'handoff' // "<Persona> handed over: <title>"
  | 'system' // quiet app line, for example "Saved and sent to GitHub"
  | 'error'
  | 'session' // divider: a new Claude Code session starts here (text is empty; the label is built from `time`; `continued` for a session started because the context grew)
  | 'permission' // a resolved permission card, kept for the record
  | 'command'; // a command the user ran with "!" (text: the command; `command`: how it ended and its output)

/** How a command the user ran with "!" ended, and its output (cleaned, capped). */
export interface CommandRun {
  outcome: 'done' | 'failed' | 'timeout' | 'cancelled' | 'error';
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  /** Why it could not start (outcome `error`). */
  error?: string;
}

/** A command the user runs with "!" that has not ended yet. */
export interface RunningCommand {
  id: string;
  command: string;
  startedAt: string;
}

/** An image attached to a message: base64 of the file's bytes, with no `data:` prefix. */
export interface ImageAttachment {
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
  data: string;
}
export type ImageMediaType = ImageAttachment['mediaType'];

/** A PDF sent inline with a message as a `document` content block: its title (the cleaned file name) and the base64 of its bytes, with no `data:` prefix. */
export interface DocumentAttachment {
  title: string;
  data: string;
}

/** An image of a user message in the thread log: the content hash (the file name in the app's image store) and its type. */
export interface ThreadImageRef {
  id: string;
  mediaType: string;
}

/** A file attached to a message (any type but the images the composer sends as image blocks): its name, declared type and bytes. */
export interface FileAttachment {
  name: string;
  mediaType: string;
  data: Uint8Array;
}

/** How a non-image attachment is told apart: pdf, video, audio or other (documents, spreadsheets, archives, anything else). */
export type AttachmentKind = 'pdf' | 'video' | 'audio' | 'other';

/** A file of a user message in the thread log: the id (the folder name in the app's file store), the cleaned name, the size and the kind. Never the bytes or the path. */
export interface ThreadFileRef {
  id: string;
  name: string;
  size: number;
  kind: AttachmentKind;
}

/** A quoted message or passage, as the log keeps it on the user entry that quoted it. */
export interface MessageQuote {
  /** The entry it was taken from. */
  entryId: string;
  author: string;
  /** ISO time of the quoted entry. */
  time: string;
  text: string;
  /** The text was cut at the length limit. */
  cut?: boolean;
}

/** The old message a resume replies to. */
export interface ResumeQuoteInput extends MessageQuote {
  /** `text` is a passage the user selected: it is quoted instead of the whole message as the log has it. */
  selection?: boolean;
}

/** A picture of an agent's answer (#272): being made, its copy ready, or why it cannot be shown. */
export type PictureStatus = 'making' | 'ready' | 'problem';
export type PictureProblem = 'missing' | 'unreadable' | 'tooBig' | 'type' | 'outside' | 'copyGone';

/** What the window knows of one picture. No path: `src` is the text the answer already holds. */
export interface PictureView {
  /** 1-based, in document order: how the other picture methods name it. */
  n: number;
  /** Its number among the pictures that stand alone; null when there is only one, and for the others. */
  number: number | null;
  src: string;
  alt: string;
  title: string;
  name: string;
  /** It stands alone somewhere in the answer. */
  block: boolean;
  status: PictureStatus;
  problem?: PictureProblem;
  /** Size, kind and backing, only when ready. */
  width?: number;
  height?: number;
  scalable?: boolean;
  backing?: 'dark' | 'light' | null;
  /** The file is still there, inside the allowed folders: it can be shown in its folder. */
  hasFile: boolean;
  /** As on `ResultView`; only with the preview of results on. `changedAt` and `size` are the file's when the copy was made. */
  fileId?: string;
  changedAt?: string;
  size?: number;
}

export type PictureSaveResult = { status: 'saved'; name: string; token: string } | { status: 'cancelled' } | { status: 'failed' };

/** A file an answer declares as finished (shared/results.ts): what it is now. */
export type ResultState = 'ok' | 'missing' | 'outside' | 'tooLarge' | 'empty' | 'unreadable';
/** What a press on it can do: show it beside the chat, open it in another app, show it in its folder, or nothing. */
export type ResultOpens = 'panel' | 'app' | 'folder' | 'none';

/** What the window knows of one result. No path. */
export interface ResultView {
  /** 1-based, in document order: how the other result methods name it. */
  n: number;
  /** The link words, else the document's first heading, else the file name. */
  title: string;
  fileName: string;
  kind: ResultKind;
  /** `outside` says nothing about whether the file exists. */
  state: ResultState;
  /** Bytes and ISO 8601; null when the file is missing or outside. */
  size: number | null;
  changedAt: string | null;
  /** The same for one file however it is named (a hash of its real path); absent when it is missing or outside. */
  fileId?: string;
  opens: ResultOpens;
  /** `openResultOutside` would take it (never a page). Absent: it would not. */
  canOpen?: true;
  /** Pictures: a small PNG as a `data:` URL, for the card. */
  thumbnail?: string;
  /** Documents: the first sentence, plain text, one line. */
  excerpt?: string;
}

/** A page loaded in its isolated view, or why it is not. `blocked`: its HTML names something on the internet. */
export type PageOpened = { state: 'ok'; id: number; version: string; blocked: boolean } | { state: Exclude<ResultState, 'ok'> | 'stopped' };

export interface PagePlace {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A result read to be shown. `version` changes with the content. `none`: nothing to show (`state` says why, `ok` for a kind not shown). */
export type ResultContent =
  | { kind: 'document'; text: string; version: string; pictures: Array<{ src: string; dataUrl: string | null }> }
  | { kind: 'picture'; dataUrl: string; width: number; height: number; version: string }
  | { kind: 'page'; fileName: string; size: number; changedAt: string | null; version: string }
  | { kind: 'none'; state: ResultState };

export interface ThreadEntry {
  id: string;
  kind: ThreadEntryKind;
  /** Who speaks, for user entries "You", for assistant entries the persona name. */
  author: string;
  text: string;
  time: string; // ISO 8601
  sessionId?: string;
  /** Divider ('session' entries only): the new session continues the chat (it started because the context grew), not a fresh start. */
  continued?: true;
  /** Activity entries: the steps of the turn. Older logs hold plain strings. */
  steps?: Array<string | ActivityStep>;
  /** Activity entries: how long the turn ran. */
  durationMs?: number;
  /**
   * Assistant entries whose text contains `coa:chapter/`: where in `text` a text block starts, 0 and then each first block after
   * a tool ran. A topic marker that opens such a block counts (`liveMarkersOf`). Absent on other entries and on older logs.
   */
  blockStarts?: number[];
  /** Assistant and activity entries: the resolved model id the turn ran on (from the init message). */
  model?: string;
  /** Assistant entries whose text names pictures: the app keeps copies of them (see `CoaApi.getPictures`). Absent on older logs. */
  pictures?: true;
  /** User entries: the images sent with the message (stored once in the app's image store, never in the log). */
  images?: ThreadImageRef[];
  /** User entries: the other files sent with the message (stored once in the app's file store, never in the log). */
  files?: ThreadFileRef[];
  /** Command entries: how the command ended and its output. */
  command?: CommandRun;
  /** Handoff entries: the note was written earlier in the chat, not in the handover turn ("Taken from an earlier note"). */
  earlierNote?: boolean;
  /** Assistant entries: the ids of the entries (user messages) this reply answers, in send order; absent on logs from before and on asides. */
  answers?: string[];
  /**
   * Error entries: a button the thread offers next to the error. `askNote`: ask the department to write its handoff note
   * (a hand-over found none). `continue`: the context was full; renew the session and send `retry` again. System lines:
   * `openScheduled`, results were recorded in the org.
   */
  action?: 'askNote' | 'continue' | 'openScheduled';
  /** Error entries: the raw technical text behind the plain words, shown only when the user opens it. Such an error never offers "Try again". */
  detail?: string;
  /** Error entries: the same request would fail the same way (API status 400, 413 or 422), so no "Try again". Absent on older logs. */
  noRetry?: true;
  /** A system line that stands for a message the app itself gave Claude Code: it takes a number among the messages a reply answers. Only in chats written by app 1.3.0; read, never written. */
  appMessage?: true;
  /** Error entries: the failed turn was one Claude Code started by itself, so there is no message to send again. */
  ownTurn?: true;
  /** Error entries: this Claude Code was too old for the model. `model` as people know it, `had` the version that failed. */
  modelUpdate?: { model: string; required?: string; had?: string };
  /** Error entries: Claude Code refused the turn for want of a sign-in, so "Sign in" is offered under it. Absent on older logs. */
  signIn?: true;
  /** Error entries: a connector could not start, so "Open Connectors" is offered. Absent on older logs. */
  openConnectors?: true;
  /** With `action: 'continue'`: the entry of the request that stopped, what Claude Code got for it and its queue tag. */
  retry?: { of: string; wire: string; tag?: string };
  /** Handoff entries: the id of the department the handoff comes from (from the chat's agent); absent when unknown and on older logs (no avatar then). */
  departmentId?: string;
  /** User entries sent with `resumeChapter`: the chapter the message continues. The entry's text is only what the user typed; the chief of staff got the resume message (`resumeWireText`). */
  resumeOf?: ResumeOf;
  /** User entries that ask about a note set aside (`askHeldNote`): its id. The entry's text is only the question, so "Try again" asks through the same path. */
  heldNote?: string;
  /** User entries that quote another message: the quote shows above the text; Claude Code got both (`quotedWireText`, `resumeWireText`). Absent on older logs. */
  quote?: MessageQuote;
}

/** What a resumed chapter message shows: "Resumed from <date>" and the quoted message, if the user replied to an old one. */
export interface ResumeOf {
  slug: string;
  title: string;
  /** ISO date or time of the chapter's last activity. */
  from: string;
  quoteEntryId?: string;
  quoteText?: string;
}

/** One step of a finished turn: a plain sentence, plus what a technical reader wants. */
export interface ActivityStep {
  text: string;
  /** The tool and its main argument, for example `Read · company/state.md`. */
  detail?: string;
  durationMs?: number;
  failed?: boolean;
  /** Agent and Task calls: the raw `subagent_type` of the call; absent on other steps. */
  agent?: string;
}

/** Where a message is: `queued` and `taken` come from Claude Code's lifecycle events, `withdrawn` after "Stop and replace" (Claude Code listed it as cancelled). */
export type MessageState = 'queued' | 'taken' | 'withdrawn';

export interface ThreadState {
  orgId: OrgId;
  threadId: ThreadId;
  busy: boolean;
  /** Handoffs from department tabs waiting for the CoS (CoS thread only). */
  handoffsWaiting: number;
  /** Tab ids of those handoffs, so the org chart can tell which department has one waiting (CoS thread only). */
  handoffTabs?: string[];
  /** What the turn in flight is doing; null when idle. */
  activity?: ThreadActivity | null;
  /** A background agent ended and the turn that reports on it has not ended yet (CoS thread; see ClaudeSession.reportPending). */
  reportPending?: boolean;
  /** A turn runs in the chat's process, one Claude Code started on its own included (not one silent past its idle limit): closing the chat would cut it. */
  turnActive?: boolean;
  /**
   * User messages Claude Code has not answered yet, by entry id: `queued` (waiting in its queue) or `taken` (the running
   * turn absorbed it, or its own turn started). Only what Claude Code reported; a message with no report is absent.
   */
  messageStates?: Record<string, MessageState>;
  /** "Stop and replace" is offered (see `Thread.canWithdraw`). */
  canWithdraw?: boolean;
  /** Model (null: Claude Code default) and effort the next turn runs on. Set by the main process when known. */
  model?: string | null;
  effort?: EffortLevel;
  /** The user's choice for this chat (null: org default). */
  runChoice?: RunChoice;
  /** The chat's live process still runs on older values: the change applies from the next message. */
  runPending?: boolean;
  /** What "org default" means for this chat now. */
  runDefaults?: { model: string | null; effort: EffortLevel };
  /** org.yaml models.tiers: offered first, before Claude Code's other model aliases, when the model list cannot be read. */
  modelTiers?: string[];
  /** The org's permission mode (the same for every chat of the org). */
  permissionMode?: PermissionMode;
  /** The resolved model id of the latest init message of this chat (null until one arrived). */
  resolvedModel?: string | null;
  /** The permission mode Claude Code last reported for this chat's live process (null until one arrived). */
  modeInEffect?: string | null;
  /** Why Claude Code turned auto mode off for the live process (`auto_mode_off_by`; sticky), null when it did not. */
  autoOffBy?: string | null;
  /** The permission mode the live process was started with (null when none runs). */
  startedMode?: PermissionMode | null;
  /** Commands the user runs with "!" in this chat that have not ended yet. */
  commands?: RunningCommand[];
  /**
   * The handoff notes to offer to have read (CoS thread only; the banner shows them, and none means no banner): notes in inbox/
   * not owned by an open or handing-over chat, while the chief of staff is idle (see `main/org/inbox-offer.ts`).
   */
  inbox?: InboxPendingNote[];
  /** The notes in inbox/ on hold (`hold: true`), oldest first (CoS thread only): not in `inbox`, they do not call for the chief of staff. */
  inboxHeld?: HeldNoteInfo[];
}

/** A note set aside, as listed. Its text is read with `readHeldNote`. */
export interface HeldNoteInfo {
  /** Opaque: never a path. */
  id: string;
  /** Changes with the note's content, not with its file time. */
  version: string;
  /** What the note states as its title; null when it has none. */
  title: string | null;
  /** "Persona (Role)" for a department of the org, else the note's `from`; null when unknown. */
  from: string | null;
  /** YYYY-MM-DD the note states (`held_since`, else `date`); null when neither. */
  since: string | null;
}

/** The text of a note set aside, without its frontmatter. `cut`: only the first part of a long note. `gone`: no longer on hold. */
export type HeldNoteText = { kind: 'ready'; text: string; cut?: boolean } | { kind: 'empty' } | { kind: 'unreadable' } | { kind: 'gone' };

/** Whether the question about a note set aside was sent. */
export type HeldNoteAskResult = { ok: true } | { ok: false; reason: 'gone' | 'closed' | 'blocked' };

/** One unprocessed handoff note in inbox/: its path relative to the hq and the department it is from (persona when known, else its `from`; null when unknown). */
export interface InboxPendingNote {
  path: string;
  name: string | null;
  /** Modified time and size of the note's file: part of the fingerprint the banner uses to know the notes changed. */
  stamp: string;
}

/** A chat's own model and effort; null means "org default". */
export interface RunChoice {
  model: string | null;
  effort: EffortLevel | null;
}

export interface ThreadActivity {
  startedAt: string; // ISO 8601
  /** The step in progress, in plain language; null while thinking. */
  current: string | null;
  steps: number;
}

export interface ThreadInfo extends ThreadState {
  /** Renderer only: the last state seen of each message sent in this run, kept after it was answered (a `taken` one stays `taken`). */
  ticks?: Record<string, MessageState>;
  /** Renderer only: the assistant entries that arrived in the turn in flight (or the last one), and whether it said an error. */
  turn?: { entryIds: string[]; failed: boolean };
  /** "<CoS name> (Chief of Staff)" or "<Persona> (<Role>)". */
  title: string;
  /** Name shown before each assistant message. */
  speaker: string;
  entries: ThreadEntry[];
  /** Text streamed so far for the turn in flight, not yet in entries. */
  streaming: string;
}

export type TabStatus = 'open' | 'handing-over' | 'closed';

export interface TabInfo {
  tabId: string;
  orgId: OrgId;
  agent: string;
  persona: string;
  role: string;
  status: TabStatus;
  openedAt: string;
  closedAt: string | null;
  /** The inbox/ note that covers this chat's work so far (written at hand-over, or during the chat by the department or one of its workers), relative to the hq; null when there is none. */
  notePath: string | null;
  /** The chat did work (a turn that used a tool) since it opened or since its last handoff note: the Hand over button is enabled and closing asks only when true. */
  pendingWork: boolean;
}

// ---------- permissions ----------

export type PermissionMode = 'default' | 'acceptEdits' | 'auto' | 'plan';

export interface PermissionRequest {
  requestId: string;
  orgId: OrgId;
  threadId: ThreadId;
  toolName: string;
  input: unknown;
  /** One line for the card, for example "Write inbox/2026-11-17-note.md". */
  summary: string;
  /** The rule "Always allow" would add to .claude/settings.local.json, for example "Bash(npm test)". */
  rule: string;
  /** What only main can compute for the card (see `shared/permission-card`). */
  details?: PermissionDetails;
}

export type PermissionDecision = 'allow' | 'always' | 'deny';

// ---------- prerequisites ----------

export interface ClaudeStatus {
  found: boolean;
  path: string | null;
  /** `path` with links resolved (set when it differs): tells how Claude Code was installed. */
  realPath?: string;
  version: string | null;
  supported: boolean;
  /** Human-readable supported range, for example ">=2.1.326 <2.2.0". */
  range: string;
  /** Windows: only an npm script shim (claude.cmd) was found, which the app cannot start. */
  shimOnly?: boolean;
}

export interface GitStatus {
  found: boolean;
  version: string | null;
  /** xcode-select -p failed: the developer tools are missing. */
  devToolsMissing: boolean;
  /** Windows: git was not found (Git for Windows is missing). */
  gitForWindowsMissing?: boolean;
  /**
   * Why git is not usable (set when it is not): `missing` not installed, `license` macOS wants the Xcode license accepted again,
   * `devTools` the developer tools are missing, `failed` git is there but did not start (see `detail`).
   */
  cause?: 'missing' | 'license' | 'devTools' | 'failed';
  /** The first line git said when it failed, trimmed and capped (null when it said nothing). */
  detail?: string | null;
}

export type PluginInstallState = 'ok' | 'missing' | 'enabled-not-installed' | 'unknown';

export interface PluginStatus {
  state: PluginInstallState;
  installed: string | null;
  /** Latest published release, null if unknown (offline). */
  latest: string | null;
  /** installed < latest. Always false when the loaded install is managed. */
  updateAvailable: boolean;
  /** The install that loads is set by an administrator (managed scope): the app cannot update it. */
  managed?: boolean;
  /** framework_version in org.yaml. */
  hqFrameworkVersion: string | null;
  /** hqFrameworkVersion < installed. */
  orgUpdateAvailable: boolean;
  /** installed < the app's minimum supported plugin version. */
  belowMinimum: boolean;
  minimum: string;
  /** The fetch of the latest release failed or timed out (so `latest` is unknown). */
  latestCheckFailed: boolean;
  /** COA_PLUGIN_DIR is in use: the plugin comes from a folder, not from the marketplace. */
  dev: boolean;
  /** Which copy a session loads: an installed one, the one bundled with the app (`--plugin-dir`), the development folder; null when none (or not known). */
  source: PluginSource | null;
  /** Version of the copy bundled with this build, null when the build has none. */
  bundledVersion: string | null;
  /** The version an Update brings the installed copy to: the newer of `latest` and `bundledVersion` (null when both are unknown). */
  updateTarget: string | null;
}

export type PluginSource = 'installed' | 'bundled' | 'dev';

export interface PrereqStatus {
  claude: ClaudeStatus;
  /** null while unknown (Claude Code missing). */
  signedIn: boolean | null;
  git: GitStatus;
  /** null when no org is open. */
  plugin: PluginStatus | null;
  /** Windows only, and only when no `python3` works for the app's scripts: the raw reason the shipped one fails. */
  python?: { detail: string };
  checkedAt: string;
}

/** `backup`: the copy kept of the unreadable file; null when there was nothing to reset. */
export interface SettingsReset {
  settings: Settings;
  backup: string | null;
}

export interface SignInState {
  running: boolean;
  /** While `running` (mode `terminal` only): the window did not open, and the app watches for the command run by hand. */
  error: string | null;
  /** The sign-in runs in a Terminal or command window of the system, and the app only watches for its end. */
  mode?: 'terminal';
  /** A further try in a row: the help for a page that shows a code is open at once. */
  again?: boolean;
  /** The fixed command a person can run by hand, built by the main process. Only shown. Absent when it cannot be written safely. */
  command?: string;
  /** The person cancelled: it must not be read as a sign-in that worked. */
  cancelled?: true;
}

/** What the app can install when it is missing. */
export type PrereqFixId = 'claude' | 'git';

/**
 * `waiting`: a window of the system (Apple's on macOS, the permission question of Windows) waits for the person, or Git is
 * being installed behind it.
 */
export type PrereqFixPhase = 'idle' | 'downloading' | 'checking' | 'installing' | 'waiting' | 'failed';

/**
 * What the person can do after a failure. `openDownloadPage` (the Git for Windows installer, Windows only), `seeCountries`
 * (Claude Code: try again, or see where Claude is available) and `openSoftwareUpdate` go through `openPrereqHelp`.
 */
export type PrereqFixNext = 'retry' | 'seeCountries' | 'openDownloadPage' | 'openSoftwareUpdate' | 'updateApp';

export interface PrereqFixState {
  phase: PrereqFixPhase;
  /** Bytes, while `downloading`. */
  received?: number;
  total?: number;
  canCancel: boolean;
  /** `failed`: a plain sentence. */
  error?: string;
  /** `failed`: the raw reason, cut short. */
  detail?: string;
  next?: PrereqFixNext;
  /** Grows when an installer ends after the app stopped waiting for it: whoever shows the requirements reads them again. */
  ended?: number;
  /** `idle` after a run that ended well. A cancel leaves `idle` without it. */
  done?: true;
}

export type PrereqFixStates = Record<PrereqFixId, PrereqFixState>;

/** The fixed pages and settings windows of `openPrereqHelp`; `softwareUpdate` and `filesAndFolders` are macOS only. */
export type PrereqHelpTarget = 'claudeCountries' | 'gitDownloadPage' | 'softwareUpdate' | 'filesAndFolders';

/** `limited` and `disabled` come from the settings of this computer; `unsupported` from the range this app supports. */
export type ClaudeUpdateState = 'unknown' | 'upToDate' | 'available' | 'updating' | 'failed' | 'unsupported' | 'limited' | 'disabled' | 'checkFailed';
/** The update of Claude Code itself (app-wide). */
export interface ClaudeUpdateStatus {
  state: ClaudeUpdateState;
  /** The installed version, null when Claude Code is missing or its version unreadable. */
  current: string | null;
  /** The newest version of this install method and channel, null when not read. */
  latest: string | null;
  /** True when the app can run the update itself. */
  native: boolean;
  /** The command that updates this install. */
  command: string;
  checking: boolean;
  /** Plain reason (state `failed`), else null. */
  error: string | null;
  /** Output of the update command (state `failed`). */
  detail?: string;
}

/** The app's own update (app-wide), from the latest GitHub release of the app's repo. */
export type AppUpdateState = 'idle' | 'dev' | 'available' | 'downloading' | 'ready' | 'error';
export interface AppUpdateStatus {
  /** Set while the app cannot install the newer version itself: the person downloads it, and `error` says what to do. */
  next?: 'download';
  state: AppUpdateState;
  /** The running app's version. */
  current: string;
  /** The newest released version that has a .dmg, null when not known. */
  latest: string | null;
  /** Short message (state `error`), else null. */
  error: string | null;
}

export type PluginUpdateStep = 'checking' | 'plugin' | 'restart' | 'cos';
export type PluginActionState = {
  running: boolean;
  action: 'install' | 'update' | null;
  error: string | null;
  /** The failed command's own output (short), shown behind "Details". */
  detail?: string | null;
  /** The step of the one Update while it runs (null or absent otherwise). */
  step?: PluginUpdateStep | null;
  /** True on the final emit of a successful update. */
  done?: boolean;
  /** An install the app started on its own (the bundled copy is in use): quiet while it runs, a plain message with a Retry when it fails. */
  background?: boolean;
  /** The first plugin check failed (or could not be read), so a chat started without the plugin: `error` is the notice, the badge offers a Retry that checks again. */
  recheck?: boolean;
};

// ---------- hq health ----------

export type HealthColor = 'green' | 'yellow' | 'orange' | 'red';

export interface HealthStatus {
  /** Why the indicator is red when the add-on is the problem: the popover offers the button for it. */
  cause?: 'pluginMissing' | 'pluginOld';
  color: HealthColor;
  /** One sentence for the user. */
  sentence: string;
  hasRemote: boolean;
  ahead: number;
  behind: number;
  lastSyncAt: string | null;
  autoPushFailing: boolean;
  syncing: boolean;
  /**
   * Allow rules too broad for the app to pass on (`--allowedTools`); Claude Code reads the files itself and can still apply them
   * (informational: never changes `color`). By file: `local` is the git-ignored `.claude/settings.local.json` (can be cleaned up with `cleanUpIgnoredRules`), `project` the committed
   * `.claude/settings.json` (the hq's own: the app never changes it). Absent when both are empty.
   */
  droppedRules?: { local: string[]; project: string[] };
  /**
   * Allow rules that Claude Code itself reads from the hq's settings files (the app cannot filter them) and that would let
   * an Artifact publish/delete, an AskUserQuestion or a scheduled-task call run with no card: a broad `Artifact` rule, or
   * any `AskUserQuestion` or `RemoteTrigger` rule. Same split as `droppedRules`; `cleanUpIgnoredRules` removes the `local` ones, the committed ones are only shown.
   * Not counted in `droppedRules`. Informational: never changes `color`. Absent when both are empty.
   */
  broadRules?: { local: string[]; project: string[] };
  /**
   * `claude -p` processes an earlier run of the app started in this org and left running (a crash, a force quit): found at
   * start from the app's process ledger. Presence makes a green indicator yellow; absent when there are none.
   */
  leftoverProcesses?: Array<{ pid: number; startedAt: number }>;
  /** Short last auto push error while auto push is failing (no secrets), else null. */
  pushError: string | null;
  /**
   * A problem between this hq and GitHub that needs hands (a retry cannot fix it): `diverged` when both sides have new
   * commits, `files` when the same files changed on both sides (a real conflict).
   */
  conflict?: 'diverged' | 'files';
  /** Why the last exchange with GitHub failed, while that still shows (unreachable, or something left to send or get). */
  syncProblem?: SyncProblem;
  /** "Sign in to GitHub" can fix `syncProblem`: https on github.com and `gh` found on this computer. */
  signInOffered?: boolean;
  /** A sign-in that runs (`code` is the one-time code once `gh` printed it), or how the last one failed. */
  githubSignIn?: { running: boolean; code: string | null; error: 'timeout' | 'failed' | 'busy' | 'notSent' | null; sending?: boolean };
  /** The org folder has no history yet: "Start keeping history" makes one. */
  noHistory?: boolean;
}

export type SyncProblem = 'signIn' | 'permission' | 'offline' | 'other';

export type StartHistoryResult = { ok: true } | { ok: false; reason: 'nested' | 'home' | 'root' | 'failed' };

// ---------- settings ----------

/** Reasoning effort levels of `claude --effort` (Claude Code 2.1.x). */
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Where an effective value came from: the hq's local or shared Claude Code settings, the user's own, or the app default. */
export type SettingSource = 'hq-local' | 'hq' | 'user' | 'default';

/** Where the CoS model came from: the user's choice in the app, org.yaml, or the Claude Code default. */
export type ModelSource = 'override' | 'org-yaml' | 'default';

/** The settings of one org, as the app shows them (effective values and their sources). */
export interface Settings {
  permissionMode: PermissionMode;
  permissionModeSource: SettingSource;
  effort: EffortLevel;
  effortSource: SettingSource;
  /** The user's own choice of CoS model (settings.local.json), null when none. */
  model: string | null;
  /** The model the CoS runs on: the choice, else models.cos in org.yaml, else null (Claude Code default). */
  cosModel: string | null;
  cosModelSource: ModelSource;
  /** models.cos in org.yaml, null if not set. */
  orgYamlModel: string | null;
  /** Model tiers from org.yaml (models.tiers); empty when the hq does not list any. */
  modelTiers: string[];
  autoPush: boolean;
  /** Minutes of inactivity after which the chief of staff starts a new session: 15, 30, 60, 120, 240, or 0 for never. */
  newSessionAfterMinutes: number;
  /** Context size (tokens) at which the chief of staff continues in a new session: 50000, 100000, 150000 (default), 200000, 400000, or 0 for never. */
  renewSessionAtTokens: number;
  /** Contextual tips on for this org (a switch in Settings > General; saved by the app, not in the hq). */
  tips: boolean;
  /** The org chart shows the skills under the departments (the "Show skills" switch of the chart; saved by the app, not in the hq; off by default). */
  chartShowSkills: boolean;
  /** The chat's timeline panel is open (saved by the app, not in the hq; off by default; used by the chief of staff chat only). */
  timelineOpen: boolean;
  /**
   * The path of the app's settings file of this org when it exists and cannot be read or does not hold a JSON object,
   * else null. While set, auto push is off and nothing is saved in that file.
   */
  unreadableSettingsFile: string | null;
}

/** What the user can change. `model: null` removes the choice (back to org.yaml). */
export interface SettingsPatch {
  permissionMode?: PermissionMode;
  effort?: EffortLevel;
  model?: string | null;
  autoPush?: boolean;
  newSessionAfterMinutes?: number;
  renewSessionAtTokens?: number;
  tips?: boolean;
  chartShowSkills?: boolean;
  timelineOpen?: boolean;
}

/** The contextual tip to show above the composer: in the chat language, placeholders filled. */
export interface Tip {
  id: string;
  text: string;
  /** What a click puts in the composer. */
  phrase: string;
}

/** One read of an org's tips. */
export interface TipsRead {
  /** Tips are off (Settings, or `tips.show` of org.yaml); the lists are then empty. */
  off: boolean;
  /** The tips that apply now (not dismissed), in display order. */
  tips: Tip[];
  /** Those plus the ones whose items fell below the number they need, with some left: the current wording for a box already on screen. */
  standing: Tip[];
  /** Ids of the tips whose suggestion is done entirely. */
  done: string[];
  /** Ids dismissed in the app or in org.yaml. */
  dismissed: string[];
}

// ---------- dispatches (department liveness) ----------

/**
 * `running`: the agent is working. `done`, `failed`, `stopped`: it ended (shown until the user has seen the chief of
 * staff's report, then the dispatch leaves the list). `unknown`: the app can no longer track it (the chief of staff's
 * process ended, or the app restarted while it was running).
 */
export type DispatchState = 'running' | 'done' | 'failed' | 'stopped' | 'unknown';

/** Who made a dispatch when it is not the chief of staff: a department chat (tab) thread. */
export interface DispatchBy {
  /** The thread the Agent call was made in (`tab:<tabId>`). */
  threadId: string;
  /** The dispatching department's id; null when the chat's agent is no department of the org. */
  departmentId: string | null;
  /** The dispatching department's persona. */
  name: string;
}

/** A sub-agent that a dispatched agent runs itself (one level down). Only running ones are listed. State only, never content. */
export interface DispatchHelper {
  /** Claude Code's task id of the helper. */
  id: string;
  /** The agent name (`subagent_type`). */
  agent: string;
  /** The model the call or the agent file asks for (usually an alias); absent when unknown. */
  model?: string;
  /** The full model id of its first answer. The family on screen comes from `model` first, so it never changes. */
  modelId?: string;
  description: string;
  background: boolean;
  startedAt: string;
  lastActivityAt: string;
  /** What it is doing now, one short plain line. */
  latest?: string;
}

/**
 * One Agent tool call made by the chief of staff or by a department chat (read from that thread's stream). State only,
 * never content.
 */
export interface Dispatch {
  /**
   * The Agent tool call id in the thread's session. For an agent resumed with SendMessage that the app had lost track of,
   * the SendMessage call id.
   */
  id: string;
  /** The agent name as dispatched (`subagent_type`). */
  agent: string;
  /** The department id when the agent is one of the org's departments; null for a worker or helper (shown under the chief of staff). */
  departmentId: string | null;
  /** The department's persona, or the agent name for a helper. */
  name: string;
  /** The short task description of the dispatch (plain text, may be empty). */
  description: string;
  /** Started with `run_in_background` (the chief of staff's turn does not wait for it). */
  background: boolean;
  state: DispatchState;
  /** ISO times, from the app's clock. */
  startedAt: string;
  /** The latest sign of work: a sub-agent message or a progress event. */
  lastActivityAt: string;
  /** What it is doing now, one short plain line (Claude Code's progress text, or the app's own line for the sub-agent's latest tool call). Only while running; absent otherwise and in older lists. */
  latest?: string;
  /** When it ended; null while running and for `unknown`. */
  endedAt: string | null;
  /** Claude Code's agent id (`task_id` of `task_started`): what a SendMessage resume of this agent is matched by. */
  agentId?: string;
  /** The model the call or the agent file asks for (usually an alias); absent when unknown. */
  model?: string;
  /** The full model id of its first answer. The family on screen comes from `model` first, so it never changes. */
  modelId?: string;
  /** The sub-agents it runs that are still running; absent when none. A background helper can outlive its agent, so an ended dispatch can still have some. */
  helpers?: DispatchHelper[];
  /** Set for a dispatch made in a department chat; absent for the chief of staff's own. */
  by?: DispatchBy;
}

/** One allow rule as the Settings window lists it. `dropped`: too broad for the app to pass on the command line, as `filterHqAllowRules` decides for sessions; Claude Code can still apply it from the file. */
export interface AllowRuleEntry {
  rule: string;
  dropped: boolean;
}

/** One deny rule: from the hq's settings files or from the user's own Claude Code settings. */
export interface DenyRuleEntry {
  rule: string;
  source: 'hq' | 'user';
}

/** The permission rules of one org, for the Settings window. */
export interface PermissionRules {
  /** `permissions.allow` of the hq's committed `.claude/settings.json` (read-only here). */
  hqAllow: AllowRuleEntry[];
  /** `permissions.allow` of the hq's `.claude/settings.local.json`: the rules saved with "Always allow" (removable). */
  savedAllow: AllowRuleEntry[];
  /** The hq's `permissions.deny` and the user's own (read-only here). */
  deny: DenyRuleEntry[];
}

/** Versions and place of one org, for the About section. A null is shown as unknown. */
export interface AboutInfo {
  appVersion: string;
  /** From the last prerequisite check. */
  claudeVersion: string | null;
  claudeRange: string | null;
  /** From what the app already knows for this org (no network call). */
  pluginInstalled: string | null;
  pluginLatest: string | null;
  /** Which copy is in use for this org and its version; null source = not known. */
  pluginSource: PluginSource | null;
  /** Version of the copy bundled with this build, null when there is none. */
  pluginBundled: string | null;
  /** framework_version in the org's org.yaml. */
  frameworkVersion: string | null;
  hqPath: string;
  /** Whether the app has the Scheduled section (`SCHEDULED_SECTION`). */
  scheduledSection: boolean;
  /** Whether a task can be created from the app (`SCHEDULED_CREATE`, only with the section on). */
  scheduledCreate: boolean;
  /** The preview of results. Off: the window asks for no result and a result link is plain text. */
  resultPreview?: boolean;
  /** The side area shows pages (macOS only). Off: a page's card shows the file in its folder. Both absent with the preview off. */
  resultPages?: boolean;
}

/** Why a department's chats run under the MCP lock, from its agent file's `tools:` line. */
export type McpLockReason = 'no-tools-line' | 'all-tools';

/** One department's connectors, read from org.yaml and its agent file. */
export interface ConnectorDepartment {
  id: string;
  displayName: string;
  agent: string;
  /** from_catalog is legal, finance or tax: read-only connector tools, named one by one. */
  advisory: boolean;
  /** `connectors` of the department in org.yaml (the grant, as decided). */
  granted: string[];
  /** The `mcp__` entries of the `tools:` line of its agent file (what the agent can use). */
  inAgentFile: string[];
  /**
   * Why the department's chats are locked (only the app's own server loads): `no-tools-line` (no line, an empty one, or no readable agent
   * file) or `all-tools` (an entry `*`, which gives every tool); null when its tools line limits it.
   */
  mcpLock: McpLockReason | null;
}

/** A server of the hq's own `.mcp.json` (its name only, never anything inside it) and the pattern that grants all its tools. */
export interface AvailableConnector {
  server: string;
  pattern: string;
}

/** A connector (MCP server) a chat of the org has loaded, from the `mcp_servers` of Claude Code's init message. Names are untrusted text. */
export interface LoadedConnector {
  name: string;
  /** `connected`, `failed`, `needs-auth`, `pending` or any other word Claude Code gives. */
  status: string;
  /** The config scope Claude Code reports: `project`, `local`, `user`, `claudeai`, `dynamic`, ... (null when absent). */
  source: string | null;
  /** The chats that loaded it: the chief of staff's name, or a department's display name. */
  chats: string[];
  /** How the deny rules cut its tools: all of them, some of them, or none. */
  block: { kind: 'all' | 'some'; rule: string } | null;
}

/** A connector to add at local scope (this computer only). stdio: `command`, `args`, `env`; http and sse: `url`, `headers`. Validated again in main. */
export interface ConnectorSpec {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  env?: Array<{ key: string; value: string }>;
  url?: string;
  headers?: Array<{ name: string; value: string }>;
}

/** A local-scope server as listed: the name, the transport and what it runs or where it connects (a command, or a URL without query). Never env, headers or arguments. */
export interface LocalConnector {
  name: string;
  transport: string;
  target: string;
}

/** What "Update for me" did: `error` is the plain reason, `detail` the full output for "Copy details". */
export type ClaudeUpdateResult = { ok: true } | { ok: false; error: string; detail?: string };

/** What an add, a remove or a sign-in did. `restart`: `done` (the org's chats restarted), `queued` (they restart when their work ends) or `skipped` (the user chose not to interrupt; the change applies at the next start). */
/** `retry` is set on a failed sign-in only: whether trying the same step again can work. */
export type ConnectorEditResult = { ok: true; restart: 'done' | 'queued' | 'skipped' } | { ok: false; error: string; connectOnClaudeAi?: true; retry?: boolean; claude?: ClaudeNeed };
/** Why Claude Code stops an action: not there, or too old for it. The window offers the matching button. */
export type ClaudeNeed = 'missing' | 'old';

/** What "Add to claude.ai" did: `confirmUrl` is the claude.ai page where the user confirms the new connector (opened by main), or null when the CLI gave none. */
export type ClaudeAiAddResult = { ok: true; confirmUrl: string | null } | { ok: false; error: string; claude?: ClaudeNeed; connectOnClaudeAi?: true };

/** The connectors of one org for the Settings window: grants per department, the forbidden list, what this hq offers. Read only. */
export interface ConnectorsInfo {
  departments: ConnectorDepartment[];
  /** `accounts.forbidden_connectors` of org.yaml. */
  forbidden: string[];
  /** `forbidden_connectors` of the hq's accounts.local.yaml (this computer only): the patterns, never anything else in that file. */
  forbiddenLocal: string[];
  /** What is wrong with the forbidden lists (a bad accounts.local.yaml, an item that is not a pattern, a pattern that is no rule...): until it is fixed MCP is locked in the org's chats (`session.mcpLocked`). */
  forbiddenProblems: string[];
  /** Forbidden rules that differ from a known server only by case: Claude Code matches case-sensitively, so they do not apply (at most 20). */
  forbiddenWarnings: string[];
  /** Servers of the hq's `.mcp.json`, minus the forbidden ones. Never the user's or the account's connectors. */
  available: AvailableConnector[];
  /** Servers of the `.mcp.json` that cannot be granted because their name has a `.` (Claude Code rewrites it in tool names), minus the forbidden ones. */
  notGrantable: string[];
  /** Servers at local scope for this folder (names, transport and target only), from Claude Code's config on this computer. */
  local: LocalConnector[];
  /** What the org's chats load, from the init message of their processes (memory only). */
  session: {
    /** Some chat of the org has had an init, so `loaded` is real. */
    started: boolean;
    loaded: LoadedConnector[];
    /** Servers kept from starting by a whole-server forbidden pattern (`deniedMcpServers`). */
    keptOut: string[];
    /** A forbidden pattern covers every claude.ai connector, so they are turned off for the org's chats. */
    claudeAiOff: boolean;
    /** claude.ai connectors turned off for this org: the `claude.ai <name>` entries of `deniedMcpServers` in the hq's git-ignored `.claude/settings.local.json`. */
    claudeAiTurnedOff: string[];
    /** The forbidden patterns as deny rules (what chats get in `--disallowedTools` besides the hq's and the user's). */
    forbiddenRules: string[];
    /** The forbidden lists have a problem: chats run with `--strict-mcp-config` and claude.ai connectors off (only the app's own server loads). */
    mcpLocked: boolean;
  };
  /** A readable reason when org.yaml could not be read (the lists are then empty), else null. */
  error: string | null;
}

// ---------- events main -> renderer (one channel) ----------

export type AppEvent =
  | { type: 'orgs'; orgs: OrgSummary[]; activeOrgId: OrgId | null }
  | { type: 'org-view'; orgId: OrgId; view: OrgView }
  | { type: 'thread-entry'; orgId: OrgId; threadId: ThreadId; entry: ThreadEntry }
  | { type: 'thread-delta'; orgId: OrgId; threadId: ThreadId; text: string }
  /** The pictures of an entry (or of the text being streamed, `live`) changed: ask with `getPictures`. */
  | { type: 'pictures-changed'; orgId: OrgId; threadId: ThreadId; entryId: string }
  /** The isolated page ended by itself or was ended: frozen, too big, crashed or closed by its own script. */
  | { type: 'page-stopped'; orgId: OrgId; threadId: ThreadId; entryId: string; n: number; reason: 'frozen' | 'memory' | 'crashed' | 'closed'; hadFocus: boolean }
  /** Escape or F6 pressed in the page. */
  | { type: 'page-key'; orgId: OrgId; threadId: ThreadId; entryId: string; n: number; key: 'Escape' | 'F6' }
  /** The app refused something the page tried: sent once per loaded page. */
  | { type: 'page-blocked'; orgId: OrgId; threadId: ThreadId; entryId: string; n: number }
  /** The page was hidden by the main process: place it again. */
  | { type: 'page-place-again'; orgId: OrgId; threadId: ThreadId; entryId: string; n: number }
  /** The watched result changed (see `watchResult`). */
  | { type: 'result-changed'; orgId: OrgId; threadId: ThreadId; entryId: string; n: number; state: ResultState }
  | { type: 'thread-state'; state: ThreadState }
  | { type: 'tabs'; orgId: OrgId; tabs: TabInfo[] }
  | { type: 'org-chart'; orgId: OrgId; chart: OrgChart }
  | { type: 'menu'; command: 'close-tab' | 'org-chart' | 'scheduled' | 'settings' | 'new-session' | 'focus-waiting' | 'toggle-timeline' | 'reply-to-selection' | 'held-notes' }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'permission-resolved'; requestId: string }
  | { type: 'prereq'; orgId: OrgId | null; status: PrereqStatus }
  | { type: 'sign-in'; state: SignInState }
  /** The installs of missing requirements changed (app-wide, both states). */
  | { type: 'prereq-fix'; states: PrereqFixStates }
  | { type: 'plugin-action'; orgId: OrgId; state: PluginActionState }
  /** The status of the Claude Code update changed (app-wide). */
  | { type: 'claude-update'; status: ClaudeUpdateStatus }
  /** The app's own update status changed (app-wide). */
  | { type: 'app-update'; status: AppUpdateStatus }
  | { type: 'health'; orgId: OrgId; status: HealthStatus }
  | { type: 'settings'; orgId: OrgId; settings: Settings }
  /** The interface language changed (app-wide). */
  | { type: 'ui-language'; info: UiLanguageInfo }
  /** `openChat`: the toast also offers to go to the org's chief of staff thread (a handoff arrived). */
  | { type: 'notice'; orgId: OrgId | null; text: string; openChat?: boolean; chooseFolder?: boolean; restart?: true }
  /** The org's dispatches changed (the whole list: running ones and ended ones not yet seen). */
  | { type: 'dispatches'; orgId: OrgId; dispatches: Dispatch[] }
  /** The connectors a chat of the org has loaded changed (a new init): the Settings view asks again with `getConnectors`. */
  | { type: 'connectors'; orgId: OrgId }
  /** `company/skills.yaml`, `.claude/skills`, `company/skill-drafts` or `company/skill-origins` of the org changed on disk: the Skills views ask again with `getOrgSkills`. */
  | { type: 'skills'; orgId: OrgId }
  /** `company/threads/` of the org changed on disk (a card was added, edited or removed): the renderer asks again with `getChapters`. */
  | { type: 'chapters'; orgId: OrgId }
  /** Something about the org's streams changed: ask again. */
  | { type: 'streams'; orgId: OrgId }
  /** `company/scheduled/` of the org changed on disk: the renderer asks again. */
  | { type: 'scheduled'; orgId: OrgId }
  | { type: 'scheduled-trial'; orgId: OrgId; trial: ScheduledTrialRun }
  /** The chief of staff's chat proposed a scheduled task: nothing is created until `createScheduledTask` with `card.planId`. */
  | { type: 'scheduled-plan'; orgId: OrgId; card: ScheduledPlanCard }
  /** A reading of the org's model list ended. */
  | { type: 'models'; orgId: OrgId; models: ModelListState }
  /** The chapter backfill of the org changed (started, a chunk done, paused, done, failed): the whole progress. */
  | { type: 'chapter-backfill'; orgId: OrgId; status: BackfillProgress }
  /** A department's dispatch ended (done, failed or stopped): the renderer shows a toast. Not sent for helpers or for `unknown`. */
  | { type: 'dispatch-ended'; orgId: OrgId; dispatch: Dispatch }
  /** Plan usage changed (after any chat's model call, or a `/usage` read; app-wide). */
  | { type: 'usage'; usage: PlanUsage }
  /** The "Create a new org" wizard run changed (its thread events use org id `setup` and the run id as thread id). */
  | ({ type: 'setup-state' } & SetupState);

// ---------- API renderer -> main (exposed as window.coa) ----------

export interface CoaApi {
  listOrgs(): Promise<{ orgs: OrgSummary[]; activeOrgId: OrgId | null }>;
  /** The last plan usage Claude Code reported in this app run, or null before the first reply. Changes arrive as `usage` events. */
  getUsage(): Promise<PlanUsage | null>;
  /** Reads plan usage now with `claude -p /usage` (a local command: no model call). The new value arrives as a `usage` event. */
  refreshUsage(): Promise<'ok' | 'skipped' | 'unavailable' | 'failed' | 'off'>;
  /** Folder picker; finds the hq in or below the chosen folder. Returns null and a notice if none. */
  openOrgDialog(): Promise<OrgSummary | null>;
  /** Opens (activates) a known org: starts its watchers, pull, prerequisites. */
  activateOrg(orgId: OrgId): Promise<OrgView | null>;
  getOrgView(orgId: OrgId): Promise<OrgView | null>;
  /** The org chart read from org.yaml and `.claude/agents/`, with the live status of its nodes. Changes arrive as `org-chart` events. */
  getOrgChart(orgId: OrgId): Promise<{ chart: OrgChart; live: OrgChartLive }>;
  getThread(orgId: OrgId, threadId: ThreadId): Promise<ThreadInfo | null>;
  /** Sends a message. Text may be empty when at least one image or file is attached (`files`: any other file, see `src/shared/attachments.ts`); the main process validates the attachments again and drops the whole send when one fails. */
  send(orgId: OrgId, threadId: ThreadId, text: string, images?: ImageAttachment[], files?: FileAttachment[], quote?: MessageQuote): Promise<void>;
  /**
   * Runs `command` (the text after "!") as the user in the org's hq folder, after a native confirmation that shows it.
   * Resolves true once it started, false when the user declined; throws when it is refused (empty, too long, hidden
   * characters, one already running in this chat). The output comes as a `command` entry and goes with the next message.
   */
  runCommand(orgId: OrgId, threadId: ThreadId, command: string): Promise<boolean>;
  /** Stops a running command (id from `ThreadState.commands`). */
  cancelCommand(orgId: OrgId, threadId: ThreadId, id: string): Promise<void>;
  /**
   * The button under a "context full" error (`entryId`): renews the Claude Code session behind the chat and sends the
   * request that stopped again, once. Null: sent, or nothing left to do. A string: why nothing was sent.
   */
  continueAfterFull(orgId: OrgId, threadId: ThreadId, entryId: string): Promise<string | null>;
  /** "Stop and replace": stops the current step and withdraws the messages Claude Code has not taken in. The messages it lists are marked withdrawn; their text is returned for the composer. Null: not offered, or no answer (nothing changed). */
  withdrawQueued(orgId: OrgId, threadId: ThreadId): Promise<{ withdrawn: Array<{ id: string; text: string; quote?: MessageQuote }> } | null>;
  /**
   * Asks the chief of staff to read the handoff notes that wait in inbox/. The main process reads them again before sending:
   * with none left (or other work going) nothing is sent and nothing appears in the chat.
   */
  askInbox(orgId: OrgId): Promise<void>;
  /** The text of a note set aside, by the id in `ThreadState.inboxHeld`. Read only; the main process finds the file among the notes on hold now. */
  readHeldNote(orgId: OrgId, id: string): Promise<HeldNoteText>;
  /** Asks the chief of staff where a note set aside stands: sent like a typed message, the thread shows only the question. */
  askHeldNote(orgId: OrgId, id: string): Promise<HeldNoteAskResult>;
  /** An image of a thread entry as a `data:` URL, or null when the id is not valid or the file is gone. */
  getImage(orgId: OrgId, id: string): Promise<string | null>;
  /** The pictures of an answer's entry, or of the text being streamed (`live`). */
  getPictures(orgId: OrgId, threadId: ThreadId, entryId: string): Promise<PictureView[]>;
  /** A picture's copy as a `data:` URL (PNG, JPEG or WebP, never SVG), or null when there is none. */
  getPicture(orgId: OrgId, threadId: ThreadId, entryId: string, n: number, variant: 'tile' | 'full'): Promise<string | null>;
  /** The system's save dialog for the original file as it was in that answer. `token` is for `revealSaved`. */
  saveAnswerPicture(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<PictureSaveResult>;
  /** Shows the picture's file, as it is now, in the file manager; false when it is gone or not allowed. */
  revealPicture(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<boolean>;
  /** Shows a copy saved by `saveAnswerPicture` in the file manager. */
  revealSaved(token: string): Promise<boolean>;
  /** The results an answer's entry declares. Empty while the preview of results is off, as are the methods below refused. */
  getResults(orgId: OrgId, threadId: ThreadId, entryId: string): Promise<ResultView[]>;
  readResult(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<ResultContent>;
  /** Opens the file in the system's default app: only documents, plain text, PDF and bitmaps, told by name and content. */
  openResultOutside(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<boolean>;
  /** Shows the file in the file manager. */
  revealResult(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<boolean>;
  /** Watches one result's file, ending any watch before it; changes arrive as `result-changed`. */
  watchResult(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<boolean>;
  unwatchResult(): Promise<void>;
  /** The isolated page of a page result (one at a time). It opens hidden; `placePage` shows it, in the window's CSS pixels. */
  openPage(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<PageOpened>;
  updatePage(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<PageOpened>;
  placePage(orgId: OrgId, threadId: ThreadId, entryId: string, n: number, place: PagePlace | null, visible: boolean): Promise<void>;
  focusPage(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<boolean>;
  closePage(orgId: OrgId, threadId: ThreadId, entryId: string, n: number): Promise<void>;
  /** Opens the stored copy of a file sent with a message in the system's default app. The main process builds the path from the id and name; false when the file is gone or could not be opened. */
  openFile(orgId: OrgId, file: { id: string; name: string }): Promise<boolean>;
  /** The org's icon (`company/icon.png` in its hq) as a `data:` URL, or null when there is none or it is not usable. */
  getOrgIcon(orgId: OrgId): Promise<string | null>;
  /** Opens a picker (PNG, JPEG or WebP), checks the choice is a regular file within the size cap and returns its bytes for the renderer to decode and resize. Null when the picker is cancelled. Nothing is written. */
  pickOrgIcon(orgId: OrgId): Promise<OrgIconPick | null>;
  /** Writes the 256 px square PNG the renderer made (base64, no `data:` prefix) to `company/icon.png` after validating it (PNG signature, size cap, dimensions). The new icon arrives with an `orgs` event. */
  saveOrgIcon(orgId: OrgId, png: string): Promise<OrgIconResult>;
  /** Deletes the org's icon file; ok also when there was none. */
  removeOrgIcon(orgId: OrgId): Promise<{ ok: boolean }>;
  /** The looks of the org read from disk right now (fresh, not the chart's copy): entries as stored, defaults, pictures, resolved looks and file problems. Null for an unknown org. The same state is on `OrgChart.looks` and refreshes with the chart. */
  getLooks(orgId: OrgId): Promise<LooksState | null>;
  /** Saves the whole entry of one target in `company/looks.yaml` (one entry only; comments and other entries survive; atomic). `opts.expected` is the entry the editor started from (`LookSlot.entry`): another entry on disk is a `conflict` carrying it, unless `opts.force`. The app never commits or pushes it. */
  saveLook(orgId: OrgId, target: LookTarget, entry: LookEntry, opts: LookWriteOptions): Promise<LookSaveResult>;
  /** Reset to default: removes the target's entry from `company/looks.yaml` and deletes its picture file. Same `opts` as `saveLook`. */
  resetLook(orgId: OrgId, target: LookTarget, opts: LookWriteOptions): Promise<LookSaveResult>;
  /** Opens a picker (PNG, JPEG or WebP) and returns the bytes of the choice (regular file, at most 10 MB, type by first bytes) for the renderer to decode and crop; null when cancelled. Nothing is written. */
  pickPictureSource(orgId: OrgId): Promise<OrgIconPick | null>;
  /** Writes the 256 x 256 PNG the renderer made (base64, no prefix) to the target's picture path after validating it (PNG signature, at most 1 MB, exact size). Does not change the entry: set `picture: true` with `saveLook`. */
  savePicture(orgId: OrgId, target: LookTarget, png: string): Promise<OrgIconResult>;
  /** Deletes the target's picture file; ok also when there was none. Does not change the entry. */
  removePicture(orgId: OrgId, target: LookTarget): Promise<{ ok: boolean }>;
  /** The target's picture as a `data:` URL (null when there is none or it is not usable). Cache it by `ResolvedLook.pictureStamp`. */
  getLookPicture(orgId: OrgId, target: LookTarget): Promise<string | null>;
  // ---- Skills (backend only for now; see src/main/skills/ and CLAUDE.md "Skills backend"). Every operation returns a typed result and never throws.
  /** The skill sources: personal area, waiting to be added, this computer, one per installed plugin, and per org its skills and its drafts. A source that cannot be read carries `error`. */
  listSkillSources(): Promise<SkillSource[]>;
  /** The skills of one source (ids: `personal`, `personal-pending`, `computer`, `plugin:<id>`, `org:<orgId>`, `org-draft:<orgId>`), each with its check status. */
  listSkills(sourceId: string): Promise<SourceSkills>;
  /** One skill with its SKILL.md body (256 KB cap) and frontmatter; `name` is the skill's folder name. Null when not found. */
  getSkill(sourceId: string, name: string): Promise<SkillDetail | null>;
  /** One file of a skill, text of the first 200 KB (nothing for a binary file). Only files in the skill's own list are read. */
  readSkillFile(sourceId: string, name: string, relPath: string): Promise<SkillFileRead>;
  /** A text file of an org skill, a draft or a skill waiting to be added, whole (256 KB at most), with the version token to send back on save. */
  readSkillFileForEdit(sourceId: string, name: string, relPath: string): Promise<SkillEditRead>;
  /** Saves one existing text file of an org skill (working tree only), a draft or a skill waiting to be added. `version` is the token `readSkillFileForEdit` gave; `changed` when the file is different on disk now. */
  saveSkillFile(sourceId: string, name: string, relPath: string, text: string, version: string): Promise<SkillSaveResult>;
  /** "Write a new skill": creates `SKILL.md` (header built with a YAML serializer) in a new folder of the waiting list. Never overwrites: `exists` comes with a free name. */
  writeNewSkill(req: NewSkillRequest): Promise<NewSkillResult>;
  /** The account line of the personal area: email and org name for a claude.ai sign-in, else a reason. Read from `claude auth status`; nothing is stored. */
  getSkillsAccount(): Promise<SkillsAccount>;
  /** An org's `company/skills.yaml`, its roles with the assigned skills and their markers, drift against the agent files, drafts and problems. Reads only. */
  getOrgSkills(orgId: OrgId): Promise<OrgSkills>;
  /** Connects a skill to a role: copies it into the org when needed (after the check gate), records its origin, assigns it and updates the agent file. Writes the working tree only. */
  connectSkill(req: ConnectRequest): Promise<ConnectResult>;
  /** Removes a role's assignment; an org copy that no role uses moves to `company/skill-drafts/`. */
  disconnectSkill(req: DisconnectRequest): Promise<DisconnectResult>;
  /** Moves a draft back to `.claude/skills/` (not assigned to any role). */
  addDraftToOrg(orgId: OrgId, name: string): Promise<SimpleResult>;
  /** Deletes a draft with its saved original and its origin record. */
  deleteDraftFromOrg(orgId: OrgId, name: string): Promise<SimpleResult>;
  /** "Show in Finder / Explorer": shows the SKILL.md of a skill on this computer, an org's skill or a draft in the file manager. The folder is found from the source and the name, never from a path. */
  revealSkill(sourceId: string, name: string): Promise<SimpleResult>;
  /** The ids of the installed plugins an org needs (the app's own plugin, or one a role's skills name): they cannot be turned off. */
  getRequiredPlugins(): Promise<string[]>;
  /** `claude plugin enable|disable <id> --scope user`: the id must be one the CLI lists; a required plugin is never turned off. */
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<PluginToggleResult>;
  /** Deletes a skill waiting to be added to the account: this computer's copy only. */
  deletePendingSkill(name: string): Promise<SimpleResult>;
  /** Sets a department's mode (`only-assigned` adds `Skill` to its `disallowedTools`, the other removes it); `needs-tool-grant` when the agent's `tools` lacks `Skill`. */
  setRoleSkillMode(orgId: OrgId, roleId: string, mode: RoleMode): Promise<SetModeResult>;
  /** Applies many connections and disconnections across orgs; one result per org, a failing org does not undo the others. */
  applySkillConnections(plan: ConnectionPlan[]): Promise<OrgApplyResult[]>;
  /** "Fix": rewrites a department's agent file from `company/skills.yaml`. */
  fixSkillDrift(orgId: OrgId, roleId: string): Promise<SimpleResult>;
  /** "Run check": a headless read-only session reads a copy of the skill (never runs it) and the result is stored for its fingerprint. Uses the user's account. */
  runSkillCheck(sourceId: string, name: string): Promise<CheckRunResult>;
  /** "Allow anyway": only after a failed check of the skill as it is now; recorded as allowed by the user. */
  allowSkillAnyway(sourceId: string, name: string): Promise<AllowResult>;
  /** "Import from a folder…": opens the native folder dialog and lists the skills found (nothing is copied yet). `canceled` when the dialog is closed. */
  importSkillsFromFolder(): Promise<ImportStageResult>;
  /** "Import from a link…": downloads an https GitHub repository or tree link, or a .zip or .skill file, into a temporary folder and lists the skills found. */
  importSkillsFromLink(url: string): Promise<ImportStageResult>;
  /** Copies the ticked skills of a stage into the waiting list; the stage ends. */
  commitSkillImport(stage: string, ids: string[]): Promise<ImportCommitResult>;
  /** Drops a stage and deletes its temporary folder. */
  cancelSkillImport(stage: string): Promise<void>;
  /** The Discover catalog (the only call that reaches the network for it); `refresh` names directories to fetch again ("Try again"). */
  getDiscover(refresh?: string[]): Promise<DiscoverCatalog>;
  /** Brings a Discover result in pinned, into the waiting list, without installing anything. */
  addDiscoveredSkill(key: string): Promise<DiscoverAddResult>;
  listTabs(orgId: OrgId): Promise<TabInfo[]>;
  /** Ends an open department chat for good: its process is killed and it cannot be reopened or read. Rejects for the CoS and for a chat being handed over. */
  closeTab(orgId: OrgId, tabId: string): Promise<void>;
  /** Starts a chat with a department, or returns its open one (one open chat per department). */
  startTab(orgId: OrgId, agent: string): Promise<TabInfo>;
  handOver(orgId: OrgId, tabId: string): Promise<void>;
  /** `rule` is the user's edited rule for 'always'; the app checks it and keeps its own proposal if it is not valid. */
  respondPermission(requestId: string, decision: PermissionDecision, rule?: string): Promise<void>;
  /** Whether an edited "Always allow" rule of a pending request would be saved as written. Changes nothing. */
  checkPermissionRule(requestId: string, rule: string): Promise<boolean>;
  /** Answers a pending AskUserQuestion card: one value per question, keyed by the question text. False when the answers do not fit. */
  answerQuestion(requestId: string, answers: Record<string, string>): Promise<boolean>;
  /** `force`: read the plugin list again instead of the cached one (the user pressed a check-again button). */
  checkPrereqs(orgId: OrgId | null, force?: boolean): Promise<PrereqStatus>;
  signIn(): Promise<void>;
  /** "Try again": ends the sign-in that runs and starts a new one, which opens a new page. */
  retrySignIn(): Promise<void>;
  /** Ends the app's own sign-in, then starts one in a new Terminal or command window. Takes nothing: the command is fixed. */
  startSignInInTerminal(): Promise<void>;
  cancelSignIn(): Promise<void>;
  /** Installs Claude Code or Git. Returns at once: progress and the end arrive as `prereq-fix` events. Does nothing while that fix runs. */
  startPrereqFix(id: PrereqFixId): Promise<void>;
  /** Stops a fix whose state says `canCancel`. */
  cancelPrereqFix(id: PrereqFixId): Promise<void>;
  getPrereqFixes(): Promise<PrereqFixStates>;
  openPrereqHelp(target: PrereqHelpTarget): Promise<void>;
  installPlugin(orgId: OrgId): Promise<void>;
  /** "Update for me": runs `claude update` (native installs only; main decides, not the caller). The caller checks the prerequisites again afterwards. */
  updateClaude(): Promise<ClaudeUpdateResult>;
  /** Whether a newer Claude Code is available (cached for 6 h; `force` reads everything again). Changes arrive as `claude-update` events. */
  getClaudeUpdate(force?: boolean): Promise<ClaudeUpdateStatus>;
  /** The app's own update status (checks GitHub at most once an hour; `force` skips that cache). Changes arrive as `app-update` events. */
  getAppUpdate(force?: boolean): Promise<AppUpdateStatus>;
  /** "Update app": downloads and stages the newest release, then asks the app to quit through the usual quit path (handover check, run guard). The new version is installed when the app exits. While one is staged, calling it again only asks to quit again. */
  updateApp(): Promise<void>;
  /** The one Update button: updates the plugin when it is behind, restarts the chats, then asks the chief of staff to apply the hq migrations. */
  updateOrg(orgId: OrgId): Promise<void>;
  openTerminal(): Promise<void>;
  getHealth(orgId: OrgId): Promise<HealthStatus>;
  signInGithub(orgId: OrgId): Promise<void>;
  cancelGithubSignIn(): Promise<void>;
  startHistory(orgId: OrgId): Promise<StartHistoryResult>;
  /** Runs the automatic push now (the Retry button), then refreshes health. */
  /** False when it failed again. */
  retryPush(orgId: OrgId): Promise<boolean>;
  /** False when it failed again. */
  sync(orgId: OrgId): Promise<boolean>;
  /** Chat > New Session: the chief of staff's next message sent from idle starts a new Claude Code session. Resolves false when one is already requested. */
  newSession(orgId: OrgId): Promise<boolean>;
  /**
   * Removes the allow rules that are too broad from this org's `.claude/settings.local.json` only (the main process recomputes which
   * ones; it never touches `settings.json`), refreshes health and returns how many it removed. Rejects when the file is
   * missing or not valid JSON.
   */
  cleanUpIgnoredRules(orgId: OrgId): Promise<number>;
  /**
   * Stops one `claude -p` process an earlier app run left running in this org (SIGTERM to its process group, SIGKILL after 4 s).
   * The main process checks again that the pid is one the app started in this org; anything else resolves false.
   */
  stopLeftoverProcess(orgId: OrgId, pid: number): Promise<boolean>;
  /** Sets this chat's model and/or effort (a missing key stays, null is the org default). Applies from the next message. */
  setThreadRun(orgId: OrgId, threadId: ThreadId, choice: { model?: string | null; effort?: EffortLevel | null }): Promise<ThreadInfo | null>;
  /** The app-wide interface language: the setting, the language in use and the choices (see `shared/ui-language.ts`). */
  getUiLanguage(): Promise<UiLanguageInfo>;
  /** Sets the interface language ('system' or a code); a `ui-language` event follows. Null when the value is not available. */
  setUiLanguage(setting: string): Promise<UiLanguageInfo | null>;
  /** The models Claude Code reports in this org, as they are now (no waiting); a reading that is due starts and ends with a `models` event. */
  getModels(orgId: OrgId): Promise<ModelListState>;
  /** "Try again": reads the list now. */
  retryModels(orgId: OrgId): Promise<ModelListState>;
  getSettings(orgId: OrgId): Promise<Settings>;
  /** The contextual tips of this org; null when the hq could not be read. */
  getTips(orgId: OrgId): Promise<TipsRead | null>;
  /** "Got it" for one tip (hides it for good), saved per org by the app. */
  dismissTip(orgId: OrgId, tipId: string): Promise<void>;
  setSettings(orgId: OrgId, patch: SettingsPatch): Promise<Settings>;
  /** "Reset to defaults" for an app settings file that cannot be read: a copy is kept beside it. Null: it could not be kept, nothing changed. */
  resetSettings(orgId: OrgId): Promise<SettingsReset | null>;
  /** "Restart the app": quits as usual (asking about running work) and opens again. */
  restartApp(): Promise<void>;
  /** Restarts the org's chats once the current reply and queue are done, so new settings take effect. */
  applySettings(orgId: OrgId): Promise<void>;
  /** The org's allow and deny rules, for the Settings window. Works for any registered org, active or not. */
  getPermissionRules(orgId: OrgId): Promise<PermissionRules>;
  /** Removes exactly this rule from the hq's `.claude/settings.local.json` (a rule saved with Always allow); returns the lists after. */
  removeSavedRule(orgId: OrgId, rule: string): Promise<PermissionRules>;
  /** App, Claude Code, plugin and org versions of the org, for the About section. */
  getAbout(orgId: OrgId): Promise<AboutInfo>;
  /** The Scheduled section's data. Reads the account's list when the last reading is old or `force` is set; never changes a task. */
  getScheduled(orgId: OrgId, force?: boolean): Promise<ScheduledViewData>;
  /** The same data from what the app already holds and the org's record: starts no process. */
  getScheduledStored(orgId: OrgId): Promise<ScheduledViewData>;
  /** One of the org's tasks. Reads it again only when its instructions differ from the approved ones. */
  getScheduledTask(orgId: OrgId, id: string): Promise<ScheduledTaskViewResult>;
  /** Reads what a task's newest runs reported and keeps it; a `scheduled` event follows when there is something new. */
  getScheduledReports(orgId: OrgId, id: string): Promise<void>;
  /**
   * "Try again" on results that are not recorded in the org. Resolves when the attempt has ended: true when nothing is left;
   * false at once when it cannot start now (the chief of staff's chat is busy).
   */
  recordScheduledResults(orgId: OrgId): Promise<boolean>;
  /** Opens the task's record of the org in the system's default app. */
  openScheduledNote(orgId: OrgId, id: string): Promise<boolean>;
  /** Reads a task of the account before adding it to the org. Writes nothing. */
  readScheduledForAdd(orgId: OrgId, source: ScheduledAddSource): Promise<ScheduledAddRead>;
  /** Records the task in the org, if it is still what `token` stands for. Changes nothing on Claude. */
  addScheduledTask(orgId: OrgId, input: { id: string; token: string; owner: string }): Promise<ScheduledWriteResult>;
  /** Approves the task as it is now (`ScheduledChange.token`) and updates the record. Changes nothing on Claude. */
  keepScheduledChange(orgId: OrgId, input: { id: string; token: string }): Promise<ScheduledWriteResult>;
  /** Turns the task off, on the user's press; confirmed only by reading it back. */
  pauseScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult>;
  /** "Try again" after a change that is not saved in the org: only saves. True when saved. */
  saveScheduledTask(orgId: OrgId, input: { id: string }): Promise<boolean>;
  /**
   * "Run now": at most one run per call. `seenRunning`: the start of a run in progress that the user chose to run beside.
   * `onlyCheck`: the screen still says the last one is not confirmed, so nothing is sent if a reading has found it since.
   */
  runScheduledTask(orgId: OrgId, input: { id: string; seenRunning?: string; onlyCheck?: true }): Promise<ScheduledActionResult>;
  /** Turns it on again, only while it is what was approved. */
  resumeScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult>;
  /** Pauses the task and withdraws its approval. */
  withdrawScheduledApproval(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult>;
  /** The summary of a new approval of a withdrawn task; sends nothing. */
  getScheduledReapproval(orgId: OrgId, input: { id: string }): Promise<ScheduledReapproval>;
  /** The press on that summary: `token` stands for what it showed. */
  reapproveScheduledTask(orgId: OrgId, input: { id: string; token: string }): Promise<ScheduledActionResult>;
  /** A new time with no more runs than now; `seen` is the time the user was looking at. */
  setScheduledTime(orgId: OrgId, input: ScheduledTimeInput): Promise<ScheduledActionResult>;
  /** Turns it off and, only once read back off, takes it off the list. */
  deleteScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult>;
  /** Turns off a task of the account that is no org's, read back; nothing of it is written. */
  deleteOtherScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult>;
  /** Takes an ended task off the list; asks nothing of Claude. */
  dismissScheduledTask(orgId: OrgId, input: { id: string }): Promise<ScheduledActionResult>;
  /** What a new task would be, to be shown before creating it. Creates nothing; `input` is checked again in main. */
  planScheduledTask(orgId: OrgId, input: ScheduledPlanInput): Promise<ScheduledPlanResult>;
  /** Creates the task of a plan shown, on the user's press: at most one request per call, and it is read back. */
  createScheduledTask(orgId: OrgId, input: { planId: string }): Promise<ScheduledCreateResult>;
  /** What changing a task would be, to be shown before approving it (`ScheduledTaskView.edit` is where it starts). Sends nothing. */
  planScheduledEdit(orgId: OrgId, input: ScheduledEditInput): Promise<ScheduledEditPlanResult>;
  /** Sends a change that widens nothing; one that does is not sent and its summary comes back (`card`). */
  saveScheduledEdit(orgId: OrgId, input: ScheduledEditInput): Promise<ScheduledEditSaveResult>;
  /** Sends the change of a summary shown, on the user's press; `discardScheduledPlan` and the trial calls take its planId too. */
  approveScheduledEdit(orgId: OrgId, input: { planId: string }): Promise<ScheduledEditResult>;
  /** The account's connectors as a new task of `owner` may be given them, from what the app has read; starts nothing. */
  getScheduledConnectors(orgId: OrgId, owner: string): Promise<ScheduledConnectors>;
  /** What giving new tasks the whole org would attach; `off` while creating is switched off. */
  getScheduledOrgAccess(orgId: OrgId): Promise<ScheduledOrgAccess>;
  /** Records the choice, only when the repository and who can read it are still what was shown. */
  chooseScheduledOrg(orgId: OrgId, input: { repository: string; visibility: ScheduledOrgVisibility }): Promise<ScheduledOrgChoiceResult>;
  /** Forgets a plan that will not be created. */
  discardScheduledPlan(orgId: OrgId, planId: string): Promise<void>;
  /** What is known of a plan's trial. Starts nothing. */
  getScheduledTrial(orgId: OrgId, input: { planId: string }): Promise<TrialState>;
  /** Tries the plan on this computer with reading tools only; answers when the trial has ended. */
  tryScheduledPlan(orgId: OrgId, input: { planId: string }): Promise<TrialState>;
  stopScheduledTrial(orgId: OrgId, input: { planId: string }): Promise<TrialState>;
  /** Forgets a late switch-off that was told (`ScheduledViewData.late`); only one with state `off`. False when nothing was removed. */
  dismissScheduledCreation(orgId: OrgId, key: string): Promise<boolean>;
  /** Hides one problem card of "Waiting on you" that is there now. Changes nothing on Claude and nothing in the hq. */
  dismissScheduledProblem(orgId: OrgId, problem: ScheduledProblemRef): Promise<boolean>;
  /** Connectors granted per department, the forbidden ones and the servers of the hq's `.mcp.json`. Reads files only, never writes: a grant is asked of the chief of staff, who prepares a decision card. */
  getConnectors(orgId: OrgId): Promise<ConnectorsInfo>;
  /** Adds an MCP server at local scope (`claude mcp add --scope local`, in the org folder), then restarts the org's chats. Never writes into the org folder. */
  addConnector(orgId: OrgId, spec: ConnectorSpec): Promise<ConnectorEditResult>;
  /** Removes a local-scope server (`claude mcp remove --scope local`), then restarts the org's chats. */
  removeConnector(orgId: OrgId, name: string): Promise<ConnectorEditResult>;
  /** Runs Claude Code's sign-in for a server (`claude mcp login`): the browser opens, the call ends when the sign-in does. */
  signInConnector(orgId: OrgId, name: string): Promise<ConnectorEditResult>;
  /** Connects a well-known service of the catalog (`connector-catalog.ts`): adds it at local scope, then signs in. */
  connectCatalog(orgId: OrgId, id: string): Promise<ConnectorEditResult>;
  /** Adds a connector to the user's claude.ai account (`claude mcp add --web`); main opens the confirmation page. */
  addConnectorToClaudeAi(orgId: OrgId, input: { name: string; url: string }): Promise<ClaudeAiAddResult>;
  /** Restarts the org's chats so the claude.ai list is fetched again. */
  refreshConnectors(orgId: OrgId): Promise<ConnectorEditResult>;
  /** Turns a claude.ai connector off or on for this org only (`deniedMcpServers` in the hq's git-ignored settings.local.json). */
  setClaudeAiConnectorOff(orgId: OrgId, name: string, off: boolean): Promise<ConnectorEditResult>;
  /** One decision record by number (1 to 6 digits, padded to 4); null on any problem (missing, unreadable, too big, a link). */
  readDecision(orgId: OrgId, number: string): Promise<DecisionRecord | null>;
  /** The thread cards of `company/threads/`, the chapters the app's backfill found, and the backfill progress. Merge with the thread's entries through `chaptersFromEntries`. Changes arrive as `chapters` and `chapter-backfill` events. */
  getChapters(orgId: OrgId): Promise<ChaptersInfo>;
  /** What a backfill of the old chat would read and cost in tokens, with no model call. `mode` (default `find`): `redo` runs it again with the current rules, `lines` writes the missing one-line statuses. `updateOrg` when the hq has no `company/threads/` folder. */
  estimateChapterBackfill(orgId: OrgId, cap: BackfillCap, mode?: BackfillMode): Promise<ChapterBackfillEstimateResult>;
  /** Starts (or continues, after a pause or failure) the backfill; only ever called after the user saw the estimate. A finished backfill does nothing. */
  startChapterBackfill(orgId: OrgId, cap: BackfillCap, mode?: BackfillMode): Promise<ChapterBackfillResult>;
  /** Pauses a running backfill: the current call is stopped and the cursor is kept. */
  pauseChapterBackfill(orgId: OrgId): Promise<BackfillProgress | null>;
  /** The user does not want the backfill offered for this org (kept in the app's settings for the org). */
  dismissChapterBackfill(orgId: OrgId): Promise<void>;
  /** Continues a chapter in the chief of staff chat: the thread shows only `text` (with "Resumed from" and the quote), the chief of staff gets the resume message. */
  resumeChapter(orgId: OrgId, slug: string, text: string, quote?: ResumeQuoteInput): Promise<ResumeResult>;
  /** The org's open streams and the state of the search for the first ones. Changes arrive as `streams` events. */
  getStreams(orgId: OrgId): Promise<StreamsInfo>;
  /** One stream with its events and topics. */
  getStream(orgId: OrgId, slug: string): Promise<StreamDetailResult>;
  /** Closes a stream: nothing is deleted. */
  closeStream(orgId: OrgId, slug: string): Promise<StreamCloseResult>;
  /** The closes still in their Undo time, the whole set each time it changes: a quit carries them out. */
  setPendingStreamCloses(pending: PendingStreamClose[]): Promise<void>;
  /** What the search for streams would read and cost in tokens, with no model call. */
  estimateStreamFind(orgId: OrgId): Promise<StreamFindEstimateResult>;
  /** Starts or continues the search; with `retry` reads again the part whose answer was cut. Only ever called after the user saw the estimate. */
  startStreamFind(orgId: OrgId, opts?: { retry?: boolean }): Promise<StreamFindResult>;
  /** Pauses a running search. */
  pauseStreamFind(orgId: OrgId): Promise<StreamFind | null>;
  /** Creates the streams of the ticked suggestions. */
  createStreams(orgId: OrgId, ids: string[]): Promise<StreamCreateResult>;
  /** "No thanks": the search is not offered again for this org. */
  dismissStreamFind(orgId: OrgId): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** The catalog and approval gates of the installed plugin, for the "Create a new org" screens; `error` (raw text) and `code` (the cause) when no copy is usable. */
  setupData(): Promise<SetupData | SetupDataError>;
  /** Installs the add-on for this user when the Get ready screen found none; never throws. */
  installSetupPlugin(): Promise<SetupPluginInstall>;
  /** Folder picker for the new org (can create a folder); null when cancelled. `ok` is false when the folder holds more than `.git` and `.claude/settings.json`. */
  pickSetupFolder(): Promise<SetupFolderPick | null>;
  /** Folder picker for the notes folder of "I already have a system"; null when cancelled. The folder is read once, so macOS asks for access here; `ok` is false when it cannot be read. */
  pickNotesFolder(): Promise<NotesFolderPick | null>;
  /** Starts the setup wizard in `folder` with these answers (installs the plugin first when it is missing). Events: `thread-entry`, `thread-delta`, `thread-state` (org id `setup`, thread id `setup:<runId>`), `setup-state`, `permission`. */
  startSetup(answers: SetupAnswers | ExpressAnswers, folder: string): Promise<SetupStart>;
  /** A message to the wizard (queued while it replies). */
  sendSetup(runId: string, text: string): Promise<void>;
  /** Ends the run: stops the process, forgets the answers file. The folder is left as it is. */
  stopSetup(runId: string): Promise<void>;
  /** Ends the run and adds the new hq (the folder) to the app's orgs; null when the folder holds no hq. */
  finishSetup(runId: string): Promise<OrgSummary | null>;
  /** "Try again" after a failed setup: what it left is moved next to the folder (never deleted), then a new run starts there. */
  retrySetup(runId: string, answers: SetupAnswers | ExpressAnswers): Promise<SetupRetry>;
  /** Installs the add-on into the run's new org folder (project scope). */
  installSetupOrgPlugin(runId: string): Promise<SetupPluginInstall>;
  /** The transcript of a run (for a reloaded window); null for an unknown run. Pending permission cards are sent again as events. */
  getSetupThread(runId: string): Promise<ThreadInfo | null>;
  /** The current state of a run; null for an unknown run. */
  getSetupState(runId: string): Promise<SetupState | null>;
  /** Tells the main process whether the focus view of "Waiting on you" can open (an org is open and something waits): enables or disables View > Waiting on you: focus view. */
  setWaitingFocusAvailable(available: boolean): Promise<void>;
  /** Enables Chat > Set Aside for Later: the org shown has notes on hold. */
  setHeldNotesAvailable(available: boolean): Promise<void>;
  /** Enables Edit > Reply to selection while the chat has a selection that can be quoted. */
  setReplySelectionAvailable(available: boolean): Promise<void>;
  /** The number of orgs, other than the one in focus, that need the user: the dock or taskbar badge (0 clears it). */
  setNeedsInputCount(count: number): Promise<void>;
  /** The chief of staff's dispatches of this org: running ones, and ended ones the user has not seen yet. */
  getDispatches(orgId: OrgId): Promise<Dispatch[]>;
  /** The user has seen these ended dispatches (and the chief of staff's report): they leave the list. Running ids are ignored. */
  ackDispatches(orgId: OrgId, ids: string[]): Promise<void>;
  onEvent(listener: (event: AppEvent) => void): () => void;
}
