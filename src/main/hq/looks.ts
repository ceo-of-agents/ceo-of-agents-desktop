// Looks (icon, colour, picture) of the CEO, the chief of staff and the departments (spec: department looks).
//
//  - `company/looks.yaml` (schema `looks/1`, at most 64 KB) holds the entries; the old `departments/<id>/app-look.yaml` is read
//    only when it is absent. Reading never throws: a bad file or entry shows defaults and a problem on the state.
//  - The app writes only on an explicit save: one entry at a time, read-modify-write with the `yaml` Document API so comments
//    and other entries survive, atomic, never through a link, never outside the hq. It never commits or pushes: this module is
//    the only place that writes looks files, so an "app also sends" option would be a change here (and in the IPC handlers).
//  - Pictures are `company/avatars/ceo.png`, `cos.png` and `departments/<id>.png` (256 x 256 PNG, at most 1 MB), at paths built from
//    the key only. Reading, writing and deleting reuse the org icon's hardening (`hq-image.ts`).
import fs from 'node:fs';
import path from 'node:path';
import { Document, isMap, isScalar, parse as parseYaml, parseDocument, Scalar, type YAMLMap } from 'yaml';
import { dict, own } from '../../shared/own';
import { isIconAllowed } from '../../shared/look-icons';
import {
  CEO_DEFAULT,
  COS_DEFAULT,
  colourToStore,
  departmentDefaults,
  LOOK_ID_PATTERN,
  parseColour,
  resolveLook,
  sameEntry,
  type LookDefault,
  type LookEntry,
  type LookProblem,
  type LooksContext,
  type LooksFileProblem,
  type LookSaveResult,
  type LookSlot,
  type LooksState,
  type LookTarget,
  type LookWriteOptions,
  type PictureInfo,
} from '../../shared/looks';
import type { OrgChart, OrgIconResult } from '../../shared/types';
import { hasPngSignature, openHqFile, pngSize, readOpenFile, readOpenHead, removeHqFile, stampOf, writeHqFileAtomic, writeHqPng } from './hq-image';
import { MAX_ORG_ICON_FILE, ORG_ICON_SIZE } from './org-icon';
import { parseLegacyLook, pickLookFile, type LookFile } from './app-look';

export const LOOKS_PATH = 'company/looks.yaml';
export const LOOKS_SCHEMA = 'looks/1';
/** The looks file is not read over this size (a file-level problem), and a save that would make it bigger is refused. */
export const MAX_LOOKS_FILE = 64 * 1024;
/** Look pictures: a PNG of exactly this many pixels, at most this many bytes (the org icon's limits). */
export const PICTURE_SIZE = ORG_ICON_SIZE;
export const MAX_PICTURE_FILE = MAX_ORG_ICON_FILE;
/** Largest old look file read (as before). */
const MAX_LEGACY_FILE = 256 * 1024;

const LOOKS_PARTS = ['company', 'looks.yaml'] as const;

// ---- Paths -----------------------------------------------------------------------------------------------------

/** Path parts of a target's picture, built from the key only; null for a department id that is not a safe id. */
export function pictureParts(target: LookTarget): string[] | null {
  if (target.kind === 'ceo') return ['company', 'avatars', 'ceo.png'];
  if (target.kind === 'cos') return ['company', 'avatars', 'cos.png'];
  return target.kind === 'department' && typeof target.id === 'string' && LOOK_ID_PATTERN.test(target.id) ? ['company', 'avatars', 'departments', `${target.id}.png`] : null;
}

/** The picture's path in the hq, with `/` separators (for example `company/avatars/ceo.png`); null for a bad target. */
export function picturePath(target: LookTarget): string | null {
  return pictureParts(target)?.join('/') ?? null;
}

/** True for a value that is a well-formed target (the IPC does not trust the renderer). */
export function isLookTarget(v: unknown): v is LookTarget {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (o.kind === 'ceo' || o.kind === 'cos') return true;
  return o.kind === 'department' && typeof o.id === 'string' && LOOK_ID_PATTERN.test(o.id);
}

