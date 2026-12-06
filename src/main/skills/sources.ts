// Skill sources, each read on its own and never throwing (a failing source is a per-source `error` code, the others are not affected):
//   personal          `<config dir>/skills/synced/<bucket>/manifest.json` and the skills it lists (the account's skills, synced one way by
//                     Claude Code). The bucket folder name is account-scoped: it is never put in any returned value, `root` is null.
//   computer          `<config dir>/skills/<name>/` (not `synced`)
//   plugin            `claude plugin list --json`, then `<installPath>/skills/<name>/`
//   org               `<hq>/.claude/skills/<name>/`
//   org-draft         `<hq>/company/skill-drafts/<name>/`
//   personal-pending  `<userData>/skills/pending/<name>/` (prepared on this computer, waiting to be added to the account)
// The manifest format was read from engineering's notes (`{lastUpdated, skills: [{skillId, name, description, source, updatedAt, creatorType?}]}`);
// it is parsed defensively (an array or an object of entries, folder found by name or by skillId, directly or under `skills/`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dict, own } from '../../shared/own';
import { isTrustedSource, marketplaceRepoOf, type Skill, type SkillProvenance, type SkillSource } from '../../shared/skills';
import { t } from '../../shared/strings';
import { userConfigDir } from '../hq/user-agent';
import { run as defaultRun, type Runner } from '../system/exec';
import { realpathOrSame } from './paths';
import { listSkillDirs, scanRoot, scanSkillFolder } from './scan';
import { SkillRecords } from './records';
import { readRegularFile } from './safe-fs';

export interface OrgInfo {
  id: string;
  name: string;
  hqPath: string;
}

/** What the sources need from the app. Everything is injectable for tests. */
export interface SkillsEnv {
  /** Claude Code's user config folder (`CLAUDE_CONFIG_DIR` or `~/.claude`). */
  configDir: () => string;
  /** The app's data folder (`<userData>`). */
  userDataDir: string;
  run: Runner;
  claudePath: () => string;
  orgs: () => OrgInfo[];
  now: () => Date;
}

export function defaultEnv(userDataDir: string, orgs: () => OrgInfo[], claudePath: () => string = () => 'claude'): SkillsEnv {
  return { configDir: () => userConfigDir(), userDataDir, run: defaultRun, claudePath, orgs, now: () => new Date() };
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, max = 2000): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined);
const safeSegment = (s: string): boolean => s !== '' && s !== '.' && s !== '..' && !/[\\/\0]/.test(s);

// ---- Personal area (account manifests) ---------------------------------------------------------------------------

export interface ManifestEntry {
  name: string;
  skillId?: string;
  description?: string;
  source?: string;
  updatedAt?: string;
  creatorType?: string;
}

/** Entries of a bucket's `manifest.json`; never throws, an unusable file gives none. */
export function parseManifest(raw: string): ManifestEntry[] {
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = own(obj(doc), 'skills');
  const items: unknown[] = Array.isArray(list) ? list : Object.values(obj(list));
  const out: ManifestEntry[] = [];
  for (const it of items.slice(0, 1000)) {
    const o = obj(it);
    const name = text(own(o, 'name'), 200);
    if (!name) continue;
    const e: ManifestEntry = { name };
    for (const [k, key] of [['skillId', 'skillId'], ['description', 'description'], ['source', 'source'], ['updatedAt', 'updatedAt'], ['creatorType', 'creatorType']] as const) {
      const v = text(own(o, key));
      if (v) e[k] = v;
    }
    out.push(e);
  }
  return out;
}

interface Bucket {
  dir: string;
  entries: ManifestEntry[];
}

