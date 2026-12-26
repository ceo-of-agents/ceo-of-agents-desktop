// The pictures of agents' answers (#272), for one org. While an answer is written, each complete reference is read, checked, drawn and
// copied once; when the answer's entry is appended its pictures move to it; at the end of the turn each file is read once more, and after
// that the entry's record never changes. Nothing here is awaited by the chat, and every error is caught: the text shows whatever happens
// to the pictures. No Electron.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanFileName } from '../../shared/attachments';
import { pictureBacking } from '../../shared/picture-backing';
import { hideOpenPicture, pictureRefs, type PictureRef } from '../../shared/pictures';
import type { PictureProblem, PictureView, ThreadEntry, ThreadId } from '../../shared/types';
import type { PictureDrawer } from './draw';
import { inspectPicture, type PictureType } from './inspect';
import type { PictureItem, PictureRecord, PictureStore } from './picture-store';
import { fileIdOf, openAllowed, resolveAllowed, type AllowedRoots } from '../files/allowed-path';
import type { SessionFolder } from './session-folder';

/** The streamed text is parsed at most once in this time. */
export const PARSE_EVERY_MS = 300;
const DRAWINGS_KEPT = 64;

/** What a chat tells about its answers. Nothing here throws. */
export interface ThreadPictures {
  /** The text streamed so far in the turn in flight. */
  streamed(text: string): void;
  /** An answer's entry is about to be appended: true when it has pictures (its record is written by then). */
  take(entryId: string, text: string): boolean;
  /** The streamed text is gone with no entry. */
  dropLive(): void;
  /** The turn ended (also stopped or failed). */
  turnEnded(): void;
  /** The temporary folder of the session that runs now, null when it has none. */
  sessionFolder(folder: SessionFolder | null): void;
}

type Copy =
  | { ok: true; file: string; type: PictureType; width: number; height: number; scalable: boolean; backing: 'dark' | 'light' | null; original: string; tile: string; full: string | null; changedAt?: string; size?: number }
  | { ok: false; problem: PictureProblem; file: string | null };

type Drawn = { tile: string; full: string | null; backing: 'dark' | 'light' | null };

interface Turn {
  /** What each path gave; no value yet while it is being read. */
  reads: Map<string, Copy | undefined>;
  /** The references of the text being streamed. */
  live: PictureRef[];
  /** The entries appended in this turn whose records are not final. */
  entries: Map<string, PictureRecord>;
  /** Contents that could not be drawn in this turn: not tried twice. */
  failed: Set<string>;
  /** The session's temporary folder while this turn ran: a read queued after it ended still uses it. */
  folder: SessionFolder | null;
}

interface Chat {
  turn: Turn;
  /** Every turn whose entries are not final yet, the current one included. */
  open: Set<Turn>;
  scanned: number;
  parsedAt: number;
  text: string;
  timer: unknown;
  closed: boolean;
}

export interface AnswerPicturesDeps {
  hqPath: string;
  /** The registered repo folders, read at each use. */
  repoPaths: () => string[];
  store: PictureStore;
  drawer: () => PictureDrawer;
  changed: (threadId: ThreadId, entryId: string) => void;
  /** The preview of results is on: copies note their file's change time and size, and views say which file it is. */
  stamp?: boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

const newTurn = (folder: SessionFolder | null = null): Turn => ({ reads: new Map(), live: [], entries: new Map(), failed: new Set(), folder });

/** The index after the `)` that closes a destination opened before `from`; -1 when the line or the text ends first. */
function closeOf(text: string, from: number): number {
  for (let i = from, depth = 0; i < text.length && text[i] !== '\n'; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      if (depth === 0) return i + 1;
      depth--;
    }
  }
  return -1;
}

