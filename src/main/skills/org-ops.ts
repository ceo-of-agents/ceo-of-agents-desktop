// Skill operations on an org's working tree: connect, disconnect, drafts, modes, drift. Each returns a typed result and never throws;
// they write the working tree only (never git: the chief of staff commits), refuse a closed org, and go through the hardened
// writers (`safe-fs`, `yaml-store`, `frontmatter`). Order of a connect: checks, copy and base, then `company/skills.yaml`, then the
// agent file; a failed yaml write removes the copy it just made. `company/skills.yaml` is the record: the agent file's `skills:` follows it.
import path from 'node:path';
import {
  MAX_SKILLS_PER_ROLE,
  checkReasons,
  computeCheckStatus,
  isSkillName,
  parseRef,
  sessionName,
  trustOf,
  type CheckOrigin,
  type Skill,
} from '../../shared/skills';
import type {
  AgentFileResult,
  ConnectRequest,
  ConnectResult,
  ConnectionPlan,
  DisconnectRequest,
  DisconnectResult,
  OpFailure,
  OrgApplyResult,
  SetModeResult,
  SimpleResult,
} from '../../shared/skills-api';
import { DEFAULT_ROLE_MODE, MAX_SKILLS_YAML, parseSkillsYaml, type CopyOrigin, type CopyRecord, type OriginKind, type ParsedSkillsYaml, type RoleMode } from '../../shared/skills-yaml';
import { COS_ROLE, type SkillProvenance } from '../../shared/skills';
import { editAgentFrontmatter, readAgentSkillFields, renameSkillInFrontmatter, toolsAllowSkill, withSkillToolBlocked, type AgentEditResult } from './frontmatter';
import { findAgentFile, readOrgFacts, roleExists, type OrgFacts } from './org-facts';
import { pendingOrigin } from './pending-origin';
import { rewriteBytes } from './plugin-rewrite';
import { PENDING_ORIGIN_KEY, SkillRecords } from './records';
import { LARGE_SKILL_BYTES, copySkillFolder, hqFolderExists, measureSkillFolder, moveHqFolder, readHqText, removeHqFolder, writeHqText } from './safe-fs';
import { fingerprintOfFolder, scanSkillFolder } from './scan';
import { listPlugins, locateSkill, personalManifestEntry, pluginLoadedInOrg, type PluginInfo, type SkillsEnv } from './sources';
import { SKILLS_YAML_PARTS, applyCopy, applyRole, applyRoleAdd, applyRoleRemove, updateSkillsYaml, type YamlWriteResult } from './yaml-store';

export interface OpsDeps {
  env: SkillsEnv;
  /** `claude plugin list --json` run in the org's folder (null: it failed). The service fills it in before an operation. */
  plugins: PluginInfo[] | null;
}

const liveRel = (name: string): string[] => ['.claude', 'skills', name];
const draftRel = (name: string): string[] => ['company', 'skill-drafts', name];
const baseRel = (name: string): string[] => ['company', 'skill-origins', name];
const agentRel = (file: string): string[] => ['.claude', 'agents', file];
const fail = (reason: OpFailure['reason'], extra: Partial<OpFailure> = {}): OpFailure => ({ ok: false, reason, ...extra });

interface Ctx {
  hq: string;
  orgId: string;
  facts: OrgFacts;
}

/** The org, its facts and the closed check, shared by every write. */
export function preflight(deps: OpsDeps, orgId: string, roleId?: string): { ok: true; ctx: Ctx } | OpFailure {
  const org = typeof orgId === 'string' ? deps.env.orgs().find((o) => o.id === orgId) : undefined;
  if (!org) return fail('unknownOrg');
  const f = readOrgFacts(org.hqPath);
  if (!f.ok) return fail('orgUnreadable');
  if (f.facts.closed) return fail('closedOrg');
  if (roleId !== undefined && !roleExists(f.facts, roleId)) return fail('unknownRole');
  return { ok: true, ctx: { hq: org.hqPath, orgId: org.id, facts: f.facts } };
}

