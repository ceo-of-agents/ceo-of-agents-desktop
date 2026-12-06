// The Skills backend as one object for the IPC handlers: sources, skills with their check status, skill detail and files, the account
// line, an org's skills, and the org operations. Everything is read from the user's own files and CLI; nothing is ever run (a skill's
// scripts are only listed and shown as text). The renderer is not trusted: ids, names and paths are checked here before use.
import fs from 'node:fs';
import os from 'node:os';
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
  AllowResult,
  NewSkillRequest,
  NewSkillResult,
  SkillEditRead,
  SkillSaveResult,
  PluginToggleResult,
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
  SetModeResult,
  SimpleResult,
  SkillDetail,
  SkillFileRead,
  SkillsAccount,
  SkillView,
  SourceSkills,
} from '../../shared/skills-api';
import type { RoleMode } from '../../shared/skills-yaml';
import { PLUGIN_ID } from '../config';
import { getSkillsAccount } from './account';
import { CHECK_DEFAULT_MODEL, CHECK_TIMEOUT_MS, runCheckSession } from './check-run';
import { createNewSkill } from './create';
import { addDiscovered, loadCatalog, type DiscoverEntry } from './discover';
import { deletePendingSkill, requiredPluginIds, setPluginEnabled } from './detail-ops';
import { httpsFetcher, type Fetcher } from './download';
import { readForEdit, saveFile } from './edit';
import { ImportStages } from './import';
import { pendingOrigin } from './pending-origin';
import { bodyOf, parseFrontmatter } from './frontmatter';
import { addDraftToOrg, applyConnections, connectSkill, deleteDraftFromOrg, disconnectSkill, fixAgentFileFromRecord, setRoleMode, type OpsDeps } from './org-ops';
import { getOrgSkills } from './org-read';
import { SkillRecords, type PendingMeta } from './records';
import { MAX_TEXT_READ, looksBinary, readRegularFile, realInside, walkFolder } from './safe-fs';
import { fingerprintOfFolder, scanSkillFolder } from './scan';
import { buildSources, listPlugins, listSourceSkills, locateSkill, sameNameBetween, type OrgInfo, type PluginInfo, type SkillsEnv } from './sources';

/** The file viewer reads this much of a file. */
export const VIEW_FILE_BYTES = 200 * 1024;
const PLUGIN_CACHE_MS = 60 * 1000;

const str = (v: unknown): string => {
  const s = typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ') : v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 500 ? `${s.slice(0, 500)}...` : s;
};

const folderOfRef = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1);

