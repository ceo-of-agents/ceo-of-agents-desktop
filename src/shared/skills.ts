// Skills: the provider-neutral model and the pure rules (names, references, "when it is used", the check rules R1 to R3 and
// the check status, the fork state of an org copy). No file access here: `main/skills/` reads and writes, this file decides.
// The `company/skills.yaml` schema is in `skills-yaml.ts`, the role suggestions in `skills-suggest.ts`.
import { own } from './own';

/** The provider's page for the account's skills (Claude today): where the user adds, changes or removes a personal skill. */
export const CLAUDE_AI_SKILLS_URL = 'https://claude.ai/customize/skills';

export type SkillProvider = 'claude' | 'codex';

export type SkillSourceKind = 'personal' | 'personal-pending' | 'computer' | 'plugin' | 'org' | 'org-draft' | 'system';

/**
 * Where skills come from. `id` is stable: `personal`, `personal-pending`, `computer`, `plugin:<plugin id>`, `org:<org id>`,
 * `org-draft:<org id>`. `root` is null when it must never be shown (the account bucket of the personal area).
 */
export interface SkillSource {
  id: string;
  provider: SkillProvider;
  kind: SkillSourceKind;
  /** Display label (from `skills.source.*` strings; a plugin or org name is filled in). */
  label: string;
  root: string | null;
  readOnly: boolean;
  canToggle: boolean;
  orgId?: string;
  pluginId?: string;
  /** For a plugin: whether it is on at user scope (the scope "Turn plugin on/off" changes); when it is not installed at user scope, the state of its first entry. */
  pluginEnabled?: boolean;
  /** Set when listing this source failed (the other sources are not affected). A reason code, see `skills.err.*`. */
  error?: string;
}

export interface SkillFile {
  /** Relative POSIX path inside the skill folder. */
  path: string;
  size: number;
  /** R1: a script extension, the executable bit, or anything under `scripts/`. */
  isScript: boolean;
  /** A NUL byte in the first bytes: shown as type and size only. */
  binary: boolean;
}

export type Invocation = 'auto-and-named' | 'named-only' | 'auto-only';

/** Where a skill came from beyond its source, for the check rules (R3) and the origin record. Never holds a path or an account id. */
export interface SkillProvenance {
  /** Account skills: the manifest `source` value and `creatorType`, as written. */
  manifestSource?: string;
  creatorType?: string;
  /** Account skills: the manifest `updatedAt`. */
  updatedAt?: string;
  /** Plugin skills. */
  plugin?: string;
  pluginVersion?: string;
  marketplace?: string;
  official?: boolean;
}

export interface Skill {
  /** Provider-neutral, see `formatRef`. A `personal-pending` skill uses `personal/<name>`. */
  ref: string;
  sourceId: string;
  name: string;
  description: string;
  whenToUse?: string;
  invocation: Invocation;
  paths?: string[];
  allowedTools: string[];
  files: SkillFile[];
  hasScripts: boolean;
  /** Fingerprint of the folder (`fingerprint.ts`), empty when it could not be computed (see `problems`). */
  hash: string;
  sizeBytes: number;
  /** Estimate: characters of the SKILL.md body / 4. */
  tokenEstimate: number;
  updatedAt?: string;
  /** Problem codes (`skills.problem.*` strings): invalidFrontmatter, missingName, missingDescription, notKebab, nameMismatch, unreadable, symlink, tooLarge, tooManyFiles. */
  problems: string[];
  provenance?: SkillProvenance;
  /** Set on org skills that are copies. */
  fork?: ForkState;
}

// ---- Names and references ----------------------------------------------------------------------------------------

export const SKILL_NAME_MAX = 64;
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A skill name is kebab-case, at most 64 characters. Every path built from a name goes through this first. */
export const isSkillName = (v: unknown): boolean => typeof v === 'string' && v.length > 0 && v.length <= SKILL_NAME_MAX && SKILL_NAME_PATTERN.test(v);

/** Role ids: `cos` or a department id of org.yaml. */
export const COS_ROLE = 'cos';
export const ROLE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
export const MAX_SKILLS_PER_ROLE = 32;

