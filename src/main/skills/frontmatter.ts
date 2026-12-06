// Frontmatter of skill files (read) and of department agent files (read and a narrow edit). The edit changes only the `skills` and
// `disallowedTools` keys: the yaml Document API finds where each of those pairs sits in the source, and only those lines are
// replaced, appended or removed, so every other key, comment, the line endings, a BOM and the whole body stay byte for byte.
import { isMap, isScalar, parseDocument, stringify } from 'yaml';
import { parseFrontmatter } from '../hq/org-chart';
import { toolList } from '../hq/user-agent';

export { parseFrontmatter };

/** The Markdown body after the frontmatter (all the text when there is none), without a BOM. */
export function bodyOf(text: string): string {
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const m = /^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(\r?\n|$)/.exec(t);
  return m ? t.slice(m[0].length) : t;
}

interface Located {
  bom: string;
  /** Source of the frontmatter between the two `---` lines (ends with its line ending when not empty). */
  fm: string;
  /** Offsets into `text`: where the frontmatter source starts and ends (the start of the closing `---` line). */
  start: number;
  end: number;
  eol: string;
}

/** Where the frontmatter is: first line `---`, up to the next `---` line. Null when the text has none. */
function locate(text: string): Located | null {
  const bom = text.charCodeAt(0) === 0xfeff ? '﻿' : '';
  const lines: Array<{ from: number; to: number; next: number }> = [];
  const re = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const from = m.index + (lines.length === 0 ? bom.length : 0);
    lines.push({ from, to: m.index + m[1].length, next: m.index + m[0].length });
    if (m[0].length === 0 || m.index + m[0].length >= text.length) break;
    if (lines.length > 2000) break; // an agent file's frontmatter is short
  }
  const body = (i: number) => text.slice(lines[i].from, lines[i].to);
  if (lines.length < 2 || body(0).trim() !== '---') return null;
  const close = lines.findIndex((_l, i) => i > 0 && body(i).trim() === '---');
  if (close < 0) return null;
  const start = lines[0].next;
  const end = lines[close].from;
  const firstEol = /\r\n|\n|\r/.exec(text.slice(lines[0].to, lines[0].next));
  return { bom, fm: text.slice(start, end), start, end, eol: firstEol ? firstEol[0] : '\n' };
}

export interface AgentSkillFields {
  /** The `skills:` list, null when the key is absent. */
  skills: string[] | null;
  disallowedTools: string[];
  /** The `tools:` list, null when the agent has no `tools` key (it gets every tool). */
  tools: string[] | null;
}

/** Reads the three keys the Skills feature cares about from an agent file's text. Never throws. */
export function readAgentSkillFields(text: string): AgentSkillFields {
  const { data } = parseFrontmatter(text);
  const skills = Array.isArray(data.skills) ? data.skills.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : typeof data.skills === 'string' ? toolList(data.skills) : null;
  const has = (k: string) => Object.hasOwn(data, k) && data[k] !== null && data[k] !== undefined;
  return { skills: has('skills') ? skills : null, disallowedTools: toolList(data.disallowedTools), tools: has('tools') ? toolList(data.tools) : null };
}

/** True when the agent's `tools` list lets it call the Skill tool (`Skill`, `Skill(...)` or `*`); true when it has no `tools` list. */
export function toolsAllowSkill(tools: string[] | null): boolean {
  return tools === null || tools.some((t) => t === '*' || t === 'Skill' || t.startsWith('Skill('));
}

export interface AgentEdit {
  /** The new `skills:` list; null removes the key; undefined leaves it. */
  skills?: string[] | null;
  disallowedTools?: string[] | null;
}

export type AgentEditResult = { ok: true; text: string; changed: boolean } | { ok: false; error: 'noFrontmatter' | 'invalidFrontmatter' };