function itemOf(ref: PictureRef, read: Copy | undefined, final: boolean): PictureItem {
  const empty = { width: 0, height: 0, scalable: false, backing: null, fileName: '', file: null, original: null, tile: null, full: null, type: null };
  if (read?.ok) {
    const { ok: _ok, ...copy } = read;
    return { ...ref, ...copy, status: 'ready', fileName: path.basename(read.file) };
  }
  const file = read ? { file: read.file, fileName: read.file ? path.basename(read.file) : '' } : {};
  // Not there, or not readable yet (being written): it may still come while the turn runs.
  if (!final && (!read || read.problem === 'missing' || read.problem === 'unreadable')) return { ...ref, ...empty, ...file, status: 'making' };
  return { ...ref, ...empty, ...file, status: 'problem', problem: read?.problem ?? 'missing' };
}

/** The reference part of an item. */
const refOf = ({ n, number, src, alt, title, name, block }: PictureItem): PictureRef => ({ n, number, src, alt, title, name, block });

/** A good copy of an item, or nothing: a later read that fails never replaces it. */
function copyOf(i: PictureItem): Copy | undefined {
  if (i.status !== 'ready' || !i.file || !i.type || !i.original || !i.tile) return undefined;
  return { ok: true, file: i.file, type: i.type, width: i.width, height: i.height, scalable: i.scalable, backing: i.backing, original: i.original, tile: i.tile, full: i.full, ...(i.changedAt ? { changedAt: i.changedAt, size: i.size } : {}) };
}

export class AnswerPictures {
  private readonly chats = new Map<ThreadId, Chat>();
  /** By the hash of the original: the same content is not drawn twice. */
  private readonly drawings = new Map<string, Drawn>();
  /** Reads and drawings run one at a time, in order. */
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(private readonly d: AnswerPicturesDeps) {}

  forThread(threadId: ThreadId): ThreadPictures {
    const safe = <T>(fallback: T, work: (chat: Chat) => T): T => {
      try {
        const chat = this.chat(threadId);
        return this.gone(chat) ? fallback : work(chat);
      } catch (e) {
        console.error('the pictures of an answer failed', e);
        return fallback;
      }
    };
    return {
      streamed: (text) => safe(undefined, (c) => this.streamed(threadId, c, text)),
      take: (entryId, text) => safe(false, (c) => this.take(threadId, c, entryId, text)),
      dropLive: () => safe(undefined, (c) => this.dropLive(c)),
      turnEnded: () => safe(undefined, (c) => this.turnEnded(threadId, c)),
      sessionFolder: (folder) => safe(undefined, (c) => void (c.turn.folder = folder)),
    };
  }

  /** The chat is closed or gone: nothing more is read or written for it. */
  closeThread(threadId: ThreadId): void {
    const chat = this.chat(threadId);
    chat.closed = true;
    this.dropLive(chat);
    chat.open.clear();
  }

  /** The org's chats stop: pending work is dropped (records not final are settled when their chat loads again). */
  dispose(): void {
    this.disposed = true;
    for (const chat of this.chats.values()) this.dropLive(chat);
  }

  /** Resolves when the work queued so far is done. */
  idle(): Promise<void> {
    return this.queue;
  }

  /** True while an answer not final yet uses the blob. */
  inUse(blobId: string): boolean {
    for (const chat of this.chats.values()) {
      for (const turn of chat.open) {
        for (const read of turn.reads.values()) if (read?.ok && (read.original === blobId || read.tile === blobId || read.full === blobId)) return true;
      }
    }
    return false;
  }

  /** A chat was loaded: the records an earlier run left not final are read once more and closed. */
  settle(threadId: ThreadId, entries: readonly ThreadEntry[]): void {
    try {
      const chat = this.chat(threadId);
      for (const entry of entries) {
        if (entry.pictures !== true || [...chat.open].some((t) => t.entries.has(entry.id))) continue;
        const record = this.d.store.read(entry.id);
        if (!record || record.final || record.threadId !== threadId) continue;
        const turn = newTurn();
        for (const item of record.items) {
          const copy = copyOf(item);
          turn.reads.set(item.src, copy);
          if (copy?.ok) this.remember(copy.original, { tile: copy.tile, full: copy.full, backing: copy.backing });
        }
        turn.entries.set(entry.id, record);
        chat.open.add(turn);
        this.finish(threadId, chat, turn);
      }
    } catch (e) {
      console.error('could not settle the pictures of a chat', e);
    }
  }

