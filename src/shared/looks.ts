// The look of a department, the chief of staff and the CEO: icon, colour, picture (spec: department looks).
// Pure: palette, colour parsing, contrast, hue hint, defaults, and the resolution of one entry into what a tile shows.
// The file reading and writing is in `src/main/hq/looks.ts`; icons are in `look-icons.ts`.
import { canonicalIconName, iconRefusal, isIconAllowed } from './look-icons';

// ---- Types -----------------------------------------------------------------------------------------------------

/** What is stored for one subject in `company/looks.yaml`. Every field is optional; `colour` is a swatch or reserved name, or `#RRGGBB`. */
export interface LookEntry {
  icon?: string;
  colour?: string;
  picture?: boolean;
}

/** Whose look it is: the CEO, the chief of staff or a department (by its id in org.yaml). */
export type LookTarget = { kind: 'ceo' } | { kind: 'cos' } | { kind: 'department'; id: string };

export type LookProblemCode = 'unknownIcon' | 'deniedIcon' | 'invalidColour' | 'colourMismatch' | 'pictureMissing' | 'pictureInvalid';

/** Something wrong in one entry. `value` is the offending text (an icon name, a colour). */
export interface LookProblem {
  code: LookProblemCode;
  value?: string;
}

/** What the picture file at the fixed path is: `valid` means a PNG of exactly 256 x 256 and at most 1 MB; `stamp` is `<mtimeMs>-<size>` of a valid one, else null. */
export interface PictureInfo {
  exists: boolean;
  valid: boolean;
  stamp: string | null;
}

/** The look a surface draws. `fill` is the tile colour; `glyphColour` the ink or paper that reads on it. */
export interface ResolvedLook {
  /** `picture`: draw the picture (on `fill` while it loads; if it fails to load fall back to `icon` or `initials`). */
  kind: 'picture' | 'icon' | 'initials';
  /** `#RRGGBB`, uppercase. */
  fill: string;
  /** `#0F172A` (ink) or `#F8FAFC` (paper): the one with the higher contrast on `fill`. */
  glyphColour: string;
  /** Contrast of `glyphColour` on `fill`, for example 7.02. */
  contrast: number;
  /** Canonical Lucide name to draw; null when there is none (kind `initials`). Also set when kind is `picture` and the entry or the default has one. */
  icon: string | null;
  /** The letters to draw when `kind` is `initials`. */
  initials: string;
  /** `<mtimeMs>-<size>` of the picture to draw when `kind` is `picture`, else null. The renderer fetches it with `getLookPicture` and caches it by this stamp. */
  pictureStamp: string | null;
  problems: LookProblem[];
}

/** What a subject shows with no entry: an icon (or none: initials) on a colour (swatch or reserved name). */
export interface LookDefault {
  icon: string | null;
  colour: string;
}

/** The read state of one subject. */
export interface LookSlot {
  /** The stored entry as on disk (null: none). This is what a modal starts from and sends back as `expected`. */
  entry: LookEntry | null;
  /** What the subject shows with no entry; the target of "Reset to default". */
  roleDefault: LookDefault;
  /** The picture file at the fixed path, whether or not the entry uses it. */
  picture: PictureInfo;
  resolved: ResolvedLook;
}

/** `invalidYaml`, `unknownSchema`, `tooLarge` and `unreadable` are problems (every tile shows its default); `oldFileIgnored` is a soft note. */
export type LooksFileProblemCode = 'invalidYaml' | 'unknownSchema' | 'tooLarge' | 'unreadable' | 'oldFileIgnored';
export interface LooksFileProblem {
  code: LooksFileProblemCode;
  severity: 'problem' | 'note';
}

/** All looks of one org, as the renderer needs them. */
export interface LooksState {
  /** Where the entries came from: `company/looks.yaml`, the old `departments/<id>/app-look.yaml`, or nothing (defaults). */
  source: 'file' | 'legacy' | 'none';
  fileProblems: LooksFileProblem[];
  ceo: LookSlot;
  cos: LookSlot;
  /** By department id (a `dict()`: use `own()`); every department of org.yaml has a slot. */
  departments: Record<string, LookSlot>;
}

