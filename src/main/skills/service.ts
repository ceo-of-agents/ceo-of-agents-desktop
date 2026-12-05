// The Skills backend as one object for the IPC handlers: sources, skills with their check status, skill detail and files, the account
// line, an org's skills, and the org operations. Everything is read from the user's own files and CLI; nothing is ever run (a skill's
// scripts are only listed and shown as text). The renderer is not trusted: ids, names and paths are checked here before use.
import path from 'node:path';
import {
  checkReasons,
  computeCheckStatus,
  trustOf,
  type CheckOrigin,
  type Skill,
  type SkillSource,
} from '../../shared/skills';
import type {
  ConnectRequest,
  ConnectResult,
  ConnectionPlan,
  DisconnectRequest,
  DisconnectResult,
  OrgApplyResult,
  OrgSkills,
  SetModeResult,
  SimpleResult,
  SkillDetail,
  SkillFileRead,
  SkillsAccount,
  SkillView,
  SourceSkills,
} from '../../shared/skills-api';
import type { RoleMode } from '../../shared/skills-yaml';
import { getSkillsAccount } from './account';
import { bodyOf, parseFrontmatter } from './frontmatter';
import { addDraftToOrg, applyConnections, connectSkill, deleteDraftFromOrg, disconnectSkill, fixAgentFileFromRecord, setRoleMode, type OpsDeps } from './org-ops';
import { getOrgSkills } from './org-read';
import { SkillRecords } from './records';
import { MAX_TEXT_READ, looksBinary, readRegularFile, walkFolder } from './safe-fs';
import { scanSkillFolder } from './scan';
import { buildSources, listPlugins, listSourceSkills, locateSkill, sameNameBetween, type OrgInfo, type PluginInfo, type SkillsEnv } from './sources';

/** The file viewer reads this much of a file. */
export const VIEW_FILE_BYTES = 200 * 1024;
const PLUGIN_CACHE_MS = 60 * 1000;

const str = (v: unknown): string => {
  const s = typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ') : v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 500 ? `${s.slice(0, 500)}...` : s;
};

/** The origin the check rules (R1 to R3) see for a skill of a source. */
export function checkOriginOf(source: Pick<SkillSource, 'kind'>, skill: Skill): CheckOrigin {
  switch (source.kind) {
    case 'personal':
      return { kind: 'personal', manifestSource: skill.provenance?.manifestSource, creatorType: skill.provenance?.creatorType };
    case 'personal-pending':
      return { kind: 'pending' };
    case 'computer':
      return { kind: 'computer' };
    case 'plugin':
      return { kind: 'plugin', plugin: skill.provenance?.plugin, marketplace: skill.provenance?.marketplace, official: skill.provenance?.official };
    case 'org':
    case 'org-draft':
      return { kind: 'org' };
    default:
      return { kind: 'system' };
  }
}

export class SkillsService {
  private pluginCache = new Map<string, { at: number; list: PluginInfo[] | null }>();
  readonly records: SkillRecords;

  constructor(readonly env: SkillsEnv) {
    this.records = new SkillRecords(env.userDataDir);
  }

  /** `claude plugin list --json` for a folder, kept for a minute (the Skills view and the dialogs ask often). */
  async plugins(cwd?: string): Promise<PluginInfo[] | null> {
    const key = cwd ?? '';
    const hit = this.pluginCache.get(key);
    if (hit && this.env.now().getTime() - hit.at < PLUGIN_CACHE_MS) return hit.list;
    const list = await listPlugins(this.env, cwd);
    this.pluginCache.set(key, { at: this.env.now().getTime(), list });
    return list;
  }

  invalidatePlugins(): void {
    this.pluginCache.clear();
  }

  private deps(plugins: PluginInfo[] | null): OpsDeps {
    return { env: this.env, plugins };
  }

  private async depsFor(orgId: string): Promise<OpsDeps> {
    const org = typeof orgId === 'string' ? this.env.orgs().find((o) => o.id === orgId) : undefined;
    return this.deps(org ? await this.plugins(org.hqPath) : null);
  }

  // ---- Sources and skills ----

  async listSkillSources(): Promise<SkillSource[]> {
    return buildSources(this.env, await this.plugins());
  }

  private view(skill: Skill, source: Pick<SkillSource, 'kind'>, same?: 'personal' | 'computer'): SkillView {
    const origin = checkOriginOf(source, skill);
    const reasons = checkReasons({ files: skill.files, allowedTools: skill.allowedTools, origin });
    const check = computeCheckStatus({ reasons, trust: trustOf(origin), fingerprint: skill.hash, records: this.records.checksFor('claude', skill.ref) });
    const v: SkillView = { ...skill, check };
    if (same) v.sameNameIn = same;
    return v;
  }

  private sourceKind(sourceId: string): SkillSource['kind'] | null {
    if (sourceId === 'personal' || sourceId === 'personal-pending' || sourceId === 'computer') return sourceId;
    if (sourceId.startsWith('plugin:')) return 'plugin';
    if (sourceId.startsWith('org:')) return 'org';
    if (sourceId.startsWith('org-draft:')) return 'org-draft';
    return null;
  }

