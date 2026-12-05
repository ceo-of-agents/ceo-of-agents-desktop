// `company/skills.yaml` (schema `skills/1`): types, and a pure reader and validator that never throws. Unknown keys are ignored,
// an entry with a problem is left out of the result and listed in `problems`, a file-level problem (not YAML, not a mapping,
// another schema, over 64 KB) gives an empty result and `fileProblem`; the app writes nothing until a file problem is fixed.
import { parse as parseYaml } from 'yaml';
import { dict, own } from './own';
import { COS_ROLE, MAX_SKILLS_PER_ROLE, ROLE_ID_PATTERN, isFingerprint, isRoleRef, isSkillName, parseRef } from './skills';

export const SKILLS_SCHEMA = 'skills/1';
export const SKILLS_YAML_PATH = 'company/skills.yaml';
export const MAX_SKILLS_YAML = 64 * 1024;

export type RoleMode = 'assigned-plus-on-demand' | 'only-assigned';
export const ROLE_MODES: readonly RoleMode[] = ['assigned-plus-on-demand', 'only-assigned'];
export const DEFAULT_ROLE_MODE: RoleMode = 'assigned-plus-on-demand';

export interface RoleEntry {
  /** Absent in the file means the default (`assigned-plus-on-demand`). */
  mode?: RoleMode;
  /** The order is the preload order. At most 32. */
  skills: string[];
}

export type OriginKind = 'personal' | 'computer' | 'plugin' | 'link' | 'folder' | 'org';
export const ORIGIN_KINDS: readonly OriginKind[] = ['personal', 'computer', 'plugin', 'link', 'folder', 'org'];

export interface CopyOrigin {
  kind: OriginKind;
  provider: 'claude' | 'codex';
  ref: string;
  /** Account `updatedAt`, plugin version, link commit or ETag. */
  version?: string;
  /** Of the base in `company/skill-origins/<name>`. */
  fingerprint: string;
}

export interface CopyCheck {
  status: 'passed' | 'allowed';
  date: string;
  by: 'app-check' | 'user';
}

export interface CopyRecord {
  origin: CopyOrigin;
  /** `YYYY-MM-DD`. */
  copied: string;
  /** The latest original the user chose to skip. */
  seen?: string;
  check?: CopyCheck;
}

export interface SkillsFile {
  roles: Record<string, RoleEntry>;
  copies: Record<string, CopyRecord>;
  off: string[];
}

export type SkillsFileProblem = 'invalidYaml' | 'unknownSchema' | 'tooLarge' | 'notMapping';

export interface SkillsProblem {
  /** `skills.problem.<code>`: badRole, badMode, badRef, notRoleRef, duplicateRef, tooMany, badCopyName, badCopy, badOff. File-level reads add missingOrgSkill, missingBase, baseEdited. */
  code: string;
  role?: string;
  name?: string;
  ref?: string;
}

export interface ParsedSkillsYaml {
  file: SkillsFile;
  fileProblem: SkillsFileProblem | null;
  problems: SkillsProblem[];
}

export const emptySkillsFile = (): SkillsFile => ({ roles: dict<RoleEntry>(), copies: dict<CopyRecord>(), off: [] });

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : v instanceof Date ? v.toISOString().slice(0, 10) : '');

/** Mapping keys to the role ids the file may use: `cos` and the department ids of org.yaml that match the id pattern. */
export const validRoleIds = (departmentIds: readonly string[]): Set<string> => new Set([COS_ROLE, ...departmentIds.filter((id) => ROLE_ID_PATTERN.test(id))]);

