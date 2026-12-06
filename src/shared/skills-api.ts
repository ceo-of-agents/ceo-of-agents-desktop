// The shapes the Skills backend returns over IPC (`CoaApi` in `types.ts` uses them). Every operation returns a typed result and never
// throws; a failure is `{ ok: false, reason }` where `reason` is a code with a sentence in `strings/en.json` (`skills.err.<reason>`).
import type { CheckRecord, CheckStatusResult, ForkState, Skill, SkillFile, SkillSource } from './skills';
import type { CopyCheck, CopyOrigin, RoleMode, SkillsFileProblem, SkillsProblem } from './skills-yaml';
import type { AccountProblem } from './skills-import';
import type { SkillCheckProblem } from './skills-edit';

export type AccountReason = 'not-signed-in' | 'api-key' | 'oauth-token' | 'third-party' | 'sync-off' | 'command-failed';

/** The account line of the Skills view: only for a claude.ai sign-in; any other state is a reason (`skills.account.<reason>` strings). Never holds an id. */
export type SkillsAccount = { ok: true; email: string; orgName?: string } | { ok: false; reason: AccountReason };

/** A skill as the lists and the detail show it: the scan plus its check status and name clashes. */
export interface SkillView extends Skill {
  check: CheckStatusResult;
  /** `computer` or `personal`: the other source that holds a skill of the same name (information). */
  sameNameIn?: 'personal' | 'computer';
  /** A skill waiting to be added that came from a link, a folder or a directory: the reference recorded at import (`link/<url>`, `folder/<name>`, `plugin/<plugin>/<name>`). Origin records and check records use it. */
  importRef?: string;
}

export interface SourceListing {
  sources: SkillSource[];
}

export interface SourceSkills {
  sourceId: string;
  skills: SkillView[];
  /** Set when this source could not be read (a reason code). The other sources are not affected. */
  error?: string;
}

export interface SkillDetail {
  skill: SkillView;
  /** SKILL.md without its frontmatter, read up to 256 KB. */
  body: string;
  /** The frontmatter as key and text value pairs for the small table (values cut at 500 characters). */
  frontmatter: Array<{ key: string; value: string }>;
  bodyTruncated: boolean;
}

export type SkillFileRead =
  | { ok: true; path: string; size: number; binary: boolean; /** Text of the first 200 KB; empty for a binary file. */ text: string; truncated: boolean; file: SkillFile }
  | { ok: false; reason: 'notFound' | 'unreadable' };

/** Why a file could not be opened or saved in the editor. */
export type EditError = 'notEditable' | 'notFound' | 'symlink' | 'unreadable' | 'binary' | 'tooLarge' | 'changed' | 'closedOrg' | 'unknownOrg' | 'orgUnreadable' | 'writeFailed';

/** A text file of a skill for the editor: its whole text (up to 256 KB) and the version token (sha256 of the bytes read) that `saveSkillFile` must send back. */
export type SkillEditRead = { ok: true; path: string; text: string; version: string } | { ok: false; error: EditError };

export type SkillSaveResult = { ok: true; version: string } | { ok: false; error: EditError };

/** The form of a new skill (`writeNewSkill`). */
export interface NewSkillRequest {
  name: string;
  whatItDoes: string;
  whenToUse: string;
  body: string;
}

export type NewSkillResult =
  | { ok: true; name: string }
  | { ok: false; error: 'invalid'; problems: SkillCheckProblem[] }
  /** A skill of this name is already waiting to be added; `suggestion` is a free name. */
  | { ok: false; error: 'exists'; suggestion: string }
  | { ok: false; error: 'writeFailed' };

/** Why an operation did not run or did not finish. */
export type OpReason =
  | 'unknownOrg'
  | 'unknownRole'
  | 'unknownSource'
  | 'unknownSkill'
  | 'closedOrg'
  | 'badName'
  | 'badRef'
  | 'orgUnreadable'
  | 'fileProblem'
  | 'tooLargeFile'
  | 'conflict'
  | 'writeFailed'
  | 'problems'
  | 'symlink'
  | 'tooLarge'
  | 'tooManyFiles'
  | 'exists'
  | 'missing'
  | 'cosHasNoMode'
  | 'notADraft';

