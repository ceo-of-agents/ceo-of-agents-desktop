// Pending-item codes (`<ORG>-A<n>`, `<ORG>-D<n>`, `<ORG>-T<n>`) found in plain text. Pure: main and renderer.
export interface CodeMatch {
  start: number;
  end: number;
  code: string;
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The pending-item codes of the org with this prefix in `text`: exact prefix, case-sensitive, not glued to a letter, digit, `_` or `-` before it, nor to a letter, digit or `_` after it, nor followed by `-` and a letter or digit (a trailing hyphen or dash is fine). */
export function findItemCodes(text: string, prefix: string): CodeMatch[] {
  if (!prefix || !text.includes(prefix)) return [];
  const re = new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(prefix)}-[ADT]\\d+(?![A-Za-z0-9_]|-[A-Za-z0-9])`, 'g');
  return Array.from(text.matchAll(re), (m) => ({ start: m.index, end: m.index + m[0].length, code: m[0] }));
}

/** A plain-text title with each code of the org replaced by that item's title, as a message shows it (`unnamed` for one not pending). */
export function codeTitles(text: string, prefix: string, titles: ReadonlyMap<string, string> | undefined, unnamed: string): string {
  let out = '';
  let at = 0;
  for (const m of findItemCodes(text, prefix)) {
    out += text.slice(at, m.start) + (titles?.get(m.code) || unnamed);
    at = m.end;
  }
  return out + text.slice(at);
}
