// The chapter backfill of one org: finds chapters in the old part of the chief of staff chat (before its first live chapter marker) with one headless,
// tool-less `claude -p` call per chunk (see `run.ts`). Resumable (the store and its cursor are saved atomically after every chunk), one run at a time,
// pausable (the call in flight is killed, the cursor kept), never started by itself: only `start`, which the UI calls after the user saw `estimate`.
// The log is only read. When the run is done, a card `company/threads/<slug>.md` is written for each chapter that has none (see `hq/threads.ts`).
import type { Spawner } from '../system/exec';
import { localDayOf, type BackfillCap, type BackfillChapter, type BackfillProgress, type ChapterBackfillEstimateResult, type ChapterBackfillResult } from '../../shared/chapters';
import type { ThreadEntry } from '../../shared/types';
import { threadsFolderReady, writeBackfillCard } from '../hq/threads';
import { afterCursor, backfillRange, chunkEntries, OUTPUT_TOKENS, PROMPT_TOKENS, tokensOf, type Chunk } from './chunker';
import { abortCall, addChapters, backfillPrompt, BACKFILL_DEFAULT_MODEL, parseChapters, runBackfillCall, type CallHandle, type PreviousChapter } from './run';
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

  /** What a run would still read, cut into chunks: the whole range of a fresh run, the part after the cursor of a paused or failed one. */
  private plan(cap: BackfillCap, resume: boolean): { chunks: Chunk[]; from: string | null } {
    const entries = this.d.entries();
    const range = backfillRange(entries, cap, this.now(), resume ? this.cutoffFrom() : null);
    const rest = resume ? afterCursor(range, entries, this.store.backfill.cursorEntryId) : range;
    return { chunks: chunkEntries(rest), from: range[0]?.id ?? null };
  }

  /** The numbers shown before a start, with no model call. A finished backfill has nothing left to read. */
  estimate(cap: BackfillCap): ChapterBackfillEstimateResult {
    if (!threadsFolderReady(this.d.hqPath)) return { ok: false, reason: 'updateOrg' };
    const b = this.store.backfill;
    const resume = b.status === 'paused' || b.status === 'failed';
    const useCap = resume ? b.cap : cap;
    const { chunks } = b.status === 'done' ? { chunks: [] as Chunk[] } : this.plan(useCap, resume);
    const read = chunks.flatMap((c) => c.entries);
    const chars = chunks.reduce((n, c) => n + c.text.length, 0);
    return {
      ok: true,
      estimate: {
        cap: useCap,
        entries: read.length,
        chars,
        inputTokens: tokensOf(chars) + chunks.length * PROMPT_TOKENS,
        outputTokens: chunks.length * OUTPUT_TOKENS,
        calls: chunks.length,
        model: this.model(),
        from: read[0]?.time ?? null,
        to: read[read.length - 1]?.time ?? null,
      },
    };
  }

  /**
   * Starts the run, or continues a paused or failed one from its cursor (with its own cap); returns at once, the run goes on in the background
   * (progress through `emit`). A finished backfill and a run already going do nothing. Without `company/threads/` in the hq it is refused (`updateOrg`).
   */
  async start(cap: BackfillCap): Promise<ChapterBackfillResult> {
    if (!threadsFolderReady(this.d.hqPath)) return { ok: false, reason: 'updateOrg' };
    const b = this.store.backfill;
    if (b.status === 'running' || b.status === 'done') return { ok: true, status: this.status() };
    if (this.d.canStart() !== null || !this.d.claudePath()) return { ok: false, reason: 'cantStart' };
    const resume = b.status === 'paused' || b.status === 'failed';
    const useCap: BackfillCap = resume ? b.cap : cap === 'all' ? 'all' : '30d';
    if (!resume) {
      this.store = { ...this.store, chapters: [], backfill: { ...emptyStore().backfill, cap: useCap, startedAt: this.now().toISOString() } };
    }
    const plan = this.plan(useCap, resume);
    this.save({
      status: 'running',
      cap: useCap,
      error: null,
      finishedAt: null,
      fromEntryId: resume ? b.fromEntryId : plan.from,
      chunksTotal: this.store.backfill.chunksDone + plan.chunks.length,
    });
    const handle: CallHandle = { aborted: false, child: null };
    const done = this.loop(plan.chunks, handle).catch(() => {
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

  private async loop(chunks: Chunk[], handle: CallHandle): Promise<void> {
    const claude = this.d.claudePath();
    if (!claude) {
      this.save({ status: 'failed', error: 'commandFailed' });
      return;
    }
    for (const chunk of chunks) {
      if (handle.aborted) return;
      const r = await runBackfillCall(
        { spawn: this.d.spawn, claudePath: claude, model: this.model(), tmpRoot: this.d.tmpRoot, hqPaths: [this.d.hqPath], timeoutMs: this.d.timeoutMs },
        backfillPrompt(chunk, this.previous()),
        handle,
      );
      if (handle.aborted || r.reason === 'aborted') return;
      if (!r.ok || r.text === null) {
        this.save({ status: 'failed', error: r.reason ?? 'commandFailed' });
        return;
      }
      const parsed = parseChapters(r.text, chunk.entries.map((e) => e.id));
      if (!parsed) {
        this.save({ status: 'failed', error: 'badOutput' });
        return;
      }
      const taken = new Set([...this.store.chapters.map((c) => c.slug), ...this.d.existingSlugs()]);
      const added = addChapters(parsed, this.previous(), taken);
      // One atomic write: the new chapters and the cursor move together, so a crash never leaves a chunk half counted.
      this.save({ cursorEntryId: chunk.entries[chunk.entries.length - 1].id, chunksDone: this.store.backfill.chunksDone + 1 }, [...this.store.chapters, ...added]);
    }
    if (handle.aborted) return;
    this.writeCards();
    this.save({ status: 'done', finishedAt: this.now().toISOString(), error: null });
  }

  /** The card of each backfilled chapter that has no file yet. An existing file is never touched; a missing folder writes nothing. */
  private writeCards(): void {
    const entries = this.d.entries();
    const byId = new Map(entries.map((e) => [e.id, e] as const));
    let wrote = false;
    for (const c of this.store.chapters) {
      const start = byId.get(c.startEntryId);
      const date = start ? localDayOf(start.time) : '';
      if (!date) continue;
      const r = writeBackfillCard(this.d.hqPath, { slug: c.slug, title: c.title, theme: c.theme, state: c.state, summary: c.summary, whereItStands: c.whereItStands, stillOpen: c.stillOpen, date });
      if (r === 'written') wrote = true;
      if (r === 'noFolder') break;
    }
    if (wrote) this.d.cardsWritten?.();
  }
}