const PLUGIN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ORG_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const noControl = (s: string): boolean => ![...s].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);

export type ParsedRef =
  | { kind: 'personal'; name: string }
  | { kind: 'computer'; name: string }
  | { kind: 'plugin'; plugin: string; name: string }
  /** `org/<name>` (a role's reference), or `org/<org id>/<name>` (the origin of a copy made from another org's skill). */
  | { kind: 'org'; name: string; orgId?: string }
  | { kind: 'link'; url: string }
  | { kind: 'folder'; folder: string };

/** Parses `personal/<n>`, `computer/<n>`, `plugin/<plugin>/<n>`, `org/<n>`, `org/<org id>/<n>`, `link/<url>`, `folder/<folder name>`; null for anything else. */
export function parseRef(ref: unknown): ParsedRef | null {
  if (typeof ref !== 'string' || ref.length > 2048 || !noControl(ref)) return null;
  const slash = ref.indexOf('/');
  if (slash <= 0) return null;
  const kind = ref.slice(0, slash);
  const rest = ref.slice(slash + 1);
  if (kind === 'link') return /^https?:\/\/\S+$/.test(rest) ? { kind, url: rest } : null;
  if (kind === 'folder') return rest !== '' && rest !== '.' && rest !== '..' && !/[\\/]/.test(rest) ? { kind, folder: rest } : null;
  const segs = rest.split('/');
  if ((kind === 'personal' || kind === 'computer') && segs.length === 1 && isSkillName(segs[0])) return { kind, name: segs[0] };
  if (kind === 'plugin' && segs.length === 2 && PLUGIN_ID_PATTERN.test(segs[0]) && isSkillName(segs[1])) return { kind, plugin: segs[0], name: segs[1] };
  if (kind === 'org') {
    if (segs.length === 1 && isSkillName(segs[0])) return { kind, name: segs[0] };
    if (segs.length === 2 && ORG_ID_PATTERN.test(segs[0]) && isSkillName(segs[1])) return { kind, orgId: segs[0], name: segs[1] };
  }
  return null;
}

export function formatRef(r: ParsedRef): string {
  switch (r.kind) {
    case 'personal':
    case 'computer':
      return `${r.kind}/${r.name}`;
    case 'plugin':
      return `plugin/${r.plugin}/${r.name}`;
    case 'org':
      return r.orgId ? `org/${r.orgId}/${r.name}` : `org/${r.name}`;
    case 'link':
      return `link/${r.url}`;
    case 'folder':
      return `folder/${r.folder}`;
  }
}

/** True for the two references a role may hold: `org/<name>` and `plugin/<plugin>/<name>`. */
export function isRoleRef(ref: unknown): ref is string {
  const p = parseRef(ref);
  return !!p && ((p.kind === 'org' && !p.orgId) || p.kind === 'plugin');
}

/** The name a Claude session uses: `<name>` for an org copy, `<plugin>:<name>` for a plugin skill (null for any other reference). */
export function sessionName(ref: string): string | null {
  const p = parseRef(ref);
  if (!p) return null;
  if (p.kind === 'org' && !p.orgId) return p.name;
  if (p.kind === 'plugin') return `${p.plugin}:${p.name}`;
  return null;
}

// ---- Frontmatter: when a skill is used --------------------------------------------------------------------------

const isTrue = (v: unknown): boolean => v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true');
const isFalse = (v: unknown): boolean => v === false || (typeof v === 'string' && v.trim().toLowerCase() === 'false');

/**
 * `disable-model-invocation: true` is named-only, `user-invocable: false` is auto-only, otherwise both. When both are set the
 * skill is used by nobody; it is reported as named-only (the first rule wins).
 */
export function classifyInvocation(fm: Record<string, unknown>): Invocation {
  if (isTrue(own(fm, 'disable-model-invocation'))) return 'named-only';
  if (isFalse(own(fm, 'user-invocable'))) return 'auto-only';
  return 'auto-and-named';
}