/** The names and departments the resolution needs; from org.yaml. */
export interface LooksContext {
  ceoName: string;
  cosName: string;
  departments: { id: string; name: string; catalogRole: string }[];
}

/** What the writer needs to know about the entry the editor started from. `expected` is that entry (null: there was none); a different entry on disk is a conflict unless `force`. */
export interface LookWriteOptions {
  expected: LookEntry | null;
  force?: boolean;
}

export type LookSaveResult =
  | { ok: true }
  | { ok: false; error: 'conflict'; current: LookEntry | null }
  | { ok: false; error: 'invalidEntry' | 'unknownTarget' | 'fileProblem' | 'tooLarge' | 'writeFailed' };

/** Department ids that may be used as a key or in a path. */
export const LOOK_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** The key of a target in a map: `ceo`, `cos` or the department id. */
export const lookKey = (t: LookTarget): string => (t.kind === 'department' ? t.id : t.kind);

/** True when two entries mean the same: same icon, same colour (a name and its hex are the same), same picture flag (missing is false). */
export function sameEntry(a: LookEntry | null | undefined, b: LookEntry | null | undefined): boolean {
  const norm = (e: LookEntry | null | undefined) => ({
    icon: e?.icon === undefined ? null : (canonicalIconName(e.icon) ?? e.icon),
    colour: e?.colour === undefined ? null : (parseColour(e.colour) ?? String(e.colour).trim().toLowerCase()),
    picture: e?.picture === true,
  });
  const x = norm(a);
  const y = norm(b);
  return x.icon === y.icon && x.colour === y.colour && x.picture === y.picture;
}

// ---- Palette ---------------------------------------------------------------------------------------------------

export const INK = '#0F172A';
export const PAPER = '#F8FAFC';

/** The ten swatches, in picker order. */
export const SWATCHES: readonly { name: string; hex: string }[] = [
  { name: 'neutral', hex: '#1E293B' },
  { name: 'steel', hex: '#475569' },
  { name: 'silver', hex: '#CBD5E1' },
  { name: 'blue', hex: '#60A5FA' },
  { name: 'navy', hex: '#1E40AF' },
  { name: 'pink', hex: '#F472B6' },
  { name: 'fuchsia', hex: '#E879F9' },
  { name: 'plum', hex: '#9D174D' },
  { name: 'lime', hex: '#A3E635' },
  { name: 'moss', hex: '#365314' },
];

/** Not in the picker; the defaults of the CEO and of the chief of staff. */
export const RESERVED_COLOURS: readonly { name: string; hex: string }[] = [
  { name: 'violet-ceo', hex: '#A78BFA' },
  { name: 'teal-cos', hex: '#2DD4BF' },
];

const NAMED = new Map<string, string>([...SWATCHES, ...RESERVED_COLOURS].map((c) => [c.name, c.hex]));

/** A swatch or reserved name (any case) to its `#RRGGBB`, else null. */
export function colourNameToHex(name: string): string | null {
  return typeof name === 'string' ? (NAMED.get(name.trim().toLowerCase()) ?? null) : null;
}

/** The swatch or reserved name of a `#RRGGBB`, else null. */
export function hexToColourName(hex: string): string | null {
  const h = parseColour(hex);
  for (const [name, value] of NAMED) if (value === h) return name;
  return null;
}

