// The chapter backfill of one org: finds chapters in the old part of the chief of staff chat (before its first live chapter marker) with one headless,
// tool-less `claude -p` call per chunk (see `run.ts`). Resumable (the store and its cursor are saved atomically after every chunk), one run at a time,
// pausable (the call in flight is killed, the cursor kept), never started by itself: only `start`, which the UI calls after the user saw `estimate`.
// The log is only read. When a run is done, a card `company/threads/<slug>.md` is written for each chapter that has none (see `hq/threads.ts`).
// Three modes, each explicit (estimate first, then start):
//   find  the normal run; a `done` backfill does nothing.
//   redo  the same run again over the range with the current rules, even when `done`; replaces the store's chapters, and at the end replaces the cards whose
//         `source` is `backfill` (never a `chat` card, never deleting a file).
//   lines writes the one-line status of each store chapter that has none, from the end of its transcript, a batch of chapters per call; only the store changes.
//         Its cursor is `cursorEntryId` = the slug of the last chapter of the last finished batch (chapters after it in store order are still to do);
//         `chunksDone` and `chunksTotal` count batches.
// A paused or failed run continues with its own mode and cursor; `start(cap, 'find')` is the Continue button and continues whatever mode is stored.
import type { Spawner } from '../system/exec';
import { firstLiveMarkerIndex, localDayOf, type BackfillCap, type BackfillChapter, type BackfillMode, type BackfillProgress, type ChapterBackfillEstimateResult, type ChapterBackfillResult } from '../../shared/chapters';
import type { ThreadEntry } from '../../shared/types';
import { readThreadCards, threadsFolderReady, writeBackfillCard } from '../hq/threads';
import { afterCursor, backfillRange, batchItems, chunkEntries, OUTPUT_TOKENS, PROMPT_TOKENS, spanEntries, tailOf, tokensOf, type Chunk, type RangeEntry } from './chunker';
import { abortCall, addChapters, backfillPrompt, BACKFILL_DEFAULT_MODEL, continuesPrevious, lastDays, linesPrompt, parseChapters, parseLines, runBackfillCall, type CallHandle, type LinesItem, type PreviousChapter } from './run';
import { emptyStore, readStore, writeStore, type ChaptersStore } from './store';

export interface BackfillDeps {
  /** `<dataDir>/orgs/<orgId>/chapters.json`. */
  file: string;
  hqPath: string;
  /** The chief of staff thread's entries, read only. */
  entries: () => ThreadEntry[];
  /** The Claude Code binary, or null when it is not known. */
  claudePath: () => string | null;
  /** A reason sessions cannot start (Claude Code missing, unsupported or not signed in), or null. */
  canStart: () => string | null;
  /** `COA_MODEL`, or null for the default tier. */
  model: () => string | null;
  spawn: Spawner;
  /** Slugs already taken by cards in the hq. */
  existingSlugs: () => string[];
  /** Called with the whole progress after each change. */
  emit: (status: BackfillProgress) => void;
  /** Called after cards were written to the hq. */
  cardsWritten?: () => void;
  tmpRoot?: string;
  timeoutMs?: number;
  now?: () => Date;
}

export class ChapterBackfill {
  private store: ChaptersStore;
  private running: { handle: CallHandle; done: Promise<void> } | null = null;

  constructor(private readonly d: BackfillDeps) {
    this.store = readStore(d.file);
    // A run that was going when the app ended is paused: the user can continue it from its cursor.
    if (this.store.backfill.status === 'running') {
      this.store.backfill = { ...this.store.backfill, status: 'paused' };
      writeStore(d.file, this.store);
    }
  }

  private now(): Date {
    return this.d.now ? this.d.now() : new Date();
  }

  status(): BackfillProgress {
    return { ...this.store.backfill };
  }

  chapters(): BackfillChapter[] {
    return this.store.chapters.map((c) => ({ ...c }));
  }

  private model(): string {
    return this.d.model() || BACKFILL_DEFAULT_MODEL;
  }

  private save(patch: Partial<BackfillProgress> = {}, chapters?: BackfillChapter[]): void {
    this.store = { ...this.store, ...(chapters ? { chapters } : {}), backfill: { ...this.store.backfill, ...patch } };
    writeStore(this.d.file, this.store);
    this.d.emit(this.status());
  }

