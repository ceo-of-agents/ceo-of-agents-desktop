// Discover: skills the user does not have yet (spec section 4, engineering test T9). Two kinds of directory, nothing else:
//   1. the marketplaces this computer knows, from `claude plugin list --available --json` through the injected Runner;
//   2. the `.claude-plugin/marketplace.json` of a few public GitHub marketplaces the user has not added, fetched as raw files
//      from raw.githubusercontent.com (never the GitHub API) and cached in `<userData>/skills/discover-cache/` for 24 hours.
// The catalog is built only when the user opens Discover or presses "Try again": no background calls. The search box filters it
// locally. "Add" downloads the plugin's (or skill's) folder pinned to a commit into the waiting list WITHOUT installing any plugin and
// without touching the user's Claude config; nothing is connected.
import os from 'node:os';
import path from 'node:path';
import { own } from '../../shared/own';
import { isTrustedSource } from '../../shared/skills';
import type { AddedSkill, DirectoryState, DiscoverAddResult, DiscoverCatalog, DiscoverErrorCode, DiscoverResult } from '../../shared/skills-api';
import { t } from '../../shared/strings';
import { listEntryPaths, safeRelPath } from './archive';
import { downloadRepoAt, unpackInto, type Fetcher } from './download';
import { slug, skillDirsFromPaths, type Found, type ImportStages } from './import';
import type { SkillRecords } from './records';
import { readJsonFile, writeFileAtomic } from './safe-fs';
import { readKnownMarketplaces } from './sources';
import type { Runner } from '../system/exec';

/** Public GitHub marketplaces searched when the user has not added them. skills.sh and other directories are not searched. */
export const DISCOVER_GITHUB_MARKETPLACES: readonly string[] = ['anthropics/skills', 'obra/superpowers-marketplace'];
export const DISCOVER_TTL_MS = 24 * 60 * 60 * 1000;
export const MARKETPLACE_MAX_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;
const LIST_TIMEOUT_MS = 90_000;
const DESCRIPTION_MAX = 300;

/** Where a result's files are, pinned. `path` is below the repository root (`''` for the root). */
export interface PinSource {
  owner: string;
  repo: string;
  ref?: string;
  sha?: string;
  path: string;
  /** Skill folders the plugin declares, relative to `path`. */
  skills?: string[];
}

export interface DiscoverEntry extends DiscoverResult {
  pin: PinSource | null;
  /** The marketplace name (what the check rules call the marketplace). */
  marketplace: string;
  /** The plugin's name. */
  plugin: string;
  official: boolean;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, max = 300): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined);
const SHA = /^[0-9a-f]{40}$/;

/** `owner` and `repo` of a GitHub repository address (an https URL, with or without `.git`), or null. */
export function githubRepoOf(url: string): { owner: string; repo: string } | null {
  const m = /^https:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}

const relPathOf = (v: unknown): string | null => (typeof v === 'string' ? safeRelPath(v) : null);

/** The pinned source of a plugin entry (a marketplace file's or the CLI's `source`). A string is a path in the marketplace's own repository. Null: not downloadable from here. */
export function pinOf(source: unknown, home: { owner: string; repo: string } | null, declared?: unknown): PinSource | null {
  let pin: PinSource | null = null;
  if (typeof source === 'string') {
    const p = relPathOf(source);
    if (p !== null && home) pin = { owner: home.owner, repo: home.repo, path: p };
  } else {
    const s = obj(source);
    const kind = text(own(s, 'source'), 40);
    const sha = text(own(s, 'sha'), 80);
    const ref = text(own(s, 'ref'), 200);
    const extra = { ...(sha && SHA.test(sha) ? { sha } : {}), ...(ref ? { ref } : {}) };
    if (kind === 'github') {
      const repo = text(own(s, 'repo'), 200);
      const m = repo ? /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repo) : null;
      if (m) pin = { owner: m[1], repo: m[2], path: '', ...extra };
    } else if (kind === 'url' || kind === 'git-subdir') {
      const g = githubRepoOf(text(own(s, 'url'), 500) ?? '');
      const p = kind === 'git-subdir' ? relPathOf(own(s, 'path')) : '';
      if (g && p !== null) pin = { owner: g.owner, repo: g.repo, path: p, ...extra };
    }
  }
  if (pin && declared !== undefined) {
    const list = (Array.isArray(declared) ? declared : [declared]).map(relPathOf).filter((x): x is string => !!x);
    if (list.length > 0) pin.skills = list.slice(0, 200);
  }
  return pin;
}

