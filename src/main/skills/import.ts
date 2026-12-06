// Bringing skills in (spec section 9): from a folder on this computer, from a link, or from a directory (Discover). All land in
// `<userData>/skills/pending/<name>/` (the "waiting to be added" source) and connect nothing. The renderer never sends a path: main
// stages what it found under an id (the chosen folder is read in place; a download is unpacked into a new empty temporary folder),
// the renderer ticks skills by id, and `commit` copies the ticked ones with the hardened copy (copied, never moved). A link or a
// directory import records where it came from, which makes it R3 ("Needs a check") unless the directory is the provider's official
// one; a folder import records the folder's name (its full path stays in `origins-local.json`).
import fs from 'node:fs';
import { mkdtempSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isSkillName } from '../../shared/skills';
import type { AddedSkill, ImportCandidate, ImportCommitResult, ImportStageResult, SkipReason } from '../../shared/skills-api';
import { accountProblems, parseImportLink } from '../../shared/skills-import';
import { listEntryPaths } from './archive';
import { downloadArchive, unpackInto, type Fetcher } from './download';
import { parseFrontmatter } from './frontmatter';
import { BLOCKING_SET } from './org-ops';
import { PENDING_ORIGIN_KEY, type PendingMeta, type SkillRecords } from './records';
import { MAX_TEXT_READ, copySkillFolder, readRegularFile } from './safe-fs';
import { fingerprintOfFolder, scanSkillFolder } from './scan';

export interface ImportDeps {
  records: SkillRecords;
  fetcher: Fetcher;
  /** The native "open folder" dialog (main only). Null when the user cancels. */
  pickFolder: () => Promise<string | null>;
  tmpRoot: () => string;
  now: () => Date;
}

const MAX_SKILLS_FOUND = 200;
const MAX_STAGES = 3;
/** How deep a skill folder may sit below a downloaded repository (`skills/<name>`, `plugins/<p>/skills/<name>`). */
export const LINK_SEARCH_DEPTH = 4;

export interface Found {
  id: string;
  dir: string;
  destName: string;
  blocked: boolean;
  candidate: ImportCandidate;
}

interface Stage {
  id: string;
  temp: string | null;
  found: Map<string, Found>;
  meta: (f: Found) => PendingMeta;
  /** A folder import keeps the full path of each skill's folder on this computer. */
  keepPath: boolean;
}

const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

const rmQuiet = (p: string | null): void => {
  if (!p) return;
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    // nothing to clean
  }
};

const exists = (p: string): boolean => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/** `root` itself when it holds a regular SKILL.md (one skill, `''`), else the folders directly in it that do. Links are not followed. */
export function findLocalSkillDirs(root: string): string[] {
  const has = (dir: string): boolean => {
    try {
      return fs.lstatSync(path.join(dir, 'SKILL.md')).isFile();
    } catch {
      return false;
    }
  };
  if (has(root)) return [''];
  const out: string[] = [];
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      if (has(path.join(root, e.name))) out.push(e.name);
      if (out.length >= MAX_SKILLS_FOUND) break;
    }
  } catch {
    return [];
  }
  return out;
}