type YamlState = { kind: 'ok'; parsed: ParsedSkillsYaml; exists: boolean } | { kind: 'bad'; reason: 'fileProblem' | 'tooLargeFile' };

function readYamlState(ctx: Ctx): YamlState {
  const r = readHqText(ctx.hq, SKILLS_YAML_PARTS, MAX_SKILLS_YAML);
  if (r.kind === 'tooLarge') return { kind: 'bad', reason: 'tooLargeFile' };
  if (r.kind === 'unreadable') return { kind: 'bad', reason: 'fileProblem' };
  const parsed = parseSkillsYaml(r.kind === 'ok' ? r.text : 'schema: skills/1\n', ctx.facts.departments.map((d) => d.id));
  if (parsed.fileProblem) return { kind: 'bad', reason: parsed.fileProblem === 'tooLarge' ? 'tooLargeFile' : 'fileProblem' };
  return { kind: 'ok', parsed, exists: r.kind === 'ok' };
}

function yamlFailure(r: Extract<YamlWriteResult, { ok: false }>): OpFailure {
  if (r.error === 'conflict') return fail('conflict', { current: r.current });
  return fail(r.error === 'tooLarge' ? 'tooLargeFile' : r.error === 'fileProblem' ? 'fileProblem' : 'writeFailed');
}

const roleSkills = (parsed: ParsedSkillsYaml, roleId: string): string[] => {
  const e = Object.hasOwn(parsed.file.roles, roleId) ? parsed.file.roles[roleId] : undefined;
  return e ? e.skills : [];
};

/** Session names (`<name>`, `<plugin>:<name>`) of a role's references, in order. */
export const sessionNames = (refs: readonly string[]): string[] => refs.map((r) => sessionName(r)).filter((n): n is string => n !== null);

// ---- Agent file --------------------------------------------------------------------------------------------------

/** Edits a department's agent file (if it has one in the hq). `none`: the chief of staff, or no hq agent file (own agent). */
function editAgentFile(ctx: Ctx, roleId: string, edit: (text: string) => AgentEditResult): AgentFileResult {
  if (roleId === COS_ROLE) return 'none';
  const dept = ctx.facts.departments.find((d) => d.id === roleId);
  const file = dept ? findAgentFile(ctx.hq, dept.agent) : null;
  if (!file) return 'none';
  const cur = readHqText(ctx.hq, agentRel(file), 256 * 1024);
  if (cur.kind !== 'ok') return 'failed';
  const next = edit(cur.text);
  if (!next.ok) return 'failed';
  if (!next.changed) return 'unchanged';
  return writeHqText(ctx.hq, agentRel(file), next.text) ? 'updated' : 'failed';
}

/**
 * Writes the same `skills:` (only that key) to the department's scoped worker files, `<agent>-reader` and `<agent>-worker`, when they
 * exist (Claude Code does not pass a parent's preloaded skills to sub-agents). Never creates them; an older hq without them is skipped.
 * Returns 'failed' when one write fails, else 'updated' when one changed, else 'unchanged', and 'none' when there is no such file.
 */
function syncWorkerFiles(ctx: Ctx, roleId: string, names: string[]): AgentFileResult {
  const dept = roleId === COS_ROLE ? undefined : ctx.facts.departments.find((d) => d.id === roleId);
  if (!dept) return 'none';
  const results: AgentFileResult[] = [];
  for (const suffix of ['reader', 'worker']) {
    const file = findAgentFile(ctx.hq, `${dept.agent}-${suffix}`);
    if (!file) continue;
    const cur = readHqText(ctx.hq, agentRel(file), 256 * 1024);
    if (cur.kind !== 'ok') {
      results.push('failed');
      continue;
    }
    const next = editAgentFrontmatter(cur.text, { skills: names.length > 0 ? names : null });
    if (!next.ok) results.push('failed');
    else if (!next.changed) results.push('unchanged');
    else results.push(writeHqText(ctx.hq, agentRel(file), next.text) ? 'updated' : 'failed');
  }
  if (results.includes('failed')) return 'failed';
  return results.includes('updated') ? 'updated' : results.length > 0 ? 'unchanged' : 'none';
}