/**
 * Official only when the catalog's VERIFIED repository (never a name declared in a file) is trusted for the plugin, and, when the files
 * come from a pinned repository, that repository is trusted too: a trusted catalog may list a plugin hosted in someone else's repository.
 */
const isOfficial = (plugin: string, verified: string | null, pin: PinSource | null): boolean =>
  isTrustedSource(plugin, verified) && (pin === null || isTrustedSource(plugin, `${pin.owner}/${pin.repo}`));

/** `marketplace` is the display name only; `verified` is the `owner/repo` the catalog really comes from (null: unknown). */
function entryOf(o: Record<string, unknown>, dir: { id: string; label: string }, marketplace: string, verified: string | null, home: { owner: string; repo: string } | null, idOverride?: string): DiscoverEntry | null {
  const name = text(own(o, 'name'), 120);
  if (!name) return null;
  const pin = pinOf(own(o, 'source'), home, own(o, 'skills'));
  const official = isOfficial(name, verified, pin);
  const e: DiscoverEntry = {
    key: `${dir.id}|${idOverride ?? name}`,
    name,
    description: text(own(o, 'description'), DESCRIPTION_MAX) ?? '',
    directory: dir.label,
    directoryId: dir.id,
    check: official ? 'provider' : 'needed',
    addable: pin !== null,
    pin,
    marketplace,
    plugin: /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ? name : slug(name),
    official,
  };
  const version = text(own(o, 'version'), 60);
  if (version) e.version = version;
  const license = text(own(o, 'license'), 80);
  if (license) e.license = license;
  const count = own(o, 'installCount');
  if (typeof count === 'number' && Number.isFinite(count) && count >= 0) e.installCount = Math.floor(count);
  return e;
}

/** The plugins of `claude plugin list --available --json`, each in a directory of its marketplace's name. Null when the output is not what is expected. */
export function parseAvailable(stdout: string, markets: ReadonlyMap<string, string> = new Map()): DiscoverEntry[] | null {
  let doc: unknown;
  try {
    doc = JSON.parse(stdout);
  } catch {
    return null;
  }
  const avail = own(obj(doc), 'available');
  if (!Array.isArray(avail)) return null;
  const out: DiscoverEntry[] = [];
  for (const raw of avail) {
    const o = obj(raw);
    const market = text(own(o, 'marketplaceName'), 120);
    const id = text(own(o, 'pluginId'), 300);
    if (!market) continue;
    const e = entryOf(o, { id: `local:${market}`, label: market }, market, markets.get(market) ?? null, null, id);
    if (e) out.push(e);
  }
  return out;
}

/** The plugins of a `marketplace.json` of a GitHub repository (`owner/repo`); null when it is not a marketplace file. */
export function parseMarketplace(body: string, repoSlug: string): { name: string; entries: DiscoverEntry[] } | null {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    return null;
  }
  const d = obj(doc);
  const name = text(own(d, 'name'), 120);
  const plugins = own(d, 'plugins');
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repoSlug);
  if (!name || !Array.isArray(plugins) || !m) return null;
  const home = { owner: m[1], repo: m[2] };
  const dir = { id: `github:${repoSlug}`, label: repoSlug };
  const entries: DiscoverEntry[] = [];
  for (const p of plugins) {
    const e = entryOf(obj(p), dir, name, repoSlug.toLowerCase(), home);
    if (e) entries.push(e);
  }
  return { name, entries };
}

// ---- Cache -------------------------------------------------------------------------------------------------------

const cacheFile = (records: SkillRecords, repoSlug: string): string | null => (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoSlug) ? path.join(records.discoverCacheDir, `${repoSlug.replace('/', '__')}.json`) : null);

