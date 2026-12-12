// What an org's Skills panel shows: `company/skills.yaml` (the record), the roles with their assigned skills and markers (adapted, the
// original changed, needs a check, needs tools, needs plugin files), drift against the agent files, drafts and problems. Read only; never throws.
import path from 'node:path';
import {
  COS_ROLE,
  MAX_SKILLS_PER_ROLE,
  computeForkState,
  isScriptFile,
  parseRef,
  splitToolList,
  toolNamesOf,
  type ForkState,
} from '../../shared/skills';
import type { AssignedSkill, DriftItem, OrgCopy, OrgSkills, RoleSkills } from '../../shared/skills-api';
import { DEFAULT_ROLE_MODE, MAX_SKILLS_YAML, parseSkillsYaml, type CopyRecord, type ParsedSkillsYaml } from '../../shared/skills-yaml';
import { fingerprintFiles } from './fingerprint';
import { parseFrontmatter, readAgentSkillFields, toolsAllowSkill, type AgentSkillFields } from './frontmatter';
import { findAgentFile, readOrgFacts, type OrgDepartment, type OrgFacts } from './org-facts';
import type { OpsDeps } from './org-ops';
import { rewritePluginFiles, usesPluginFiles } from './plugin-rewrite';
import { SkillRecords } from './records';
import { MAX_TEXT_READ, readHqText, readRegularFile, resolveHqPath } from './safe-fs';
import { listSkillDirs, readFolder, scanSkillFolder, type FolderFile } from './scan';
import { locateSkill } from './sources';
import { SKILLS_YAML_PARTS } from './yaml-store';

/** Tool names a skill needs (its `allowed-tools` names and the `mcp__<server>__` names in its text) that a role's `tools` list lacks. `null` tools: the role gets every tool. */
export function toolsNeeded(skillTools: string[], skillText: string, roleTools: string[] | null): string[] {
  if (roleTools === null || roleTools.includes('*')) return [];
  const names = toolNamesOf(skillTools);
  for (const m of skillText.matchAll(/mcp__[A-Za-z0-9_.-]+?__/g)) if (!names.includes(m[0])) names.push(m[0]);
  const have = new Set(toolNamesOf(roleTools));
  return names.filter((n) => (n.startsWith('mcp__') ? !roleTools.some((t) => t.startsWith(n) || t === n.slice(0, -2)) : !have.has(n)));
}

const skillMdOf = (files: FolderFile[]): FolderFile | undefined => files.find((f) => f.path === 'SKILL.md');

function allowedToolsOf(files: FolderFile[]): string[] {
  const md = skillMdOf(files);
  return md ? splitToolList(parseFrontmatter(md.bytes.toString('utf8')).data['allowed-tools']) : [];
}

/** True when the incoming change (original now against the base) adds or changes a script or the `allowed-tools`. */
export function incomingNeedsCheck(base: FolderFile[], original: FolderFile[]): boolean {
  const baseByPath = new Map(base.map((f) => [f.path, f]));
  for (const f of original) {
    if (!isScriptFile(f.path, f.executable)) continue;
    const b = baseByPath.get(f.path);
    if (!b || !b.bytes.equals(f.bytes) || b.executable !== f.executable) return true;
  }
  const a = allowedToolsOf(original);
  const b = allowedToolsOf(base);
  return a.length > 0 && JSON.stringify([...a].sort()) !== JSON.stringify([...b].sort());
}

interface Ctx {
  hq: string;
  orgId: string;
  facts: OrgFacts;
  deps: OpsDeps;
}

const abs = (hq: string, rel: string[]): string | null => resolveHqPath(hq, rel, false)?.abs ?? null;
const pluginSkillName = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1);