/** The department result stays primary; a failed worker write makes it 'failed'; a changed worker file alone makes 'unchanged' 'updated'. */
function withWorkers(primary: AgentFileResult, workers: AgentFileResult): AgentFileResult {
  if (primary === 'failed' || workers === 'failed') return 'failed';
  if (primary === 'none') return 'none';
  return primary === 'unchanged' && workers === 'updated' ? 'updated' : primary;
}

/** Rewrites the agent file's `skills:` from the record (the role's references now in `company/skills.yaml`), and its workers'. */
function syncAgentSkills(ctx: Ctx, roleId: string): AgentFileResult {
  const st = readYamlState(ctx);
  if (st.kind !== 'ok') return 'failed';
  const names = sessionNames(roleSkills(st.parsed, roleId));
  const primary = editAgentFile(ctx, roleId, (text) => editAgentFrontmatter(text, { skills: names.length > 0 ? names : null }));
  return withWorkers(primary, syncWorkerFiles(ctx, roleId, names));
}

// ---- Connect -----------------------------------------------------------------------------------------------------

const todayOf = (env: SkillsEnv): string => env.now().toISOString().slice(0, 10);

function freeName(ctx: Ctx, base: string, copies: ParsedSkillsYaml): string {
  for (let i = 2; i < 1000; i++) {
    const suffix = `-${i}`;
    const name = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (!hqFolderExists(ctx.hq, liveRel(name)) && !hqFolderExists(ctx.hq, draftRel(name)) && !Object.hasOwn(copies.file.copies, name)) return name;
  }
  return `${base.slice(0, 50)}-copy`;
}

interface OriginInfo {
  kind: OriginKind;
  ref: string;
  version?: string;
  check: CheckOrigin;
}

function originFor(deps: OpsDeps, sourceId: string, skill: Skill, plugin: PluginInfo | null, name: string): OriginInfo | null {
  if (sourceId === 'personal') {
    const m = personalManifestEntry(deps.env.configDir(), name);
    return { kind: 'personal', ref: `personal/${name}`, version: m?.updatedAt ?? skill.provenance?.updatedAt, check: { kind: 'personal', manifestSource: skill.provenance?.manifestSource, creatorType: skill.provenance?.creatorType } };
  }
  if (sourceId === 'personal-pending') {
    const o = pendingOrigin(new SkillRecords(deps.env.userDataDir).getPendingMeta(name), name);
    return { kind: o.kind, ref: o.ref, ...(o.version ? { version: o.version } : {}), check: o.check };
  }
  if (sourceId === 'computer') return { kind: 'computer', ref: `computer/${name}`, check: { kind: 'computer' } };
  if (sourceId.startsWith('plugin:') && plugin) {
    return { kind: 'plugin', ref: `plugin/${plugin.name}/${name}`, version: plugin.version, check: { kind: 'plugin', plugin: plugin.name, marketplace: plugin.marketplace, official: plugin.official } };
  }
  if (sourceId.startsWith('org:')) return { kind: 'org', ref: `org/${sourceId.slice(4)}/${name}`, check: { kind: 'org' } };
  return null;
}

export const BLOCKING_SET = new Set(['invalidFrontmatter', 'missingName', 'missingDescription', 'notKebab', 'nameMismatch', 'unreadable', 'symlink', 'tooLarge', 'tooManyFiles']);

/**
 * Connects a skill to a role. Not yet in the org: the check gate, then the copy (`.claude/skills/<name>/`), the base
 * (`company/skill-origins/<name>/`) and the origin record. Already in the org with the same origin: that copy is used (a draft of it
 * comes back). A different skill with that name: a `clash` result (the caller offers "use the org's" or `targetName`). A plugin skill of
 * a plugin already loaded in the org is assigned as `plugin/<plugin>/<name>` with no copy. Then the reference joins the role's list
 * (max 32) and the department agent file's `skills:` follows.
 */
