// "Resume chapter" (pure): what the chief of staff gets and what the thread shows when the user continues a chapter. The renderer is not trusted:
// the slug must be a chapter the log, the hq's cards or the backfill know, and the quoted message is read from the log by id, never from the request.
import { chaptersFromEntries, isChapterSlug, quotableText, resumeWireText, topicsStartedAt, type BackfillChapter, type ThreadCard } from '../../shared/chapters';
import { cutQuote } from '../../shared/quote';
import type { MessageQuote, ResumeOf, ResumeQuoteInput, ThreadEntry } from '../../shared/types';

export type ResumeBuild = { ok: true; wire: string; shown: string; resumeOf: ResumeOf; quote?: MessageQuote } | { ok: false; reason: 'badSlug' | 'empty' };

export function buildResume(entries: readonly ThreadEntry[], cards: readonly ThreadCard[], backfill: readonly BackfillChapter[], slug: unknown, text: unknown, quote?: ResumeQuoteInput | null): ResumeBuild {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' };
  if (!isChapterSlug(slug)) return { ok: false, reason: 'badSlug' };
  const chapters = chaptersFromEntries(entries, backfill, cards);
  const chapter = chapters.find((c) => c.slug === slug);
  if (!chapter) return { ok: false, reason: 'badSlug' };
  const old = quote && typeof quote.entryId === 'string' ? entries.find((e) => e.id === quote.entryId && (e.kind === 'user' || e.kind === 'assistant')) : undefined;
  // A selected passage comes from the request; the whole message is read from the log.
  const passage = quote?.selection === true && typeof quote.text === 'string' && quote.text.trim() ? quote.text : null;
  const cut = old ? cutQuote(passage ?? quotableText(old, topicsStartedAt(chapters).get(old.id))) : null;
  const kept: MessageQuote | null = old && cut?.text ? { entryId: old.id, author: old.author || '', time: old.time, text: cut.text, ...(cut.cut || quote?.cut === true ? { cut: true } : {}) } : null;
  const resumeOf: ResumeOf = {
    slug,
    title: chapter.title,
    from: chapter.lastTime,
    ...(kept ? { quoteEntryId: kept.entryId, quoteText: kept.text } : {}),
  };
  return { ok: true, wire: resumeWireText(slug, text, kept), shown: text, resumeOf, ...(kept ? { quote: kept } : {}) };
}