/** The current original of a copy on this computer (null: not available here). */
function originalFiles(ctx: Ctx, name: string, rec: CopyRecord): FolderFile[] | null {
  const p = parseRef(rec.origin.ref);
  if (!p) return null;
  const read = (dir: string | undefined | null): FolderFile[] | null => {
    if (!dir) return null;
    const r = readFolder(dir);
    return 'files' in r ? r.files : null;
  };
  const env = ctx.deps.env;
  if (p.kind === 'personal') {
    const a = locateSkill(env, 'personal', p.name, null) ?? locateSkill(env, 'personal-pending', p.name, null);
    return read(a?.dir);
  }
  if (p.kind === 'computer') return read(locateSkill(env, 'computer', p.name, null)?.dir);
  if (p.kind === 'plugin') {
    const plugin = (ctx.deps.plugins ?? []).find((x) => x.name === p.plugin);
    return plugin ? read(locateSkill(env, `plugin:${plugin.id}`, p.name, ctx.deps.plugins)?.dir) : null;
  }
  if (p.kind === 'org' && p.orgId) return read(locateSkill(env, `org:${p.orgId}`, p.name, null)?.dir);
  if (p.kind === 'folder') return read(new SkillRecords(env.userDataDir).getOrigin(ctx.orgId, name));
  return null; // a link: only fetched on an explicit "Check for changes"
}

interface CopyView {
  fork: ForkState;
  baseMissing: boolean;
  baseEdited: boolean;
}

function copyView(ctx: Ctx, name: string, rec: CopyRecord): CopyView | null {
  const copyDir = abs(ctx.hq, ['.claude', 'skills', name]);
  const baseDir = abs(ctx.hq, ['company', 'skill-origins', name]);
  const copy = copyDir ? readFolder(copyDir) : null;
  if (!copy || !('files' in copy)) return null;
  const baseRead = baseDir ? readFolder(baseDir) : null;
  const plugin = rec.origin.kind === 'plugin';
  const norm = (files: FolderFile[]): string => fingerprintFiles(plugin ? rewritePluginFiles(files, pluginSkillName(rec.origin.ref)).files : files);
  const copyHash = fingerprintFiles(copy.files);
  const needsPluginFiles = plugin && copy.files.some((f) => !f.bytes.subarray(0, 8192).includes(0) && usesPluginFiles(f.bytes.toString('utf8')));
  if (!baseRead || !('files' in baseRead)) {
    return { fork: { adapted: false, originalChanged: false, skipped: false, originalAvailable: false, needsCheck: false, needsPluginFiles }, baseMissing: true, baseEdited: false };
  }
  const baseRaw = fingerprintFiles(baseRead.files);
  const orig = originalFiles(ctx, name, rec);
  const normBase = norm(baseRead.files);
  const normOriginal = orig ? norm(orig) : null;
  const state = computeForkState({ copy: copyHash, base: normBase, original: normOriginal, seen: rec.seen ?? null, needsPluginFiles });
  if (state.originalChanged && orig) state.needsCheck = incomingNeedsCheck(baseRead.files, orig);
  return { fork: state, baseMissing: false, baseEdited: baseRaw !== rec.origin.fingerprint };
}

function agentInfo(ctx: Ctx, dept: OrgDepartment): { file: string; fields: AgentSkillFields } | null {
  const file = findAgentFile(ctx.hq, dept.agent);
  if (!file) return null;
  const r = readHqText(ctx.hq, ['.claude', 'agents', file], 256 * 1024);
  return r.kind === 'ok' ? { file, fields: readAgentSkillFields(r.text) } : null;
}

/** The `skills:` of the department's scoped worker files that exist (`<agent>-reader`, `<agent>-worker`). */
function workerSkills(ctx: Ctx, dept: OrgDepartment): string[][] {
  const out: string[][] = [];
  for (const suffix of ['reader', 'worker']) {
    const file = findAgentFile(ctx.hq, `${dept.agent}-${suffix}`);
    const r = file ? readHqText(ctx.hq, ['.claude', 'agents', file], 256 * 1024) : null;
    if (r?.kind === 'ok') out.push(readAgentSkillFields(r.text).skills ?? []);
  }
  return out;
}