export function connectSkill(deps: OpsDeps, req: ConnectRequest): ConnectResult {
  try {
    // "Copy into an org to adapt it" (`copyOnly`): a plugin skill becomes the org's own copy and is assigned to no role.
    const copyOnly = req.copyOnly === true;
    if (!copyOnly && typeof req.roleId !== 'string') return fail('unknownRole');
    const roleId = req.roleId ?? '';
    const pre = preflight(deps, req.orgId, copyOnly ? undefined : roleId);
    if (!pre.ok) return pre;
    const { ctx } = pre;
    if (typeof req.sourceId !== 'string' || typeof req.name !== 'string' || !isSkillName(req.name)) return fail('badName');
    if (req.targetName !== undefined && !isSkillName(req.targetName)) return fail('badName');
    if (copyOnly && !req.sourceId.startsWith('plugin:')) return fail('unknownSource');
    const st = readYamlState(ctx);
    if (st.kind === 'bad') return fail(st.reason);
    const current = copyOnly ? [] : roleSkills(st.parsed, roleId);

    // The org's own skill, or a skill of the same org: assign the folder that is there.
    const ownSource = req.sourceId === `org:${ctx.orgId}`;
    const plugin = req.sourceId.startsWith('plugin:') ? (deps.plugins ?? []).find((p) => p.id === req.sourceId.slice(7)) ?? null : null;
    const loc = ownSource ? null : locateSkill(deps.env, req.sourceId, req.name, deps.plugins);
    if (!ownSource && !loc) return fail(req.sourceId.startsWith('plugin:') && !plugin ? 'unknownSource' : 'unknownSkill');

    let roleRef: string;
    let createdCopy = false;
    let reusedCopy = false;
    let assignedPluginSkill = false;
    let needsPluginFiles = false;
    let copyName = req.name;

    if (ownSource) {
      if (!hqFolderExists(ctx.hq, liveRel(req.name))) return fail('unknownSkill');
      roleRef = `org/${req.name}`;
      reusedCopy = true;
    } else if (!copyOnly && plugin && pluginLoadedInOrg(deps.plugins ?? [], plugin.name, ctx.hq)) {
      const s = scanSkillFolder({ dir: loc!.dir, folderName: req.name, sourceId: req.sourceId, ref: `plugin/${plugin.name}/${req.name}` });
      if (!s) return fail('unknownSkill');
      roleRef = `plugin/${plugin.name}/${req.name}`;
      assignedPluginSkill = true;
    } else {
      const manifest = req.sourceId === 'personal' ? personalManifestEntry(deps.env.configDir(), req.name) : null;
      const provenance: SkillProvenance | undefined = plugin
        ? { plugin: plugin.name, marketplace: plugin.marketplace, official: plugin.official, pluginVersion: plugin.version }
        : manifest
          ? { ...(manifest.source ? { manifestSource: manifest.source } : {}), ...(manifest.creatorType ? { creatorType: manifest.creatorType } : {}), ...(manifest.updatedAt ? { updatedAt: manifest.updatedAt } : {}) }
          : undefined;
      const skill = scanSkillFolder({ dir: loc!.dir, folderName: req.name, sourceId: req.sourceId, ref: '', provenance });
      if (!skill) return fail('unknownSkill');
      const blocking = skill.problems.filter((p) => BLOCKING_SET.has(p));
      if (blocking.length > 0) return fail('problems', { problems: blocking });
      const origin = originFor(deps, req.sourceId, skill, plugin, req.name);
      if (!origin) return fail('unknownSource');
      copyName = req.targetName ?? req.name;

      const liveExists = hqFolderExists(ctx.hq, liveRel(copyName));
      const draftExists = hqFolderExists(ctx.hq, draftRel(copyName));
      const record = Object.hasOwn(st.parsed.file.copies, copyName) ? st.parsed.file.copies[copyName] : undefined;
      if (liveExists || draftExists) {
        if (!record || record.origin.ref !== origin.ref) return { ok: false, reason: 'clash', name: copyName, suggestedName: freeName(ctx, copyName, st.parsed) };
        if (!liveExists) {
          const back = moveHqFolder(ctx.hq, draftRel(copyName), liveRel(copyName));
          if (!back.ok) return fail(back.error === 'exists' ? 'exists' : 'writeFailed');
        }
        reusedCopy = true;
      } else {
        // The check gate (copying is blocked until the check is done), then size, then the copy.
        const reasons = checkReasons({ files: skill.files, allowedTools: skill.allowedTools, origin: origin.check });
        const check = computeCheckStatus({ reasons, trust: trustOf(origin.check), fingerprint: skill.hash, records: new SkillRecords(deps.env.userDataDir).checksFor('claude', origin.ref) });
        if (check.blocks) return { ok: false, reason: 'blocked', check };
        if (!copyOnly && current.length >= MAX_SKILLS_PER_ROLE && !current.includes(`org/${copyName}`)) return { ok: false, reason: 'full', max: MAX_SKILLS_PER_ROLE };
        const m = measureSkillFolder(loc!.dir, loc!.root);
        if (!m.ok) return fail(m.error === 'symlink' ? 'symlink' : m.error === 'tooLarge' ? 'tooLarge' : m.error === 'tooManyFiles' ? 'tooManyFiles' : 'unknownSkill');
        if (m.bytes > LARGE_SKILL_BYTES && !req.confirmLarge) return { ok: false, reason: 'large', bytes: m.bytes };

        const paths = skill.files.map((f) => f.path);
        const renamed = copyName !== req.name;
        const transform = origin.kind === 'plugin' || renamed ? (rel: string, bytes: Buffer): Buffer => {
          let out = bytes;
          if (origin.kind === 'plugin') {
            const r = rewriteBytes(rel, out, req.name, paths);
            if (r.needsPluginFiles) needsPluginFiles = true;
            out = r.bytes;
          }
          // A copy under another name carries that name in its frontmatter, so it never shadows the org's skill of the first name.
          if (renamed && rel === 'SKILL.md') out = Buffer.from(renameSkillInFrontmatter(out.toString('utf8'), copyName), 'utf8');
          return out;
        } : undefined;
        const live = copySkillFolder({ src: loc!.dir, srcRoot: loc!.root, hq: ctx.hq, destRel: liveRel(copyName), transform, confirmLarge: true });
        if (!live.ok) return fail(copyReason(live.error));
        const base = copySkillFolder({ src: loc!.dir, srcRoot: loc!.root, hq: ctx.hq, destRel: baseRel(copyName), confirmLarge: true, replace: true });
        if (!base.ok) {
          removeHqFolder(ctx.hq, liveRel(copyName));
          return fail(copyReason(base.error));
        }
        const baseHash = fingerprintOfFolder(path.join(ctx.hq, ...baseRel(copyName)));
        const rec: CopyRecord = { origin: { kind: origin.kind, provider: 'claude', ref: origin.ref, fingerprint: baseHash ?? skill.hash }, copied: todayOf(deps.env) };
        if (origin.version) rec.origin.version = origin.version;
        const stored = new SkillRecords(deps.env.userDataDir).checksFor('claude', origin.ref).find((r) => r.fingerprint === skill.hash && (r.status === 'passed' || r.status === 'allowed'));
        if (stored && reasons.length > 0 && !trustOf(origin.check)) rec.check = { status: stored.status as 'passed' | 'allowed', date: stored.date.slice(0, 10), by: stored.by };
        const w = updateSkillsYaml(ctx.hq, [
          { path: ['copies', copyName], apply: (doc) => applyCopy(doc, copyName, rec) },
          ...(copyOnly ? [] : [{ path: ['roles', roleId, 'skills'], expected: req.expectedSkills, apply: (doc: Parameters<typeof applyRoleAdd>[0]) => applyRoleAdd(doc, roleId, `org/${copyName}`) }]),
        ]);
        if (!w.ok) {
          removeHqFolder(ctx.hq, liveRel(copyName));
          removeHqFolder(ctx.hq, baseRel(copyName));
          return yamlFailure(w);
        }
        // A skill imported from a folder: this computer keeps the full path of the folder (the record in the hq has only its name).
        if (req.sourceId === 'personal-pending' && origin.kind === 'folder') {
          const records = new SkillRecords(deps.env.userDataDir);
          const full = records.getOrigin(PENDING_ORIGIN_KEY, req.name);
          if (full) records.setOrigin(ctx.orgId, copyName, full);
        }
        createdCopy = true;
        const agentFile = copyOnly ? 'none' : syncAgentSkills(ctx, roleId);
        return { ok: true, ref: `org/${copyName}`, name: copyName, createdCopy, reusedCopy, assignedPluginSkill, alreadyAssigned: false, needsPluginFiles, agentFile };
      }
      roleRef = `org/${copyName}`;
    }

    // A copy made to adapt it, or one that was already there: nothing is assigned.
    if (copyOnly) return { ok: true, ref: roleRef, name: copyName, createdCopy, reusedCopy, assignedPluginSkill, alreadyAssigned: false, needsPluginFiles, agentFile: 'none' };

    // Assign only (an own skill, a plugin skill as it is, or a copy that was there).
    if (current.includes(roleRef)) return { ok: true, ref: roleRef, name: copyName, createdCopy, reusedCopy, assignedPluginSkill, alreadyAssigned: true, needsPluginFiles, agentFile: 'unchanged' };
    if (current.length >= MAX_SKILLS_PER_ROLE) return { ok: false, reason: 'full', max: MAX_SKILLS_PER_ROLE };
    const w = updateSkillsYaml(ctx.hq, [{ path: ['roles', roleId, 'skills'], expected: req.expectedSkills, apply: (doc) => applyRoleAdd(doc, roleId, roleRef) }]);
    if (!w.ok) return yamlFailure(w);
    const agentFile = syncAgentSkills(ctx, roleId);
    return { ok: true, ref: roleRef, name: copyName, createdCopy, reusedCopy, assignedPluginSkill, alreadyAssigned: false, needsPluginFiles, agentFile };
  } catch {
    return fail('writeFailed');
  }
}