function readCopy(raw: unknown): CopyRecord | null {
  const o = obj(raw);
  const origin = obj(own(o, 'origin'));
  if (!o || !origin) return null;
  const kind = str(own(origin, 'kind'));
  const provider = str(own(origin, 'provider')) || 'claude';
  const ref = str(own(origin, 'ref'));
  const fingerprint = str(own(origin, 'fingerprint'));
  if (!(ORIGIN_KINDS as readonly string[]).includes(kind) || (provider !== 'claude' && provider !== 'codex') || !parseRef(ref) || !isFingerprint(fingerprint)) return null;
  const copy: CopyRecord = { origin: { kind: kind as OriginKind, provider, ref, fingerprint }, copied: str(own(o, 'copied')) };
  const version = str(own(origin, 'version'));
  if (version) copy.origin.version = version;
  const seen = str(own(o, 'seen'));
  if (isFingerprint(seen)) copy.seen = seen;
  const check = obj(own(o, 'check'));
  if (check) {
    const status = str(own(check, 'status'));
    const by = str(own(check, 'by'));
    if ((status === 'passed' || status === 'allowed') && (by === 'app-check' || by === 'user')) copy.check = { status, date: str(own(check, 'date')), by };
  }
  return copy;
}

/**
 * Reads the text of `company/skills.yaml`. `departmentIds` are the ids of org.yaml. Never throws. Cross checks with the files
 * (`org/<name>` has a folder, a copy has a base) need the disk and are made by `main/skills/org-read.ts`.
 */
export function parseSkillsYaml(text: string, departmentIds: readonly string[]): ParsedSkillsYaml {
  const result: ParsedSkillsYaml = { file: emptySkillsFile(), fileProblem: null, problems: [] };
  if (Buffer.byteLength(text, 'utf8') > MAX_SKILLS_YAML) return { ...result, fileProblem: 'tooLarge' };
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    return { ...result, fileProblem: 'invalidYaml' };
  }
  const root = obj(doc);
  if (!root) return { ...result, fileProblem: doc === null || doc === undefined ? 'unknownSchema' : 'notMapping' };
  if (own(root, 'schema') !== SKILLS_SCHEMA) return { ...result, fileProblem: 'unknownSchema' };
  const problems = result.problems;
  const roleIds = validRoleIds(departmentIds);

  for (const [id, raw] of Object.entries(obj(own(root, 'roles')) ?? {})) {
    if (!roleIds.has(id)) {
      problems.push({ code: 'badRole', role: id });
      continue;
    }
    const r = obj(raw) ?? {};
    const entry: RoleEntry = { skills: [] };
    const mode = own(r, 'mode');
    if (mode !== undefined && mode !== null) {
      if (typeof mode === 'string' && (ROLE_MODES as readonly string[]).includes(mode)) entry.mode = mode as RoleMode;
      else problems.push({ code: 'badMode', role: id });
    }
    const list = own(r, 'skills');
    for (const ref of Array.isArray(list) ? list : []) {
      if (!parseRef(ref)) problems.push({ code: 'badRef', role: id, ref: str(ref).slice(0, 120) });
      else if (!isRoleRef(ref)) problems.push({ code: 'notRoleRef', role: id, ref: String(ref) });
      else if (entry.skills.includes(ref)) problems.push({ code: 'duplicateRef', role: id, ref });
      else if (entry.skills.length >= MAX_SKILLS_PER_ROLE) {
        if (!problems.some((p) => p.code === 'tooMany' && p.role === id)) problems.push({ code: 'tooMany', role: id });
      } else entry.skills.push(ref);
    }
    result.file.roles[id] = entry;
  }

  for (const [name, raw] of Object.entries(obj(own(root, 'copies')) ?? {})) {
    if (!isSkillName(name)) {
      problems.push({ code: 'badCopyName', name: name.slice(0, 120) });
      continue;
    }
    const copy = readCopy(raw);
    if (!copy) problems.push({ code: 'badCopy', name });
    else result.file.copies[name] = copy;
  }

  const off = own(root, 'off');
  for (const ref of Array.isArray(off) ? off : []) {
    if (isRoleRef(ref)) result.file.off.push(ref);
    else problems.push({ code: 'badOff', ref: str(ref as unknown).slice(0, 120) });
  }
  return result;
}
