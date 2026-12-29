// "Find my streams" of one org: reads the history once (topic cards, open items, decision records) with headless, tool-less `claude -p` calls, one per
// part (see `chapters/run.ts`), and suggests the streams worth following. Resumable (the facts are fixed at the start; the subjects found and the parts
// done are saved together after each call), pausable, never started by itself: only `start`, which the UI calls after the user saw `estimate`.
// The only writes to the hq are the streams the user ticks (`create`): no card, item, record or other stream is touched.
import fs from 'node:fs';
import type { Spawner } from '../system/exec';
import { isStreamSlug, type StreamFind, type StreamFindEstimateResult, type StreamFindResult, type StreamCreateResult } from '../../shared/streams';
import { abortCall, runBackfillCall, type CallHandle } from '../chapters/run';
import { createStream, type NewStream, type WriteHooks } from '../hq/stream-write';
import { EVENT_LINE_MAX, EVENT_TEXT_MAX, realDay, referencePath, shorten, splitIndex, stripCodes } from '../hq/stream-format';
import { INDEX_CAP, readStreamRecords, readTopicCards, streamsState } from '../hq/streams';
import { readHqText, resolveHqPath } from '../skills/safe-fs';
import { estimateTokens, instructions, listHead, listParts, partText, readDecisionFiles, readFacts, readOpenItems, type DecisionFile } from './facts';
import { emptyStreamsStore, readStreamsStore, writeStreamsStore, type StreamsStore } from './store';
import { factDates, makeSuggestions, mergeFound, salvage, type Proposal, type Suggestion } from './suggest';

/** The model of a search when nothing else is set (`COA_MODEL` overrides it). */
export const STREAMS_DEFAULT_MODEL = 'sonnet';
/** Longer than a chapter call: the answer holds the whole list. */
export const STREAMS_TIMEOUT_MS = 10 * 60_000;
/** What a call costs in tokens on top of its text (Claude Code's own prompt), for the estimate. */
export const STREAMS_CALL_TOKENS = 1_100;

export interface StreamFinderDeps {
  /** `<dataDir>/orgs/<orgId>/streams.json`. */
  file: string;
  hqPath: string;
  claudePath: () => string | null;
  canStart: () => string | null;
  /** `COA_MODEL`, or null for the default. */
  model: () => string | null;
  /** `language.chat` of org.yaml, '' when unknown. */
  language: () => string;
  closed: () => boolean;
  spawn: Spawner;
  /** Keeps "No thanks" for the org. */
  dismissed: () => void;
  /** Called after each save of the store and each write to the hq. */
  emit: () => void;
  tmpRoot?: string;
  timeoutMs?: number;
  /** The local day, YYYY-MM-DD. */
  today: () => string;
  writeHooks?: WriteHooks;
}

export class StreamFinder {
  private store: StreamsStore;
  private running: { handle: CallHandle; done: Promise<void> } | null = null;
  /** Suggestion ids dropped because their stream was there already: an open list may still ask for them. */
  private gone = new Set<string>();
  /** A `create` of this list has made a stream. */
  private made = false;

  constructor(private readonly d: StreamFinderDeps) {
    this.store = readStreamsStore(d.file);
    // A search that was going when the app ended is paused: the user can continue it.
    if (this.store.status === 'running') {
      this.store = { ...this.store, status: 'paused' };
      writeStreamsStore(d.file, this.store);
    }
  }

  status(): StreamFind {
    let s = this.store;
    let offered = s.suggestions;
    // A suggestion whose stream is there by now (opened in the chat, say) is never offered.
    if (s.status === 'ready') {
      const taken = this.takenSlugs();
      offered = offered.filter((x) => !taken.has(x.slug));
      if (offered.length === 0) {
        s.suggestions.forEach((x) => this.gone.add(x.id));
        // Only the app's own file, with no event: whoever reads this gets the result.
        s = this.store = emptyStreamsStore();
        writeStreamsStore(this.d.file, s);
      }
    }
    return {
      status: s.status,
      done: s.done,
      total: s.total,
      error: s.error,
      suggestions: offered.map((x) => ({ id: x.id, title: x.title, line: x.line, facts: x.facts.length })),
      incomplete: s.incomplete,
    };
  }