function copyReason(e: string): OpFailure['reason'] {
  if (e === 'symlink' || e === 'tooLarge' || e === 'tooManyFiles' || e === 'exists') return e;
  if (e === 'noSource' || e === 'outside') return 'unknownSkill';
  return 'writeFailed';
}

// ---- Disconnect, drafts ------------------------------------------------------------------------------------------

/**
 * Removes the role's assignment and the agent file's `skills:` entry. When no role uses an org copy any more, the copy moves to
 * `company/skill-drafts/<name>/` (drafts do not load) and its origin record stays. Disconnecting never deletes.
 */
export function disconnectSkill(deps: OpsDeps, req: DisconnectRequest): DisconnectResult {
  try {
    const pre = preflight(deps, req.orgId, req.roleId);
    if (!pre.ok) return pre;
    const { ctx } = pre;
    const parsedRef = parseRef(req.ref);
    if (!parsedRef || !((parsedRef.kind === 'org' && !parsedRef.orgId) || parsedRef.kind === 'plugin')) return fail('badRef');
    const st = readYamlState(ctx);
    if (st.kind === 'bad') return fail(st.reason);
    const current = roleSkills(st.parsed, req.roleId);
    if (!current.includes(req.ref)) return { ok: true, ref: req.ref, removed: false, movedToDraft: null, draftExists: false, agentFile: 'unchanged' };
    const w = updateSkillsYaml(ctx.hq, [{ path: ['roles', req.roleId, 'skills'], expected: req.expectedSkills, apply: (doc) => applyRoleRemove(doc, req.roleId, req.ref) }]);
    if (!w.ok) return yamlFailure(w);
    const agentFile = syncAgentSkills(ctx, req.roleId);

    let movedToDraft: string | null = null;
    let draftExists = false;
    if (parsedRef.kind === 'org') {
      const after = readYamlState(ctx);
      const stillUsed = after.kind === 'ok' && Object.keys(after.parsed.file.roles).some((id) => after.parsed.file.roles[id].skills.includes(req.ref));
      if (!stillUsed && hqFolderExists(ctx.hq, liveRel(parsedRef.name))) {
        if (hqFolderExists(ctx.hq, draftRel(parsedRef.name))) draftExists = true;
        else if (moveHqFolder(ctx.hq, liveRel(parsedRef.name), draftRel(parsedRef.name)).ok) movedToDraft = parsedRef.name;
      }
    }
    return { ok: true, ref: req.ref, removed: true, movedToDraft, draftExists, agentFile };
  } catch {
    return fail('writeFailed');
  }
}