  // ---------- what the window asks for ----------

  views(threadId: ThreadId, entryId: string): PictureView[] {
    const items = this.items(threadId, entryId);
    if (items.length === 0) return [];
    const roots = this.rootsNow(threadId);
    return items.map((i) => {
      const gone = i.status === 'ready' && !(i.tile && this.d.store.has(i.tile) && i.original && this.d.store.has(i.original));
      // An outside path is not looked at: nothing says whether it exists.
      const hasFile = i.status !== 'making' && i.problem !== 'outside' && resolveAllowed(i.src, roots).ok;
      const problem = gone ? 'copyGone' : i.problem;
      return {
        n: i.n, number: i.number, src: i.src, alt: i.alt, title: i.title, name: i.name, block: i.block,
        status: gone ? 'problem' : i.status,
        ...(problem ? { problem } : {}),
        ...(i.status === 'ready' && !gone ? { width: i.width, height: i.height, scalable: i.scalable, backing: i.backing } : {}),
        hasFile,
        ...(this.d.stamp && i.file && i.problem !== 'outside' ? { fileId: fileIdOf(i.file), ...(i.changedAt && !gone ? { changedAt: i.changedAt, size: i.size } : {}) } : {}),
      };
    });
  }

  /** A `data:` URL of the copy, never an SVG; null when there is none. */
  data(threadId: ThreadId, entryId: string, n: number, variant: 'tile' | 'full'): string | null {
    const item = this.ready(threadId, entryId, n);
    if (!item) return null;
    // Without a drawn full picture the original serves, unless it is an SVG (which always has one).
    const original = variant === 'full' && !item.full;
    if (original && item.type === 'image/svg+xml') return null;
    const bytes = this.d.store.get(original ? item.original : variant === 'full' ? item.full : item.tile);
    return bytes ? `data:${original ? item.type : 'image/png'};base64,${bytes.toString('base64')}` : null;
  }