  private model(): string {
    return this.d.model() || STREAMS_DEFAULT_MODEL;
  }

  private save(patch: Partial<StreamsStore>): void {
    this.store = { ...this.store, ...patch };
    writeStreamsStore(this.d.file, this.store);
    this.d.emit();
  }

  private refusal(): 'updateOrg' | 'closedOrg' | null {
    if (streamsState(this.d.hqPath) !== 'ready') return 'updateOrg';
    return this.d.closed() ? 'closedOrg' : null;
  }

  private snapshot(): { head: string[]; parts: string[][] } {
    const streams = readStreamRecords(this.d.hqPath);
    const head = listHead(this.d.hqPath, streams);
    const lines = readFacts(this.d.hqPath, streams).map((f) => f.line);
    return { head, parts: listParts(instructions(this.d.language()), head, lines) };
  }

  /** The numbers shown before a start, with no model call: what a continue or a retry would still read, else the whole history. */
  estimate(): StreamFindEstimateResult {
    const no = this.refusal();
    if (no) return { ok: false, reason: no };
    const s = this.store;
    const resume = s.snapshot !== null && (s.status === 'paused' || s.status === 'failed');
    const retry = s.snapshot !== null && s.cut !== null && (s.status === 'ready' || s.status === 'nothing');
    const snapshot = resume || retry ? s.snapshot! : this.snapshot();
    const t = estimateTokens(instructions(this.d.language()), snapshot.head, snapshot.parts, resume ? s.done : retry ? s.cut!.part : 0, STREAMS_CALL_TOKENS);
    return { ok: true, estimate: { topics: readTopicCards(this.d.hqPath).length, calls: t.calls, inputTokens: t.input, outputTokens: t.output, model: this.model() } };
  }

  /**
   * Starts the search, or continues a paused or failed one from its part; returns at once. A search running or finished does nothing, except with
   * `retry` when its list is incomplete: the parts from the first cut one are read again.
   */
  async start(opts: { retry?: boolean } = {}): Promise<StreamFindResult> {
    const no = this.refusal();
    if (no) return { ok: false, reason: no };
    const s = this.store;
    const finished = s.status === 'ready' || s.status === 'nothing';
    const retry = opts.retry === true && finished && s.incomplete && s.cut !== null && s.snapshot !== null;
    if (s.status === 'running' || (finished && !retry)) return { ok: true, find: this.status() };
    if (this.d.canStart() !== null || !this.d.claudePath()) return { ok: false, reason: 'cantStart' };
    const resume = (s.status === 'paused' || s.status === 'failed') && s.snapshot !== null;
    const base: StreamsStore = retry
      ? { ...s, done: s.cut!.part, found: s.cut!.found, cut: null, incomplete: false, suggestions: [] }
      : resume
        ? s
        : { ...emptyStreamsStore(), snapshot: this.snapshot() };
    const parts = base.snapshot!.parts;
    this.store = base;
    this.gone.clear();
    this.made = false;
    // Nothing to read: no call.
    if (parts.every((p) => p.length === 0)) {
      this.save({ status: 'nothing', done: 0, total: 0, error: null, snapshot: null, model: null });
      return { ok: true, find: this.status() };
    }
    this.save({ status: 'running', error: null, total: parts.length, model: this.model() });
    const handle: CallHandle = { aborted: false, child: null };
    const done = this.loop(handle).catch(() => {
      if (!handle.aborted) this.save({ status: 'failed', error: 'commandFailed' });
    });
    this.running = { handle, done };
    void done.finally(() => {
      if (this.running?.handle === handle) this.running = null;
    });
    return { ok: true, find: this.status() };
  }