/** "Add to this org": moves `company/skill-drafts/<name>/` back to `.claude/skills/<name>/`. It is not assigned to any role. */
export function addDraftToOrg(deps: OpsDeps, req: { orgId: string; name: string }): SimpleResult {
  try {
    const pre = preflight(deps, req.orgId);
    if (!pre.ok) return pre;
    if (!isSkillName(req.name)) return fail('badName');
    if (!hqFolderExists(pre.ctx.hq, draftRel(req.name))) return fail('notADraft');
    const r = moveHqFolder(pre.ctx.hq, draftRel(req.name), liveRel(req.name));
    return r.ok ? { ok: true } : fail(r.error === 'exists' ? 'exists' : r.error === 'missing' ? 'notADraft' : 'writeFailed');
  } catch {
    return fail('writeFailed');
  }
}

/**
 * "Delete from this org": removes the draft folder, the saved original (`company/skill-origins/<name>/`) and `copies.<name>`, and nothing
 * else (accounts and other orgs are untouched; git history keeps the files). If a live copy of that name exists, only the draft folder goes
 * and the original and record stay, so a loaded skill never loses its bookkeeping.
 */
export function deleteDraftFromOrg(deps: OpsDeps, req: { orgId: string; name: string }): SimpleResult {
  try {
    const pre = preflight(deps, req.orgId);
    if (!pre.ok) return pre;
    const { ctx } = pre;
    if (!isSkillName(req.name)) return fail('badName');
    if (!hqFolderExists(ctx.hq, draftRel(req.name))) return fail('notADraft');
    const live = hqFolderExists(ctx.hq, liveRel(req.name));
    if (!live) {
      const st = readYamlState(ctx);
      if (st.kind === 'bad') return fail(st.reason);
      if (Object.hasOwn(st.parsed.file.copies, req.name)) {
        const w = updateSkillsYaml(ctx.hq, [{ path: ['copies', req.name], apply: (doc) => applyCopy(doc, req.name, null) }]);
        if (!w.ok) return yamlFailure(w);
      }
      if (!removeHqFolder(ctx.hq, baseRel(req.name)).ok) return fail('writeFailed');
    }
    return removeHqFolder(ctx.hq, draftRel(req.name)).ok ? { ok: true } : fail('writeFailed');
  } catch {
    return fail('writeFailed');
  }
}