  async listSkills(sourceId: string): Promise<SourceSkills> {
    const kind = typeof sourceId === 'string' ? this.sourceKind(sourceId) : null;
    if (!kind) return { sourceId: String(sourceId), skills: [], error: 'unknownSource' };
    const plugins = kind === 'plugin' ? await this.plugins() : null;
    const r = listSourceSkills(this.env, sourceId, plugins);
    let same: Record<string, string> = {};
    if (kind === 'personal' || kind === 'computer') {
      const other = listSourceSkills(this.env, kind === 'personal' ? 'computer' : 'personal', null).skills;
      same = kind === 'personal' ? sameNameBetween(r.skills, other) : sameNameBetween(other, r.skills);
    }
    const out: SourceSkills = { sourceId, skills: r.skills.map((s) => this.view(s, { kind }, same[s.ref] as 'personal' | 'computer' | undefined)) };
    if (r.error) out.error = r.error;
    return out;
  }

  async getSkill(sourceId: string, name: string): Promise<SkillDetail | null> {
    const kind = typeof sourceId === 'string' && typeof name === 'string' ? this.sourceKind(sourceId) : null;
    if (!kind) return null;
    const plugins = kind === 'plugin' ? await this.plugins() : null;
    const list = listSourceSkills(this.env, sourceId, plugins).skills;
    const skill = list.find((s) => s.ref.slice(s.ref.lastIndexOf('/') + 1) === name);
    const loc = locateSkill(this.env, sourceId, name, plugins);
    if (!skill || !loc) return null;
    const md = readRegularFile(path.join(loc.dir, 'SKILL.md'), MAX_TEXT_READ);
    const text = md ? md.bytes.toString('utf8') : '';
    const fm = parseFrontmatter(text).data;
    return {
      skill: this.view(skill, { kind }),
      body: bodyOf(text),
      frontmatter: Object.keys(fm).map((key) => ({ key, value: str(fm[key]) })),
      bodyTruncated: !!md?.truncated,
    };
  }

  /** One file of a skill as text (first 200 KB) or, for a binary file, its type and size only. Only paths that are in the skill's own file list are read. */
  async readSkillFile(sourceId: string, name: string, relPath: string): Promise<SkillFileRead> {
    if (typeof sourceId !== 'string' || typeof name !== 'string' || typeof relPath !== 'string' || relPath.includes('\0')) return { ok: false, reason: 'notFound' };
    const kind = this.sourceKind(sourceId);
    if (!kind) return { ok: false, reason: 'notFound' };
    const plugins = kind === 'plugin' ? await this.plugins() : null;
    const loc = locateSkill(this.env, sourceId, name, plugins);
    if (!loc) return { ok: false, reason: 'notFound' };
    const walk = walkFolder(loc.dir);
    const f = walk.files.find((x) => x.path === relPath);
    if (!f) return { ok: false, reason: 'notFound' };
    const r = readRegularFile(f.abs, VIEW_FILE_BYTES);
    if (!r) return { ok: false, reason: 'unreadable' };
    const binary = looksBinary(r.bytes);
    const skill = scanSkillFolder({ dir: loc.dir, folderName: name, sourceId, ref: '' });
    const file = skill?.files.find((x) => x.path === relPath) ?? { path: relPath, size: f.size, isScript: false, binary };
    return { ok: true, path: relPath, size: f.size, binary, text: binary ? '' : r.bytes.toString('utf8'), truncated: r.truncated, file };
  }

  getSkillsAccount(): Promise<SkillsAccount> {
    return getSkillsAccount({ claudePath: this.env.claudePath(), run: this.env.run, configDir: this.env.configDir() });
  }

  // ---- Orgs ----

  async getOrgSkills(orgId: string): Promise<OrgSkills> {
    return getOrgSkills(await this.depsFor(orgId), orgId);
  }

  async connectSkill(req: ConnectRequest): Promise<ConnectResult> {
    if (!req || typeof req !== 'object') return { ok: false, reason: 'unknownOrg' };
    const r = connectSkill(await this.depsFor(req.orgId), req);
    return r;
  }

  async disconnectSkill(req: DisconnectRequest): Promise<DisconnectResult> {
    if (!req || typeof req !== 'object') return { ok: false, reason: 'unknownOrg' };
    return disconnectSkill(await this.depsFor(req.orgId), req);
  }

  async addDraftToOrg(orgId: string, name: string): Promise<SimpleResult> {
    return addDraftToOrg(this.deps(null), { orgId, name });
  }

  async deleteDraftFromOrg(orgId: string, name: string): Promise<SimpleResult> {
    return deleteDraftFromOrg(this.deps(null), { orgId, name });
  }

  async setRoleSkillMode(orgId: string, roleId: string, mode: RoleMode): Promise<SetModeResult> {
    return setRoleMode(this.deps(null), { orgId, roleId, mode });
  }

  async applySkillConnections(plan: ConnectionPlan[]): Promise<OrgApplyResult[]> {
    return applyConnections({ env: this.env }, plan, (hq) => this.plugins(hq));
  }

  async fixSkillDrift(orgId: string, roleId: string): Promise<SimpleResult> {
    const r = fixAgentFileFromRecord(this.deps(null), { orgId, roleId });
    return r.ok ? { ok: true } : r;
  }
}

export type { OrgInfo };