/** Splits a tool list written as a list, a comma list or a space list; commas and spaces inside parentheses do not split. */
export function splitToolList(v: unknown): string[] {
  const parts: string[] = [];
  const push = (s: string) => {
    const x = s.trim();
    if (x !== '') parts.push(x);
  };
  if (Array.isArray(v)) {
    for (const x of v) if (typeof x === 'string') push(x);
    return parts;
  }
  if (typeof v !== 'string') return parts;
  let depth = 0;
  let cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ',' || /\s/.test(ch))) {
      push(cur);
      cur = '';
    } else cur += ch;
  }
  push(cur);
  return parts;
}

/** The `paths` of a skill (a list or a comma list); undefined when none. */
export function pathsOf(fm: Record<string, unknown>): string[] | undefined {
  const v = own(fm, 'paths');
  const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()) : typeof v === 'string' ? v.split(',').map((x) => x.trim()) : [];
  const out = list.filter(Boolean);
  return out.length > 0 ? out : undefined;
}

/** The tool names of `allowed-tools`, without their argument patterns: `Bash(git add *)` is `Bash`. */
export function toolNamesOf(tools: string[]): string[] {
  const names: string[] = [];
  for (const t of tools) {
    const n = t.replace(/\(.*$/s, '').trim();
    if (n && !names.includes(n)) names.push(n);
  }
  return names;
}

/** Estimate: characters / 4, rounded up. */
export const estimateTokens = (chars: number): number => Math.ceil(Math.max(0, chars) / 4);

// ---- Check rules (spec 7.4) --------------------------------------------------------------------------------------

/** R1: these extensions are scripts. */
export const SCRIPT_EXTENSIONS: readonly string[] = [
  '.sh', '.bash', '.zsh', '.fish', '.py', '.js', '.mjs', '.cjs', '.ts', '.rb', '.pl', '.php', '.ps1', '.psm1', '.bat', '.cmd',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.jar', '.wasm', '.applescript', '.scpt', '.command',
];

/** R1 for one file: a script extension, the executable bit, or a place under `scripts/` (at any depth). */
export function isScriptFile(relPath: string, executable: boolean): boolean {
  const p = relPath.split('\\').join('/');
  const base = p.slice(p.lastIndexOf('/') + 1).toLowerCase();
  const dot = base.lastIndexOf('.');
  const ext = dot >= 0 ? base.slice(dot) : '';
  return executable || (ext !== '' && SCRIPT_EXTENSIONS.includes(ext)) || p.split('/').slice(0, -1).includes('scripts');
}

/** GitHub owners whose repositories are the provider's (a plugin from one of their marketplaces is official). */
export const OFFICIAL_SOURCE_OWNERS: readonly string[] = ['anthropics'];
/** Plugin name -> the marketplace repositories (`owner/repo`, lowercase) it is trusted from. The second slug is the former one that existing installs still point to. */
export const TRUSTED_PLUGIN_SOURCES: Readonly<Record<string, readonly string[]>> = {
  'ceo-of-agents': ['ceo-of-agents/ceo-of-agents-core', 'iamgiolaga/ceo-of-agents'],
};

const SLUG_PART = /^[A-Za-z0-9_.-]+$/;

/**
 * The GitHub repository (lowercase `owner/repo`) a Claude Code marketplace source points to: `{source:'github', repo}` or
 * `{source:'git'|'url', url:'https://github.com/owner/repo(.git)'}`. Anything else (a directory, a file, another host, a malformed value): null.
 */
export function marketplaceRepoOf(source: unknown): string | null {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return null;
  const get = (k: string): unknown => (Object.hasOwn(source, k) ? (source as Record<string, unknown>)[k] : undefined);
  const kind = get('source');
  let slug: string | null = null;
  if (kind === 'github') {
    const repo = get('repo');
    slug = typeof repo === 'string' ? repo : null;
  } else if (kind === 'git' || kind === 'url') {
    const url = get('url');
    const m = typeof url === 'string' ? /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url) : null;
    slug = m ? `${m[1]}/${m[2]}` : null;
  }
  if (slug === null) return null;
  const parts = slug.split('/');
  if (parts.length !== 2 || !parts.every((x) => x !== '' && x !== '.' && x !== '..' && SLUG_PART.test(x))) return null;
  return slug.toLowerCase();
}

