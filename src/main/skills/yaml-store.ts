// The writer of `company/skills.yaml`: read-modify-write of only the edited entries with the yaml Document API (comments and the
// other entries survive), atomic, never through a link, never over a file that is invalid, has another schema or is over 64 KB.
// The caller says which entries it edits (`path`) and what it saw there (`expected`). Right before the write the file is read again:
// if it changed since the first read, the edit is applied again to the new text (only the edited entries); if an edited entry
// itself differs from what the caller saw, nothing is written and the result is a `conflict` carrying the entry as it is on disk.
import { Document, Scalar, YAMLMap, YAMLSeq, isMap, isSeq, parseDocument } from 'yaml';
import { own } from '../../shared/own';
import { MAX_SKILLS_YAML, SKILLS_SCHEMA, SKILLS_YAML_PATH, type CopyRecord, type RoleMode } from '../../shared/skills-yaml';
import { readHqText, writeHqText } from './safe-fs';

export const SKILLS_YAML_PARTS = SKILLS_YAML_PATH.split('/');

export interface YamlEdit {
  /** The entry this edit changes, for example `['roles', 'design-brand']` or `['copies', 'brand-review']`. */
  path: string[];
  /** What the caller saw at `path` (as a plain value; `null` = it was absent). `undefined`: no check. */
  expected?: unknown;
  apply: (doc: Document) => void;
}

export type YamlWriteResult =
  | { ok: true; created: boolean }
  | { ok: false; error: 'conflict'; path: string[]; current: unknown }
  | { ok: false; error: 'fileProblem' | 'tooLarge' | 'writeFailed' };

const norm = (v: unknown): unknown => {
  if (v === undefined) return null;
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) o[k] = norm((v as Record<string, unknown>)[k]);
    return o;
  }
  return v;
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

function valueAt(doc: Document, path: string[]): unknown {
  let cur: unknown = doc.toJS();
  for (const k of path) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return null;
    cur = own(cur as Record<string, unknown>, k);
  }
  return cur === undefined ? null : cur;
}

/** Applies the edits to `skills.yaml` (see the file header). `opts.force` skips the conflict check; `opts.beforeWrite` is a test hook. */
export function updateSkillsYaml(hq: string, edits: YamlEdit[], opts: { force?: boolean; beforeWrite?: () => void } = {}): YamlWriteResult {
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const first = readHqText(hq, SKILLS_YAML_PARTS, MAX_SKILLS_YAML);
      if (first.kind === 'tooLarge') return { ok: false, error: 'tooLarge' };
      if (first.kind === 'unreadable') return { ok: false, error: 'fileProblem' };
      const created = first.kind === 'missing';
      let doc: Document;
      if (first.kind === 'ok') {
        doc = parseDocument(first.text);
        if (doc.errors.length > 0 || !isMap(doc.contents) || doc.get('schema') !== SKILLS_SCHEMA) return { ok: false, error: 'fileProblem' };
      } else doc = new Document({ schema: SKILLS_SCHEMA });

      if (!opts.force) {
        for (const e of edits) {
          if (e.expected === undefined) continue;
          const current = valueAt(doc, e.path);
          if (!same(current, e.expected)) return { ok: false, error: 'conflict', path: e.path, current };
        }
      }
      for (const e of edits) e.apply(doc);
      const text = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
      if (Buffer.byteLength(text, 'utf8') > MAX_SKILLS_YAML) return { ok: false, error: 'tooLarge' };

      opts.beforeWrite?.();
      const again = readHqText(hq, SKILLS_YAML_PARTS, MAX_SKILLS_YAML);
      const unchanged = first.kind === 'ok' ? again.kind === 'ok' && again.text === first.text : again.kind === 'missing';
      if (!unchanged) continue; // changed on disk since the read: read again and re-apply only the edited entries
      return writeHqText(hq, SKILLS_YAML_PARTS, text) ? { ok: true, created } : { ok: false, error: 'writeFailed' };
    }
    return { ok: false, error: 'writeFailed' };
  } catch {
    return { ok: false, error: 'writeFailed' };
  }
}

// ---- Edit helpers (each changes one entry of the document in place) ----------------------------------------------

const quoted = (v: string): Scalar => {
  const s = new Scalar(v);
  s.type = Scalar.QUOTE_DOUBLE;
  return s;
};

function ensureMap(doc: Document, key: string): YAMLMap {
  const cur = doc.get(key, true);
  if (isMap(cur)) return cur;
  const m = new YAMLMap();
  doc.set(key, m);
  return m;
}

/** Sets the `skills` list and/or the `mode` of a role (a `null` mode removes the key). Other keys of the role and the file's comments stay. */
export function applyRole(doc: Document, roleId: string, patch: { skills?: string[]; mode?: RoleMode | null }): void {
  const roles = ensureMap(doc, 'roles');
  const found = roles.get(roleId, true);
  let map: YAMLMap;
  if (isMap(found)) map = found;
  else {
    map = new YAMLMap();
    roles.set(roleId, map);
  }
  if (patch.mode !== undefined) {
    if (patch.mode === null) map.delete('mode');
    else map.set('mode', patch.mode);
  }
  if (patch.skills !== undefined) {
    const old = map.get('skills', true);
    const seq = new YAMLSeq();
    if (isSeq(old)) seq.flow = old.flow;
    for (const s of patch.skills) seq.add(new Scalar(s));
    map.set('skills', seq);
  }
}

/** Sets (or, with null, removes) the origin record of `copies.<name>`. */
export function applyCopy(doc: Document, name: string, rec: CopyRecord | null): void {
  const copies = ensureMap(doc, 'copies');
  if (rec === null) {
    copies.delete(name);
    return;
  }
  const origin = new YAMLMap();
  origin.set('kind', rec.origin.kind);
  origin.set('provider', rec.origin.provider);
  origin.set('ref', rec.origin.ref);
  if (rec.origin.version) origin.set('version', quoted(rec.origin.version));
  origin.set('fingerprint', quoted(rec.origin.fingerprint));
  const m = new YAMLMap();
  m.set('origin', origin);
  m.set('copied', rec.copied);
  if (rec.seen) m.set('seen', quoted(rec.seen));
  if (rec.check) {
    const c = new YAMLMap();
    c.set('status', rec.check.status);
    c.set('date', rec.check.date);
    c.set('by', rec.check.by);
    m.set('check', c);
  }
  copies.set(name, m);
}

const roleSkillsIn = (doc: Document, roleId: string): string[] => {
  const v = (doc.toJS() as { roles?: Record<string, { skills?: unknown }> } | null)?.roles;
  const list = v && Object.hasOwn(v, roleId) ? v[roleId]?.skills : undefined;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
};

/** Adds a reference to the end of a role's list in the document as it is now (so a concurrent change to the list is kept). */
export function applyRoleAdd(doc: Document, roleId: string, ref: string): void {
  const cur = roleSkillsIn(doc, roleId);
  if (!cur.includes(ref)) applyRole(doc, roleId, { skills: [...cur, ref] });
}

/** Removes a reference from a role's list in the document as it is now. */
export function applyRoleRemove(doc: Document, roleId: string, ref: string): void {
  const cur = roleSkillsIn(doc, roleId);
  if (cur.includes(ref)) applyRole(doc, roleId, { skills: cur.filter((r) => r !== ref) });
}