  private async loop(handle: CallHandle): Promise<void> {
    const claude = this.d.claudePath();
    if (!claude) {
      this.save({ status: 'failed', error: 'commandFailed' });
      return;
    }
    const { head, parts } = this.store.snapshot!;
    const rules = instructions(this.d.language());
    for (let i = this.store.done; i < parts.length; i++) {
      if (handle.aborted) return;
      const before = this.store.found;
      const prompt = partText(rules, head, parts, i + 1, i > 0 ? before : null);
      const r = await runBackfillCall(
        { spawn: this.d.spawn, claudePath: claude, model: this.model(), tmpRoot: this.d.tmpRoot, hqPaths: [this.d.hqPath], timeoutMs: this.d.timeoutMs ?? STREAMS_TIMEOUT_MS },
        prompt,
        handle,
      );
      if (handle.aborted || r.reason === 'aborted') return;
      if (!r.ok || r.text === null) {
        this.save({ status: 'failed', error: r.reason ?? 'commandFailed' });
        return;
      }
      const answer = salvage(r.text);
      if (!answer.found) {
        this.save({ status: 'failed', error: 'badOutput' });
        return;
      }
      const found = answer.cut ? mergeFound(answer.found, before) : answer.found;
      const cut = this.store.cut ?? (answer.cut ? { part: i, found: before } : null);
      // One atomic write: the subjects and the parts done move together (the last part saves with the suggestions).
      if (i < parts.length - 1) this.save({ found, done: i + 1, cut, incomplete: cut !== null });
      else this.finish(found, cut, { part: i, found: before });
    }
    // A run stopped after its last part was saved, or a snapshot with no part left.
    if (!handle.aborted && this.store.status === 'running') this.finish(this.store.found, this.store.cut, { part: parts.length - 1, found: this.store.found });
  }

  /** Slugs a new stream may not take, in lower case: any entry of `streams/`, and what the index lists as open or closed. */
  private takenSlugs(): Set<string> {
    const out = new Set<string>();
    try {
      const root = resolveHqPath(this.d.hqPath, ['streams'], false);
      if (root?.exists) for (const name of fs.readdirSync(root.abs)) out.add(name.toLowerCase());
    } catch {
      // no folder to look into
    }
    const index = readHqText(this.d.hqPath, ['streams', 'README.md'], INDEX_CAP);
    const sections = index.kind === 'ok' ? splitIndex(index.text).sections : new Map<string, string[]>();
    for (const line of [...(sections.get('Open') ?? []), ...(sections.get('Closed') ?? [])]) {
      const m = /^- \[.+?\]\(([^/()]+)\/stream\.md\)/.exec(line);
      if (m) out.add(m[1].toLowerCase());
    }
    return out;
  }

  private finish(found: Proposal[], cut: StreamsStore['cut'], last: NonNullable<StreamsStore['cut']>): void {
    const total = this.store.snapshot!.parts.length;
    const made = makeSuggestions(found, factDates(this.store.snapshot!.parts), this.takenSlugs(), this.d.today());
    const incomplete = cut !== null || made.dropped;
    // A subject left out for its values: a retry reads the last part again.
    const at = cut ?? (made.dropped ? last : null);
    if (made.suggestions.length === 0 && incomplete) {
      // Nothing to show and not all of it was read: it failed, and continuing reads again from there.
      this.save({ status: 'failed', error: 'badOutput', done: at!.part, found: at!.found, cut: null, incomplete: false, suggestions: [] });
      return;
    }
    this.save({
      status: made.suggestions.length > 0 ? 'ready' : 'nothing',
      error: null,
      done: total,
      incomplete,
      suggestions: made.suggestions,
      cut: at,
      // Kept only while a retry may need them.
      ...(incomplete ? { found } : { found: [], snapshot: null }),
    });
  }

  /** Pauses a running search: the call in flight is stopped, the parts done are kept. */
  pause(): StreamFind {
    if (this.running && this.store.status === 'running') {
      abortCall(this.running.handle);
      this.save({ status: 'paused' });
    }
    return this.status();
  }

  /** Resolves when the search in flight has ended (tests). */
  async whenIdle(): Promise<void> {
    await this.running?.done;
  }

  /** "No thanks": everything found goes, and the offer is not made again. */
  dismiss(): void {
    if (this.running) abortCall(this.running.handle);
    this.d.dismissed();
    this.gone.clear();
    this.made = false;
    this.save(emptyStreamsStore());
  }

