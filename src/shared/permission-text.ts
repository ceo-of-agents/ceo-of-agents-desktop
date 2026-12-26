// The text of a permission card: what is shown as code, and where a command line may be drawn on several lines. Pure: no I/O.
// All of it is written by a model, so nothing may pass unseen, and drawing never changes a character of a command.
import { multilineShown, type Shown } from './remote-trigger';

/** The longest argument of a Bash rule, ` *` included. */
export const MAX_RULE_COMMAND = 200;
const MAX_CODE = 100_000;

// What `multilineShown` would change or let through although it cannot be seen: a lone CR, the two Unicode line breaks, every
// space other than the plain one, characters Unicode draws as nothing (blank letters, joiners, variation selectors...), the
// blank braille pattern and half a surrogate pair.
const UNSEEN = /\r(?!\n)|[\u2028\u2029]|(?! )\p{Zs}|\p{Default_Ignorable_Code_Point}|\u2800|\p{Cs}/gu;
/** Joiners and variation selectors: part of an emoji or of a script when they follow a visible non-ASCII character. */
const ATTACHED = /^(?:\u200C|\u200D|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}])$/u;
const JOINER = /^[\u200C\u200D]$/;
const INVISIBLE = /^[\p{Cc}\p{Cf}\p{Cs}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]$/u;

const visibleNonAscii = (c: string): boolean => (c.codePointAt(0) ?? 0) > 0x7f && !INVISIBLE.test(c);

/** The code point that ends right before `index`, or ''. */
function before(s: string, index: number): string {
  const pair = index >= 2 ? (s.codePointAt(index - 2) ?? 0) : 0;
  return pair > 0xffff ? String.fromCodePoint(pair) : s.slice(Math.max(0, index - 1), index);
}

function attached(c: string, s: string, index: number): boolean {
  const prev = before(s, index);
  if (!prev) return false;
  if (visibleNonAscii(prev)) return true;
  // The one sequence of two: a joiner after an emoji that carries its presentation selector.
  if (!JOINER.test(c) || (prev !== '\uFE0E' && prev !== '\uFE0F')) return false;
  const base = before(s, index - 1);
  return !!base && visibleNonAscii(base);
}

/** A model-written text as a code block shows it: as `multilineShown`, with every unseen character written out as `\u{..}`. */
export function codeShown(s: string, max: number = MAX_CODE): Shown {
  const written = s.replace(UNSEEN, (c: string, index: number) => (ATTACHED.test(c) && attached(c, s, index) ? c : `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`));
  return multilineShown(written, max);
}

/**
 * The lines a one-line command is drawn on: a new part opens with each `&&`, `||`, `|`, `|&`, `;` or `&` that is outside
 * quotes, brackets, `$( )` and backticks. Joined, the parts are exactly the command. When in doubt (several lines, a here
 * document, something not closed) the command is one part, as written.
 */
export function commandParts(command: string, shell: 'bash' | 'powershell'): string[] {
  const asWritten = [command];
  const bash = shell === 'bash';
  if (/[\r\n\u2028\u2029]/.test(command) || command.includes('<<')) return asWritten;
  // PowerShell: the backtick is the escape, typographic quotes are quotes, and `<#` and `--%` change how the rest is read.
  if (!bash && /[`\u2018-\u201E]|<#|--%/.test(command)) return asWritten;
  /** What closes each thing still open: `$'` is the quote with backslash escapes. */
  const open: string[] = [];
  const breaks: number[] = [];
  /** The current part has a word, so a sign may open the next one. */
  let hasWord = false;
  /** A `#` here would start a comment. */
  let wordStart = true;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const n = command[i + 1];
    const top = open[open.length - 1];
    if (top === "'") {
      if (c === "'") open.pop();
      continue;
    }
    if (bash && c === '\\') {
      i++;
      hasWord = true;
      wordStart = false;
      continue;
    }
    if (top === "$'") {
      if (c === "'") open.pop();
      continue;
    }
    if (bash && c === '$' && n === '$') {
      i++;
      hasWord = true;
      wordStart = false;
      continue;
    }
    if (top === '"') {
      if (c === '"') open.pop();
      else if (c === '`') open.push('`');
      else if (c === '$' && (n === '(' || n === '{')) {
        open.push(n === '(' ? ')' : '}');
        i++;
      }
      continue;
    }
    if (c === ' ' || c === '\t') {
      wordStart = true;
      continue;
    }
    if (c === '#' && wordStart && top !== '}' && top !== ']') break;
    wordStart = ';&|()<>'.includes(c);
    const before = hasWord;
    hasWord = true;
    if (c === top) {
      open.pop();
    } else if (c === ')' || c === ']' || c === '}') {
      return asWritten;
    } else if (c === '"' || c === "'" || c === '`') {
      open.push(c);
    } else if (bash && c === '$' && n === "'") {
      open.push("$'");
      i++;
    } else if (c === '(') open.push(')');
    else if (c === '[') open.push(']');
    else if (c === '{') open.push('}');
    else if (((c === '>' || c === '<') && n === '&') || (c === '>' && n === '|') || (c === '&' && n === '>')) {
      // Redirections, not signs.
      i++;
    } else if (!open.length && (c === '&' || c === '|' || c === ';')) {
      if (before) breaks.push(i);
      hasWord = false;
      if (c === ';' && n === ';' && command[i + 2] === '&') i += 2;
      else if ((c === ';' && (n === ';' || n === '&')) || (c === '&' && n === '&') || (c === '|' && (n === '|' || n === '&'))) i++;
    }
  }
  if (open.length) return asWritten;
  const cuts = [0, ...breaks, command.length];
  return cuts.slice(1).map((end, k) => command.slice(cuts[k], end));
}
