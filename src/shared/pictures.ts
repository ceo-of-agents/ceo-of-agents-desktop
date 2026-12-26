// Pictures an agent names in its answer (`![alt](path "name")`, #272). Pure, used by main and renderer: one parser for both, the one the
// chat renders with (remark-parse + remark-gfm), so both see the same references.
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified, type Data, type Processor } from 'unified';

/** At most this many pictures in one answer; the others stay as their description. */
export const MAX_PICTURES = 12;
/** The element of a run of pictures that stand alone; its `refkeys` property is a JSON list of `pictureKey`s. */
export const PICTURE_GROUP_ELEMENT = 'picture-group';
/** The element of a picture inside other text; its `refkey` property is its `pictureKey`, its text the picture's name. */
export const PICTURE_LINK_ELEMENT = 'picture-link';

export interface PictureRef {
  /** 1-based, in document order. */
  n: number;
  /** The path as the Markdown parser gives it. */
  src: string;
  alt: string;
  title: string;
  name: string;
  /** It stands alone somewhere: in a paragraph holding only pictures. */
  block: boolean;
  /** Its number among the pictures that stand alone; null when there is only one, and for the others. */
  number: number | null;
}

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  title?: string | null;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, string> };
}

type FromMarkdownExtension = NonNullable<Data['fromMarkdownExtensions']>[number];

// A backslash before punctuation is a Markdown escape, so `C:\x\.claude` would lose one: a drive path keeps them, but for `\ ( ) < >`.
const windowsPaths: FromMarkdownExtension = {
  exit: {
    resourceDestinationString(token) {
      const read = this.resume();
      const raw = this.sliceSerialize(token);
      (this.stack[this.stack.length - 1] as MdNode).url = /^[A-Za-z]:\\/.test(raw) ? raw.replace(/\\([\\()<>])/g, '$1') : read;
    },
  },
};

function keepWindowsPaths(processor: Processor): void {
  const data = processor.data();
  (data.fromMarkdownExtensions ??= []).push(windowsPaths);
}

const parser = unified().use(remarkParse).use(remarkGfm);
keepWindowsPaths(parser as unknown as Processor);
const parse = (text: string): MdNode => parser.parse(text) as unknown as MdNode;

/** A path on this computer: no URL scheme (a Windows drive is not one) and no `//host`. */
function isLocalSrc(src: string): boolean {
  if (!src || src.startsWith('//')) return false;
  return /^[A-Za-z]:[\\/]/.test(src) || !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src);
}

const isLocalImage = (node: MdNode): boolean => node.type === 'image' && isLocalSrc(node.url ?? '');

type RefParts = { src: string; alt: string; title: string };
const partsOf = (node: MdNode): RefParts => ({ src: node.url ?? '', alt: node.alt ?? '', title: node.title ?? '' });

/** Identifies a reference: the same path, description and name are the same picture. */
export function pictureKey(ref: RefParts): string {
  return JSON.stringify([ref.src, ref.alt, ref.title]);
}