/** True when a marketplace repository is verified as the provider's, or as a source the named plugin is trusted from. No slug: false. */
export function isTrustedSource(plugin: string, repoSlug: string | null | undefined): boolean {
  if (!repoSlug) return false;
  const slug = repoSlug.toLowerCase();
  if (OFFICIAL_SOURCE_OWNERS.includes(slug.split('/')[0] ?? '')) return true;
  return Object.hasOwn(TRUSTED_PLUGIN_SOURCES, plugin) && (TRUSTED_PLUGIN_SOURCES[plugin] ?? []).some((x) => x.toLowerCase() === slug);
}
/**
 * Account manifest `source` values. UNVERIFIED (engineering test T1): `anthropic` and `anthropic-example` are the provider's, `custom` is the
 * likely value of a skill the user uploaded. Any other value is treated as unknown, which means "not created by the user": R3.
 */
export const PROVIDER_MANIFEST_SOURCES: readonly string[] = ['anthropic', 'anthropic-example'];
export const USER_MANIFEST_SOURCES: readonly string[] = ['custom', 'user'];

export type CheckOrigin =
  | { kind: 'personal'; manifestSource?: string; creatorType?: string }
  | { kind: 'computer' | 'pending' | 'folder' | 'org' | 'system' }
  | { kind: 'plugin'; plugin?: string; marketplace?: string; official?: boolean }
  | { kind: 'link' };

export type CheckReason =
  | { rule: 'R1'; files: string[] }
  | { rule: 'R2'; tools: string[] }
  | { rule: 'R3'; why: 'link' | 'marketplace' | 'account-source' };

/** True for an account skill the user made (a user manifest source and no other creator). */
const isUsersAccountSkill = (o: Extract<CheckOrigin, { kind: 'personal' }>): boolean =>
  !!o.manifestSource && USER_MANIFEST_SOURCES.includes(o.manifestSource) && (!o.creatorType || o.creatorType === 'user' || o.creatorType === 'self');

const isProviderSkill = (o: Extract<CheckOrigin, { kind: 'personal' }>): boolean => !!o.manifestSource && PROVIDER_MANIFEST_SOURCES.includes(o.manifestSource);

/** "Not needed" by origin: skills already in the org, built-in and provider skills, plugins whose marketplace repository was verified (`official`, computed in main, never from names). */
export function trustOf(origin: CheckOrigin, own_ = false): 'own' | 'trusted' | null {
  if (own_) return 'own';
  switch (origin.kind) {
    case 'org':
    case 'system':
      return 'trusted';
    case 'plugin':
      return origin.official === true ? 'trusted' : null;
    case 'personal':
      return isProviderSkill(origin) ? 'trusted' : null;
    default:
      return null;
  }
}

export interface CheckInput {
  files: Pick<SkillFile, 'path' | 'isScript'>[];
  allowedTools: string[];
  origin: CheckOrigin;
}

/** The rules that make a check necessary before the skill is copied (R1 scripts, R2 `allowed-tools`, R3 unknown source). Empty: none. */
export function checkReasons(input: CheckInput): CheckReason[] {
  const out: CheckReason[] = [];
  const scripts = input.files.filter((f) => f.isScript).map((f) => f.path);
  if (scripts.length > 0) out.push({ rule: 'R1', files: scripts });
  if (input.allowedTools.length > 0) out.push({ rule: 'R2', tools: input.allowedTools });
  const o = input.origin;
  if (o.kind === 'link') out.push({ rule: 'R3', why: 'link' });
  else if (o.kind === 'plugin' && o.official !== true) out.push({ rule: 'R3', why: 'marketplace' });
  else if (o.kind === 'personal' && !isUsersAccountSkill(o) && !isProviderSkill(o)) out.push({ rule: 'R3', why: 'account-source' });
  return out;
}

// ---- Check status (spec 7.5) -------------------------------------------------------------------------------------

export type CheckStatus = 'own' | 'trusted' | 'not-needed' | 'needed' | 'running' | 'passed' | 'failed' | 'allowed' | 'changed';