// ---- Pictures --------------------------------------------------------------------------------------------------

/** Whether the picture exists and is usable (a PNG, exactly 256 x 256, at most 1 MB), with its stamp. Never throws. */
export function pictureInfo(hqPath: string, target: LookTarget): PictureInfo {
  const parts = pictureParts(target);
  if (!parts) return { exists: false, valid: false, stamp: null };
  let exists = false;
  try {
    const st = fs.lstatSync(path.join(fs.realpathSync(hqPath), ...parts));
    exists = st.isFile() || st.isSymbolicLink();
  } catch {
    exists = false;
  }
  const f = openHqFile(hqPath, parts, MAX_PICTURE_FILE);
  if (!f) return { exists, valid: false, stamp: null };
  const head = readOpenHead(f, 24);
  const dims = head ? pngSize(head) : null;
  if (!dims || dims.width !== PICTURE_SIZE || dims.height !== PICTURE_SIZE) return { exists: true, valid: false, stamp: null };
  return { exists: true, valid: true, stamp: stampOf(f.stat) };
}

/** The picture as a `data:image/png;base64,` URL, or null when there is none or it is not usable. */
export function readPicture(hqPath: string, target: LookTarget): string | null {
  const parts = pictureParts(target);
  if (!parts) return null;
  const f = openHqFile(hqPath, parts, MAX_PICTURE_FILE);
  if (!f) return null;
  const bytes = readOpenFile(f);
  const dims = bytes ? pngSize(bytes) : null;
  if (!bytes || !hasPngSignature(bytes) || !dims || dims.width !== PICTURE_SIZE || dims.height !== PICTURE_SIZE) return null;
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

/** Writes the picture the renderer cropped: PNG signature, exactly 256 x 256, at most 1 MB, atomic. The target must be a department of the org (or the CEO or the chief of staff). */
export function writePicture(hqPath: string, ctx: LooksContext, target: LookTarget, png: Buffer): OrgIconResult {
  const parts = knownTarget(ctx, target) ? pictureParts(target) : null;
  if (!parts) return { ok: false, error: 'writeFailed' };
  return writeHqPng(hqPath, parts, png, PICTURE_SIZE, MAX_PICTURE_FILE);
}

/** Deletes the picture file when it is a regular file. A missing file counts as done. */
export function removePicture(hqPath: string, ctx: LooksContext, target: LookTarget): { ok: boolean } {
  const parts = knownTarget(ctx, target) ? pictureParts(target) : null;
  return parts ? removeHqFile(hqPath, parts) : { ok: false };
}

function knownTarget(ctx: LooksContext, target: LookTarget): boolean {
  if (!isLookTarget(target)) return false;
  return target.kind !== 'department' || ctx.departments.some((d) => d.id === target.id);
}

// ---- Reading ---------------------------------------------------------------------------------------------------

/** What is on disk, before parsing. */
export interface LooksSource {
  /** `company/looks.yaml`: its text; `tooLarge` or `unreadable`; null when there is no such file. */
  looks: { text: string } | { problem: 'tooLarge' | 'unreadable' } | null;
  /** The old file that is used when there is no new one: the first department in org.yaml order that has one. */
  legacy: LookFile | null;
  /** An old look file exists in any department folder. */
  legacyPresent: boolean;
  pictures: { ceo: PictureInfo; cos: PictureInfo; departments: Record<string, PictureInfo> };
}

const NO_PICTURE: PictureInfo = { exists: false, valid: false, stamp: null };

/** The text of `company/looks.yaml`. A link or a non-file is `unreadable`; the size is checked on the open descriptor. */
export function readLooksText(hqPath: string): LooksSource['looks'] {
  try {
    let real: string;
    try {
      real = fs.realpathSync(hqPath);
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : { problem: 'unreadable' };
    }
    let st: fs.Stats;
    try {
      st = fs.lstatSync(path.join(real, ...LOOKS_PARTS));
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code === 'ENOENT' || (e as NodeJS.ErrnoException)?.code === 'ENOTDIR' ? null : { problem: 'unreadable' };
    }
    if (!st.isFile()) return { problem: 'unreadable' };
    if (st.size === 0) return { text: '' };
    const f = openHqFile(hqPath, LOOKS_PARTS, Number.MAX_SAFE_INTEGER);
    if (!f) return { problem: 'unreadable' };
    if (f.stat.size > MAX_LOOKS_FILE) {
      fs.closeSync(f.fd);
      return { problem: 'tooLarge' };
    }
    const bytes = readOpenFile(f);
    return bytes ? { text: bytes.toString('utf8') } : { problem: 'unreadable' };
  } catch {
    return { problem: 'unreadable' };
  }
}

/** The old look files of an org, one per department folder that has one (ids that are not safe folder names are skipped). */
function readLegacyFiles(hqPath: string, departmentIds: string[]): LookFile[] {
  const out: LookFile[] = [];
  for (const id of departmentIds) {
    if (!LOOK_ID_PATTERN.test(id) || out.some((l) => l.department === id)) continue;
    const f = openHqFile(hqPath, ['departments', id, 'app-look.yaml'], MAX_LEGACY_FILE);
    if (!f) continue;
    const bytes = readOpenFile(f);
    if (bytes) out.push({ department: id, text: bytes.toString('utf8') });
  }
  return out;
}

/** Reads what the looks need from disk: the files and the pictures. Never throws. */
export function readLooksSource(hqPath: string, departmentIds: string[]): LooksSource {
  const legacyFiles = readLegacyFiles(hqPath, departmentIds);
  const departments = dict<PictureInfo>();
  for (const id of departmentIds) if (LOOK_ID_PATTERN.test(id)) departments[id] = pictureInfo(hqPath, { kind: 'department', id });
  return {
    looks: readLooksText(hqPath),
    legacy: pickLookFile(departmentIds, legacyFiles),
    legacyPresent: legacyFiles.length > 0,
    pictures: { ceo: pictureInfo(hqPath, { kind: 'ceo' }), cos: pictureInfo(hqPath, { kind: 'cos' }), departments },
  };
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const textOf = (v: unknown): string | undefined => {
  if (v === undefined || v === null) return undefined;
  const s = (typeof v === 'string' ? v : String(v)).trim();
  return s === '' ? undefined : s;
};

/** One stored entry from parsed YAML: its fields (`colour` wins over `color`) and the problems that only reading can see. Null for no usable field. */
export function readEntry(raw: unknown): { entry: LookEntry | null; problems: LookProblem[] } {
  const problems: LookProblem[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { entry: null, problems };
  const o = raw as Record<string, unknown>;
  const entry: LookEntry = {};
  const icon = textOf(own(o, 'icon'));
  if (icon !== undefined) entry.icon = icon;
  const colour = textOf(own(o, 'colour'));
  const color = textOf(own(o, 'color'));
  if (colour !== undefined && color !== undefined) {
    const same = (parseColour(colour) ?? colour.toLowerCase()) === (parseColour(color) ?? color.toLowerCase());
    if (!same) problems.push({ code: 'colourMismatch', value: `${colour} / ${color}` });
  }
  const chosen = colour ?? color;
  if (chosen !== undefined) entry.colour = chosen;
  const picture = own(o, 'picture');
  if (typeof picture === 'boolean') entry.picture = picture;
  return { entry: Object.keys(entry).length > 0 ? entry : null, problems };
}

/** The context for resolving the looks of a chart. */
export function looksContextOf(chart: { ceo: OrgChart['ceo']; cos: Pick<OrgChart['cos'], 'displayName'>; departments: { id: string; displayName: string; catalogRole: string }[] }): LooksContext {
  return {
    ceoName: chart.ceo.displayName || chart.ceo.roleId || '',
    cosName: chart.cos.displayName,
    departments: chart.departments.map((d) => ({ id: d.id, name: d.displayName, catalogRole: d.catalogRole })),
  };
}

interface Parsed {
  source: LooksState['source'];
  fileProblems: LooksFileProblem[];
  ceo: { entry: LookEntry | null; problems: LookProblem[] };
  cos: { entry: LookEntry | null; problems: LookProblem[] };
  departments: Map<string, { entry: LookEntry | null; problems: LookProblem[] }>;
  warnings: string[];
}

/** The entries of the looks file text; a file-level problem code when it cannot be used. */
function parseLooksText(text: string, ids: Set<string>): { ok: true; ceo: Parsed['ceo']; cos: Parsed['cos']; departments: Parsed['departments'] } | { ok: false; code: 'invalidYaml' | 'unknownSchema' } {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    return { ok: false, code: 'invalidYaml' };
  }
  const root = obj(doc);
  if (own(root, 'schema') !== LOOKS_SCHEMA) return { ok: false, code: 'unknownSchema' };
  const departments: Parsed['departments'] = new Map();
  for (const [id, raw] of Object.entries(obj(own(root, 'departments')))) {
    if (!LOOK_ID_PATTERN.test(id) || !ids.has(id)) continue; // no tile to show (the plugin's hygiene check flags it)
    departments.set(id, readEntry(raw));
  }
  return { ok: true, ceo: readEntry(own(root, 'ceo')), cos: readEntry(own(root, 'cos')), departments };
}

/**
 * The looks of an org from what is on disk. Pure; never throws. Precedence: `company/looks.yaml`; else the old file
 * (first department in org.yaml order that has one); else defaults. A file-level problem shows defaults everywhere.
 * `warnings` are for one console line.
 */
export function parseLooks(source: LooksSource | null, ctx: LooksContext): { state: LooksState; warnings: string[] } {
  const ids = new Set(ctx.departments.map((d) => d.id));
  const parsed: Parsed = { source: 'none', fileProblems: [], ceo: { entry: null, problems: [] }, cos: { entry: null, problems: [] }, departments: new Map(), warnings: [] };
  if (source?.looks) {
    parsed.source = 'file';
    if ('problem' in source.looks) {
      parsed.fileProblems.push({ code: source.looks.problem, severity: 'problem' });
      parsed.warnings.push(`${LOOKS_PATH}: ${source.looks.problem === 'tooLarge' ? `over ${MAX_LOOKS_FILE / 1024} KB, not used` : 'could not be read'}`);
    } else {
      const r = parseLooksText(source.looks.text, ids);
      if (r.ok) {
        parsed.ceo = r.ceo;
        parsed.cos = r.cos;
        parsed.departments = r.departments;
      } else {
        parsed.fileProblems.push({ code: r.code, severity: 'problem' });
        parsed.warnings.push(`${LOOKS_PATH}: ${r.code === 'invalidYaml' ? 'not valid YAML' : 'schema is not looks/1'}`);
      }
    }
    if (source.legacyPresent) parsed.fileProblems.push({ code: 'oldFileIgnored', severity: 'note' });
  } else if (source?.legacy) {
    parsed.source = 'legacy';
    const legacy = parseLegacyLook(source.legacy, [...ids]);
    parsed.warnings.push(...legacy.warnings);
    for (const [id, entry] of legacy.entries) parsed.departments.set(id, { entry: Object.keys(entry).length ? entry : null, problems: [] });
  }

  const pictures = source?.pictures;
  const slot = (subject: 'ceo' | 'cos' | 'department', name: string, read: { entry: LookEntry | null; problems: LookProblem[] } | undefined, roleDefault: LookDefault, picture: PictureInfo | undefined): LookSlot => {
    const pic = picture ?? NO_PICTURE;
    const entry = read?.entry ?? null;
    return { entry, roleDefault, picture: pic, resolved: resolveLook({ subject, name, entry, roleDefault, picture: pic, readProblems: read?.problems }) };
  };
  const defaults = departmentDefaults(ctx.departments.map((d) => ({ id: d.id, catalogRole: d.catalogRole })));
  const departments = dict<LookSlot>();
  for (const d of ctx.departments) {
    departments[d.id] = slot('department', d.name, parsed.departments.get(d.id), defaults.get(d.id) ?? departmentDefaults([d]).get(d.id)!, own(pictures?.departments, d.id));
  }
  const state: LooksState = {
    source: parsed.source,
    fileProblems: parsed.fileProblems,
    ceo: slot('ceo', ctx.ceoName, parsed.ceo, CEO_DEFAULT, pictures?.ceo),
    cos: slot('cos', ctx.cosName, parsed.cos, COS_DEFAULT, pictures?.cos),
    departments,
  };
  return { state, warnings: parsed.warnings };
}

/** The defaults for an org with no look files (what an empty chart holds). */
export const defaultLooksState = (ctx: LooksContext): LooksState => parseLooks(null, ctx).state;

/** Reads the looks of an org from disk. Never throws. */
export function readLooks(hqPath: string, ctx: LooksContext): LooksState {
  try {
    return parseLooks(readLooksSource(hqPath, ctx.departments.map((d) => d.id)), ctx).state;
  } catch {
    return defaultLooksState(ctx);
  }
}

// ---- Writing ---------------------------------------------------------------------------------------------------

/** The entry as the writer stores it: validated. `invalid` when an icon is not allowed, a colour is not a colour, or a field has the wrong type. */
export function cleanEntry(entry: unknown): LookEntry | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const o = entry as Record<string, unknown>;
  const out: LookEntry = {};
  if (o.icon !== undefined) {
    if (!isIconAllowed(o.icon)) return null;
    out.icon = o.icon;
  }
  if (o.colour !== undefined) {
    const c = typeof o.colour === 'string' ? colourToStore(o.colour) : null;
    if (!c) return null;
    out.colour = c;
  }
  if (o.picture !== undefined) {
    if (typeof o.picture !== 'boolean') return null;
    out.picture = o.picture;
  }
  return out;
}

const pathOf = (target: LookTarget): string[] => (target.kind === 'department' ? ['departments', target.id] : [target.kind]);

/** Sets or removes one scalar of an entry map in place, keeping the pair's comments when it exists. Custom hex is written double-quoted (an unquoted `#` starts a YAML comment). */
function setField(map: YAMLMap, key: string, value: string | boolean | undefined, quoted = false): void {
  if (value === undefined) {
    map.delete(key);
    return;
  }
  const existing = map.get(key, true);
  if (isScalar(existing)) {
    existing.value = value;
    existing.type = quoted ? Scalar.QUOTE_DOUBLE : Scalar.PLAIN;
    return;
  }
  const node = new Scalar(value);
  if (quoted) node.type = Scalar.QUOTE_DOUBLE;
  map.set(key, node);
}

/** Puts an entry in the document at the target, creating the maps on the way; an empty entry removes the key. Fields the app does not know are kept. */
function applyEntry(doc: Document, target: LookTarget, entry: LookEntry | null): void {
  const path = pathOf(target);
  if (!entry || Object.keys(entry).length === 0) {
    doc.deleteIn(path);
    return;
  }
  if (target.kind === 'department' && !isMap(doc.get('departments', true))) doc.set('departments', doc.createNode({}));
  if (!isMap(doc.getIn(path, true))) doc.setIn(path, doc.createNode({}));
  const map = doc.getIn(path, true) as YAMLMap;
  setField(map, 'icon', entry.icon);
  setField(map, 'colour', entry.colour, entry.colour !== undefined && colourToStore(entry.colour)?.startsWith('#'));
  map.delete('color');
  setField(map, 'picture', entry.picture);
}

type Edit = { op: 'set'; entry: LookEntry } | { op: 'remove' };

/**
 * Read-modify-write of one entry of `company/looks.yaml`. With no file the document starts from `schema: looks/1`, plus the
 * entries of the old look file when there is one (it stays where it is). A file that is not valid YAML, has another schema or
 * is over 64 KB is `fileProblem` or `tooLarge` and is never overwritten. `opts.expected` is the entry the editor started from:
 * when the entry on disk is another one the result is `conflict` with that entry, unless `opts.force`.
 */
function editEntry(hqPath: string, ctx: LooksContext, target: LookTarget, edit: Edit, opts: LookWriteOptions): LookSaveResult {
  try {
    if (!knownTarget(ctx, target)) return { ok: false, error: 'unknownTarget' };
    let entry: LookEntry | null = null;
    if (edit.op === 'set') {
      entry = cleanEntry(edit.entry);
      if (!entry) return { ok: false, error: 'invalidEntry' };
    }
    if (!opts || typeof opts !== 'object' || (opts.expected !== null && (typeof opts.expected !== 'object' || Array.isArray(opts.expected)))) return { ok: false, error: 'writeFailed' };

    const current = readLooksText(hqPath);
    let doc: Document;
    let disk: LookEntry | null;
    if (current === null) {
      doc = new Document({ schema: LOOKS_SCHEMA });
      const ids = ctx.departments.map((d) => d.id);
      const legacy = parseLegacyLook(pickLookFile(ids, readLegacyFiles(hqPath, ids)), ids);
      for (const [id, e] of legacy.entries) if (Object.keys(e).length) applyEntry(doc, { kind: 'department', id }, e);
      const old = target.kind === 'department' ? legacy.entries.get(target.id) : undefined;
      disk = old && Object.keys(old).length > 0 ? old : null;
    } else if ('problem' in current) {
      return { ok: false, error: current.problem === 'tooLarge' ? 'tooLarge' : 'fileProblem' };
    } else {
      doc = parseDocument(current.text);
      if (doc.errors.length > 0 || !isMap(doc.contents) || doc.get('schema') !== LOOKS_SCHEMA) return { ok: false, error: 'fileProblem' };
      const js = obj(doc.toJS());
      disk = readEntry(target.kind === 'department' ? own(obj(own(js, 'departments')), target.id) : own(js, target.kind)).entry;
    }

    if (!opts.force && !sameEntry(disk, opts.expected)) return { ok: false, error: 'conflict', current: disk };

    applyEntry(doc, target, entry);
    const text = doc.toString();
    if (Buffer.byteLength(text, 'utf8') > MAX_LOOKS_FILE) return { ok: false, error: 'tooLarge' };
    return writeHqFileAtomic(hqPath, LOOKS_PARTS, text) ? { ok: true } : { ok: false, error: 'writeFailed' };
  } catch {
    return { ok: false, error: 'writeFailed' };
  }
}

/** Saves one entry (the whole entry of the target: a field left out is removed). See `editEntry` for the rules. */
export function saveLookEntry(hqPath: string, ctx: LooksContext, target: LookTarget, entry: LookEntry, opts: LookWriteOptions): LookSaveResult {
  return editEntry(hqPath, ctx, target, { op: 'set', entry }, opts);
}

/** Removes the entry of a target from the file (the file is created only when the old file has entries to carry over). */
export function removeLookEntry(hqPath: string, ctx: LooksContext, target: LookTarget, opts: LookWriteOptions): LookSaveResult {
  return editEntry(hqPath, ctx, target, { op: 'remove' }, opts);
}

/** Reset to default: removes the entry and then deletes the picture file. A picture that cannot be deleted is `writeFailed` (the entry is already gone). */
export function resetLook(hqPath: string, ctx: LooksContext, target: LookTarget, opts: LookWriteOptions): LookSaveResult {
  const r = removeLookEntry(hqPath, ctx, target, opts);
  if (!r.ok) return r;
  return removePicture(hqPath, ctx, target).ok ? { ok: true } : { ok: false, error: 'writeFailed' };
}