function assignedSkill(ctx: Ctx, ref: string, parsed: ParsedSkillsYaml, roleTools: string[] | null, views: Map<string, CopyView | null>): AssignedSkill {
  const p = parseRef(ref);
  const missing = (name: string, kind: 'org' | 'plugin'): AssignedSkill => ({ ref, name, kind, description: '', missing: true, tokenEstimate: 0, needsTools: [], problems: [] });
  if (!p) return missing(ref, 'org');
  if (p.kind === 'plugin') {
    const plugin = (ctx.deps.plugins ?? []).find((x) => x.name === p.plugin);
    const loc = plugin ? locateSkill(ctx.deps.env, `plugin:${plugin.id}`, p.name, ctx.deps.plugins) : null;
    const s = loc ? scanSkillFolder({ dir: loc.dir, folderName: p.name, sourceId: `plugin:${plugin!.id}`, ref }) : null;
    if (!s) return missing(p.name, 'plugin');
    const text = readSkillText(path.join(loc!.dir, 'SKILL.md'));
    return { ref, name: p.name, kind: 'plugin', description: s.description, missing: false, tokenEstimate: s.tokenEstimate, needsTools: toolsNeeded(s.allowedTools, text, roleTools), problems: s.problems };
  }
  if (p.kind !== 'org') return missing(ref, 'org');
  const dir = abs(ctx.hq, ['.claude', 'skills', p.name]);
  const s = dir ? scanSkillFolder({ dir, folderName: p.name, sourceId: `org:${ctx.orgId}`, ref }) : null;
  if (!s || !dir) return missing(p.name, 'org');
  const rec = Object.hasOwn(parsed.file.copies, p.name) ? parsed.file.copies[p.name] : undefined;
  const out: AssignedSkill = { ref, name: p.name, kind: 'org', description: s.description, missing: false, tokenEstimate: s.tokenEstimate, needsTools: toolsNeeded(s.allowedTools, readSkillText(path.join(dir, 'SKILL.md')), roleTools), problems: s.problems };
  if (rec) {
    out.origin = rec.origin;
    if (rec.check) out.check = rec.check;
    if (!views.has(p.name)) views.set(p.name, copyView(ctx, p.name, rec));
    const v = views.get(p.name);
    if (v) out.fork = v.fork;
  }
  return out;
}

const readSkillText = (file: string): string => readRegularFile(file, MAX_TEXT_READ)?.bytes.toString('utf8') ?? '';

/** Drift between `company/skills.yaml` (wins) and a department's agent file. */
function driftFor(roleId: string, entry: ParsedSkillsYaml['file']['roles'][string] | undefined, agent: { fields: AgentSkillFields } | null, workers: string[][] = []): DriftItem[] {
  if (!agent) return [];
  const out: DriftItem[] = [];
  const expected = (entry?.skills ?? []).map((r) => (parseRef(r) ? sessionNameOf(r) : r));
  const actual = agent.fields.skills ?? [];
  const workerDrift = workers.find((w) => JSON.stringify(w) !== JSON.stringify(expected));
  if (JSON.stringify(expected) !== JSON.stringify(actual)) out.push({ roleId, kind: 'skills', expected, actual });
  else if (workerDrift) out.push({ roleId, kind: 'skills', expected, actual: workerDrift });
  if (entry?.mode) {
    const wantBlocked = entry.mode === 'only-assigned';
    const isBlocked = agent.fields.disallowedTools.includes('Skill') || !toolsAllowSkill(agent.fields.tools);
    if (wantBlocked !== isBlocked) out.push({ roleId, kind: 'mode', expected: [entry.mode], actual: [isBlocked ? 'only-assigned' : DEFAULT_ROLE_MODE] });
  }
  return out;
}

const sessionNameOf = (ref: string): string => {
  const p = parseRef(ref);
  return p?.kind === 'plugin' ? `${p.plugin}:${p.name}` : p?.kind === 'org' ? p.name : ref;
};