/** A stored check result, tied to the fingerprint it checked (`checks.json`, and the `check:` of an origin record). */
export interface CheckRecord {
  /** `running` only lives in memory. */
  status: 'passed' | 'failed' | 'allowed' | 'running';
  /** ISO date or date-time. */
  date: string;
  by: 'app-check' | 'user';
  fingerprint: string;
  summary?: string;
  findings?: string[];
}

export interface CheckStatusResult {
  status: CheckStatus;
  /** The reasons a check is needed (empty for own, trusted and not-needed). */
  reasons: CheckReason[];
  /** Copying is blocked: needed, running, failed (unless allowed) and changed. */
  blocks: boolean;
  /** The record the status is based on (the one for this fingerprint; for `changed`, the newest older one). */
  record: CheckRecord | null;
}

/**
 * The status of a skill for copying. `records` are the stored results for this provider and ref (any fingerprint); the one with
 * the current `fingerprint` decides, and a record for another fingerprint makes it `changed` ("Changed since check"). For an org
 * copy pass the fingerprint of the base: the org's own edits never change the status.
 */
export function computeCheckStatus(i: { reasons: CheckReason[]; trust: 'own' | 'trusted' | null; fingerprint: string; records: CheckRecord[]; running?: boolean }): CheckStatusResult {
  if (i.trust) return { status: i.trust, reasons: [], blocks: false, record: null };
  if (i.reasons.length === 0) return { status: 'not-needed', reasons: [], blocks: false, record: null };
  const same = i.records.find((r) => r.fingerprint === i.fingerprint && r.status !== 'running') ?? null;
  if (same) {
    if (same.status === 'passed') return { status: 'passed', reasons: i.reasons, blocks: false, record: same };
    if (same.status === 'allowed') return { status: 'allowed', reasons: i.reasons, blocks: false, record: same };
    return { status: 'failed', reasons: i.reasons, blocks: true, record: same };
  }
  if (i.running) return { status: 'running', reasons: i.reasons, blocks: true, record: null };
  const older = i.records.filter((r) => r.status !== 'running').sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  if (older) return { status: 'changed', reasons: i.reasons, blocks: true, record: older };
  return { status: 'needed', reasons: i.reasons, blocks: true, record: null };
}

// ---- Fork state (spec 7.3) ---------------------------------------------------------------------------------------

export const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/;
export const isFingerprint = (v: unknown): v is string => typeof v === 'string' && FINGERPRINT_PATTERN.test(v);

export interface ForkState {
  /** The copy differs from the base ("Adapted by this org"). */
  adapted: boolean;
  /** The original differs from the base and from `seen` ("The original changed"). */
  originalChanged: boolean;
  /** The original differs from the base but the user skipped that version (`seen`): no dot. */
  skipped: boolean;
  /** The original can be read on this computer; false is information only ("Original not available here"). */
  originalAvailable: boolean;
  /** An incoming change meets R1 or R2 (or a check is pending). */
  needsCheck: boolean;
  /** The copy still uses files of its plugin that are not in the skill folder. */
  needsPluginFiles: boolean;
}

/**
 * From fingerprints: `copy` (the org's folder now), `base` (company/skill-origins), `original` (the source now, rewritten the same
 * way as the base; null when it cannot be read) and `seen` (the version the user chose to skip).
 */
export function computeForkState(i: { copy: string; base: string; original: string | null; seen?: string | null; incomingNeedsCheck?: boolean; needsPluginFiles?: boolean }): ForkState {
  const available = i.original !== null;
  const differs = available && i.original !== i.base;
  const skipped = differs && !!i.seen && i.original === i.seen;
  return {
    adapted: i.copy !== i.base,
    originalChanged: differs && !skipped,
    skipped,
    originalAvailable: available,
    needsCheck: i.incomingNeedsCheck === true,
    needsPluginFiles: i.needsPluginFiles === true,
  };
}

/** Same name in the personal area and on this computer: information on both. Returns the source ids that share a name with another. */
export function sameNameAcross(personal: readonly string[], computer: readonly string[]): { personal: string[]; computer: string[] } {
  const c = new Set(computer);
  const p = new Set(personal);
  return { personal: personal.filter((n) => c.has(n)), computer: computer.filter((n) => p.has(n)) };
}