/**
 * Changes only `skills` and `disallowedTools` in an agent file's frontmatter (see the file's header). A list is written as a block
 * sequence for `skills` and as a comma list for `disallowedTools` (an existing `disallowedTools` keeps its own form, comma text or list).
 */
export function editAgentFrontmatter(text: string, edit: AgentEdit): AgentEditResult {
  const loc = locate(text);
  if (!loc) return { ok: false, error: 'noFrontmatter' };
  const doc = parseDocument(loc.fm);
  if (doc.errors.length > 0) return { ok: false, error: 'invalidFrontmatter' };
  const map = isMap(doc.contents) ? doc.contents : null;
  if (doc.contents !== null && !map) return { ok: false, error: 'invalidFrontmatter' };

  const splices: Array<{ from: number; to: number; insert: string }> = [];
  let append = '';
  const emit = (key: string, value: string[] | null): void => {
    const pair = map?.items.find((p) => isScalar(p.key) && p.key.value === key);
    const existingIsSeq = !!pair && !isScalar(pair.value) && pair.value !== null && pair.value !== undefined;
    const render = (): string => {
      if (value === null) return '';
      const asText = key === 'disallowedTools' && !existingIsSeq;
      const src = stringify({ [key]: asText ? value.join(', ') : value }, { lineWidth: 0 });
      return src.replace(/\r?\n/g, loc.eol);
    };
    if (!pair) {
      if (value !== null) append += render();
      return;
    }
    const keyStart = (pair.key as { range?: [number, number, number] }).range?.[0] ?? 0;
    const valueEnd = (pair.value as { range?: [number, number, number] } | null)?.range?.[1] ?? (pair.key as { range?: [number, number, number] }).range?.[1] ?? keyStart;
    let from = keyStart;
    while (from > 0 && loc.fm[from - 1] !== '\n' && loc.fm[from - 1] !== '\r') from--;
    let to = Math.max(valueEnd, keyStart + 1);
    while (to < loc.fm.length && loc.fm[to - 1] !== '\n' && loc.fm[to - 1] !== '\r') to++;
    // `to` now sits just after the line ending of the line the value ends on (or at the end of the frontmatter).
    if (loc.fm[to - 1] === '\r' && loc.fm[to] === '\n') to++;
    splices.push({ from, to, insert: render() });
  };
  if (edit.skills !== undefined) emit('skills', edit.skills);
  if (edit.disallowedTools !== undefined) emit('disallowedTools', edit.disallowedTools);

  let fm = loc.fm;
  for (const s of splices.sort((a, b) => b.from - a.from)) fm = fm.slice(0, s.from) + s.insert + fm.slice(s.to);
  if (append) {
    if (fm !== '' && !/[\r\n]$/.test(fm)) fm += loc.eol;
    fm += append;
  }
  const out = text.slice(0, loc.start) + fm + text.slice(loc.end);
  return { ok: true, text: out, changed: out !== text };
}

/** `Skill` added to or removed from the `disallowedTools` list (entries such as `Skill(name)` are left alone). */
export function withSkillToolBlocked(text: string, blocked: boolean): AgentEditResult {
  const cur = readAgentSkillFields(text).disallowedTools;
  const has = cur.includes('Skill');
  if (blocked === has) return { ok: true, text, changed: false };
  const next = blocked ? [...cur, 'Skill'] : cur.filter((t) => t !== 'Skill');
  return editAgentFrontmatter(text, { disallowedTools: next.length > 0 ? next : null });
}

/** Sets the `name:` of a skill file's frontmatter (used when a copy is made under another name); everything else stays byte for byte. Unchanged when there is no `name:` line. */
export function renameSkillInFrontmatter(text: string, newName: string): string {
  const loc = locate(text);
  if (!loc) return text;
  const m = /^name[ \t]*:[^\r\n]*/m.exec(loc.fm);
  if (!m) return text;
  const from = loc.start + m.index;
  return text.slice(0, from) + `name: ${newName}` + text.slice(from + m[0].length);
}
