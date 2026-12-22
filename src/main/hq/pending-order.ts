// company/pending-order.md (plugin schema pending-order/1): the hand-set order of "Waiting on you". The app only reads it.
import { parse as parseYaml } from 'yaml';

const SCHEMA = 'pending-order/1';
const LINE_RE = /^- ([A-Z][A-Z0-9]{1,7}-[ADT][0-9]+)(?: \(by (?:ceo|cos)\))?\s*$/;

/**
 * The codes of the file, first place first, each once. Empty when there is no readable frontmatter or its `schema` is not
 * `pending-order/1`. A body line that is not `- <CODE>` or `- <CODE> (by ceo|cos)` is ignored. Never throws.
 */
export function parsePendingOrder(md: string): string[] {
  const lines = md.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return [];
  const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  if (end < 0) return [];
  try {
    const head = parseYaml(lines.slice(1, end).join('\n')) as { schema?: unknown } | null;
    if (head?.schema !== SCHEMA) return [];
  } catch {
    return [];
  }
  const codes = new Set<string>();
  for (const line of lines.slice(end + 1)) {
    const m = LINE_RE.exec(line);
    if (m) codes.add(m[1]);
  }
  return [...codes];
}