  /** Creates the streams of the ticked suggestions, most facts first. */
  create(ids: readonly string[]): StreamCreateResult {
    const wanted = new Set(ids);
    const out: StreamCreateResult = { created: [], failed: [], existing: [] };
    if (wanted.size === 0) return out;
    if (this.refusal()) return { ...out, failed: [...wanted] };
    const known = new Set(this.store.status === 'ready' ? this.store.suggestions.map((s) => s.id) : []);
    for (const id of wanted) if (!known.has(id)) (this.gone.has(id) ? out.existing : out.failed).push(id);
    if (this.store.status !== 'ready') return out;
    const records = new Map(readDecisionFiles(this.d.hqPath).map((r) => [r.number, r] as const));
    const streams = readStreamRecords(this.d.hqPath);
    // Records some diary already points to: a decision is in one stream only.
    const filed = new Set(streams.flatMap((s) => s.events.flatMap((e) => (e.ref ? [referencePath(e.ref)] : []))));
    // What can be listed to be tagged, as the hq is now. An item belongs to one stream at most.
    const cards = new Set(readTopicCards(this.d.hqPath).map((c) => c.slug));
    const slugs = new Set(streams.map((s) => s.slug));
    const items = new Set(readOpenItems(this.d.hqPath).filter((i) => !i.stream || !slugs.has(i.stream)).map((i) => i.code));
    for (const s of streams) if (s.status === 'open') s.toTag.items.forEach((code) => items.delete(code));
    const taken = this.takenSlugs();
    const today = this.d.today();
    const left: Suggestion[] = [];
    for (const s of this.store.suggestions) {
      if (!wanted.has(s.id)) {
        left.push(s);
        continue;
      }
      if (taken.has(s.slug)) {
        out.existing.push(s.id);
        continue;
      }
      const events: NewStream['events'] = [];
      const used: string[] = [];
      const toTag: string[] = [];
      for (const id of s.facts) {
        const [kind, key] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
        if ((kind === 'topic' && cards.has(key)) || (kind === 'item' && items.has(key))) toTag.push(id);
        const record = kind === 'decision' ? records.get(key) : undefined;
        const event = record && !filed.has(`decisions/${record.file}`) ? decisionEvent(record, today) : null;
        if (!event) continue;
        events.push(event);
        used.push(`decisions/${record!.file}`);
      }
      const stream: NewStream = { slug: s.slug, title: s.title, question: s.question, about: s.about, line: s.line, keywords: s.keywords, events, toTag, ...(s.doneWhen ? { doneWhen: s.doneWhen } : {}), ...(s.similarTo ? { similarTo: s.similarTo } : {}) };
      const result = isStreamSlug(s.slug) ? createStream(this.d.hqPath, stream, today, this.d.writeHooks) : 'failed';
      if (result === 'ok') {
        out.created.push(s.slug);
        used.forEach((ref) => filed.add(ref));
        toTag.forEach((id) => id.startsWith('item:') && items.delete(id.slice('item:'.length)));
      } else if (result === 'exists') out.existing.push(s.id);
      else {
        out.failed.push(s.id);
        left.push(s);
      }
    }
    out.existing.forEach((id) => this.gone.add(id));
    this.made ||= out.created.length > 0;
    // All done: the unticked ones leave no trace. With nothing made they stay to be chosen.
    if (left.length === 0 || (out.failed.length === 0 && this.made)) this.save(emptyStreamsStore());
    else this.save({ suggestions: left });
    return out;
  }
}

/** The `decision` event of a record; null without a real day up to today, or without words for it. */
function decisionEvent(record: DecisionFile, today: string): NewStream['events'][number] | null {
  const date = realDay(record.date);
  if (!date || date > today) return null;
  const ref = `decisions/${record.file.replace(/[%\s()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}`;
  const spare = EVENT_LINE_MAX - `- ${date} decision:  (see ${ref})`.length;
  const text = shorten(shorten(stripCodes(record.summary) || stripCodes(record.title), EVENT_TEXT_MAX), Math.max(spare, 4));
  return text && text.length <= spare ? { date, kind: 'decision', text, ref } : null;
}
