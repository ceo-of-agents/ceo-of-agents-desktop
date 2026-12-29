// The one line the app writes in `company/state.md`: the waiting item of a scheduled task, under "Waiting on the CEO"
// (the plugin's `state/1`). Pure. It adds a line or rewrites its own; it removes none, writes no D item and leaves every
// other byte as written.
import { parse as parseYaml } from 'yaml';
import { safeSentence } from '../scheduled/recorder-text';

const MAX_LINE = 300;
const DUE_DAYS = 14;
const HEADING = /^##\s+Waiting on the CEO\s*$/;

export interface OpenItem {
  /** The index of its line in the file. */
  at: number;
  code: number;
  urgency: string;
  kind: 'ok' | 'do';
  /** The quoted sentence, when it has one. */
  ask: string | null;
  since: string;
  due: string;
  /** Other `;` parts of the since marker, kept when the line is rewritten (a `stream` part is not: the format has none on this line). */
  keep?: string[];
}

export interface ScheduledItem {
  orgId: string;
  slug: string;
  /** The task's name. */
  title: string | undefined;
  unnamed: string;
  /** The words before the quoted sentence, and those of a line with none. */
  lead: { ask: string; bare: string };
  ask: string | null;
  kind: 'ok' | 'do';
  today: string;
}

/** Lines with their endings. */
const linesOf = (text: string): string[] => text.split(/(?<=\n)/);
const bare = (line: string): string => line.replace(/\r?\n$/, '');
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The lines of the one waiting section: `[from, to)` after its heading; null when there is not exactly one. */
function sectionOf(lines: string[]): { from: number; to: number } | null {
  const heads = lines.flatMap((l, i) => (HEADING.test(bare(l)) ? [i] : []));
  if (heads.length !== 1) return null;
  const from = heads[0] + 1;
  const next = lines.findIndex((l, i) => i >= from && /^##\s/.test(l));
  return { from, to: next < 0 ? lines.length : next };
}

function openIn(lines: string[], { from, to }: { from: number; to: number }, orgId: string, slug: string): OpenItem | null {
  const shape = new RegExp(`^- ${escaped(orgId)}-A(\\d+) \\[(high|normal|low)\\] \\{(ok|do)\\}: \\*\\*[^*:]{1,60}\\*\\*: [^"]+?(?: "([^"]*)")?, see company/scheduled/${escaped(slug)}\\.md \\(due ([0-9Q-]+)\\) \\(since (\\d{4}-\\d{2}-\\d{2})((?:;[^;()]*)*)\\)$`, 'u');
  for (let at = from; at < to; at++) {
    const m = shape.exec(bare(lines[at]));
    if (!m) continue;
    // Ours when one part of the marker is `by cos`, wherever it is, and no other names an owner.
    const parts = m[7].split(';').map((p) => p.trim()).filter(Boolean);
    const owners = parts.filter((p) => /^by(\s|$)/i.test(p));
    if (owners.length !== 1 || owners[0] !== 'by cos') continue;
    const keep = parts.filter((p) => p !== 'by cos' && !/^stream(\s|$)/i.test(p));
    return { at, code: Number(m[1]), urgency: m[2], kind: m[3] as 'ok' | 'do', ask: m[4] ?? null, due: m[5], since: m[6], ...(keep.length > 0 ? { keep } : {}) };
  }
  return null;
}

/** The task's open item of the app's own shape, or null. */
export function openScheduledItem(stateText: string, orgId: string, slug: string): OpenItem | null {
  const lines = linesOf(stateText);
  const section = sectionOf(lines);
  return section ? openIn(lines, section, orgId, slug) : null;
}

/** A task's name as a title: the alphabet of a sentence without `:`. */
function titleOf(name: string | undefined, max: number, unnamed: string): string {
  const plain = [...(name ?? '').replace(/[^\p{L}\p{M}\p{Nd} ,.;!?'’%+-]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
  return safeSentence(plain, max) ?? unnamed;
}

const dueAfter = (today: string): string => new Date(Date.parse(`${today}T00:00:00Z`) + DUE_DAYS * 86_400_000).toISOString().slice(0, 10);

/** The file with the task's item added or rewritten; null when it cannot be done. */
export function putScheduledItem(stateText: string, item: ScheduledItem): string | null {
  const { orgId, slug } = item;
  if (!/^[A-Z0-9]+$/.test(orgId)) return null;
  const lines = linesOf(stateText);
  if (bare(lines[0] ?? '').replace(/^\uFEFF/, '') !== '---') return null;
  const end = lines.findIndex((l, i) => i > 0 && bare(l) === '---');
  if (end < 0) return null;
  let front: unknown;
  try {
    front = parseYaml(lines.slice(1, end).join(''), { logLevel: 'error' });
  } catch {
    return null;
  }
  const { schema, org_id: id, next_action: next } = (front ?? {}) as Record<string, unknown>;
  if (schema !== 'state/1' || id !== orgId || !Number.isSafeInteger(next)) return null;
  const counters = lines.flatMap((l, i) => (i > 0 && i < end && /^next_action:\s*\d+\s*$/.test(bare(l)) ? [i] : []));
  const section = sectionOf(lines);
  if (!section || section.from <= end || counters.length !== 1) return null;

  const open = openIn(lines, section, orgId, slug);
  const used = [...stateText.matchAll(new RegExp(`\\b${orgId}-A(\\d+)\\b`, 'g'))].map((m) => Number(m[1]));
  const code = open?.code ?? Math.max(next as number, ...used.map((n) => n + 1));
  const ask = item.ask === null ? null : safeSentence(item.ask, 120);
  const write = (title: string, kind: 'ok' | 'do', quoted: string | null): string => {
    const words = quoted === null ? item.lead.bare : `${item.lead.ask} "${quoted}"`;
    return `- ${orgId}-A${code} [${open?.urgency ?? 'normal'}] {${kind}}: **${title}**: ${words}, see company/scheduled/${slug}.md (due ${open?.due ?? dueAfter(item.today)}) (since ${open?.since ?? item.today}${(open?.keep ?? []).map((p) => `; ${p}`).join('')}; by cos)`;
  };
  // An approval is of one thing seen whole: never of an item that already waits, never without its sentence.
  const tries: Array<[number, string | null]> = ask === null ? [[60, null], [40, null]] : [[60, ask], [40, ask], [60, null], [40, null]];
  const line = tries
    .map(([max, quoted]) => write(titleOf(item.title, max, item.unnamed), quoted !== null && !open ? item.kind : 'do', quoted))
    .find((l) => [...l].length <= MAX_LINE);
  if (line === undefined) return null;

  const eol = /\r\n$/.test(lines[0]) ? '\r\n' : '\n';
  const ending = (l: string): string => l.slice(bare(l).length);
  if (open) lines[open.at] = `${line}${ending(lines[open.at])}`;
  else {
    let none = -1;
    let last = section.from - 1;
    for (let i = section.from; i < section.to; i++) {
      if (/^-\s+none\s*$/i.test(bare(lines[i]))) none = i;
      if (bare(lines[i]).trim()) last = i;
    }
    if (none >= 0) lines[none] = `${line}${ending(lines[none])}`;
    else {
      // With an empty section, after the blank line under the heading.
      if (last === section.from - 1 && section.from < section.to - 1) last = section.from;
      const ended = ending(lines[last]) !== '';
      if (!ended) lines[last] += eol;
      lines.splice(last + 1, 0, ended ? `${line}${eol}` : line);
    }
    const counter = counters[0];
    lines[counter] = `next_action: ${code + 1}${ending(lines[counter])}`;
  }
  return lines.join('');
}