/** The state of an org's skills for its Skills panel and the role panels. Works for a closed org too (reads only). */
export function getOrgSkills(deps: OpsDeps, orgId: string): OrgSkills {
  const empty: OrgSkills = { orgId, closed: false, fileExists: false, fileProblem: null, problems: [], roles: [], drafts: [], copies: [], unassigned: [], off: [] };
  try {
    const org = typeof orgId === 'string' ? deps.env.orgs().find((o) => o.id === orgId) : undefined;
    if (!org) return { ...empty, error: 'unknownOrg' };
    const f = readOrgFacts(org.hqPath);
    if (!f.ok) return { ...empty, error: 'orgUnreadable' };
    const ctx: Ctx = { hq: org.hqPath, orgId, facts: f.facts, deps };
    const txt = readHqText(ctx.hq, SKILLS_YAML_PARTS, MAX_SKILLS_YAML);
    const parsed = parseSkillsYaml(txt.kind === 'ok' ? txt.text : 'schema: skills/1\n', f.facts.departments.map((d) => d.id));
    const problems = [...parsed.problems];
    if (txt.kind === 'tooLarge') parsed.fileProblem = 'tooLarge';
    if (txt.kind === 'unreadable') parsed.fileProblem = 'invalidYaml';

    const live = listSkillDirs(abs(ctx.hq, ['.claude', 'skills']) ?? '/nonexistent-skills-dir');
    const liveNames = live.ok ? live.dirs : [];
    const draftNames = (() => {
      const d = abs(ctx.hq, ['company', 'skill-drafts']);
      const l = d ? listSkillDirs(d) : null;
      return l && l.ok ? l.dirs : [];
    })();

    const views = new Map<string, CopyView | null>();
    const roles: RoleSkills[] = [];
    const used = new Set<string>();
    const roleDefs: Array<{ id: string; name: string; dept?: OrgDepartment }> = [{ id: COS_ROLE, name: f.facts.cosName }, ...f.facts.departments.map((d) => ({ id: d.id, name: d.displayName, dept: d }))];
    for (const def of roleDefs) {
      const entry = Object.hasOwn(parsed.file.roles, def.id) ? parsed.file.roles[def.id] : undefined;
      const agent = def.dept ? agentInfo(ctx, def.dept) : null;
      const roleTools = agent ? agent.fields.tools : null;
      const toolsLackSkill = !!agent && !toolsAllowSkill(agent.fields.tools);
      const mode = entry?.mode ?? DEFAULT_ROLE_MODE;
      const skills = (entry?.skills ?? []).map((ref) => assignedSkill(ctx, ref, parsed, roleTools, views));
      for (const s of skills) {
        if (s.kind === 'org') {
          used.add(s.name);
          if (s.missing) problems.push({ code: 'missingOrgSkill', role: def.id, ref: s.ref });
        }
      }
      const own = def.dept?.fromCatalog === 'own' && !agent;
      roles.push({
        roleId: def.id,
        displayName: def.name,
        mode,
        effectiveMode: toolsLackSkill ? 'only-assigned' : mode,
        toolsLackSkill,
        modeSwitch: def.id === COS_ROLE ? 'cos-fixed' : own ? 'own-agent' : toolsLackSkill ? 'needs-tool-grant' : 'yes',
        hasAgentFile: !!agent,
        full: (entry?.skills.length ?? 0) >= MAX_SKILLS_PER_ROLE,
        skills,
        tokenEstimate: skills.reduce((n, s) => n + s.tokenEstimate, 0),
        drift: def.dept ? driftFor(def.id, entry, agent, workerSkills(ctx, def.dept)) : [],
      });
    }

    for (const name of Object.keys(parsed.file.copies)) {
      const rec = parsed.file.copies[name];
      if (!views.has(name) && (liveNames.includes(name) || draftNames.includes(name))) views.set(name, liveNames.includes(name) ? copyView(ctx, name, rec) : null);
      const v = views.get(name);
      if (v?.baseMissing || (!v && !abs(ctx.hq, ['company', 'skill-origins', name]))) problems.push({ code: 'missingBase', name });
      else if (v?.baseEdited) problems.push({ code: 'baseEdited', name });
    }
    return {
      orgId,
      closed: f.facts.closed,
      fileExists: txt.kind === 'ok',
      fileProblem: parsed.fileProblem,
      problems,
      roles,
      drafts: draftNames,
      copies: Object.keys(parsed.file.copies)
        .filter((n) => liveNames.includes(n) || draftNames.includes(n))
        .map((n): OrgCopy => {
          const rec = parsed.file.copies[n];
          const live = liveNames.includes(n);
          const v = live ? views.get(n) : null;
          return { name: n, location: live ? 'org' : 'draft', origin: rec.origin, copied: rec.copied, ...(rec.check ? { check: rec.check } : {}), ...(v ? { fork: v.fork } : {}) };
        }),
      unassigned: liveNames.filter((n) => !used.has(n)),
      off: parsed.file.off,
    };
  } catch {
    return { ...empty, error: 'unreadable' };
  }
}
