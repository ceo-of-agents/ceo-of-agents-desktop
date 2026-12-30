import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DecisionRecord, Department, WaitingEntry } from '../../shared/types';
import { parseDecisionCards } from './decisions';
import {
  buildDepartments,
  emptyOrg,
  orgYamlReadable,
  parseOrgYaml,
  parseRoutingTable,
  parseTodo,
  parseWaiting,
  type ParsedOrg,
} from './parse';
import { readCapped } from './org-chart';
import { parsePendingOrder } from './pending-order';

export interface LoadedHq {
  org: ParsedOrg;
  /** org.yaml is missing, empty or not valid: `org` and `departments` are then empty, not what the file said before. */
  orgReadable: boolean;
  departments: Department[];
  waiting: WaitingEntry[];
  /** company/state.md could not be read. */
  waitingUnreadable: boolean;
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function readText(p: string): string {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

export function isHq(dir: string): boolean {
  return isFile(path.join(dir, 'org.yaml')) && isFile(path.join(dir, 'CLAUDE.md'));
}

/** The text of a Markdown file without its leading `---` frontmatter block. */
export function stripFrontmatter(md: string): string {
  const lines = md.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return md;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  return end > 0 ? lines.slice(end + 1).join('\n').replace(/^\s*\n/, '') : md;
}

/** A decision number as a link carries it: 1 to 6 digits. */
export const DECISION_NUMBER_RE = /^\d{1,6}$/;

/** The title, `- Summary:` line and body of a decision record's Markdown (frontmatter removed first). Pure. */
export function parseDecisionRecord(number: string, md: string): DecisionRecord {
  const lines = stripFrontmatter(md).split(/\r?\n/);
  let title = '';
  let summary: string | null = null;
  const body: string[] = [];
  for (const line of lines) {
    if (!title) {
      const h = /^#\s+(.*\S)\s*$/.exec(line);
      if (h) {
        title = h[1].replace(/^\d+\.\s+/, '').trim();
        continue;
      }
    }
    const sm: RegExpExecArray | null = summary === null ? /^-\s+Summary:\s*(.*\S)\s*$/i.exec(line.trim()) : null;
    if (sm) {
      summary = sm[1];
      continue;
    }
    body.push(line);
  }
  return { number, title, summary, body: body.join('\n').replace(/^\s*\n/, '').trimEnd() };
}

/**
 * One decision record, `<hq>/decisions/<NNNN>-*.md`, for the read-only view. `number` is 1 to 6 digits, leading zeros dropped, then padded to 4, for the lookup;
 * the file is found by listing `decisions/`. Null on any problem and never throws: a bad number, no such record, a file that is not
 * a regular file, a link anywhere below the hq (the hq's own folder may be one), a path that leaves `decisions/`, or a file over 256 KB.
 */
export function readDecisionRecord(hqPath: string, number: string): DecisionRecord | null {
  try {
    if (typeof number !== 'string' || !DECISION_NUMBER_RE.test(number)) return null;
    const padded = number.replace(/^0+/, '').padStart(4, '0');
    const realHq = fs.realpathSync(hqPath);
    const root = path.join(realHq, 'decisions');
    if (!fs.lstatSync(root).isDirectory()) return null;
    const name = fs
      .readdirSync(root)
      .filter((n) => n.startsWith(padded + '-') && /\.md$/i.test(n) && !n.includes(path.sep))
      .sort()[0];
    if (!name) return null;
    const file = path.join(root, name);
    if (!fs.lstatSync(file).isFile()) return null;
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(file);
    if (!realFile.startsWith(realRoot + path.sep)) return null;
    const text = readCapped(realFile);
    return text === null ? null : parseDecisionRecord(padded, text);
  } catch {
    return null;
  }
}

/** The codes of the optional company/pending-order.md; empty on any problem (missing, not a regular file, too large). Never throws. */
function readPendingOrder(hqPath: string): string[] {
  const file = path.join(hqPath, 'company', 'pending-order.md');
  try {
    return isFile(file) ? parsePendingOrder(readCapped(file) ?? '') : [];
  } catch {
    return [];
  }
}

export function loadHq(hqPath: string): LoadedHq {
  const orgText = readText(path.join(hqPath, 'org.yaml'));
  const org = orgText ? parseOrgYaml(orgText) : emptyOrg();
  const roles = parseRoutingTable(readText(path.join(hqPath, 'CLAUDE.md')));
  const cards = parseDecisionCards(readText(path.join(hqPath, 'company', 'decision-queue.md')));
  const statePath = path.join(hqPath, 'company', 'state.md');
  const stateText = readText(statePath);
  const waiting = parseWaiting(stateText).map((w) => {
    if ('unparsed' in w) return w;
    const card = cards.get(w.code);
    if (!card) return w;
    return { ...w, ...(!w.title && card.title ? { title: card.title } : {}), card, ...(card.options.length >= 2 ? { options: card.options } : {}) };
  });
  // company/todo.md is optional (plugin schema todo/1): its open T items come after the A and D items.
  const todoPath = path.join(hqPath, 'company', 'todo.md');
  if (isFile(todoPath)) waiting.push(...parseTodo(readText(todoPath)));
  // Only top-level items take a place from company/pending-order.md: a child stays under its parent.
  const places = new Map(readPendingOrder(hqPath).map((code, i) => [code, i]));
  const ranked = waiting.map((w) => {
    if ('unparsed' in w || w.parent) return w;
    const rank = places.get(w.code);
    return rank === undefined ? w : { ...w, rank };
  });
  return {
    org,
    orgReadable: orgYamlReadable(orgText),
    departments: buildDepartments(org, roles),
    waiting: ranked,
    waitingUnreadable: !stateText && !isFile(statePath),
  };
}

export function orgIdFor(hqPath: string): string {
  let real = hqPath;
  try {
    real = fs.realpathSync(hqPath);
  } catch {
    // folder gone: hash the given path
  }
  return crypto.createHash('sha1').update(real).digest('hex').slice(0, 12);
}