export function readCache(records: SkillRecords, repoSlug: string): { fetchedAt: string; body: string } | null {
  const f = cacheFile(records, repoSlug);
  if (!f) return null;
  const o = obj(readJsonFile<unknown>(f, null, MARKETPLACE_MAX_BYTES + 4096));
  const fetchedAt = text(own(o, 'fetchedAt'), 40);
  const body = own(o, 'body');
  return fetchedAt && typeof body === 'string' && !Number.isNaN(Date.parse(fetchedAt)) ? { fetchedAt, body } : null;
}

export function writeCache(records: SkillRecords, repoSlug: string, fetchedAt: string, body: string): void {
  const f = cacheFile(records, repoSlug);
  if (f) writeFileAtomic(f, JSON.stringify({ version: 1, fetchedAt, body }));
}

// ---- Catalog -----------------------------------------------------------------------------------------------------

export interface DiscoverDeps {
  records: SkillRecords;
  run: Runner;
  claudePath: () => string;
  /** Claude Code's config folder, where the known marketplaces (and their verified sources) are read. Missing: nothing is verified. */
  configDir?: () => string;
  fetcher: Fetcher;
  now: () => Date;
  ttlMs?: number;
  /** Directories to search on GitHub (default: `DISCOVER_GITHUB_MARKETPLACES`). */
  github?: readonly string[];
}

const toCode = (r: string): DiscoverErrorCode => (r === 'notHttps' || r === 'badHost' ? 'network' : (r as DiscoverErrorCode));

/**
 * The whole catalog: the CLI's list first, then each GitHub marketplace the user has not added (by name), from the cache while it is
 * younger than the TTL and `refresh` does not name it, else fetched. A directory that fails is a `DirectoryState` with its error, and
 * its older cache (when there is one) still gives results. Never throws. `index` maps a result's key to what "Add" needs.
 */
export async function loadCatalog(deps: DiscoverDeps, refresh: readonly string[] = []): Promise<{ catalog: DiscoverCatalog; index: Map<string, DiscoverEntry> }> {
  const directories: DirectoryState[] = [];
  const entries: DiscoverEntry[] = [];

  const marketNames = new Set<string>();
  try {
    const r = await deps.run(deps.claudePath(), ['plugin', 'list', '--available', '--json'], { cwd: os.tmpdir(), timeoutMs: LIST_TIMEOUT_MS });
    const parsed = r.error || r.code !== 0 ? null : parseAvailable(r.stdout, deps.configDir ? readKnownMarketplaces(deps.configDir()) : new Map());
    if (!parsed) directories.push({ id: 'local', label: t('skills.discover.dir.local'), ok: false, error: { code: 'commandFailed' }, count: 0 });
    else {
      const per = new Map<string, number>();
      for (const e of parsed) {
        per.set(e.directory, (per.get(e.directory) ?? 0) + 1);
        marketNames.add(e.marketplace);
      }
      for (const [label, count] of per) directories.push({ id: `local:${label}`, label, ok: true, count });
      entries.push(...parsed);
    }
  } catch {
    directories.push({ id: 'local', label: t('skills.discover.dir.local'), ok: false, error: { code: 'commandFailed' }, count: 0 });
  }

  const ttl = deps.ttlMs ?? DISCOVER_TTL_MS;
  for (const repo of deps.github ?? DISCOVER_GITHUB_MARKETPLACES) {
    const id = `github:${repo}`;
    const cached = readCache(deps.records, repo);
    const fresh = !!cached && deps.now().getTime() - Date.parse(cached.fetchedAt) < ttl && !refresh.includes(id);
    let body: string | null = null;
    let fetchedAt: string | undefined;
    let error: DirectoryState['error'];
    let stale = false;
    if (fresh && cached) {
      body = cached.body;
      fetchedAt = cached.fetchedAt;
    } else {
      const res = await deps.fetcher(`https://raw.githubusercontent.com/${repo}/HEAD/.claude-plugin/marketplace.json`, { maxBytes: MARKETPLACE_MAX_BYTES, timeoutMs: FETCH_TIMEOUT_MS });
      if (res.ok) {
        const txt = res.bytes.toString('utf8');
        if (parseMarketplace(txt, repo)) {
          body = txt;
          fetchedAt = deps.now().toISOString();
          writeCache(deps.records, repo, fetchedAt, txt);
        } else error = { code: 'badFile' };
      } else error = { code: toCode(res.reason), ...(res.status ? { status: res.status } : {}) };
      if (body === null && cached) {
        body = cached.body;
        fetchedAt = cached.fetchedAt;
        stale = true;
      }
    }
    const parsed = body !== null ? parseMarketplace(body, repo) : null;
    // A marketplace the user already added shows through the CLI's list: not shown twice.
    if (parsed && !error && marketNames.has(parsed.name)) continue;
    if (parsed) entries.push(...parsed.entries);
    const state: DirectoryState = { id, label: repo, ok: !error, count: parsed?.entries.length ?? 0 };
    if (error) state.error = error;
    if (stale) state.stale = true;
    if (fetchedAt) state.fetchedAt = fetchedAt;
    directories.push(state);
  }

  const index = new Map<string, DiscoverEntry>();
  for (const e of entries) if (!index.has(e.key)) index.set(e.key, e);
  const results: DiscoverResult[] = [...index.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ pin: _pin, marketplace: _m, plugin: _p, official: _o, ...pub }) => pub);
  return { catalog: { directories, results }, index };
}