export interface OpFailure {
  ok: false;
  reason: OpReason;
  /** For `problems`: the skill's problem codes. */
  problems?: string[];
  /** For `conflict`: the entry as it is on disk now. */
  current?: unknown;
}

/** The agent file part of a change: `none` for the chief of staff and for a department with no hq agent file. */
export type AgentFileResult = 'updated' | 'unchanged' | 'none' | 'failed';

export type ConnectResult =
  | {
      ok: true;
      /** The role's reference: `org/<name>` or `plugin/<plugin>/<name>`. */
      ref: string;
      /** The folder name in `.claude/skills` (an org copy). */
      name: string;
      /** A new copy was made (folder, base and origin record). Undo: disconnect, then delete the draft. */
      createdCopy: boolean;
      /** An existing copy of the same origin was used (or restored from the drafts). */
      reusedCopy: boolean;
      /** A plugin skill of a plugin already loaded in the org, assigned as it is with no copy. */
      assignedPluginSkill: boolean;
      /** The role already had it: nothing changed. */
      alreadyAssigned: boolean;
      needsPluginFiles: boolean;
      agentFile: AgentFileResult;
    }
  | { ok: false; reason: 'blocked'; check: CheckStatusResult }
  | { ok: false; reason: 'clash'; name: string; /** A free name to offer, for example `<name>-2`. */ suggestedName: string }
  | { ok: false; reason: 'full'; max: number }
  | { ok: false; reason: 'large'; bytes: number }
  | OpFailure;

export type DisconnectResult =
  | {
      ok: true;
      ref: string;
      /** The role had the reference (false: nothing to remove). */
      removed: boolean;
      /** No role uses the copy any more: it moved to `company/skill-drafts/<name>/` (its origin record is kept). Undo: `addDraftToOrg`, then `connectSkill` from the org source. */
      movedToDraft: string | null;
      /** The copy could not move because a draft of that name exists. */
      draftExists: boolean;
      agentFile: AgentFileResult;
    }
  | OpFailure;

export type SimpleResult = { ok: true } | OpFailure;

/** Turning a plugin on or off (user scope). `requiredPlugin`: an org needs it, so it is never turned off. */
export type PluginToggleResult = { ok: true; enabled: boolean } | { ok: false; reason: 'unknownPlugin' | 'requiredPlugin' | 'commandFailed' };

export type SetModeResult =
  | { ok: true; mode: RoleMode; agentFile: AgentFileResult }
  /** The agent file's `tools` list exists and lacks `Skill`: switching to "assigned plus on demand" would add a tool, which is a grant (a decision card), so nothing is written. */
  | { ok: false; reason: 'needs-tool-grant' }
  | OpFailure;

export interface ConnectRequest {
  orgId: string;
  /** Not needed with `copyOnly`. */
  roleId?: string;
  /** Where the skill is now: a source id (`personal`, `computer`, `plugin:<id>`, `personal-pending`, `org:<org id>`) and the skill's folder name. */
  sourceId: string;
  name: string;
  /** Copy under another name (after a `clash`). */
  targetName?: string;
  /** Confirms a copy over 5 MB. */
  confirmLarge?: boolean;
  /** "Copy into an org to adapt it": only for a plugin skill. Makes the org's copy (always a copy, even for a plugin the org loads) and assigns it to no role, so `roleId` is not needed. */
  copyOnly?: boolean;
  /** The role's `skills` list the caller saw; another list on disk is a `conflict`. */
  expectedSkills?: string[];
}

export interface DisconnectRequest {
  orgId: string;
  roleId: string;
  ref: string;
  expectedSkills?: string[];
}

export interface ConnectionPlan {
  orgId: string;
  disconnect: Array<{ roleId: string; ref: string }>;
  connect: Array<Omit<ConnectRequest, 'orgId' | 'roleId'> & { roleId: string }>;
}