/** The origin the check rules (R1 to R3) see for a skill of a source. */
export function checkOriginOf(source: Pick<SkillSource, 'kind'>, skill: Skill, pending?: PendingMeta): CheckOrigin {
  switch (source.kind) {
    case 'personal':
      return { kind: 'personal', manifestSource: skill.provenance?.manifestSource, creatorType: skill.provenance?.creatorType };
    case 'personal-pending':
      return pending ? pendingOrigin(pending, folderOfRef(skill.ref)).check : { kind: 'pending' };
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

/** What the service needs beyond the env for checks, imports and Discover. Everything is injectable for tests; the app fills them in `ipc.ts`. */
export interface SkillsExtras {
  fetcher?: Fetcher;
  /** The native "open folder" dialog. Without it a folder import is `canceled`. */
  pickFolder?: () => Promise<string | null>;
  /** Shows a file in the system's file manager (Finder, Explorer): `shell.showItemInFolder` in the app. Without it "Show in Finder" refuses. */
  reveal?: (file: string) => void;
  /** The id of the app's own org plugin, which is never turned off (default: the bundled plugin's id). */
  ownPluginId?: string;
  /** The model a check uses (`COA_MODEL` in development); null: the default small model. */
  model?: () => string | null;
  /** Where temporary folders go (default: the system's). */
  tmpRoot?: () => string;
  checkTimeoutMs?: number;
  /** The GitHub marketplaces Discover reads (`owner/repo`); default: `DISCOVER_GITHUB_MARKETPLACES`. */
  discoverGithub?: readonly string[];
}

type Located1 = { kind: SkillSource['kind']; skill: Skill; dir: string; root: string };

export class SkillsService {
  private pluginCache = new Map<string, { at: number; list: PluginInfo[] | null }>();
  readonly records: SkillRecords;
  readonly stages: ImportStages;
  private readonly fetcher: Fetcher;
  /** Checks running now, by check reference and fingerprint (a list read meanwhile says "Checking"). */
  private running = new Set<string>();
  private discoverIndex = new Map<string, DiscoverEntry>();

  constructor(readonly env: SkillsEnv, private readonly extras: SkillsExtras = {}) {
    this.records = new SkillRecords(env.userDataDir);
    this.fetcher = extras.fetcher ?? httpsFetcher;
    this.stages = new ImportStages({
      records: this.records,
      fetcher: this.fetcher,
      pickFolder: extras.pickFolder ?? (async () => null),
      tmpRoot: extras.tmpRoot ?? (() => os.tmpdir()),
      now: env.now,
    });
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

  /** The record of where a skill waiting to be added came from (a link, a folder, a directory); undefined for any other skill. */
  private pendingMetaOf(source: Pick<SkillSource, 'kind'>, skill: Skill): PendingMeta | undefined {
    return source.kind === 'personal-pending' ? this.records.getPendingMeta(folderOfRef(skill.ref)) : undefined;
  }

  /** The reference check records of this skill are kept under: the one recorded at import (`link/<url>`), else the skill's own. */
  private checkRefOf(skill: Skill, meta?: PendingMeta): string {
    return meta ? pendingOrigin(meta, folderOfRef(skill.ref)).ref : skill.ref;
  }

  private view(skill: Skill, source: Pick<SkillSource, 'kind'>, same?: 'personal' | 'computer'): SkillView {
    const meta = this.pendingMetaOf(source, skill);
    const origin = checkOriginOf(source, skill, meta);
    const ref = this.checkRefOf(skill, meta);
    const reasons = checkReasons({ files: skill.files, allowedTools: skill.allowedTools, origin });
    const check = computeCheckStatus({ reasons, trust: trustOf(origin), fingerprint: skill.hash, records: this.records.checksFor('claude', ref), running: this.running.has(`${ref}|${skill.hash}`) });
    const v: SkillView = { ...skill, check };
    if (same) v.sameNameIn = same;
    if (meta) v.importRef = ref;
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

  /** A text file of an org skill, a draft or a skill waiting to be added, for the editor (whole, 256 KB at most) with its version token. */
  async readSkillFileForEdit(sourceId: string, name: string, relPath: string): Promise<SkillEditRead> {
    return readForEdit(this.env, sourceId, name, relPath);
  }

  /** Saves one existing text file (see `saveFile`). Writes the working tree only; an org's chief of staff sends it. */
  async saveSkillFile(sourceId: string, name: string, relPath: string, text: string, version: string): Promise<SkillSaveResult> {
    return saveFile(this.env, sourceId, name, relPath, text, version);
  }

  /** "Write a new skill": a new folder in the waiting list with a `SKILL.md` built from the form. */
  async writeNewSkill(req: NewSkillRequest): Promise<NewSkillResult> {
    return createNewSkill(this.records, req);
  }

  getSkillsAccount(): Promise<SkillsAccount> {
    return getSkillsAccount({ claudePath: this.env.claudePath(), run: this.env.run, configDir: this.env.configDir() });
  }

  // ---- Detail actions: show in the file manager, plugin on and off, delete a waiting skill ----

  /**
   * "Show in Finder / Explorer" for a skill on this computer, an org's skill or a draft. The folder comes from the source and the
   * name, never from a path of the renderer; it must be a plain folder (no link) inside its source's root, and SKILL.md a plain file.
   * The injected `reveal` gets the SKILL.md file. The account, plugins and waiting skills have no folder to show.
   */
  async revealSkill(sourceId: string, name: string): Promise<SimpleResult> {
    try {
      const kind = typeof sourceId === 'string' && typeof name === 'string' ? this.sourceKind(sourceId) : null;
      if (!kind || !['computer', 'org', 'org-draft'].includes(kind)) return { ok: false, reason: 'unknownSource' };
      if (!this.extras.reveal) return { ok: false, reason: 'writeFailed' };
      const loc = locateSkill(this.env, sourceId, name, null);
      if (!loc) return { ok: false, reason: 'unknownSkill' };
      if (fs.lstatSync(loc.dir).isSymbolicLink() || !fs.lstatSync(loc.dir).isDirectory()) return { ok: false, reason: 'symlink' };
      if (!realInside(loc.root, loc.dir)) return { ok: false, reason: 'symlink' };
      // An org's folders must also lie inside its hq (a linked `.claude/skills` is refused).
      const hq = kind === 'computer' ? null : this.env.orgs().find((o) => o.id === sourceId.slice(sourceId.indexOf(':') + 1))?.hqPath;
      if (kind !== 'computer' && (!hq || !realInside(hq, loc.dir))) return { ok: false, reason: 'symlink' };
      const file = path.join(loc.dir, 'SKILL.md');
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink() || !st.isFile()) return { ok: false, reason: 'unknownSkill' };
      this.extras.reveal(file);
      return { ok: true };
    } catch {
      return { ok: false, reason: 'unknownSkill' };
    }
  }

  /** The ids of the installed plugins an org needs (the app's own plugin, or one a role's skills name): their "Turn plugin off" is refused. */
  async getRequiredPlugins(): Promise<string[]> {
    return requiredPluginIds(this.env, (await this.plugins()) ?? [], this.extras.ownPluginId ?? PLUGIN_ID);
  }

  /** "Turn plugin on/off" for the user scope. The id must be one the CLI lists; the list is read again first so it is current. */
  async setPluginEnabled(pluginId: string, enabled: boolean): Promise<PluginToggleResult> {
    this.invalidatePlugins();
    const r = await setPluginEnabled(this.env, await this.plugins(), pluginId, enabled, this.extras.ownPluginId ?? PLUGIN_ID);
    this.invalidatePlugins();
    return r;
  }

  /** Deletes a skill waiting to be added: this computer's copy only. */
  deletePendingSkill(name: string): SimpleResult {
    return deletePendingSkill(this.env, name);
  }

  // ---- Checks (spec 7.6) ----

  /** The skill of a source that can be checked (not an org's own, not a built-in one), with its folder. */
  private async locateForCheck(sourceId: string, name: string): Promise<Located1 | null> {
    const kind = typeof sourceId === 'string' && typeof name === 'string' ? this.sourceKind(sourceId) : null;
    if (!kind || !['personal', 'personal-pending', 'computer', 'plugin'].includes(kind)) return null;
    const plugins = kind === 'plugin' ? await this.plugins() : null;
    const skill = listSourceSkills(this.env, sourceId, plugins).skills.find((s) => folderOfRef(s.ref) === name);
    const loc = locateSkill(this.env, sourceId, name, plugins);
    return skill && loc ? { kind, skill, dir: loc.dir, root: loc.root } : null;
  }

  /** Runs the read-only check of one skill and stores the result for its fingerprint. Never runs the skill. */
  async runSkillCheck(sourceId: string, name: string): Promise<CheckRunResult> {
    try {
      const f = await this.locateForCheck(sourceId, name);
      if (!f) return { ok: false, reason: 'unknownSkill' };
      const meta = this.pendingMetaOf({ kind: f.kind }, f.skill);
      const origin = checkOriginOf({ kind: f.kind }, f.skill, meta);
      const reasons = checkReasons({ files: f.skill.files, allowedTools: f.skill.allowedTools, origin });
      if (trustOf(origin) || reasons.length === 0) return { ok: false, reason: 'notNeeded' };
      if (f.skill.hash === '' || f.skill.problems.length > 0) return { ok: false, reason: 'problems' };
      const ref = this.checkRefOf(f.skill, meta);
      const key = `${ref}|${f.skill.hash}`;
      if (this.running.has(key)) return { ok: false, reason: 'busy' };
      this.running.add(key);
      try {
        const out = await runCheckSession(
          { run: this.env.run, claudePath: this.env.claudePath(), model: this.extras.model?.() || CHECK_DEFAULT_MODEL, hqPaths: this.env.orgs().map((o) => o.hqPath), tmpRoot: this.extras.tmpRoot?.(), timeoutMs: this.extras.checkTimeoutMs ?? CHECK_TIMEOUT_MS },
          f.dir,
          f.root,
        );
        if (!out.ok) return { ok: false, reason: out.reason };
        // The result belongs to the content that was read: a skill edited meanwhile is not recorded as checked.
        if (fingerprintOfFolder(f.dir) !== f.skill.hash) return { ok: false, reason: 'changedDuring' };
        const record = { status: out.verdict === 'pass' ? ('passed' as const) : ('failed' as const), date: this.env.now().toISOString(), by: 'app-check' as const, fingerprint: f.skill.hash, summary: out.summary, findings: out.findings };
        return this.records.saveCheck('claude', ref, record) ? { ok: true, record } : { ok: false, reason: 'writeFailed' };
      } finally {
        this.running.delete(key);
      }
    } catch {
      return { ok: false, reason: 'commandFailed' };
    }
  }

  /** "Allow anyway": only for a skill whose current content failed its check. Recorded as `allowed`, by the user. */
  async allowSkillAnyway(sourceId: string, name: string): Promise<AllowResult> {
    try {
      const f = await this.locateForCheck(sourceId, name);
      if (!f) return { ok: false, reason: 'unknownSkill' };
      const meta = this.pendingMetaOf({ kind: f.kind }, f.skill);
      const ref = this.checkRefOf(f.skill, meta);
      const failed = this.records.checksFor('claude', ref).find((r) => r.fingerprint === f.skill.hash && r.status === 'failed');
      if (!failed || fingerprintOfFolder(f.dir) !== f.skill.hash) return { ok: false, reason: 'notFailed' };
      const record = { ...failed, status: 'allowed' as const, by: 'user' as const, date: this.env.now().toISOString() };
      return this.records.saveCheck('claude', ref, record) ? { ok: true, record } : { ok: false, reason: 'writeFailed' };
    } catch {
      return { ok: false, reason: 'writeFailed' };
    }
  }

  // ---- Imports (spec 9) and Discover ----

  importSkillsFromFolder(): Promise<ImportStageResult> {
    return this.stages.fromFolder().catch(() => ({ ok: false as const, reason: 'unreadable' as const }));
  }

  importSkillsFromLink(url: string): Promise<ImportStageResult> {
    return typeof url === 'string' ? this.stages.fromLink(url).catch(() => ({ ok: false as const, reason: 'network' as const })) : Promise.resolve({ ok: false as const, reason: 'notALink' as const });
  }

  commitSkillImport(stage: string, ids: string[]): ImportCommitResult {
    try {
      return this.stages.commit(stage, ids);
    } catch {
      return { ok: false, reason: 'writeFailed' };
    }
  }

  cancelSkillImport(stage: string): void {
    this.stages.cancel(stage);
  }

  /** The Discover catalog. Network happens only here: the CLI's list, and the GitHub marketplace files that are not in the cache or are named in `refresh`. */
  async getDiscover(refresh: string[] = []): Promise<DiscoverCatalog> {
    const r = await loadCatalog(
      { records: this.records, run: this.env.run, claudePath: this.env.claudePath, configDir: this.env.configDir, fetcher: this.fetcher, now: this.env.now, github: this.extras.discoverGithub },
      Array.isArray(refresh) ? refresh.filter((x): x is string => typeof x === 'string') : [],
    );
    this.discoverIndex = r.index;
    return r.catalog;
  }

  async addDiscoveredSkill(key: string): Promise<DiscoverAddResult> {
    const e = typeof key === 'string' ? this.discoverIndex.get(key) : undefined;
    if (!e) return { ok: false, reason: 'unknownResult' };
    try {
      return await addDiscovered({ fetcher: this.fetcher, stages: this.stages, now: this.env.now }, e);
    } catch {
      return { ok: false, reason: 'writeFailed' };
    }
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