// ---- Add ---------------------------------------------------------------------------------------------------------

export interface AddDeps {
  fetcher: Fetcher;
  stages: ImportStages;
  now: () => Date;
}

const join = (...parts: string[]): string => parts.filter((p) => p !== '').join('/');

/**
 * Brings a result in, pinned: downloads the repository at `sha` (else `ref`, else its default branch), keeps only the plugin's skill
 * folders (the folder itself when it holds a SKILL.md, else the declared skills, else `skills/<name>/SKILL.md`), copies each into the
 * waiting list and records the commit and the content fingerprint. No plugin is installed and no Claude config is touched.
 */
export async function addDiscovered(deps: AddDeps, e: DiscoverEntry): Promise<DiscoverAddResult> {
  const pin = e.pin;
  if (!pin || !e.addable) return { ok: false, reason: 'notAddable' };
  const dl = await downloadRepoAt(pin.owner, pin.repo, pin.sha ?? pin.ref ?? 'HEAD', deps.fetcher);
  if (!dl.ok) return { ok: false, reason: dl.reason };
  const d = dl.value;
  const listed = listEntryPaths(d.info, d.strip);
  if (!listed.ok) return { ok: false, reason: listed.error };
  const paths = new Set(listed.paths);
  const root = pin.path;
  let dirs: string[];
  if (paths.has(join(root, 'SKILL.md'))) dirs = [root];
  else if (pin.skills && pin.skills.length > 0) dirs = pin.skills.map((s) => join(root, s)).filter((s) => paths.has(join(s, 'SKILL.md')));
  else dirs = skillDirsFromPaths(listed.paths, join(root, 'skills'), 2);
  if (dirs.length === 0) return { ok: false, reason: 'noSkills' };
  let temp: string;
  try {
    temp = deps.stages.makeTempDir();
  } catch {
    return { ok: false, reason: 'writeFailed' };
  }
  const un = unpackInto(d, temp, dirs);
  if (!un.ok) {
    deps.stages.removeTemp(temp);
    return { ok: false, reason: un.reason };
  }
  const added = deps.now().toISOString().slice(0, 10);
  const { stage, candidates } = deps.stages.adopt(temp, dirs, slug(e.name), (f: Found) => ({
    kind: 'plugin',
    ref: `plugin/${e.plugin}/${f.destName}`,
    version: d.commit,
    plugin: e.plugin,
    marketplace: e.marketplace,
    ...(e.official ? { official: true } : {}),
    added,
  }));
  const r = deps.stages.commit(stage, candidates.map((c) => c.id));
  if (!r.ok) return { ok: false, reason: r.reason };
  const addedSkills: AddedSkill[] = r.added;
  return { ok: true, added: addedSkills, skipped: r.skipped, commit: d.commit };
}