// ---- Modes -------------------------------------------------------------------------------------------------------

/**
 * `only-assigned` adds `Skill` to the agent file's `disallowedTools`; `assigned-plus-on-demand` removes it. `tools` is never touched: when
 * the agent has a `tools` list without `Skill`, switching to the first mode would be a grant, so the result is `needs-tool-grant`
 * and nothing is written. The chief of staff has no mode. A department with no hq agent file (an own agent) gets only the yaml entry.
 */
export function setRoleMode(deps: OpsDeps, req: { orgId: string; roleId: string; mode: RoleMode }): SetModeResult {
  try {
    const pre = preflight(deps, req.orgId, req.roleId);
    if (!pre.ok) return pre;
    const { ctx } = pre;
    if (req.roleId === COS_ROLE) return fail('cosHasNoMode');
    if (req.mode !== 'only-assigned' && req.mode !== 'assigned-plus-on-demand') return fail('badRef');
    const dept = ctx.facts.departments.find((d) => d.id === req.roleId);
    const file = dept ? findAgentFile(ctx.hq, dept.agent) : null;
    if (file && req.mode === 'assigned-plus-on-demand') {
      const cur = readHqText(ctx.hq, agentRel(file), 256 * 1024);
      if (cur.kind === 'ok' && !toolsAllowSkill(readAgentSkillFields(cur.text).tools)) return { ok: false, reason: 'needs-tool-grant' };
    }
    const st = readYamlState(ctx);
    if (st.kind === 'bad') return fail(st.reason);
    const w = updateSkillsYaml(ctx.hq, [{ path: ['roles', req.roleId, 'mode'], apply: (doc) => applyRole(doc, req.roleId, { mode: req.mode === DEFAULT_ROLE_MODE ? null : req.mode }) }]);
    if (!w.ok) return yamlFailure(w);
    const agentFile = editAgentFile(ctx, req.roleId, (text) => withSkillToolBlocked(text, req.mode === 'only-assigned'));
    return { ok: true, mode: req.mode, agentFile };
  } catch {
    return fail('writeFailed');
  }
}

