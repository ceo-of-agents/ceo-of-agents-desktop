// The small pieces chapters add to the thread's rows: the divider above a topic's first message, the "Resumed from" line,
// the quote of a resumed chapter, and the Copy and Reply actions of an old message.
import { Icon, IconButton, ReplyQuotes, SystemLine, Tooltip } from '@ceo-of-agents/design-system';
import type { Chapter } from '../shared/chapters';
import { t } from '../shared/strings';
import type { ResumeOf, ThreadEntry } from '../shared/types';
import { shortDate } from './chapter-logic';
import { writeClipboard } from './copy-logic';

/** The divider above the first message of a topic: the title and the date, nothing to click. The design system has no chapter marker yet. */
export function ChapterMarkerRow({ chapter }: { chapter: Chapter }) {
  return (
    <div className="ch-marker" data-slug={chapter.slug}>
      <span className="ch-marker-title">{chapter.title}</span>
      <time className="ch-date">{shortDate(chapter.firstTime)}</time>
    </div>
  );
}

/** The line above a message that continues an old chapter: "Resumed from 13 Dec". */
export function ResumedFromRow({ resumeOf }: { resumeOf: ResumeOf }) {
  return <SystemLine data-slug={resumeOf.slug}>{t('chapters.resumedFrom', { date: shortDate(resumeOf.from) })}</SystemLine>;
}

/** The quoted old message of a resume, one line: a click goes to that message. */
export function ResumeQuoteLine({ resumeOf, onGo }: { resumeOf: ResumeOf; onGo(id: string): void }) {
  const id = resumeOf.quoteEntryId;
  if (!resumeOf.quoteText) return null;
  const line = resumeOf.quoteText.split(/\r?\n/).find((l) => l.trim()) ?? '';
  return (
    <ReplyQuotes
      quotes={[{ id: id ?? 'quote', text: line, label: t('chapters.quote.jump', { text: line }), onJump: id ? () => onGo(id) : undefined }]}
      foldLabel=""
      showLabel=""
      hideLabel=""
    />
  );
}

/** Copy and Reply of a message from an earlier session: shown on hover and on keyboard focus (CSS). Reply resumes the chapter the message belongs to; a message that belongs to none has no Reply. */
export function OldActions({ entry, canReply, onReply }: { entry: ThreadEntry; canReply: boolean; onReply(entryId: string): void }) {
  if (!entry.text) return null;
  return (
    <div className="old-actions" role="group">
      <IconButton size="xs" label={t('copy.message')} onClick={() => void writeClipboard(entry.text)}>
        <Icon name="copy" size={12} />
      </IconButton>
      {canReply && (
        <Tooltip content={t('chapters.old.replyLabel')}>
          <IconButton size="xs" label={t('chapters.old.replyLabel')} onClick={() => onReply(entry.id)}>
            <Icon name="reply" size={12} />
          </IconButton>
        </Tooltip>
      )}
    </div>
  );
}
