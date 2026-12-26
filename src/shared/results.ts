// The files an agent declares as finished in its answer: `[title](coa:result/<path>)`. Pure, the one place that reads the form, for main
// and renderer alike: the parser is the one the chat renders with (as in ./pictures.ts), so code blocks and inline code do not count.
// As with pictures, only the inline form counts, not a reference-style link.
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

export const RESULT_PREFIX = 'coa:result/';
/** At most this many results in one answer, as for pictures: a longer list is not a list of finished work. */
export const MAX_RESULTS = 12;
/** Only this much of a longer answer is read, up to its last blank line. */
export const MAX_RESULT_TEXT = 200_000;
const MAX_TITLE = 200;

export type ResultKind = 'document' | 'picture' | 'page' | 'pdf' | 'other';

export interface ResultRef {
  /** 1-based, in document order. */
  n: number;
  /** The link words; empty when there are none. */
  title: string;
  /** The path as the Markdown parser gives it. */
  src: string;
}

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  children?: MdNode[];
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** The path a result link names, as written; null for any other link. */
export function parseResultHref(href: string): string | null {
  if (typeof href !== 'string' || !href.startsWith(RESULT_PREFIX)) return null;
  return href.slice(RESULT_PREFIX.length) || null;
}

/** Tells apart two results: a path and its percent-encoded form are the same one. */
export function resultKey(src: string): string {
  try {
    return decodeURIComponent(src);
  } catch {
    return src;
  }
}

const textOf = (node: MdNode): string => (node.type === 'image' ? (node.alt ?? '') : (node.value ?? (node.children ?? []).map(textOf).join('')));

function bounded(text: string): string {
  if (text.length <= MAX_RESULT_TEXT) return text;
  const head = text.slice(0, MAX_RESULT_TEXT);
  let end = 0;
  for (const blank of head.matchAll(/\n[ \t\r]*(?=\n)/g)) end = blank.index;
  return head.slice(0, end);
}

/** The results of an answer: each path once (the first words stay), at most `MAX_RESULTS`. */
export function resultRefs(text: string): ResultRef[] {
  if (!text.includes(RESULT_PREFIX)) return [];
  const found = new Map<string, ResultRef>();
  // A stack, not recursion: deeply nested input must not overflow.
  const stack: MdNode[] = [parser.parse(bounded(text)) as unknown as MdNode];
  while (stack.length > 0 && found.size < MAX_RESULTS) {
    const node = stack.pop() as MdNode;
    const src = node.type === 'link' ? parseResultHref(node.url ?? '') : null;
    if (src !== null) {
      const key = resultKey(src);
      const words = textOf(node).replace(/\s+/g, ' ').trim();
      // `<coa:result/x>` has no words of its own.
      if (!found.has(key)) found.set(key, { n: found.size + 1, title: words === node.url ? '' : words.slice(0, MAX_TITLE), src });
      continue;
    }
    for (let i = (node.children?.length ?? 0) - 1; i >= 0; i--) stack.push((node.children as MdNode[])[i]);
  }
  return [...found.values()];
}

const KINDS: Record<string, ResultKind> = {
  md: 'document', markdown: 'document',
  png: 'picture', jpg: 'picture', jpeg: 'picture', gif: 'picture', webp: 'picture', svg: 'picture',
  html: 'page', htm: 'page',
  pdf: 'pdf',
};

export function resultKind(name: string): ResultKind {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase() ?? '';
  return Object.hasOwn(KINDS, ext) ? KINDS[ext] : 'other';
}