export interface OrgApplyResult {
  orgId: string;
  /** All the org's changes were written. */
  ok: boolean;
  disconnected: Array<{ roleId: string; ref: string; result: DisconnectResult }>;
  connected: Array<{ roleId: string; sourceId: string; name: string; result: ConnectResult }>;
}

// ---- What an org's Skills panel reads ----------------------------------------------------------------------------

export interface AssignedSkill {
  ref: string;
  /** The folder name (org copy) or the skill name (plugin). */
  name: string;
  kind: 'org' | 'plugin';
  description: string;
  /** The reference points at nothing (no folder, or the plugin is not installed here). */
  missing: boolean;
  tokenEstimate: number;
  /** An org copy that came from elsewhere. */
  origin?: CopyOrigin;
  fork?: ForkState;
  /** Tool names the skill needs that the role's agent file does not give it (`Bash`, `mcp__server__`). Empty: none or unknown. */
  needsTools: string[];
  /** Set when the skill is an org copy with an origin record: the check record kept in it. */
  check?: { status: 'passed' | 'allowed'; date: string; by: CheckRecord['by'] };
  problems: string[];
}

export interface DriftItem {
  roleId: string;
  kind: 'skills' | 'mode';
  /** What `company/skills.yaml` says (session names, or the mode). */
  expected: string[];
  /** What the agent file says. */
  actual: string[];
}

export interface RoleSkills {
  roleId: string;
  displayName: string;
  /** `company/skills.yaml` mode (default `assigned-plus-on-demand`). */
  mode: RoleMode;
  /** The mode that really applies: `only-assigned` when the agent's `tools` list lacks `Skill`. */
  effectiveMode: RoleMode;
  /** The agent's `tools` list exists and lacks `Skill`. */
  toolsLackSkill: boolean;
  /** What the mode switch does for this role. */
  modeSwitch: 'yes' | 'needs-tool-grant' | 'own-agent' | 'cos-fixed';
  /** The role has an agent file in the hq. */
  hasAgentFile: boolean;
  full: boolean;
  skills: AssignedSkill[];
  /** Sum of the assigned skills' estimates. */
  tokenEstimate: number;
  drift: DriftItem[];
}

/** An org copy (an entry of `copies:` in `company/skills.yaml` whose folder exists): where it came from, when, and its state. For the detail of an org skill and for the markers. */
export interface OrgCopy {
  /** The folder name (in `.claude/skills` or in `company/skill-drafts`). */
  name: string;
  /** `org`: loaded (`.claude/skills`); `draft`: kept in `company/skill-drafts` (loads nowhere). */
  location: 'org' | 'draft';
  origin: CopyOrigin;
  /** `YYYY-MM-DD`. */
  copied: string;
  check?: CopyCheck;
  /** Only for a loaded copy. */
  fork?: ForkState;
}

export interface OrgSkills {
  orgId: string;
  /** `org.status: closed`: every write is refused. */
  closed: boolean;
  /** `company/skills.yaml` exists. */
  fileExists: boolean;
  fileProblem: SkillsFileProblem | null;
  problems: SkillsProblem[];
  roles: RoleSkills[];
  /** Names of `company/skill-drafts/*`. */
  drafts: string[];
  /** Every copy that came from elsewhere and has a folder (loaded or draft). */
  copies: OrgCopy[];
  /** Names of `.claude/skills/*` that no role uses (the org's skills available on demand). */
  unassigned: string[];
  off: string[];
  error?: string;
}

// ---- Checks, imports and Discover ---------------------------------------------------------------------------------

/** Why a check did not give a result. Nothing is stored for these. */
export type CheckFailReason = 'unknownSkill' | 'notNeeded' | 'problems' | 'busy' | 'commandFailed' | 'notSignedIn' | 'timeout' | 'badOutput' | 'tooLarge' | 'changedDuring' | 'copyFailed' | 'unsafeFolder' | 'writeFailed';

export type CheckRunResult = { ok: true; record: CheckRecord } | { ok: false; reason: CheckFailReason };