  /** The cutoff of a '30d' run is fixed by when it started, so a resumed run reads the same range. */
  private cutoffFrom(): Date | null {
    const at = this.store.backfill.startedAt ? new Date(this.store.backfill.startedAt) : null;
    return at && !Number.isNaN(at.getTime()) ? at : null;
  }

  /** Whether a start in `mode` continues the stored paused or failed run (which keeps its own mode and cursor) instead of beginning a new one. */
  private resumes(mode: BackfillMode): boolean {
    const b = this.store.backfill;
    return (b.status === 'paused' || b.status === 'failed') && ((b.mode ?? 'find') === mode || mode === 'find');
  }

  /** What a find or redo run would still read, cut into chunks: the whole range of a fresh run, the part after the cursor of a paused or failed one. */
  private plan(cap: BackfillCap, resume: boolean): { chunks: Chunk[]; from: string | null } {
    const entries = this.d.entries();
    const range = backfillRange(entries, cap, this.now(), resume ? this.cutoffFrom() : null);
    const rest = resume ? afterCursor(range, entries, this.store.backfill.cursorEntryId) : range;
    return { chunks: chunkEntries(rest), from: range[0]?.id ?? null };
  }

  /** The store chapters with their span in the log: from their start entry up to the next chapter's start, or the first live marker. */
  private spans(entries: readonly ThreadEntry[]): Array<{ chapter: BackfillChapter; from: number; to: number }> {
    const at = new Map(entries.map((e, i) => [e.id, i] as const));
    const stop = firstLiveMarkerIndex(entries);
    const end = stop < 0 ? entries.length : stop;
    const found = this.store.chapters.flatMap((chapter) => {
      const from = at.get(chapter.startEntryId);
      return from === undefined || from >= end ? [] : [{ chapter, from }];
    });
    found.sort((x, y) => x.from - y.from);
    return found.map((x, i) => ({ ...x, to: found[i + 1]?.from ?? end }));
  }

  /** What a `lines` run would still do: the chapters without a line (after the cursor of a continued run), their transcript ends, grouped in batches. */
  private linesPlan(resume: boolean): Array<Array<LinesItem & { entries: RangeEntry[]; day: string }>> {
    const entries = this.d.entries();
    const cursor = resume ? this.store.backfill.cursorEntryId : null;
    const done = cursor ? this.store.chapters.findIndex((c) => c.slug === cursor) : -1;
    const order = new Map(this.store.chapters.map((c, i) => [c.slug, i] as const));
    const items: Array<LinesItem & { entries: RangeEntry[]; day: string; order: number }> = [];
    for (const sp of this.spans(entries)) {
      const i = order.get(sp.chapter.slug) ?? 0;
      if (sp.chapter.line || i <= done) continue;
      const tail = tailOf(spanEntries(entries, sp.from, sp.to));
      if (!tail) continue;
      items.push({ slug: sp.chapter.slug, title: sp.chapter.title, text: tail.text, entries: tail.entries, day: localDayOf(tail.entries[tail.entries.length - 1].time), order: i });
    }
    items.sort((x, y) => x.order - y.order);
    return batchItems(items);
  }

  private estimateOf(cap: BackfillCap, read: readonly RangeEntry[], chars: number, calls: number): ChapterBackfillEstimateResult {
    const times = read.map((e) => e.time).sort();
    return {
      ok: true,
      estimate: {
        cap,
        entries: read.length,
        chars,
        inputTokens: tokensOf(chars) + calls * PROMPT_TOKENS,
        outputTokens: calls * OUTPUT_TOKENS,
        calls,
        model: this.model(),
        from: times[0] ?? null,
        to: times[times.length - 1] ?? null,
      },
    };
  }

  /** The numbers shown before a start, with no model call. A finished `find` backfill has nothing left to read; `redo` reads the whole range again. */
  estimate(cap: BackfillCap, mode: BackfillMode = 'find'): ChapterBackfillEstimateResult {
    if (!threadsFolderReady(this.d.hqPath)) return { ok: false, reason: 'updateOrg' };
    const b = this.store.backfill;
    const resume = this.resumes(mode);
    const eff: BackfillMode = resume ? (b.mode ?? 'find') : mode;
    if (eff === 'lines') {
      const batches = this.linesPlan(resume);
      const items = batches.flat();
      return this.estimateOf(b.cap, items.flatMap((i) => i.entries), items.reduce((n, i) => n + i.text.length, 0), batches.length);
    }
    const useCap: BackfillCap = resume ? b.cap : cap === 'all' ? 'all' : '30d';
    const { chunks } = eff === 'find' && b.status === 'done' ? { chunks: [] as Chunk[] } : this.plan(useCap, resume);
    return this.estimateOf(useCap, chunks.flatMap((c) => c.entries), chunks.reduce((n, c) => n + c.text.length, 0), chunks.length);
  }