function pictureName(src: string, title: string): string {
  if (title.trim()) return title.trim();
  let base = src.split(/[\\/]/).filter(Boolean).pop() ?? src;
  try {
    base = decodeURIComponent(base);
  } catch {
    // a lone % stays as written
  }
  const name = base.replace(/(?!^)\.[^.]*$/, '').replace(/[-_]+/g, ' ').trim() || base;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** White space, a line break, or an element with no text of its own (the streaming caret). */
const isBlank = (node: MdNode): boolean => node.type === 'break' || (node.type === 'text' && !(node.value ?? '').trim());

/** A paragraph holding only local pictures and white space. */
function isPictureParagraph(node: MdNode): boolean {
  if (node.type !== 'paragraph' || !node.children) return false;
  return node.children.some(isLocalImage) && node.children.every((c) => isLocalImage(c) || isBlank(c));
}

function collect(tree: MdNode): PictureRef[] {
  const found = new Map<string, { parts: RefParts; blockAt: number | null }>();
  let at = 0;
  const walk = (node: MdNode, alone: boolean) => {
    // A picture inside a link is not a reference: it takes no number and no place among the pictures.
    if (node.type === 'link' || node.type === 'linkReference') return;
    if (isLocalImage(node)) {
      const parts = partsOf(node);
      const key = pictureKey(parts);
      const entry = found.get(key) ?? { parts, blockAt: null };
      if (alone && entry.blockAt === null) entry.blockAt = at;
      at++;
      found.set(key, entry);
      return;
    }
    const inside = isPictureParagraph(node);
    for (const child of node.children ?? []) walk(child, inside);
  };
  walk(tree, false);
  const entries = [...found.values()].slice(0, MAX_PICTURES);
  // Numbers follow the order in which the pictures show on their own, not where they were first named.
  const blocks = entries.filter((e) => e.blockAt !== null).sort((a, b) => (a.blockAt as number) - (b.blockAt as number));
  return entries.map((e, i) => ({
    n: i + 1,
    ...e.parts,
    name: pictureName(e.parts.src, e.parts.title),
    block: e.blockAt !== null,
    number: e.blockAt !== null && blocks.length > 1 ? blocks.indexOf(e) + 1 : null,
  }));
}

/** Every local inline image of the answer, identical ones once, at most `MAX_PICTURES`. */
export function pictureRefs(text: string): PictureRef[] {
  return text.includes('![') ? collect(parse(text)) : [];
}

function group(node: MdNode, refs: ReadonlyMap<string, PictureRef>): void {
  if (!node.children) return;
  const out: MdNode[] = [];
  let keys = new Set<string>();
  // The pictures of the run that are over the limit: they stay as the parser made them, after the group.
  let rest: MdNode[] = [];
  const flush = () => {
    if (keys.size) out.push({ type: PICTURE_GROUP_ELEMENT, children: [], data: { hName: PICTURE_GROUP_ELEMENT, hProperties: { refkeys: JSON.stringify([...keys]) } } });
    if (rest.length) out.push({ type: 'paragraph', children: rest });
    keys = new Set();
    rest = [];
  };
  for (const child of node.children) {
    if (isPictureParagraph(child)) {
      for (const image of (child.children as MdNode[]).filter(isLocalImage)) {
        const key = pictureKey(partsOf(image));
        if (refs.has(key)) keys.add(key);
        else rest.push(image);
      }
      continue;
    }
    flush();
    if (isLocalImage(child)) {
      const ref = refs.get(pictureKey(partsOf(child)));
      out.push(
        ref
          ? { type: PICTURE_LINK_ELEMENT, children: [{ type: 'text', value: ref.name }], data: { hName: PICTURE_LINK_ELEMENT, hProperties: { refkey: pictureKey(ref) } } }
          : child,
      );
      continue;
    }
    // A picture that is itself the text of a link stays as it is: nothing clickable inside a link.
    if (child.type !== 'link' && child.type !== 'linkReference') group(child, refs);
    out.push(child);
  }
  flush();
  node.children = out;
}

/**
 * A remark plugin: each run of adjacent paragraphs that hold only pictures becomes one `picture-group` element, and each picture inside
 * other text a `picture-link`. It goes before the streaming caret's plugin. An answer drawn in parts gives `refs`, the list of the whole
 * answer (`pictureRefs`): a part parsed alone would number and limit only its own.
 */
export function remarkPictures(this: Processor | void, options: { refs?: readonly PictureRef[] } = {}) {
  // Run by a processor, it also sets how that one reads a path, as `parser` does.
  if (this) keepWindowsPaths(this);
  return (tree: unknown) => {
    const root = tree as MdNode;
    group(root, new Map((options.refs ?? collect(root)).map((ref) => [pictureKey(ref), ref])));
  };
}

// ---------- a reference that is still being written ----------

/** Past a quoted or bracketed run that starts at `i`: the index after `close`, or -1 when the text ends first. */
function after(s: string, i: number, close: string): number {
  for (; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === close) return i + 1;
  }
  return -1;
}

const skipSpace = (s: string, i: number): number => {
  while (i < s.length && /\s/.test(s[i])) i++;
  return i;
};

/** True when `s`, which starts with `!`, is the beginning of an inline image that is not closed yet. */
function isOpenImage(s: string): boolean {
  if (s.length === 1) return true;
  if (s[1] !== '[') return false;
  let depth = 1;
  let i = 2;
  for (; i < s.length && depth > 0; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '[') depth++;
    else if (s[i] === ']') depth--;
  }
  if (depth > 0 || i >= s.length) return true;
  if (s[i] !== '(') return false;
  i = skipSpace(s, i + 1);
  if (i >= s.length) return true;
  if (s[i] === '<') {
    for (i++; i < s.length && s[i] !== '>'; i++) {
      if (s[i] === '\n' || s[i] === '<') return false;
      if (s[i] === '\\') i++;
    }
    if (i >= s.length) return true;
    i++;
  } else {
    for (let open = 0; i < s.length && !/\s/.test(s[i]); i++) {
      if (s[i] === '\\') i++;
      else if (s[i] === '(') open++;
      else if (s[i] === ')') {
        if (open === 0) return false; // closed
        open--;
      }
    }
  }
  if (i >= s.length) return true;
  const spaced = skipSpace(s, i);
  if (spaced >= s.length) return true;
  const quote = s[spaced];
  if (spaced === i || (quote !== '"' && quote !== "'" && quote !== '(')) return false;
  const end = after(s, spaced + 1, quote === '(' ? ')' : quote);
  return end < 0 || skipSpace(s, end) >= s.length;
}

function inCode(node: MdNode, offset: number): boolean {
  if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'html') {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? 0;
    return offset >= start && offset < end;
  }
  return (node.children ?? []).some((c) => inCode(c, offset));
}

/** For a text that is still arriving: cuts an image reference not yet complete at its end, so no part of it ever shows. */
export function hideOpenPicture(text: string): string {
  // A reference never crosses a blank line: only the last block can hold an open one.
  let from = 0;
  for (const blank of text.matchAll(/\n[ \t\r]*(?=\n)/g)) from = blank.index + blank[0].length + 1;
  let tree: MdNode | null = null;
  for (let i = text.indexOf('!', from); i >= 0; i = text.indexOf('!', i + 1)) {
    let slashes = 0;
    while (text[i - 1 - slashes] === '\\') slashes++;
    if (slashes % 2 === 1 || !isOpenImage(text.slice(i))) continue;
    tree ??= parse(text);
    if (!inCode(tree, i)) return text.slice(0, i);
  }
  return text;
}
