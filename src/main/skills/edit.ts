// Editing the text files of a skill the app may write: an org skill or draft (the hq's working tree, never committed here) and a skill
// waiting to be added (the app's own data folder). The renderer is not trusted: it names the source, the skill and a relative path; main
// finds the file again itself, only among the files the skill's own folder walk lists (so a path with `..`, an absolute path, a link or
// a file of another skill is never used), refuses links, and writes only when the file is still the one the editor opened (a hash of
// its bytes). `company/skill-origins/` is never a target: the targets are built here from fixed folders. Nothing is ever run.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EditError, SkillEditRead, SkillSaveResult } from '../../shared/skills-api';
import { SKILL_EDIT_MAX_BYTES } from '../../shared/skills-edit';
import { preflight } from './org-ops';
import { SkillRecords } from './records';
import { MAX_SKILL_BYTES, looksBinary, readRegularFile, realInside, resolveHqPath, walkFolder, writeFileAtomic, writeHqText, type WalkedFile } from './safe-fs';
import type { SkillsEnv } from './sources';

export const versionOf = (bytes: Uint8Array): string => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

const fail = (error: EditError): { ok: false; error: EditError } => ({ ok: false, error });

/** A folder or file name that is one plain path part. */
const plainPart = (p: unknown): p is string => typeof p === 'string' && p !== '' && p !== '.' && p !== '..' && !/[\\/\0]/.test(p);

/** `relPath` as validated parts, or null. Every part is checked; an absolute path, a drive letter and `..` are refused. */
function partsOf(relPath: unknown): string[] | null {
  if (typeof relPath !== 'string' || relPath === '' || relPath.length > 1000) return null;
  const parts = relPath.split('/');
  return parts.every((p) => plainPart(p) && !p.includes(':')) ? parts : null;
}

type Target =
  | { kind: 'org'; hq: string; folderRel: string[]; orgId: string; dir: string }
  | { kind: 'pending'; root: string; dir: string };

/** The skill folder an edit may touch, found from the source id and the folder name; null (with the reason) when the source is not editable or the folder is not a plain folder. */
function targetOf(env: SkillsEnv, sourceId: unknown, name: unknown): Target | { error: EditError } {
  if (typeof sourceId !== 'string' || !plainPart(name)) return { error: 'notEditable' };
  if (sourceId === 'personal-pending') {
    const root = new SkillRecords(env.userDataDir).pendingDir;
    const dir = path.join(root, name);
    try {
      const st = fs.lstatSync(dir);
      if (st.isSymbolicLink()) return { error: 'symlink' };
      if (!st.isDirectory()) return { error: 'notFound' };
    } catch {
      return { error: 'notFound' };
    }
    return realInside(root, dir) ? { kind: 'pending', root, dir } : { error: 'symlink' };
  }
  const live = sourceId.startsWith('org:');
  const draft = sourceId.startsWith('org-draft:');
  if (!live && !draft) return { error: 'notEditable' };
  const orgId = sourceId.slice(live ? 4 : 'org-draft:'.length);
  const org = env.orgs().find((o) => o.id === orgId);
  if (!org) return { error: 'unknownOrg' };
  const folderRel = live ? ['.claude', 'skills', name] : ['company', 'skill-drafts', name];
  const r = resolveHqPath(org.hqPath, folderRel);
  if (!r) return { error: 'symlink' };
  if (!r.exists) return { error: 'notFound' };
  return { kind: 'org', hq: org.hqPath, folderRel, orgId, dir: r.abs };
}

/** The file named by `parts` among the walk's files (a link, a folder, a special file or another skill's file is never in it), with the way to it checked once more. */
function fileIn(target: Target, walk: ReturnType<typeof walkFolder>, parts: string[]): WalkedFile | { error: EditError } {
  const rel = parts.join('/');
  const f = walk.files.find((x) => x.path === rel);
  if (!f) {
    // Say "link" when the path is one, so the editor can explain; anything else is simply not a file of this skill.
    let cur = target.dir;
    for (const p of parts) {
      cur = path.join(cur, p);
      try {
        if (fs.lstatSync(cur).isSymbolicLink()) return { error: 'symlink' };
      } catch {
        break;
      }
    }
    return { error: 'notFound' };
  }
  let cur = target.dir;
  for (const p of parts) {
    cur = path.join(cur, p);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return { error: 'symlink' };
    } catch {
      return { error: 'notFound' };
    }
  }
  return realInside(target.dir, f.abs) ? f : { error: 'symlink' };
}

/** The whole text of a file for the editor, with its version token. A binary file, one over 256 KB or a link is refused. */
export function readForEdit(env: SkillsEnv, sourceId: string, name: string, relPath: string): SkillEditRead {
  try {
    const parts = partsOf(relPath);
    if (!parts) return fail('notFound');
    const target = targetOf(env, sourceId, name);
    if ('error' in target) return fail(target.error);
    const f = fileIn(target, walkFolder(target.dir), parts);
    if ('error' in f) return fail(f.error);
    const r = readRegularFile(f.abs, SKILL_EDIT_MAX_BYTES);
    if (!r) return fail('unreadable');
    if (r.truncated) return fail('tooLarge');
    if (looksBinary(r.bytes)) return fail('binary');
    return { ok: true, path: parts.join('/'), text: r.bytes.toString('utf8'), version: versionOf(r.bytes) };
  } catch {
    return fail('unreadable');
  }
}

/**
 * Saves one existing text file. Refused: a source that is not editable, a path that is not in the skill's own file list, a link, a
 * closed org, text over 256 KB (or with a NUL), a folder that would pass 20 MB, and a file whose bytes are not the ones the editor
 * opened (`changed`; nothing is written). The write is atomic; an executable bit is kept.
 */
export function saveFile(env: SkillsEnv, sourceId: string, name: string, relPath: string, text: string, version: string): SkillSaveResult {
  try {
    const parts = partsOf(relPath);
    if (!parts || typeof text !== 'string' || typeof version !== 'string') return fail('notFound');
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length > SKILL_EDIT_MAX_BYTES) return fail('tooLarge');
    if (looksBinary(bytes)) return fail('binary');
    const target = targetOf(env, sourceId, name);
    if ('error' in target) return fail(target.error);
    if (target.kind === 'org') {
      const pre = preflight({ env, plugins: null }, target.orgId);
      if (!pre.ok) return fail(pre.reason === 'closedOrg' ? 'closedOrg' : pre.reason === 'orgUnreadable' ? 'orgUnreadable' : 'unknownOrg');
    }
    const walk = walkFolder(target.dir);
    const f = fileIn(target, walk, parts);
    if ('error' in f) return fail(f.error);
    const current = readRegularFile(f.abs, SKILL_EDIT_MAX_BYTES);
    if (!current) return fail('unreadable');
    if (current.truncated || versionOf(current.bytes) !== version) return fail('changed');
    if (walk.bytes - f.size + bytes.length > MAX_SKILL_BYTES) return fail('tooLarge');
    let mode: number | null = null;
    try {
      mode = fs.lstatSync(f.abs).mode & 0o777;
    } catch {
      mode = null;
    }
    const wrote = target.kind === 'org' ? writeHqText(target.hq, [...target.folderRel, ...parts], text) : writeFileAtomic(f.abs, text);
    if (!wrote) return fail('writeFailed');
    if (mode !== null) {
      try {
        fs.chmodSync(f.abs, mode);
      } catch {
        // the mode is best effort (not on every file system)
      }
    }
    return { ok: true, version: versionOf(bytes) };
  } catch {
    return fail('writeFailed');
  }
}
