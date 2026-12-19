// Icons of a look (spec: department looks, section 5). Pure.
//
// The icon set is every icon of the bundled lucide-react version (`LUCIDE_ICON_NAMES`, generated from the package by
// `scripts/lucide-icons.mjs`, deprecated icons already left out) minus the icons with a spark part in the name
// (no spark glyphs, visual identity rule). The same `isIconAllowed` test validates a name on read, on save and in the picker.
import { LUCIDE_DEPRECATED_ICONS, LUCIDE_ICON_ALIASES, LUCIDE_ICON_NAMES } from './lucide-icons.generated';

/** A `-`-separated part of an icon name that makes the icon unusable. */
export const DENIED_ICON_PARTS: readonly string[] = ['star', 'stars', 'sparkle', 'sparkles', 'asterisk'];

const NAMES = new Set<string>(LUCIDE_ICON_NAMES);
const DEPRECATED = new Set<string>(LUCIDE_DEPRECATED_ICONS);
const hasDeniedPart = (name: string): boolean => name.split('-').some((p) => DENIED_ICON_PARTS.includes(p));

/** The canonical name of an icon the package can load (an alias gives its target), or null when the name is not an icon of the bundled set. Deprecated icons are not in the set. */
export function canonicalIconName(name: string): string | null {
  if (typeof name !== 'string') return null;
  if (NAMES.has(name)) return name;
  return Object.hasOwn(LUCIDE_ICON_ALIASES, name) ? LUCIDE_ICON_ALIASES[name] : null;
}

/** True when the name is a usable icon: in the bundled set (or an alias of it), not deprecated, no spark part. Never true for a name that came from user input and is not exactly a name. */
export function isIconAllowed(name: unknown): name is string {
  if (typeof name !== 'string' || !name) return false;
  const canonical = canonicalIconName(name);
  return canonical !== null && !hasDeniedPart(name) && !hasDeniedPart(canonical);
}

/** Why a name is not usable: `unknown` (not an icon of the bundled version) or `denied` (it is one, but deprecated or with a spark part). Null when it is allowed. */
export function iconRefusal(name: string): 'unknown' | 'denied' | null {
  if (isIconAllowed(name)) return null;
  return DEPRECATED.has(name) || canonicalIconName(name) !== null ? 'denied' : 'unknown';
}

/** Every icon the picker can show (canonical names, sorted; aliases are not listed twice). */
export const ALLOWED_ICON_NAMES: readonly string[] = LUCIDE_ICON_NAMES.filter((n) => !hasDeniedPart(n));

/** Search words that point at icons by meaning (spec section 5). Keys are lowercase single words. */
export const ICON_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  law: ['scale', 'gavel', 'landmark'],
  legal: ['scale', 'gavel', 'landmark'],
  money: ['wallet', 'banknote', 'coins', 'piggy-bank'],
  finance: ['wallet', 'banknote', 'coins', 'piggy-bank'],
  marketing: ['megaphone', 'share-2', 'at-sign'],
  social: ['megaphone', 'share-2', 'at-sign'],
  design: ['palette', 'pen-tool', 'brush'],
  code: ['code', 'terminal', 'git-branch'],
  dev: ['code', 'terminal', 'git-branch'],
  tax: ['calculator', 'receipt'],
  ops: ['workflow', 'settings-2'],
  health: ['heart-pulse', 'stethoscope'],
  docs: ['folder-open', 'file-text'],
  paperwork: ['folder-open', 'file-text'],
  people: ['users'],
  hr: ['users'],
  sales: ['handshake', 'briefcase'],
  data: ['chart-line', 'database'],
  support: ['headphones'],
  research: ['flask-conical', 'search'],
};

/** The icons of the old fixed list, shown after the role default in the "Suggested" row. */
export const SUGGESTED_ICONS: readonly string[] = [
  'code', 'pen-tool', 'palette', 'megaphone', 'scale', 'wallet', 'calculator', 'chart-line', 'users', 'wrench', 'book-open', 'shield-check', 'briefcase', 'search', 'flask-conical', 'headphones',
];

/** The "Suggested" row: the role default first (when it is an allowed icon), then the 16 icons of `SUGGESTED_ICONS`, no icon twice. */
export function suggestedIcons(roleDefault: string | null = null): string[] {
  const out: string[] = [];
  for (const n of [roleDefault, ...SUGGESTED_ICONS]) if (n && isIconAllowed(n) && !out.includes(n)) out.push(n);
  return out;
}

const words = (s: string): string[] => s.toLowerCase().split(/[\s_-]+/).filter(Boolean);

/**
 * Icons for a search text, best first: the synonym targets (when a word of the query is a synonym key, in the order of the
 * map), then icons whose name, split on `-`, has a part equal to every word (before) or starting with every word.
 * An empty query gives no result (the picker shows all icons itself). Only allowed icons; each at most once.
 */
export function searchIcons(query: string, limit = Infinity): string[] {
  const q = words(typeof query === 'string' ? query : '');
  if (q.length === 0) return [];
  const out: string[] = [];
  const push = (n: string) => {
    if (out.length < limit && !out.includes(n)) out.push(n);
  };
  for (const w of q) if (Object.hasOwn(ICON_SYNONYMS, w)) for (const n of ICON_SYNONYMS[w]) if (isIconAllowed(n)) push(n);
  const exact: string[] = [];
  const prefix: string[] = [];
  for (const name of ALLOWED_ICON_NAMES) {
    const parts = name.split('-');
    if (q.every((w) => parts.includes(w))) exact.push(name);
    else if (q.every((w) => parts.some((p) => p.startsWith(w)))) prefix.push(name);
  }
  for (const n of exact) push(n);
  for (const n of prefix) push(n);
  return out;
}

/** Parts of an icon name that mark a text-formatting or alignment glyph: a poor avatar, so the picker leaves them out (a saved name still reads). */
const FORMATTING_PARTS: readonly string[] = ['align', 'bold', 'italic', 'underline', 'strikethrough', 'heading', 'pilcrow', 'indent', 'outdent', 'baseline', 'subscript', 'superscript', 'formatting', 'spell'];

/** True for a text-formatting, text-alignment or sort-by-letter glyph (A-Z, text-select, wrap-text and the like). */
export function isFormattingIcon(name: string): boolean {
  const parts = name.split('-');
  return parts.some((p) => FORMATTING_PARTS.includes(p)) || (parts.includes('a') && parts.includes('z')) || name === 'a-large-small' || name === 'type' || name === 'text' || name.startsWith('text-') || name.startsWith('case-');
}

/** The icons the avatar picker offers: the allowed set without formatting glyphs, those the search synonyms point at (the role-related ones) first, then the rest in order. */
export const PICKER_ICON_NAMES: readonly string[] = (() => {
  const usable = ALLOWED_ICON_NAMES.filter((n) => !isFormattingIcon(n));
  const first = new Set<string>();
  for (const names of Object.values(ICON_SYNONYMS)) for (const n of names) if (usable.includes(n)) first.add(n);
  for (const n of SUGGESTED_ICONS) if (usable.includes(n)) first.add(n);
  return [...first, ...usable.filter((n) => !first.has(n))];
})();
