// The notes set aside (`hold: true`) that the chief of staff's chat lists, and the reading of one. Everything here is read
// only, and what comes from a file is cleaned before it leaves. Never throws.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { ownsNote } from '../org/handoff';
import { t } from '../../shared/strings';
import type { Department, HeldNoteInfo, HeldNoteText } from '../../shared/types';
import type { InboxNote } from './inbox';
import { stripFrontmatter } from './read';

export const HELD_NOTE_MAX_BYTES = 256 * 1024;
const TITLE_MAX = 200;
const FROM_MAX = 80;

/** Control characters (tab and newline aside) and bidirectional controls. */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** One line, without hidden characters, at most `max` characters; null when nothing is left. */
export function oneLine(value: string | null, max: number): string | null {
  const chars = Array.from((value ?? '').replace(/\s+/g, ' ').replace(HIDDEN, '').trim());
  if (chars.length === 0) return null;
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}\u2026` : chars.join('');
}

/** The id of a note on the screen's side: it says nothing about where the file is. */
export const heldNoteId = (fileName: string): string => crypto.createHash('sha256').update(fileName).digest('hex').slice(0, 16);

/** Which content a note on hold has: the same bytes give the same value, whatever the file's time. Null when it cannot be read. */
export function heldVersion(hqPath: string, name: string): string | null {
  const read = readGuarded(hqPath, name);
  return read && crypto.createHash('sha256').update(`${read.size}\n`).update(read.bytes).digest('hex').slice(0, 16);
}

/** The notes on hold, oldest first (no date last, then by file name). `from` is "Persona (Role)" for a department of the org. */
export function heldList(notes: readonly InboxNote[], departments: readonly Department[]): HeldNoteInfo[] {
  return notes
    .filter((n) => n.hold)
    .sort((a, b) => (a.since === b.since ? 0 : a.since === null ? 1 : b.since === null ? -1 : a.since < b.since ? -1 : 1))
    .map((n) => {
      const name = path.basename(n.path);
      const dep = n.from === null ? undefined : departments.find((d) => ownsNote({ id: d.id, agent: d.agent, persona: d.persona }, n.from, name));
      const from = dep ? t('tab.title', { name: dep.persona, role: dep.role }) : n.from;
      return { id: heldNoteId(name), title: oneLine(n.ownTitle, TITLE_MAX), from: oneLine(from, FROM_MAX), since: n.since, version: n.version ?? n.stamp };
    });
}

const UNREADABLE: HeldNoteText = { kind: 'unreadable' };

/**
 * The first 256 KB of `<hq>/inbox/<name>` and its size; null when it cannot be read. Only a regular file whose real path is inside
 * inbox/, with no link below the hq; opened without following one and checked again on the open descriptor.
 */
function readGuarded(hqPath: string, name: string): { bytes: Buffer; size: number } | null {
  let fd: number | null = null;
  try {
    if (/[\\/\0]/.test(name)) return null;
    const dir = path.join(fs.realpathSync(hqPath), 'inbox');
    const file = path.join(dir, name);
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(file).isFile()) return null;
    if (!fs.realpathSync(file).startsWith(dir + path.sep)) return null;
    // Windows has neither flag: the checks above still apply.
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;
    const bytes = Buffer.alloc(Math.min(stat.size, HELD_NOTE_MAX_BYTES));
    let got = 0;
    while (got < bytes.length) {
      const n = fs.readSync(fd, bytes, got, bytes.length - got, got);
      if (n <= 0) break;
      got += n;
    }
    return { bytes: bytes.subarray(0, got), size: stat.size };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/** The text of a note without its frontmatter. Over 256 KB: the first part. */
export function readHeldText(hqPath: string, name: string): HeldNoteText {
  const file = readGuarded(hqPath, name);
  if (!file) return UNREADABLE;
  try {
    const read = file.bytes;
    if (read.subarray(0, 8192).includes(0)) return UNREADABLE; // not a text file
    const cut = file.size > HELD_NOTE_MAX_BYTES;
    // The decoder holds back a character the cut left unfinished.
    const raw = cut ? new StringDecoder('utf8').write(read) : read.toString('utf8');
    const text = stripFrontmatter(raw.replace(/^\uFEFF/, '')).replace(/\r\n?/g, '\n').replace(HIDDEN, '');
    if (!text.trim()) return { kind: 'empty' };
    return { kind: 'ready', text, ...(cut ? { cut: true } : {}) };
  } catch {
    return UNREADABLE;
  }
}