/** `#RRGGBB` uppercase from `#RGB` or `#RRGGBB`, with or without `#`, any case; null for anything else (no names here). */
export function normaliseHex(input: string): string | null {
  if (typeof input !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${h.toUpperCase()}`;
}

/** A colour value (swatch or reserved name, or hex) to uppercase `#RRGGBB`; null when it is none of those. */
export function parseColour(input: string): string | null {
  if (typeof input !== 'string') return null;
  return colourNameToHex(input) ?? normaliseHex(input);
}

/** What to write in the file for a colour the user chose: a swatch name stays a name, any other colour becomes `#RRGGBB` (the writer quotes it). Null when invalid. */
export function colourToStore(input: string): string | null {
  const name = typeof input === 'string' && colourNameToHex(input) ? input.trim().toLowerCase() : null;
  return name ?? normaliseHex(input);
}

// ---- Contrast --------------------------------------------------------------------------------------------------

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance of `#RRGGBB`. */
export function luminance(hex: string): number {
  const h = normaliseHex(hex) ?? '#000000';
  const n = parseInt(h.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio of two `#RRGGBB` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The glyph colour on a fill: ink when its contrast is at least paper's, else paper. */
export function glyphOn(fill: string): { colour: string; contrast: number } {
  const ink = contrastRatio(fill, INK);
  const paper = contrastRatio(fill, PAPER);
  return ink >= paper ? { colour: INK, contrast: ink } : { colour: PAPER, contrast: paper };
}

/** A contrast as the modal shows it, `7.0:1` (one decimal by default). */
export function formatContrast(ratio: number, digits = 1): string {
  return `${ratio.toFixed(digits)}:1`;
}

// ---- Hue hint --------------------------------------------------------------------------------------------------

export type HueHint = 'cos' | 'ceo' | 'status';

/** Hue (0-360) and saturation (0-1, HSL) of `#RRGGBB`. */
export function hueSaturation(hex: string): { hue: number; saturation: number } {
  const n = parseInt((normaliseHex(hex) ?? '#000000').slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0 };
  const l = (max + min) / 2;
  const saturation = d / (1 - Math.abs(2 * l - 1));
  let hue: number;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  return { hue: (hue * 60 + 360) % 360, saturation };
}

const HINT_HUES: readonly { hue: number; hint: HueHint }[] = [
  { hue: 172, hint: 'cos' },
  { hue: 255, hint: 'ceo' },
  { hue: 0, hint: 'status' },
  { hue: 27, hint: 'status' },
  { hue: 50, hint: 'status' },
  { hue: 142, hint: 'status' },
];
/** Within this many degrees of a hue the app uses. */
export const HINT_RANGE_DEGREES = 15;
/** Below this saturation a colour is grey enough to carry no hint. */
export const HINT_MIN_SATURATION = 0.35;

/** A soft hint when a custom colour is close to a colour the app uses for the chief of staff, the CEO or a status; null otherwise. Never blocks. */
export function hueHint(hex: string): HueHint | null {
  const { hue, saturation } = hueSaturation(hex);
  if (saturation < HINT_MIN_SATURATION) return null;
  for (const h of HINT_HUES) {
    const diff = Math.abs(hue - h.hue);
    if (Math.min(diff, 360 - diff) <= HINT_RANGE_DEGREES) return h.hint;
  }
  return null;
}

// ---- Defaults --------------------------------------------------------------------------------------------------

/** Defaults by catalog id (`from_catalog` in org.yaml). */
export const ROLE_DEFAULTS: Readonly<Record<string, LookDefault>> = {
  engineering: { icon: 'code', colour: 'blue' },
  'design-brand': { icon: 'palette', colour: 'pink' },
  business: { icon: 'briefcase', colour: 'navy' },
  'growth-social': { icon: 'megaphone', colour: 'fuchsia' },
  legal: { icon: 'scale', colour: 'steel' },
  finance: { icon: 'wallet', colour: 'moss' },
  tax: { icon: 'calculator', colour: 'silver' },
  operations: { icon: 'workflow', colour: 'lime' },
  health: { icon: 'heart-pulse', colour: 'plum' },
  money: { icon: 'piggy-bank', colour: 'moss' },
  paperwork: { icon: 'folder-open', colour: 'steel' },
};

export const CUSTOM_DEFAULT: LookDefault = { icon: null, colour: 'neutral' };
export const CEO_DEFAULT: LookDefault = { icon: null, colour: 'violet-ceo' };
export const COS_DEFAULT: LookDefault = { icon: null, colour: 'teal-cos' };

/** The default of a department by its catalog id (`from_catalog`; "custom", "own", empty or unknown: initials on neutral). */
export function roleDefault(catalogRole: string): LookDefault {
  return Object.hasOwn(ROLE_DEFAULTS, catalogRole) ? ROLE_DEFAULTS[catalogRole] : CUSTOM_DEFAULT;
}

/**
 * The default look of every department of an org, in org.yaml order, with the duplicate rule: the first department with a
 * default colour keeps it; each later one with the same colour takes the next swatch in palette order (neutral excluded)
 * that no department uses. A custom department keeps neutral (it is not a duplicate). `taken` are the colours (names or hex)
 * that departments with an explicit colour of their own use: they are not handed out. When no swatch is free the
 * colour stays the shared default.
 */
export function departmentDefaults(departments: readonly { id: string; catalogRole: string }[], taken: readonly string[] = []): Map<string, LookDefault> {
  const out = new Map<string, LookDefault>();
  const keepers = new Set<string>();
  const pending: { id: string; base: LookDefault }[] = [];
  for (const d of departments) {
    const base = roleDefault(d.catalogRole);
    out.set(d.id, base);
    const hex = parseColour(base.colour);
    if (base.colour === 'neutral' || !hex) continue;
    if (keepers.has(hex)) pending.push({ id: d.id, base });
    else keepers.add(hex);
  }
  const used = new Set<string>(keepers);
  for (const c of taken) used.add(parseColour(c) ?? c);
  const free = SWATCHES.filter((s) => s.name !== 'neutral');
  for (const p of pending) {
    const next = free.find((s) => !used.has(s.hex));
    if (!next) continue;
    out.set(p.id, { icon: p.base.icon, colour: next.name });
    used.add(next.hex);
  }
  return out;
}

// ---- Initials --------------------------------------------------------------------------------------------------

/** Letters for a tile with no icon: the first letters of the first two words, or the first two letters of one word. */
export function initialsOf(name: string): string {
  const words = String(name ?? '').trim().split(/[\s_-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** The first letter of a name, uppercase (the CEO and the chief of staff); `?` when empty. */
export function firstLetter(name: string): string {
  const c = [...String(name ?? '').trim()][0];
  return c ? c.toUpperCase() : '?';
}

// ---- Resolution ------------------------------------------------------------------------------------------------

export interface ResolveInput {
  /** `ceo` and `cos` are circles with one letter; a `department` has its initials. */
  subject: 'ceo' | 'cos' | 'department';
  /** Display name, for the letters. */
  name: string;
  /** The stored entry, or null for none. */
  entry: LookEntry | null;
  roleDefault: LookDefault;
  /** The picture file; null: there is none. */
  picture: PictureInfo | null;
  /** Problems found while reading the entry that `resolveLook` cannot see (`colour` and `color` disagree). */
  readProblems?: LookProblem[];
}

/**
 * The fallback chain, per part: picture (when `picture: true` and the file is valid) -> icon on the colour -> the role
 * default icon -> initials, all on the entry's colour or else the default colour. A bad part is a problem and falls back on
 * its own: a bad icon keeps a good colour. Never throws.
 */
export function resolveLook(input: ResolveInput): ResolvedLook {
  const problems: LookProblem[] = [...(input.readProblems ?? [])];
  const entry = input.entry ?? {};

  let colour = parseColour(input.roleDefault.colour) ?? SWATCHES[0].hex;
  if (entry.colour !== undefined) {
    const c = parseColour(entry.colour);
    if (c) colour = c;
    else problems.push({ code: 'invalidColour', value: String(entry.colour) });
  }

  let icon: string | null = canonicalIconName(input.roleDefault.icon ?? '');
  if (entry.icon !== undefined) {
    if (isIconAllowed(entry.icon)) icon = canonicalIconName(entry.icon);
    else problems.push({ code: iconRefusal(String(entry.icon)) === 'denied' ? 'deniedIcon' : 'unknownIcon', value: String(entry.icon) });
  }

  let kind: ResolvedLook['kind'] = icon ? 'icon' : 'initials';
  let pictureStamp: string | null = null;
  if (entry.picture === true) {
    if (input.picture?.valid && input.picture.stamp) {
      kind = 'picture';
      pictureStamp = input.picture.stamp;
    } else {
      problems.push({ code: input.picture?.exists ? 'pictureInvalid' : 'pictureMissing' });
    }
  }

  const glyph = glyphOn(colour);
  return {
    kind,
    fill: colour,
    glyphColour: glyph.colour,
    contrast: glyph.contrast,
    icon,
    initials: input.subject === 'department' ? initialsOf(input.name) : firstLetter(input.name),
    pictureStamp,
    problems,
  };
}