// ---- Drift -------------------------------------------------------------------------------------------------------

/** "Fix": rewrites the agent file from the record (its `skills:`, and `Skill` in `disallowedTools` to match a stored `only-assigned` mode). */
export function fixAgentFileFromRecord(deps: OpsDeps, req: { orgId: string; roleId: string }): SimpleResult & { agentFile?: AgentFileResult } {
  try {
    const pre = preflight(deps, req.orgId, req.roleId);
    if (!pre.ok) return pre;
    const { ctx } = pre;
    if (req.roleId === COS_ROLE) return { ok: true, agentFile: 'none' };
    const st = readYamlState(ctx);
    if (st.kind === 'bad') return fail(st.reason);
    const entry = Object.hasOwn(st.parsed.file.roles, req.roleId) ? st.parsed.file.roles[req.roleId] : undefined;
    const names = sessionNames(entry?.skills ?? []);
    const primary = editAgentFile(ctx, req.roleId, (text) => {
      const a = editAgentFrontmatter(text, { skills: names.length > 0 ? names : null });
      if (!a.ok || !entry?.mode) return a;
      if (entry.mode === 'assigned-plus-on-demand' && !toolsAllowSkill(readAgentSkillFields(a.text).tools)) return a;
      const b = withSkillToolBlocked(a.text, entry.mode === 'only-assigned');
      return b.ok ? { ok: true, text: b.text, changed: a.changed || b.changed } : b;
    });
    const agentFile = withWorkers(primary, syncWorkerFiles(ctx, req.roleId, names));
    return agentFile === 'failed' ? fail('writeFailed') : { ok: true, agentFile };
  } catch {
    return fail('writeFailed');
  }
}

// ---- Many orgs at once -------------------------------------------------------------------------------------------

/**
 * Applies a plan across orgs (the Connect dialog's Apply). Each org is its own unit: a failing org does not undo the others, and the
 * result lists every step per org. Disconnects run before connects so a full role has room. `plugins` is read per org (its folder decides
 * which plugins are loaded there).
 */
export async function applyConnections(deps: Omit<OpsDeps, 'plugins'>, plan: ConnectionPlan[], pluginsFor: (hq: string) => Promise<PluginInfo[] | null> = (hq) => listPlugins(deps.env, hq)): Promise<OrgApplyResult[]> {
  const results: OrgApplyResult[] = [];
  for (const p of Array.isArray(plan) ? plan : []) {
    const out: OrgApplyResult = { orgId: p?.orgId, ok: true, disconnected: [], connected: [] };
    const org = deps.env.orgs().find((o) => o.id === p?.orgId);
    const d: OpsDeps = { env: deps.env, plugins: org && (p.connect ?? []).length > 0 ? await pluginsFor(org.hqPath) : null };
    for (const x of Array.isArray(p?.disconnect) ? p.disconnect : []) {
      const result = disconnectSkill(d, { orgId: p.orgId, roleId: x.roleId, ref: x.ref });
      if (!result.ok) out.ok = false;
      out.disconnected.push({ roleId: x.roleId, ref: x.ref, result });
    }
    for (const x of Array.isArray(p?.connect) ? p.connect : []) {
      const result = connectSkill(d, { ...x, orgId: p.orgId });
      if (!result.ok) out.ok = false;
      out.connected.push({ roleId: x.roleId, sourceId: x.sourceId, name: x.name, result });
    }
    if (!org) out.ok = false;
    results.push(out);
  }
  return results;
}

export type { CopyOrigin };