  /**
   * Starts the run, or continues a paused or failed one from its cursor (with its own cap and mode); returns at once, the run goes on in the background
   * (progress through `emit`). A finished `find` backfill and a run already going do nothing; `redo` and `lines` run even when done. Without `company/threads/`
   * in the hq it is refused (`updateOrg`). A new `redo` empties the store's chapters first; a new `lines` leaves them as they are.
   */
  async start(cap: BackfillCap, mode: BackfillMode = 'find'): Promise<ChapterBackfillResult> {
    if (!threadsFolderReady(this.d.hqPath)) return { ok: false, reason: 'updateOrg' };
    const b = this.store.backfill;
    if (b.status === 'running' || (mode === 'find' && b.status === 'done')) return { ok: true, status: this.status() };
    if (this.d.canStart() !== null || !this.d.claudePath()) return { ok: false, reason: 'cantStart' };
    const resume = this.resumes(mode);
    const eff: BackfillMode = resume ? (b.mode ?? 'find') : mode;
    const useCap: BackfillCap = resume ? b.cap : cap === 'all' ? 'all' : '30d';
    const handle: CallHandle = { aborted: false, child: null };
    if (!resume) {
      const fresh = { ...emptyStore().backfill, mode: eff, cap: useCap, startedAt: this.now().toISOString() };
      this.store = eff === 'lines' ? { ...this.store, backfill: { ...fresh, fromEntryId: b.fromEntryId } } : { ...this.store, chapters: [], backfill: fresh };
    }
    let run: Promise<void>;
    if (eff === 'lines') {
      const batches = this.linesPlan(resume);
      this.save({ status: 'running', mode: 'lines', error: null, finishedAt: null, chunksTotal: this.store.backfill.chunksDone + batches.length });
      run = this.linesLoop(batches, handle);
    } else {
      const plan = this.plan(useCap, resume);
      this.save({
        status: 'running',
        mode: eff,
        cap: useCap,
        error: null,
        finishedAt: null,
        fromEntryId: resume ? b.fromEntryId : plan.from,
        chunksTotal: this.store.backfill.chunksDone + plan.chunks.length,
      });
      run = this.loop(plan.chunks, handle, eff === 'redo');
    }
    const done = run.catch(() => {
      if (!handle.aborted) this.save({ status: 'failed', error: 'commandFailed' });
    });
    this.running = { handle, done };
    void done.finally(() => {
      if (this.running?.handle === handle) this.running = null;
    });
    return { ok: true, status: this.status() };
  }

  /** Pauses a running backfill: the call in flight is stopped and the cursor kept. Nothing happens when none runs. */
  pause(): BackfillProgress {
    const r = this.running;
    if (r && this.store.backfill.status === 'running') {
      abortCall(r.handle);
      this.save({ status: 'paused' });
    }
    return this.status();
  }

  /** Resolves when the run in flight has ended (tests, and shutdown). */
  async whenIdle(): Promise<void> {
    await this.running?.done;
  }

  private previous(): PreviousChapter | null {
    const last = this.store.chapters[this.store.chapters.length - 1];
    return last ? { slug: last.slug, title: last.title } : null;
  }

  private callOptions(claude: string) {
    return { spawn: this.d.spawn, claudePath: claude, model: this.model(), tmpRoot: this.d.tmpRoot, hqPaths: [this.d.hqPath], timeoutMs: this.d.timeoutMs };
  }

  /** Slugs a new chapter may not take: the hq's cards. A redo replaces the cards that came from a backfill, so only the others count. */
  private takenInHq(redo: boolean): string[] {
    return redo ? readThreadCards(this.d.hqPath).filter((c) => c.source !== 'backfill').map((c) => c.slug) : this.d.existingSlugs();
  }

