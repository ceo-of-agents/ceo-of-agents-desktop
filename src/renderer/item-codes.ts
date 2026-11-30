// Pending-item codes in chat (`<ORG>-A<n>`, `<ORG>-D<n>`, `<ORG>-T<n>`): detection at render time and lookup. Pure, so it is tested without a browser.

import type { WaitingItem } from '../shared/types';

export interface CodeMatch {
  start: number;
  end: number;
  code: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The pending-item codes of the org with this prefix in `text`: exact prefix, case-sensitive, not glued to a letter, digit, `_` or `-` before it, nor to a letter, digit or `_` after it, nor followed by `-` and a letter or digit (a trailing hyphen or dash is fine). */
export function findItemCodes(text: string, prefix: string): CodeMatch[] {
  if (!prefix || !text.includes(prefix)) return [];
  const re = new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(prefix)}-[ADT]\\d+(?![A-Za-z0-9_]|-[A-Za-z0-9])`, 'g');
  return Array.from(text.matchAll(re), (m) => ({ start: m.index, end: m.index + m[0].length, code: m[0] }));
}

/** A node of the Markdown tree (mdast), as far as this transform needs it. */
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, string> };
}

/** Nodes whose text is never turned into a code link: code (fenced and inline), links (no nested clickable), raw HTML, images, definitions. The one exception: an inline code span that is exactly one code (trimmed) becomes the button too (handled in `transform`). */
const SKIP = new Set(['code', 'inlineCode', 'link', 'linkReference', 'html', 'image', 'imageReference', 'definition']);

/** The element `Markdown` renders for a code; it is mapped to a button in `components`. */
export const ITEM_CODE_ELEMENT = 'item-code';

function transform(node: MdNode, prefix: string): void {
  if (!node.children || SKIP.has(node.type)) return;
  const out: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      const found = findItemCodes(child.value, prefix);
      if (found.length === 0) {
        out.push(child);
        continue;
      }
      let at = 0;
      for (const m of found) {
        if (m.start > at) out.push({ type: 'text', value: child.value.slice(at, m.start) });
        out.push({ type: 'text', value: m.code, data: { hName: ITEM_CODE_ELEMENT, hProperties: { code: m.code } } });
        at = m.end;
      }
      if (at < child.value.length) out.push({ type: 'text', value: child.value.slice(at) });
    } else if (child.type === 'inlineCode' && typeof child.value === 'string') {
      const v = child.value.trim();
      const found = findItemCodes(v, prefix);
      if (found.length === 1 && found[0].start === 0 && found[0].end === v.length) {
        out.push({ type: 'text', value: found[0].code, data: { hName: ITEM_CODE_ELEMENT, hProperties: { code: found[0].code } } });
      } else {
        out.push(child);
      }
    } else {
      transform(child, prefix);
      out.push(child);
    }
  }
  node.children = out;
}

/** A remark plugin: wraps each pending-item code of the org in an `item-code` element (inline code that is exactly one code is the exception to the code skip). Detection is at render time; the message text is never changed. */
export function remarkItemCodes(opts: { prefix: string }) {
  return (tree: MdNode) => transform(tree, opts.prefix);
}

export type ItemCodeResolution = { kind: 'item'; item: WaitingItem } | { kind: 'missing'; code: string };

/** The pending item with this code, or `missing` (done and removed, or never there). */
export function resolveItemCode(code: string, items: readonly WaitingItem[]): ItemCodeResolution {
  const item = items.find((i) => i.code === code);
  return item ? { kind: 'item', item } : { kind: 'missing', code };
}
