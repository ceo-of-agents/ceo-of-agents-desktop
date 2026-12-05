// Reads one skill folder into a `Skill` (name, description, invocation, tools, files, hash, size, problems). Never throws; a folder
// with problems still gives a skill with `problems` filled, so the UI can say what is wrong. Nothing is ever run, links are not followed.
import fs from 'node:fs';
import path from 'node:path';
import { classifyInvocation, estimateTokens, isSkillName, isScriptFile, pathsOf, splitToolList, type Skill, type SkillFile, type SkillProvenance } from '../../shared/skills';
import { fingerprintFiles } from './fingerprint';
import { bodyOf, parseFrontmatter } from './frontmatter';
import { MAX_SKILL_BYTES, MAX_TEXT_READ, looksBinary, readRegularFile, walkFolder, type WalkProblem } from './safe-fs';

const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : typeof v === 'number' ? String(v) : '');

export interface ScanOptions {
  /** The skill folder. */
  dir: string;
  /** The folder's name (the skill's name on disk). */
  folderName: string;
  sourceId: string;
  /** The skill's provider-neutral reference for this source, for example `plugin/ceo-of-agents/intake`. */
  ref: string;
  provenance?: SkillProvenance;
  /** The folder is listed by a manifest or other record: a missing SKILL.md is then a problem, not "not a skill". */
  expected?: boolean;
  updatedAt?: string;
  /** Metadata known from a manifest when the folder itself cannot be read. */
  fallback?: { name?: string; description?: string };
}

/** The Skill for a folder, or null when it has no SKILL.md and is not expected to. */
export function scanSkillFolder(o: ScanOptions): Skill | null {
  const problems: string[] = [];
  const add = (p: string) => {
    if (!problems.includes(p)) problems.push(p);
  };
  const walk = walkFolder(o.dir);
  for (const p of walk.problems) add(p === 'tooManyFiles' ? 'tooManyFiles' : p === 'tooLarge' ? 'tooLarge' : p === 'symlink' ? 'symlink' : 'unreadable');
  const skillMd = walk.files.find((f) => f.path === 'SKILL.md');
  if (!skillMd && !o.expected) return null;

  const files: SkillFile[] = walk.files.map((f) => {
    const head = readRegularFile(f.abs, 4096);
    return { path: f.path, size: f.size, isScript: isScriptFile(f.path, f.executable), binary: head ? looksBinary(head.bytes) : false };
  });
  const base: Skill = {
    ref: o.ref,
    sourceId: o.sourceId,
    name: o.fallback?.name || o.folderName,
    description: o.fallback?.description ?? '',
    invocation: 'auto-and-named',
    allowedTools: [],
    files,
    hasScripts: files.some((f) => f.isScript),
    hash: '',
    sizeBytes: walk.bytes,
    tokenEstimate: 0,
    problems,
  };
  if (o.provenance) base.provenance = o.provenance;
  if (o.updatedAt) base.updatedAt = o.updatedAt;

  const read = skillMd ? readRegularFile(skillMd.abs, MAX_TEXT_READ) : null;
  if (!skillMd || !read) {
    add('unreadable');
    return base;
  }
  const text = read.bytes.toString('utf8');
  const fm = parseFrontmatter(text);
  if (!fm.ok) add('invalidFrontmatter');
  const name = str(fm.data.name);
  const description = str(fm.data.description);
  if (!name) add('missingName');
  else if (!isSkillName(name)) add('notKebab');
  else if (name !== o.folderName) add('nameMismatch');
  if (!isSkillName(o.folderName)) add('notKebab');
  if (!description) add('missingDescription');
  base.name = name || o.folderName;
  base.description = description || base.description;
  const when = str(fm.data.when_to_use);
  if (when) base.whenToUse = when;
  base.invocation = classifyInvocation(fm.data);
  const paths = pathsOf(fm.data);
  if (paths) base.paths = paths;
  base.allowedTools = splitToolList(fm.data['allowed-tools']);
  base.tokenEstimate = estimateTokens(bodyOf(text).length);
  if (!base.updatedAt) {
    try {
      base.updatedAt = fs.statSync(skillMd.abs).mtime.toISOString();
    } catch {
      // no date
    }
  }

  if (!problems.includes('tooLarge') && !problems.includes('tooManyFiles') && !problems.includes('unreadable')) {
    const all: Array<{ path: string; bytes: Uint8Array }> = [];
    let ok = true;
    for (const f of walk.files) {
      const r = readRegularFile(f.abs, MAX_SKILL_BYTES);
      if (!r || r.truncated) {
        ok = false;
        break;
      }
      all.push({ path: f.path, bytes: r.bytes });
    }
    if (ok) base.hash = fingerprintFiles(all);
    else add('unreadable');
  }
  return base;
}

/** The skill folders directly inside `root` (plain folders only; a link is listed too, so its problem shows). Missing root: `ok` with none. */
export function listSkillDirs(root: string): { ok: true; dirs: string[] } | { ok: false } {
  try {
    const names = fs.readdirSync(root, { withFileTypes: true });
    return { ok: true, dirs: names.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name).sort((a, b) => a.localeCompare(b)) };
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? { ok: true, dirs: [] } : { ok: false };
  }
}

/** Scans every skill folder directly inside `root`. */
export function scanRoot(root: string, sourceId: string, refOf: (folder: string) => string, provenance?: SkillProvenance): { skills: Skill[]; error?: string } {
  const list = listSkillDirs(root);
  if (!list.ok) return { skills: [], error: 'unreadable' };
  const skills: Skill[] = [];
  for (const folder of list.dirs) {
    if (folder.startsWith('.')) continue;
    const s = scanSkillFolder({ dir: path.join(root, folder), folderName: folder, sourceId, ref: refOf(folder), provenance });
    if (s) skills.push(s);
  }
  return { skills };
}

export interface FolderFile {
  path: string;
  bytes: Buffer;
  executable: boolean;
}

/** All files of a skill folder in memory (within the copy caps), or null when it has links, special files, is over the caps or a file cannot be read. */
export function readFolder(dir: string): { files: FolderFile[] } | { problems: WalkProblem[] } {
  const walk = walkFolder(dir);
  if (walk.problems.length > 0) return { problems: walk.problems };
  const files: FolderFile[] = [];
  for (const f of walk.files) {
    const r = readRegularFile(f.abs, MAX_SKILL_BYTES);
    if (!r || r.truncated) return { problems: ['unreadable'] };
    files.push({ path: f.path, bytes: r.bytes, executable: f.executable });
  }
  return { files };
}

/** The fingerprint of a folder as it is (null when it cannot be read in full). */
export function fingerprintOfFolder(dir: string): string | null {
  const r = readFolder(dir);
  return 'files' in r ? fingerprintFiles(r.files) : null;
}
