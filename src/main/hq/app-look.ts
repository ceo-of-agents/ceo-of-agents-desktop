// The old look file `departments/<id>/app-look.yaml` (org chart spec section 6), still read when `company/looks.yaml`
// is absent. Pure parsing; never throws. A bad item is left out and adds a warning. Colours `neutral`, `blue` and `pink`
// are swatch names of the new palette; an icon must pass the same allow test as in the new file.
import { parse as parseYaml } from 'yaml';
import { isIconAllowed } from '../../shared/look-icons';
import type { LookEntry } from '../../shared/looks';

export interface LookFile {
  /** The department whose folder holds the file. */
  department: string;
  text: string;
}

export interface LegacyLookResult {
  /** By department id, in file order (a Map: ids such as `constructor` are plain keys). Only the fields the file gave. */
  entries: Map<string, LookEntry>;
  /** Why something was left out, for one console warning. */
  warnings: string[];
}

/** The colours the old file knew. */
export const LEGACY_COLOURS: readonly string[] = ['neutral', 'blue', 'pink'];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** A named field of a parsed YAML mapping, own properties only. */
const field = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

/** The first department, in org.yaml order, whose folder has the file; ids of departments not in org.yaml never match. */
export function pickLookFile(departmentIds: string[], files: LookFile[]): LookFile | null {
  for (const id of departmentIds) {
    const f = files.find((x) => x.department === id);
    if (f) return f;
  }
  return null;
}

export function parseLegacyLook(file: LookFile | null, departmentIds: string[]): LegacyLookResult {
  const out: LegacyLookResult = { entries: new Map(), warnings: [] };
  if (!file) return out;
  const where = `departments/${file.department}/app-look.yaml`;
  let doc: unknown;
  try {
    doc = parseYaml(file.text);
  } catch {
    out.warnings.push(`${where}: not valid YAML`);
    return out;
  }
  const root = obj(doc);
  if (field(root, 'version') !== 1) {
    out.warnings.push(`${where}: version ${String(field(root, 'version'))} is not supported`);
    return out;
  }
  for (const [id, raw] of Object.entries(obj(field(root, 'departments')))) {
    if (!departmentIds.includes(id)) {
      out.warnings.push(`${where}: "${id}" is not a department in org.yaml`);
      continue;
    }
    const entry = obj(raw);
    const rawIcon = field(entry, 'icon');
    const rawColour = field(entry, 'colour');
    const icon = rawIcon === undefined || rawIcon === null ? null : String(rawIcon).trim();
    const colour = rawColour === undefined || rawColour === null ? null : String(rawColour).trim();
    if (icon !== null && !isIconAllowed(icon)) {
      out.warnings.push(`${where}: unknown icon "${icon}" for ${id}`);
      continue;
    }
    if (colour !== null && !LEGACY_COLOURS.includes(colour)) {
      out.warnings.push(`${where}: unknown colour "${colour}" for ${id}`);
      continue;
    }
    const e: LookEntry = {};
    if (icon !== null) e.icon = icon;
    if (colour !== null) e.colour = colour;
    out.entries.set(id, e);
  }
  return out;
}