/** "Allow anyway" works only on a skill whose current content failed its check. */
export type AllowResult = { ok: true; record: CheckRecord } | { ok: false; reason: 'unknownSkill' | 'notFailed' | 'writeFailed' };

/** Why a download or an unpacking was refused (`skills.dl.<reason>` strings). */
export type DownloadReason =
  | 'notALink'
  | 'notHttps'
  | 'badHost'
  | 'unsupported'
  | 'network'
  | 'timeout'
  | 'notFound'
  | 'badStatus'
  | 'redirect'
  | 'tooLarge'
  | 'tooManyFiles'
  | 'symlink'
  | 'unsafePath'
  | 'badArchive'
  | 'pinMismatch'
  | 'writeFailed';

export type ImportReason = DownloadReason | 'canceled' | 'noSkills' | 'unknownStage' | 'notAFolder' | 'unreadable';

/** One skill found in a folder or an archive, for the checklist. */
export interface ImportCandidate {
  /** Stable inside one stage: the folder's path below the staged root (`.` for the root itself). */
  id: string;
  /** The folder name the skill will have in the waiting list. */
  name: string;
  description: string;
  /** Problem codes of the skill itself (`skills.problem.*`): such a skill cannot be added. */
  problems: string[];
  /** Account rules the skill breaks (`skills.account.problem.*`): it can be added and used in orgs, but not put on the account as it is. */
  accountProblems: AccountProblem[];
  hasScripts: boolean;
  hasAllowedTools: boolean;
  sizeBytes: number;
  files: number;
  /** A skill of this name is already waiting to be added. */
  exists: boolean;
}

export type ImportStageResult =
  | {
      ok: true;
      /** Pass it to `commitSkillImport` or `cancelSkillImport`. */
      stage: string;
      origin: { kind: 'folder' | 'link'; /** The folder's name, or the link. */ label: string };
      candidates: ImportCandidate[];
      /** A link import: the commit (or file fingerprint) the download is pinned to. */
      commit?: string;
      /** A link import whose download carries no commit id (so `commit` is only the fingerprint of the file): the version is not pinned to a commit. */
      unpinned?: boolean;
    }
  | { ok: false; reason: ImportReason };

export interface AddedSkill {
  name: string;
  accountProblems: AccountProblem[];
}

export type SkipReason = 'exists' | 'badName' | 'problems' | 'symlink' | 'tooLarge' | 'tooManyFiles' | 'writeFailed' | 'unknown';

export type ImportCommitResult =
  | { ok: true; added: AddedSkill[]; skipped: Array<{ name: string; reason: SkipReason }> }
  | { ok: false; reason: ImportReason };

export type DiscoverCheck = 'provider' | 'needed';

/** One skill (a plugin) a directory offers. */
export interface DiscoverResult {
  key: string;
  name: string;
  description: string;
  /** The directory it comes from, as shown (a marketplace name or `owner/repo`). */
  directory: string;
  directoryId: string;
  version?: string;
  license?: string;
  installCount?: number;
  /** `provider` for the provider's official marketplace, else `needed` ("Needs a check"). */
  check: DiscoverCheck;
  /** The app can download it pinned (a GitHub source). */
  addable: boolean;
}

export type DiscoverErrorCode = 'network' | 'timeout' | 'notFound' | 'badStatus' | 'tooLarge' | 'badFile' | 'commandFailed' | 'redirect';

export interface DirectoryState {
  id: string;
  label: string;
  ok: boolean;
  error?: { code: DiscoverErrorCode; status?: number };
  count: number;
  /** The results come from an older cache because the directory could not be reached. */
  stale?: boolean;
  /** ISO time of the cached file the results come from. */
  fetchedAt?: string;
}

export interface DiscoverCatalog {
  directories: DirectoryState[];
  results: DiscoverResult[];
}

export type DiscoverAddResult =
  | { ok: true; added: AddedSkill[]; skipped: Array<{ name: string; reason: SkipReason }>; commit: string }
  | { ok: false; reason: ImportReason | 'unknownResult' | 'notAddable' };