  private async loop(chunks: Chunk[], handle: CallHandle, redo: boolean): Promise<void> {
    const claude = this.d.claudePath();
    if (!claude) {
      this.save({ status: 'failed', error: 'commandFailed' });
      return;
    }
    for (const chunk of chunks) {
      if (handle.aborted) return;
      const found = this.store.chapters.map((c) => ({ slug: c.slug, title: c.title }));
      const r = await runBackfillCall(this.callOptions(claude), backfillPrompt(chunk, this.previous(), found), handle);
      if (handle.aborted || r.reason === 'aborted') return;
      if (!r.ok || r.text === null) {
        this.save({ status: 'failed', error: r.reason ?? 'commandFailed' });
        return;
      }
      const parsed = parseChapters(r.text, chunk.entries.map((e) => e.id), found.map((c) => c.slug));
      if (!parsed) {
        this.save({ status: 'failed', error: 'badOutput' });
        return;
      }
      const taken = new Set([...this.store.chapters.map((c) => c.slug), ...this.takenInHq(redo)]);
      const previous = this.previous();
      const days = lastDays(parsed, chunk.entries);
      const added = addChapters(parsed, previous, taken, days);
      const chapters = [...this.store.chapters];
      // The first chapter continues the previous chunk's last one: its new line (and the day of its last entry here) replace the old ones.
      if (continuesPrevious(parsed, previous) && parsed[0].line && chapters.length > 0) {
        chapters[chapters.length - 1] = { ...chapters[chapters.length - 1], line: parsed[0].line, ...(days[0] ? { lineAsOf: days[0] } : {}) };
      }
      // One atomic write: the new chapters and the cursor move together, so a crash never leaves a chunk half counted.
      this.save({ cursorEntryId: chunk.entries[chunk.entries.length - 1].id, chunksDone: this.store.backfill.chunksDone + 1 }, [...chapters, ...added]);
    }
    if (handle.aborted) return;
    this.writeCards(redo);
    this.save({ status: 'done', finishedAt: this.now().toISOString(), error: null });
  }

  /** The `lines` pass: one call per batch of chapters; only the store changes, saved after each call. */
  private async linesLoop(batches: Array<Array<LinesItem & { day: string }>>, handle: CallHandle): Promise<void> {
    const claude = this.d.claudePath();
    if (!claude) {
      this.save({ status: 'failed', error: 'commandFailed' });
      return;
    }
    for (const batch of batches) {
      if (handle.aborted) return;
      const r = await runBackfillCall(this.callOptions(claude), linesPrompt(batch), handle);
      if (handle.aborted || r.reason === 'aborted') return;
      if (!r.ok || r.text === null) {
        this.save({ status: 'failed', error: r.reason ?? 'commandFailed' });
        return;
      }
      const lines = parseLines(r.text, batch.map((i) => i.slug));
      if (!lines) {
        this.save({ status: 'failed', error: 'badOutput' });
        return;
      }
      const day = new Map(batch.map((i) => [i.slug, i.day] as const));
      // Only a chapter that still has no line gets one.
      const chapters = this.store.chapters.map((c) => {
        const line = lines.get(c.slug);
        return line && !c.line ? { ...c, line, ...(day.get(c.slug) ? { lineAsOf: day.get(c.slug) } : {}) } : c;
      });
      this.save({ cursorEntryId: batch[batch.length - 1].slug, chunksDone: this.store.backfill.chunksDone + 1 }, chapters);
    }
    if (handle.aborted) return;
    this.save({ status: 'done', finishedAt: this.now().toISOString(), error: null });
  }

  /**
   * The card of each backfilled chapter that has no file yet; an existing file is never touched, except in a redo, which replaces a card whose source is
   * `backfill`. `updated` is the day of the chapter's last entry. A missing folder writes nothing.
   */
  private writeCards(redo: boolean): void {
    const entries = this.d.entries();
    const byId = new Map(entries.map((e) => [e.id, e] as const));
    const span = new Map(this.spans(entries).map((x) => [x.chapter.slug, x] as const));
    let wrote = false;
    for (const c of this.store.chapters) {
      const start = byId.get(c.startEntryId);
      const date = start ? localDayOf(start.time) : '';
      if (!date) continue;
      const sp = span.get(c.slug);
      const last = sp ? spanEntries(entries, sp.from, sp.to).pop() : undefined;
      const updated = last ? localDayOf(last.time) : '';
      const r = writeBackfillCard(this.d.hqPath, { slug: c.slug, title: c.title, line: c.line, lineAsOf: c.lineAsOf, resumedFrom: c.resumedFrom, date, ...(updated ? { updated } : {}) }, { replaceBackfill: redo });
      if (r === 'written' || r === 'replaced') wrote = true;
      if (r === 'noFolder') break;
    }
    if (wrote) this.d.cardsWritten?.();
  }
}