  /** The original bytes of the copy and the name to offer for them. */
  saveSource(threadId: ThreadId, entryId: string, n: number): { name: string; bytes: Buffer } | null {
    const item = this.ready(threadId, entryId, n);
    const bytes = item && this.d.store.get(item.original);
    if (!item || !bytes || !item.type) return null;
    // The name must end as its content does: a file is never saved under an extension that would run it.
    const ext = { 'image/svg+xml': ['.svg'], 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'] }[item.type];
    const name = cleanFileName(item.fileName || 'picture');
    return { name: ext.includes(path.extname(name).toLowerCase()) ? name : `${name}${ext[0]}`, bytes };
  }

  /** The real file of a reference, checked again now; null when it is not there or not allowed. */
  revealTarget(threadId: ThreadId, entryId: string, n: number): string | null {
    const item = this.items(threadId, entryId).find((i) => i.n === n);
    if (!item) return null;
    const found = resolveAllowed(item.src, this.rootsNow(threadId));
    return found.ok ? found.file : null;
  }

  private ready(threadId: ThreadId, entryId: string, n: number): PictureItem | null {
    return this.items(threadId, entryId).find((i) => i.n === n && i.status === 'ready') ?? null;
  }

  private items(threadId: ThreadId, entryId: string): PictureItem[] {
    const chat = this.chats.get(threadId);
    if (chat?.closed) return [];
    if (entryId === 'live') return chat ? chat.turn.live.map((ref) => itemOf(ref, chat.turn.reads.get(ref.src), false)) : [];
    for (const turn of chat?.open ?? []) {
      const record = turn.entries.get(entryId);
      if (record) return record.items;
    }
    const record = this.d.store.read(entryId);
    return record && record.threadId === threadId ? record.items : [];
  }

  // ---------- the turn ----------

  private chat(threadId: ThreadId): Chat {
    let chat = this.chats.get(threadId);
    if (!chat) {
      const turn = newTurn();
      chat = { turn, open: new Set([turn]), scanned: 0, parsedAt: -Infinity, text: '', timer: null, closed: false };
      this.chats.set(threadId, chat);
    }
    return chat;
  }

  private gone(chat: Chat): boolean {
    return this.disposed || chat.closed;
  }

  private now(): number {
    return this.d.now ? this.d.now() : Date.now();
  }

  private roots(sessionFolder: SessionFolder | null): AllowedRoots {
    return { hqPath: this.d.hqPath, repoPaths: this.d.repoPaths(), sessionFolder };
  }

  /** The roots of the chat's current turn; asking makes no chat. */
  private rootsNow(threadId: ThreadId): AllowedRoots {
    return this.roots(this.chats.get(threadId)?.turn.folder ?? null);
  }

  private streamed(threadId: ThreadId, chat: Chat, text: string): void {
    if (text.length < chat.text.length) chat.scanned = 0;
    chat.text = text;
    // Only a reference that has just closed is worth a parse.
    let closed = false;
    for (;;) {
      const at = text.indexOf('](', chat.scanned);
      if (at < 0) break;
      const end = closeOf(text, at + 2);
      if (end < 0) {
        const line = text.indexOf('\n', at);
        if (line < 0) break;
        chat.scanned = line;
        continue;
      }
      chat.scanned = end;
      closed = true;
    }
    if (!closed || chat.timer !== null || !text.includes('![')) return;
    const wait = chat.parsedAt + PARSE_EVERY_MS - this.now();
    if (wait <= 0) return this.parseLive(threadId, chat);
    chat.timer = (this.d.setTimer ?? ((fn, ms) => setTimeout(fn, ms)))(() => {
      chat.timer = null;
      try {
        if (!this.gone(chat)) this.parseLive(threadId, chat);
      } catch (e) {
        console.error('the pictures of an answer failed', e);
      }
    }, wait);
  }

  private parseLive(threadId: ThreadId, chat: Chat): void {
    chat.parsedAt = this.now();
    const turn = chat.turn;
    const refs = pictureRefs(hideOpenPicture(chat.text));
    if (JSON.stringify(refs) === JSON.stringify(turn.live)) return;
    turn.live = refs;
    for (const ref of refs) this.want(threadId, chat, turn, ref.src);
    this.d.changed(threadId, 'live');
  }

  private dropLive(chat: Chat): void {
    if (chat.timer !== null) (this.d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(chat.timer);
    chat.timer = null;
    chat.text = '';
    chat.scanned = 0;
    chat.parsedAt = -Infinity;
    chat.turn.live = [];
  }

  private take(threadId: ThreadId, chat: Chat, entryId: string, text: string): boolean {
    this.dropLive(chat);
    const turn = chat.turn;
    const refs = pictureRefs(text);
    if (refs.length === 0) return false;
    const record: PictureRecord = { entryId, threadId, final: false, items: refs.map((ref) => itemOf(ref, turn.reads.get(ref.src), false)) };
    turn.entries.set(entryId, record);
    this.save(record);
    for (const ref of refs) this.want(threadId, chat, turn, ref.src);
    return true;
  }

  private turnEnded(threadId: ThreadId, chat: Chat): void {
    const turn = chat.turn;
    this.dropLive(chat);
    chat.turn = newTurn(turn.folder);
    chat.open.add(chat.turn);
    if (turn.entries.size === 0) chat.open.delete(turn);
    else this.finish(threadId, chat, turn);
  }

  // ---------- reading ----------

  private enqueue(chat: Chat, job: () => Promise<void>): void {
    this.queue = this.queue.then(async () => {
      try {
        // The chat's own events go first.
        await new Promise((resolve) => setImmediate(resolve));
        if (!this.gone(chat)) await job();
      } catch (e) {
        console.error('the pictures of an answer failed', e);
      }
    });
  }

  /** Reads a path once in a turn. */
  private want(threadId: ThreadId, chat: Chat, turn: Turn, src: string): void {
    if (turn.reads.has(src)) return;
    turn.reads.set(src, undefined);
    this.enqueue(chat, async () => {
      const read = await this.read(turn, src);
      if (this.gone(chat)) return;
      turn.reads.set(src, read);
      for (const record of turn.entries.values()) {
        if (record.final || !record.items.some((i) => i.src === src)) continue;
        record.items = record.items.map((i) => (i.src === src ? itemOf(refOf(i), read, false) : i));
        this.save(record);
        this.d.changed(threadId, record.entryId);
      }
      if (chat.turn === turn && turn.live.some((r) => r.src === src)) this.d.changed(threadId, 'live');
    });
  }

  /** The end of a turn: every file is read once more, then the records are final. */
  private finish(threadId: ThreadId, chat: Chat, turn: Turn): void {
    this.enqueue(chat, async () => {
      const srcs = new Set([...turn.entries.values()].flatMap((r) => r.items.map((i) => i.src)));
      for (const src of srcs) {
        const next = await this.read(turn, src);
        if (this.gone(chat)) return;
        if (next.ok || !turn.reads.get(src)?.ok) turn.reads.set(src, next);
      }
      for (const record of turn.entries.values()) {
        record.items = record.items.map((i) => itemOf(refOf(i), turn.reads.get(i.src), true));
        record.final = true;
        this.save(record);
        this.d.changed(threadId, record.entryId);
      }
      chat.open.delete(turn);
    });
  }

  private save(record: PictureRecord): void {
    try {
      this.d.store.write(record);
    } catch (e) {
      console.error('could not keep the record of an answer’s pictures', e);
    }
  }

  private async read(turn: Turn, src: string): Promise<Copy> {
    let file: string | null = null;
    try {
      const opened = openAllowed(src, this.roots(turn.folder));
      if (!opened.ok) return { ok: false, problem: opened.problem, file: null };
      file = opened.file;
      let info: ReturnType<typeof inspectPicture>;
      let version: { changedAt: string; size: number } | undefined;
      try {
        if (this.d.stamp) version = { changedAt: fs.fstatSync(opened.fd).mtime.toISOString(), size: opened.size };
        info = inspectPicture(opened, file);
      } finally {
        fs.closeSync(opened.fd);
      }
      if (!info.ok) return { ok: false, problem: info.problem, file };
      const hash = createHash('sha256').update(info.bytes).digest('hex');
      let drawn = this.drawings.get(hash);
      // A drawing whose copies were cleaned away is made again.
      if (drawn && !(this.d.store.touch(drawn.tile) && (!drawn.full || this.d.store.touch(drawn.full)))) drawn = undefined;
      if (!drawn) {
        if (turn.failed.has(hash)) return { ok: false, problem: 'unreadable', file };
        const drawing = await this.d.drawer().draw(info);
        if (drawing === 'unreadable') {
          turn.failed.add(hash);
          return { ok: false, problem: 'unreadable', file };
        }
        if (this.disposed) return { ok: false, problem: 'unreadable', file };
        drawn = { tile: this.d.store.put(drawing.tile), full: drawing.full ? this.d.store.put(drawing.full) : null, backing: pictureBacking(drawing.sample) };
        this.remember(hash, drawn);
      }
      const { type, width, height, scalable } = info;
      return { ok: true, file, type, width, height, scalable, original: this.d.store.put(info.bytes), ...drawn, ...version };
    } catch (e) {
      console.error('could not copy a picture', e);
      return { ok: false, problem: 'unreadable', file };
    }
  }

  private remember(hash: string, drawn: Drawn): void {
    this.drawings.delete(hash);
    this.drawings.set(hash, drawn);
    if (this.drawings.size > DRAWINGS_KEPT) this.drawings.delete(this.drawings.keys().next().value as string);
  }
}
