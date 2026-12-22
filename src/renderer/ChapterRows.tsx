// The small pieces chapters add to the thread's rows: the divider above a topic's first message, the "Resumed from" line,
// and the quote above a sent message.
import { ReplyQuotes, SystemLine } from '@ceo-of-agents/design-system';
import type { Chapter } from '../shared/chapters';
import { t } from '../shared/strings';
import type { ResumeOf } from '../shared/types';
import { shortDate } from './chapter-logic';

/** The divider where a topic starts, above a message or (`inline`) inside its text: the title and the date, nothing to click. The design system has no chapter marker yet. */
export function ChapterMarkerRow({ chapter, inline }: { chapter: Chapter; inline?: boolean }) {
  return (
    <div className={inline ? 'ch-marker inline' : 'ch-marker'} data-slug={chapter.slug}>
      <span className="ch-marker-title">{chapter.title}</span>
      <time className="ch-date">{shortDate(chapter.firstTime)}</time>
    </div>
  );
}

/** The line above a message that continues an old chapter: "Resumed from 13 Dec". */
export function ResumedFromRow({ resumeOf }: { resumeOf: ResumeOf }) {
  return <SystemLine data-slug={resumeOf.slug}>{t('chapters.resumedFrom', { date: shortDate(resumeOf.from) })}</SystemLine>;
}

/** The quote above a sent message, one line: a click goes to the source message; without one (gone, or an old log without its id) it is plain text. */
export function SentQuote({ entryId, text, onGo }: { entryId?: string; text: string; onGo?(id: string): void }) {
  const line = text.split(/\r?\n/).find((l) => l.trim()) ?? '';
  return (
    <ReplyQuotes
      quotes={[{ id: entryId ?? 'quote', text: line, fullText: text, label: t('chapters.quote.jump', { text: line }), onJump: entryId && onGo ? () => onGo(entryId) : undefined }]}
      foldLabel=""
      showLabel=""
      hideLabel=""
    />
  );
}
