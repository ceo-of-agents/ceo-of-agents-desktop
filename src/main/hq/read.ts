import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DecisionRecord, Department, Initiative, WaitingEntry } from '../../shared/types';
import { parseDecisionCards } from './decisions';
import {
  buildDepartments,
  emptyOrg,
  orgYamlReadable,
  parseInitiativeStatus,
  parseOrgYaml,
  parseRoutingTable,
  parseTodo,
  parseWaiting,
  type ParsedOrg,
} from './parse';
import { readCapped } from './org-chart';

export interface LoadedHq {
  org: ParsedOrg;
  /** org.yaml is missing, empty or not valid: `org` and `departments` are then empty, not what the file said before. */
  orgReadable: boolean;
  departments: Department[];
  waiting: WaitingEntry[];
  initiatives: Initiative[];
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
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

export function loadInitiatives(hqPath: string): Initiative[] {
  const root = path.join(hqPath, 'initiatives');
  let names: string[] = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const list: Initiative[] = [];
  for (const name of names) {
    const dir = path.join(root, name);
    const file = path.join(dir, 'status.md');
    if (!isDir(dir) || !isFile(file)) continue;
    list.push(parseInitiativeStatus(name, readText(file)));
  }
  return list.sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? '') || a.slug.localeCompare(b.slug));
}

const SLUG_RE = /^[A-Za-z0-9._-]+$/;

/** The text of a Markdown file without its leading `---` frontmatter block. */
export function stripFrontmatter(md: string): string {
  const lines = md.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return md;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  return end > 0 ? lines.slice(end + 1).join('\n').replace(/^\s*\n/, '') : md;
}

/**
 * The body of `<hq>/initiatives/<slug>/status.md` (frontmatter removed), for the readable view in the side panel.
 * Null on any problem and never throws: a slug that is not a plain folder name, a missing file, a link anywhere on the
 * path (the hq's own folder may be one, nothing under it), a path that leaves `initiatives/`, or a file over 256 KB.
 */
export function readInitiativeStatus(hqPath: string, slug: string): string | null {
  try {
    if (typeof slug !== 'string' || !SLUG_RE.test(slug) || slug === '.' || slug === '..') return null;
    const realHq = fs.realpathSync(hqPath);
    const root = path.join(realHq, 'initiatives');
    const dir = path.join(root, slug);
    const file = path.join(dir, 'status.md');
    if (!fs.lstatSync(root).isDirectory() || !fs.lstatSync(dir).isDirectory()) return null;
    if (!fs.lstatSync(file).isFile()) return null;
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(file);
    if (!realFile.startsWith(realRoot + path.sep)) return null;
    const text = readCapped(realFile);
    return text === null ? null : stripFrontmatter(text);
  } catch {
    return null;
  }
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

export function loadHq(hqPath: string): LoadedHq {
  const orgText = readText(path.join(hqPath, 'org.yaml'));
  const org = orgText ? parseOrgYaml(orgText) : emptyOrg();
  const roles = parseRoutingTable(readText(path.join(hqPath, 'CLAUDE.md')));
  const cards = parseDecisionCards(readText(path.join(hqPath, 'company', 'decision-queue.md')));
  const waiting = parseWaiting(readText(path.join(hqPath, 'company', 'state.md'))).map((w) => {
    if ('unparsed' in w) return w;
    const card = cards.get(w.code);
    if (!card) return w;
    return { ...w, ...(!w.title && card.title ? { title: card.title } : {}), card, ...(card.options.length >= 2 ? { options: card.options } : {}) };
  });
  // company/todo.md is optional (plugin schema todo/1): its open T items come after the A and D items.
  const todoPath = path.join(hqPath, 'company', 'todo.md');
  if (isFile(todoPath)) waiting.push(...parseTodo(readText(todoPath)));
  return {
    org,
    orgReadable: orgYamlReadable(orgText),
    departments: buildDepartments(org, roles),
    waiting,
    initiatives: loadInitiatives(hqPath),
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
