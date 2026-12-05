// The shapes the Skills backend returns over IPC (`CoaApi` in `types.ts` uses them). Every operation returns a typed result and never
// throws; a failure is `{ ok: false, reason }` where `reason` is a code with a sentence in `strings/en.json` (`skills.err.<reason>`).
import type { CheckRecord, CheckStatusResult, ForkState, Skill, SkillFile, SkillSource } from './skills';
import type { CopyCheck, CopyOrigin, RoleMode, SkillsFileProblem, SkillsProblem } from './skills-yaml';

export type AccountReason = 'not-signed-in' | 'api-key' | 'oauth-token' | 'third-party' | 'sync-off' | 'command-failed';

/** The account line of the Skills view: only for a claude.ai sign-in; any other state is a reason (`skills.account.<reason>` strings). Never holds an id. */
export type SkillsAccount = { ok: true; email: string; orgName?: string } | { ok: false; reason: AccountReason };

/** A skill as the lists and the detail show it: the scan plus its check status and name clashes. */
export interface SkillView extends Skill {
  check: CheckStatusResult;
  /** `computer` or `personal`: the other source that holds a skill of the same name (information). */
  sameNameIn?: 'personal' | 'computer';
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

export type SetModeResult =
  | { ok: true; mode: RoleMode; agentFile: AgentFileResult }
  /** The agent file's `tools` list exists and lacks `Skill`: switching to "assigned plus on demand" would add a tool, which is a grant (a decision card), so nothing is written. */
  | { ok: false; reason: 'needs-tool-grant' }
  | OpFailure;

export interface ConnectRequest {
  orgId: string;
  roleId: string;
  /** Where the skill is now: a source id (`personal`, `computer`, `plugin:<id>`, `personal-pending`, `org:<org id>`) and the skill's folder name. */
  sourceId: string;
  name: string;
  /** Copy under another name (after a `clash`). */
  targetName?: string;
  /** Confirms a copy over 5 MB. */
  confirmLarge?: boolean;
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
  connect: Array<Omit<ConnectRequest, 'orgId'>>;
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