/** The account buckets (internal: the folder names never leave this module). Null when the synced folder cannot be read. */
function readBuckets(configDir: string): Bucket[] | null {
  const synced = path.join(configDir, 'skills', 'synced');
  const names = listSkillDirs(synced);
  if (!names.ok) return null;
  const buckets: Bucket[] = [];
  for (const name of names.dirs) {
    const dir = path.join(synced, name);
    try {
      if (!fs.lstatSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    const m = readRegularFile(path.join(dir, 'manifest.json'), 1024 * 1024);
    if (!m || m.truncated) continue;
    buckets.push({ dir, entries: parseManifest(m.bytes.toString('utf8')) });
  }
  return buckets;
}

function bucketSkillDir(b: Bucket, e: ManifestEntry): string | null {
  for (const id of [e.name, e.skillId]) {
    if (!id || !safeSegment(id)) continue;
    for (const dir of [path.join(b.dir, id), path.join(b.dir, 'skills', id)]) {
      try {
        if (fs.lstatSync(path.join(dir, 'SKILL.md')).isFile() && fs.lstatSync(dir).isDirectory()) return dir;
      } catch {
        // not here
      }
    }
  }
  return null;
}

export function listPersonal(configDir: string): { skills: Skill[]; error?: string } {
  const buckets = readBuckets(configDir);
  if (!buckets) return { skills: [], error: 'unreadable' };
  const skills: Skill[] = [];
  const seen = new Set<string>();
  for (const b of buckets) {
    for (const e of b.entries) {
      if (seen.has(e.name)) continue;
      seen.add(e.name);
      const provenance: SkillProvenance = {};
      if (e.source) provenance.manifestSource = e.source;
      if (e.creatorType) provenance.creatorType = e.creatorType;
      if (e.updatedAt) provenance.updatedAt = e.updatedAt;
      const dir = bucketSkillDir(b, e);
      const ref = `personal/${e.name}`;
      const s = dir
        ? scanSkillFolder({ dir, folderName: path.basename(dir), sourceId: 'personal', ref, provenance, expected: true, updatedAt: e.updatedAt, fallback: { name: e.name, description: e.description } })
        : null;
      // A manifest entry whose folder is missing still lists, with a problem (no path is known or shown).
      skills.push(s ?? { ref, sourceId: 'personal', name: e.name, description: e.description ?? '', invocation: 'auto-and-named', allowedTools: [], files: [], hasScripts: false, hash: '', sizeBytes: 0, tokenEstimate: 0, problems: ['unreadable'], provenance });
    }
  }
  return { skills: skills.sort((a, b) => a.name.localeCompare(b.name)) };
}

/** The folder of an account skill (internal use: reading and copying; never returned to the renderer). */
export function locatePersonal(configDir: string, name: string): { dir: string; root: string } | null {
  const buckets = readBuckets(configDir);
  for (const b of buckets ?? []) {
    const e = b.entries.find((x) => x.name === name);
    const dir = e ? bucketSkillDir(b, e) : null;
    if (dir) return { dir, root: b.dir };
  }
  return null;
}

/** The manifest facts of one account skill (for the origin record: `updatedAt`). */
export function personalManifestEntry(configDir: string, name: string): ManifestEntry | null {
  for (const b of readBuckets(configDir) ?? []) {
    const e = b.entries.find((x) => x.name === name);
    if (e) return e;
  }
  return null;
}

// ---- Plugins -----------------------------------------------------------------------------------------------------

export interface PluginInfo {
  /** `name@marketplace`. */
  id: string;
  name: string;
  marketplace: string;
  version?: string;
  installPath: string;
  scope: string;
  enabled: boolean;
  projectPath?: string;
  official: boolean;
}

/**
 * Marketplace name -> verified GitHub repo (`owner/repo`, lowercase), from Claude Code's `<configDir>/plugins/known_marketplaces.json`.
 * Entries whose source is not a GitHub repo are left out. A missing or invalid file gives an empty map.
 */
export function readKnownMarketplaces(configDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const f = readRegularFile(path.join(configDir, 'plugins', 'known_marketplaces.json'), 1024 * 1024);
  if (!f || f.truncated) return out;
  let doc: unknown;
  try {
    doc = JSON.parse(f.bytes.toString('utf8'));
  } catch {
    return out;
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return out;
  for (const name of Object.keys(doc).slice(0, 1000)) {
    const repo = marketplaceRepoOf(own(obj(own(doc as Record<string, unknown>, name)), 'source'));
    if (repo) out.set(name, repo);
  }
  return out;
}

/** Parses the JSON of `claude plugin list --json` (`official` comes from the marketplace's verified source in `markets`, never from names); entries without an id or an absolute install path are dropped. */
export function parsePluginList(raw: string, markets: ReadonlyMap<string, string> = new Map()): PluginInfo[] | null {
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(doc)) return null;
  const out: PluginInfo[] = [];
  for (const it of doc) {
    const o = obj(it);
    const id = text(own(o, 'id'), 300);
    const installPath = text(own(o, 'installPath'), 4096);
    if (!id || !installPath || !path.isAbsolute(installPath)) continue;
    const at = id.lastIndexOf('@');
    const name = at > 0 ? id.slice(0, at) : id;
    const marketplace = at > 0 ? id.slice(at + 1) : '';
    const info: PluginInfo = { id, name, marketplace, installPath, scope: text(own(o, 'scope'), 40) ?? 'user', enabled: own(o, 'enabled') !== false, official: isTrustedSource(name, markets.get(marketplace)) };
    const version = text(own(o, 'version'), 100);
    if (version) info.version = version;
    const projectPath = text(own(o, 'projectPath'), 4096);
    if (projectPath) info.projectPath = projectPath;
    out.push(info);
  }
  return out;
}

/** The installed plugins via the user's own CLI; `cwd` decides which project and local scopes show. Null when the command fails. */
export async function listPlugins(env: SkillsEnv, cwd: string = os.tmpdir()): Promise<PluginInfo[] | null> {
  try {
    const r = await env.run(env.claudePath(), ['plugin', 'list', '--json'], { cwd, timeoutMs: 30000 });
    if (r.error || r.code !== 0) return null;
    return parsePluginList(r.stdout, readKnownMarketplaces(env.configDir()));
  } catch {
    return null;
  }
}

/**
 * Whether a plugin is already part of the org on every computer: enabled at project scope for this hq (or local scope, or managed or
 * built-in). A user-scope plugin does not load in app chats, so its skills are copied into the org instead.
 */
export function pluginLoadedInOrg(plugins: readonly PluginInfo[], pluginName: string, hqPath: string): boolean {
  const hq = realpathOrSame(hqPath);
  return plugins.some((p) => {
    if (p.name !== pluginName || !p.enabled) return false;
    if (p.scope === 'managed' || p.scope === 'builtin') return true;
    return (p.scope === 'project' || p.scope === 'local') && !!p.projectPath && realpathOrSame(p.projectPath) === hq;
  });
}

const pluginSkillsRoot = (p: PluginInfo): string => path.join(p.installPath, 'skills');

function pluginProvenance(p: PluginInfo): SkillProvenance {
  const prov: SkillProvenance = { plugin: p.name, marketplace: p.marketplace, official: p.official };
  if (p.version) prov.pluginVersion = p.version;
  return prov;
}

// ---- Source list and skills per source ---------------------------------------------------------------------------

export const sourceId = {
  personal: 'personal',
  pending: 'personal-pending',
  computer: 'computer',
  plugin: (id: string) => `plugin:${id}`,
  org: (orgId: string) => `org:${orgId}`,
  draft: (orgId: string) => `org-draft:${orgId}`,
};

/** The sources, in display order. `plugins` is the CLI's list (null: the plugin source is left out with an error entry). */
export function buildSources(env: SkillsEnv, plugins: PluginInfo[] | null): SkillSource[] {
  const records = new SkillRecords(env.userDataDir);
  const sources: SkillSource[] = [
    { id: 'personal', provider: 'claude', kind: 'personal', label: t('skills.source.personal'), root: null, readOnly: true, canToggle: false },
    { id: 'personal-pending', provider: 'claude', kind: 'personal-pending', label: t('skills.source.pending'), root: records.pendingDir, readOnly: false, canToggle: false },
    { id: 'computer', provider: 'claude', kind: 'computer', label: t('skills.source.computer'), root: path.join(env.configDir(), 'skills'), readOnly: true, canToggle: false },
  ];
  const seen = new Set<string>();
  for (const p of plugins ?? []) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const userScope = (plugins ?? []).find((x) => x.id === p.id && x.scope === 'user') ?? p;
    sources.push({ id: sourceId.plugin(p.id), provider: 'claude', kind: 'plugin', label: t('skills.source.plugin', { name: p.name }), root: pluginSkillsRoot(p), readOnly: true, canToggle: true, pluginId: p.id, pluginEnabled: userScope.enabled });
  }
  if (plugins === null) sources.push({ id: 'plugins', provider: 'claude', kind: 'plugin', label: t('skills.source.plugins'), root: null, readOnly: true, canToggle: false, error: 'commandFailed' });
  for (const o of env.orgs()) {
    sources.push({ id: sourceId.org(o.id), provider: 'claude', kind: 'org', label: t('skills.source.org', { name: o.name }), root: path.join(o.hqPath, '.claude', 'skills'), readOnly: false, canToggle: false, orgId: o.id });
    sources.push({ id: sourceId.draft(o.id), provider: 'claude', kind: 'org-draft', label: t('skills.source.draft', { name: o.name }), root: path.join(o.hqPath, 'company', 'skill-drafts'), readOnly: false, canToggle: false, orgId: o.id });
  }
  return sources;
}

/** Where a skill's folder is (for reading and copying; never sent to the renderer) and the root it must lie in. */
export interface Located {
  dir: string;
  root: string;
}

/** Resolves a source id and a skill name to its folder. Null for an unknown source or a missing skill. */
export function locateSkill(env: SkillsEnv, sourceIdValue: string, name: string, plugins: PluginInfo[] | null): Located | null {
  if (!safeSegment(name)) return null;
  const rootOf = (root: string): Located | null => {
    const dir = path.join(root, name);
    try {
      return fs.lstatSync(dir).isDirectory() || fs.lstatSync(dir).isSymbolicLink() ? { dir, root } : null;
    } catch {
      return null;
    }
  };
  if (sourceIdValue === 'personal') return locatePersonal(env.configDir(), name);
  if (sourceIdValue === 'personal-pending') return rootOf(new SkillRecords(env.userDataDir).pendingDir);
  if (sourceIdValue === 'computer') return name === 'synced' ? null : rootOf(path.join(env.configDir(), 'skills'));
  if (sourceIdValue.startsWith('plugin:')) {
    const p = (plugins ?? []).find((x) => x.id === sourceIdValue.slice('plugin:'.length));
    return p ? rootOf(pluginSkillsRoot(p)) : null;
  }
  const org = (id: string) => env.orgs().find((o) => o.id === id);
  if (sourceIdValue.startsWith('org:')) {
    const o = org(sourceIdValue.slice(4));
    return o ? rootOf(path.join(o.hqPath, '.claude', 'skills')) : null;
  }
  if (sourceIdValue.startsWith('org-draft:')) {
    const o = org(sourceIdValue.slice('org-draft:'.length));
    return o ? rootOf(path.join(o.hqPath, 'company', 'skill-drafts')) : null;
  }
  return null;
}

/** The skills of one source. Never throws; a source that cannot be read gives `error`. */
export function listSourceSkills(env: SkillsEnv, sourceIdValue: string, plugins: PluginInfo[] | null): { skills: Skill[]; error?: string } {
  try {
    if (sourceIdValue === 'personal') return listPersonal(env.configDir());
    if (sourceIdValue === 'personal-pending') return scanRoot(new SkillRecords(env.userDataDir).pendingDir, sourceIdValue, (f) => `personal/${f}`);
    if (sourceIdValue === 'computer') {
      const root = path.join(env.configDir(), 'skills');
      const r = scanRoot(root, sourceIdValue, (f) => `computer/${f}`);
      return { ...r, skills: r.skills.filter((s) => s.ref !== 'computer/synced') };
    }
    if (sourceIdValue.startsWith('plugin:')) {
      const p = (plugins ?? []).find((x) => x.id === sourceIdValue.slice('plugin:'.length));
      if (!p) return { skills: [], error: plugins === null ? 'commandFailed' : 'unknownSource' };
      return scanRoot(pluginSkillsRoot(p), sourceIdValue, (f) => `plugin/${p.name}/${f}`, pluginProvenance(p));
    }
    const orgSource = sourceIdValue.startsWith('org:') ? 'org' : sourceIdValue.startsWith('org-draft:') ? 'draft' : null;
    if (orgSource) {
      const id = sourceIdValue.slice(orgSource === 'org' ? 4 : 'org-draft:'.length);
      const o = env.orgs().find((x) => x.id === id);
      if (!o) return { skills: [], error: 'unknownSource' };
      const root = orgSource === 'org' ? path.join(o.hqPath, '.claude', 'skills') : path.join(o.hqPath, 'company', 'skill-drafts');
      return scanRoot(root, sourceIdValue, (f) => `org/${f}`);
    }
    return { skills: [], error: 'unknownSource' };
  } catch {
    return { skills: [], error: 'unreadable' };
  }
}

/** Names that exist both in the personal area and on this computer (information on both). */
export function sameNameBetween(personal: readonly Skill[], computer: readonly Skill[]): Record<string, string> {
  const out = dict<string>();
  const c = new Set(computer.map((s) => s.name));
  const p = new Set(personal.map((s) => s.name));
  for (const s of personal) if (c.has(s.name)) out[s.ref] = 'computer';
  for (const s of computer) if (p.has(s.name)) out[s.ref] = 'personal';
  return out;
}
