// "Resume chapter" (pure): what the chief of staff gets and what the thread shows when the user continues a chapter. The renderer is not trusted:
// the slug must be a chapter the log, the hq's cards or the backfill know, and the quoted message is read from the log by id, never from the request.
import { chaptersFromEntries, isChapterSlug, resumeWireText, RESUME_QUOTE_MAX, type BackfillChapter, type ResumeQuote, type ThreadCard } from '../../shared/chapters';
import type { ResumeOf, ResumeQuoteInput, ThreadEntry } from '../../shared/types';

export type ResumeBuild = { ok: true; wire: string; shown: string; resumeOf: ResumeOf } | { ok: false; reason: 'badSlug' | 'empty' };

export function buildResume(entries: readonly ThreadEntry[], cards: readonly ThreadCard[], backfill: readonly BackfillChapter[], slug: unknown, text: unknown, quote?: ResumeQuoteInput | null): ResumeBuild {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' };
  if (!isChapterSlug(slug)) return { ok: false, reason: 'badSlug' };
  const chapter = chaptersFromEntries(entries, backfill, cards, []).find((c) => c.slug === slug);
  if (!chapter) return { ok: false, reason: 'badSlug' };
  const old = quote && typeof quote.entryId === 'string' ? entries.find((e) => e.id === quote.entryId && (e.kind === 'user' || e.kind === 'assistant')) : undefined;
  const q: ResumeQuote | null = old ? { author: old.author || '', time: old.time, text: old.text } : null;
  const resumeOf: ResumeOf = {
    slug,
    title: chapter.title,
    from: chapter.lastTime,
    ...(old && q ? { quoteEntryId: old.id, quoteText: q.text.length > RESUME_QUOTE_MAX ? `${q.text.slice(0, RESUME_QUOTE_MAX - 1)}…` : q.text } : {}),
  };
  return { ok: true, wire: resumeWireText(slug, text, q), shown: text, resumeOf };
}