/** From the file paths of an archive: the folders (below `within`, at most `maxDepth` deep) that hold a SKILL.md, none inside another. */
export function skillDirsFromPaths(paths: readonly string[], within: string, maxDepth: number): string[] {
  const dirs = new Set<string>();
  for (const p of paths) {
    if (baseName(p) !== 'SKILL.md') continue;
    const d = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    if (within !== '' && d !== within && !d.startsWith(`${within}/`)) continue;
    const rel = within === '' ? d : d.slice(within.length).replace(/^\//, '');
    const depth = rel === '' ? 0 : rel.split('/').length;
    if (depth > maxDepth || d.split('/').some((s) => s.startsWith('.') || s === 'node_modules')) continue;
    dirs.add(d);
  }
  const all = [...dirs].sort();
  return all.filter((d) => !all.some((o) => o !== d && (o === '' || d.startsWith(`${o}/`)))).slice(0, MAX_SKILLS_FOUND);
}

/** A readable skill name from a repository, folder or file name. */
export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'skill';

export class ImportStages {
  private stages = new Map<string, Stage>();
  private counter = 0;

  constructor(private readonly deps: ImportDeps) {}

  private today(): string {
    return this.deps.now().toISOString().slice(0, 10);
  }

  /** A new, empty folder in the system's temp folder (never inside an hq). */
  makeTempDir(): string {
    return mkdtempSync(path.join(realpathSync(this.deps.tmpRoot()), 'coa-import-'));
  }

  private newStage(st: Omit<Stage, 'id'>): Stage {
    while (this.stages.size >= MAX_STAGES) {
      const first = this.stages.keys().next().value as string | undefined;
      if (first === undefined) break;
      this.cancel(first);
    }
    const stage: Stage = { ...st, id: `stage-${++this.counter}-${Date.now().toString(36)}` };
    this.stages.set(stage.id, stage);
    return stage;
  }

  /** Describes each skill folder for the checklist. `rootName` names a skill that sits at the root of what was staged. */
  private describe(base: string, rels: readonly string[], rootName: string): Found[] {
    const out: Found[] = [];
    for (const rel of rels) {
      const dir = rel === '' ? base : path.join(base, ...rel.split('/'));
      const md = readRegularFile(path.join(dir, 'SKILL.md'), MAX_TEXT_READ);
      const fm = md ? parseFrontmatter(md.bytes.toString('utf8')) : null;
      const fmName = typeof fm?.data.name === 'string' ? fm.data.name.trim() : '';
      const atRoot = rel === '';
      const destName = atRoot && isSkillName(fmName) ? fmName : atRoot ? rootName : baseName(rel);
      const skill = scanSkillFolder({ dir, folderName: destName, sourceId: 'personal-pending', ref: '' });
      if (!skill) continue;
      const candidate: ImportCandidate = {
        id: atRoot ? '.' : rel,
        name: destName,
        description: skill.description,
        problems: skill.problems,
        accountProblems: accountProblems(fm?.data ?? {}, skill.name, skill.description),
        hasScripts: skill.hasScripts,
        hasAllowedTools: skill.allowedTools.length > 0,
        sizeBytes: skill.sizeBytes,
        files: skill.files.length,
        exists: exists(path.join(this.deps.records.pendingDir, destName)),
      };
      out.push({ id: candidate.id, dir, destName, blocked: skill.problems.some((p) => BLOCKING_SET.has(p)), candidate });
    }
    return out;
  }

  /** Opens the folder dialog and stages what is in the chosen folder. */
  async fromFolder(): Promise<ImportStageResult> {
    let picked: string | null;
    try {
      picked = await this.deps.pickFolder();
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
    return picked ? this.stageFolder(picked) : { ok: false, reason: 'canceled' };
  }

  /** Stages a folder by path (the dialog's answer; tests call it directly). */
  stageFolder(picked: string): ImportStageResult {
    let root: string;
    try {
      root = realpathSync(picked);
      if (!fs.statSync(root).isDirectory()) return { ok: false, reason: 'notAFolder' };
    } catch {
      return { ok: false, reason: 'notAFolder' };
    }
    const label = path.basename(root);
    const found = this.describe(root, findLocalSkillDirs(root), slug(label));
    if (found.length === 0) return { ok: false, reason: 'noSkills' };
    const stage = this.newStage({ temp: null, found: new Map(found.map((f) => [f.id, f])), keepPath: true, meta: () => ({ kind: 'folder', ref: `folder/${label}`, added: this.today() }) });
    return { ok: true, stage: stage.id, origin: { kind: 'folder', label }, candidates: found.map((f) => f.candidate) };
  }

  /** Downloads a link into a new empty temporary folder and stages the skills in it. */
  async fromLink(input: string): Promise<ImportStageResult> {
    const link = parseImportLink(input);
    if ('error' in link) return { ok: false, reason: link.error };
    const dl = await downloadArchive(link, this.deps.fetcher);
    if (!dl.ok) return { ok: false, reason: dl.reason };
    const d = dl.value;
    const listed = listEntryPaths(d.info, d.strip);
    if (!listed.ok) return { ok: false, reason: listed.error };
    const dirs = skillDirsFromPaths(listed.paths, d.subpath, LINK_SEARCH_DEPTH);
    if (dirs.length === 0) return { ok: false, reason: 'noSkills' };
    let temp: string;
    try {
      temp = this.makeTempDir();
    } catch {
      return { ok: false, reason: 'writeFailed' };
    }
    const un = unpackInto(d, temp, dirs);
    if (!un.ok) {
      rmQuiet(temp);
      return { ok: false, reason: un.reason };
    }
    const rootName = slug(d.subpath !== '' ? baseName(d.subpath) : link.kind === 'github' ? link.repo : path.basename(new URL(link.url).pathname).replace(/\.(zip|skill)$/i, ''));
    const found = this.describe(temp, dirs, rootName);
    if (found.length === 0) {
      rmQuiet(temp);
      return { ok: false, reason: 'noSkills' };
    }
    const url = link.url;
    const stage = this.newStage({ temp, found: new Map(found.map((f) => [f.id, f])), keepPath: false, meta: () => ({ kind: 'link', ref: `link/${url}`, version: d.commit, added: this.today() }) });
    return { ok: true, stage: stage.id, origin: { kind: 'link', label: url }, candidates: found.map((f) => f.candidate), commit: d.commit, ...(d.pinned ? {} : { unpinned: true }) };
  }

  /** Stages skill folders that are already unpacked in `temp` (Discover's "Add"); `meta` says where each came from. The stage owns `temp`. */
  adopt(temp: string, rels: readonly string[], rootName: string, meta: (f: Found) => PendingMeta): { stage: string; candidates: ImportCandidate[] } {
    const found = this.describe(temp, rels, rootName);
    const stage = this.newStage({ temp, found: new Map(found.map((f) => [f.id, f])), keepPath: false, meta });
    return { stage: stage.id, candidates: found.map((f) => f.candidate) };
  }

  /** Copies the ticked skills into the waiting list, then drops the stage. */
  commit(stageId: string, ids: readonly string[]): ImportCommitResult {
    const stage = typeof stageId === 'string' ? this.stages.get(stageId) : undefined;
    if (!stage || !Array.isArray(ids)) return { ok: false, reason: 'unknownStage' };
    const added: AddedSkill[] = [];
    const skipped: Array<{ name: string; reason: SkipReason }> = [];
    try {
      fs.mkdirSync(this.deps.records.pendingDir, { recursive: true });
    } catch {
      this.cancel(stageId);
      return { ok: false, reason: 'writeFailed' };
    }
    for (const id of new Set(ids.filter((x): x is string => typeof x === 'string'))) {
      const f = stage.found.get(id);
      if (!f) {
        skipped.push({ name: id, reason: 'unknown' });
        continue;
      }
      const name = f.destName;
      if (f.blocked || !isSkillName(name)) {
        skipped.push({ name, reason: f.blocked ? 'problems' : 'badName' });
        continue;
      }
      if (exists(path.join(this.deps.records.pendingDir, name))) {
        skipped.push({ name, reason: 'exists' });
        continue;
      }
      // The record of where it came from is written first: it is what makes a link import need a check.
      const fingerprint = fingerprintOfFolder(f.dir);
      const previous = this.deps.records.getPendingMeta(name);
      if (!this.deps.records.setPendingMeta(name, { ...stage.meta(f), ...(fingerprint ? { fingerprint } : {}) })) {
        skipped.push({ name, reason: 'writeFailed' });
        continue;
      }
      const copied = copySkillFolder({ src: f.dir, srcRoot: path.dirname(f.dir), hq: this.deps.records.pendingDir, destRel: [name], confirmLarge: true });
      if (!copied.ok) {
        const e = copied.error;
        // The folder appeared after the check above (another pending skill): its record is not ours to wipe.
        this.deps.records.setPendingMeta(name, e === 'exists' ? (previous ?? null) : null);
        skipped.push({ name, reason: e === 'exists' ? 'exists' : e === 'symlink' ? 'symlink' : e === 'tooLarge' ? 'tooLarge' : e === 'tooManyFiles' ? 'tooManyFiles' : 'writeFailed' });
        continue;
      }
      if (stage.keepPath) this.deps.records.setOrigin(PENDING_ORIGIN_KEY, name, f.dir);
      added.push({ name, accountProblems: f.candidate.accountProblems });
    }
    this.cancel(stageId);
    return { ok: true, added, skipped };
  }

  /** Forgets a stage and deletes its temporary folder. */
  cancel(stageId: string): void {
    const stage = typeof stageId === 'string' ? this.stages.get(stageId) : undefined;
    if (!stage) return;
    rmQuiet(stage.temp);
    this.stages.delete(stageId);
  }

  /** Deletes a temporary folder made by `makeTempDir` that no stage owns. */
  removeTemp(dir: string): void {
    rmQuiet(dir);
  }

  /** Deletes every temporary folder (when the app quits). */
  dispose(): void {
    for (const id of [...this.stages.keys()]) this.cancel(id);
  }
}
