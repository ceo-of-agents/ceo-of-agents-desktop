// The small pieces chapters add to the thread's rows: the marker above a chapter's first message, a folded chapter, the "Resumed from" line,
// the session separator with its tooltip, and the Copy and Reply actions of an old message.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Chapter } from '../shared/chapters';
import { t } from '../shared/strings';
import type { ResumeOf, ThreadEntry } from '../shared/types';
import { StateChip } from './ChapterIndex';
import { placeTip, shortDate } from './chapter-logic';
import { CopyButton } from './CopyButton';
import { ChevronRight, Undo2 } from './icons';
import { sessionDividerLabel } from './thread-logic';

/** The marker above the first message of a chapter: a dot, the title (a button that opens the card), the state and the date. A closed chapter the reader unfolded can fold again. */
export function ChapterMarkerRow({ chapter, onOpen, onFold }: { chapter: Chapter; onOpen(slug: string): void; onFold?(slug: string): void }) {
  return (
    <div className="ch-marker" data-state={chapter.state} data-slug={chapter.slug}>
      <span className="ch-dot" data-state={chapter.state} aria-hidden="true" />
      <button type="button" className="ch-marker-title" aria-label={t('chapters.marker.details', { title: chapter.title })} onClick={() => onOpen(chapter.slug)}>
        {chapter.title}
      </button>
      <StateChip state={chapter.state} />
      <time className="ch-date">{shortDate(chapter.firstTime)}</time>
      {onFold && (
        <button type="button" className="ch-marker-fold" aria-label={t('chapters.fold.collapse', { title: chapter.title })} onClick={() => onFold(chapter.slug)}>
          <ChevronRight size={12} className="chev open" />
        </button>
      )}
    </div>
  );
}

/** A closed chapter that is not the current one, folded into one line with its summary; the button unfolds it (kept for the rest of the app session). */
export function ChapterFoldRow({ chapter, onExpand }: { chapter: Chapter; onExpand(slug: string): void }) {
  const summary = chapter.card?.summary || chapter.summary || '';
  return (
    <button type="button" className="ch-fold" aria-expanded={false} aria-label={t('chapters.fold.expand', { title: chapter.title })} data-slug={chapter.slug} onClick={() => onExpand(chapter.slug)}>
      <ChevronRight size={12} className="chev" />
      <span className="ch-fold-title">{chapter.title}</span>
      {summary && <span className="ch-fold-summary">{summary}</span>}
      <StateChip state="closed" />
    </button>
  );
}

/** The line above a message that continues an old chapter: "Resumed from 13 Dec". */
export function ResumedFromRow({ resumeOf }: { resumeOf: ResumeOf }) {
  return (
    <div className="ch-resumed" data-slug={resumeOf.slug}>
      <span>{t('chapters.resumedFrom', { date: shortDate(resumeOf.from) })}</span>
    </div>
  );
}

/** The quoted old message of a resume, one line: a click goes to that message. */
export function ResumeQuoteLine({ resumeOf, onGo }: { resumeOf: ResumeOf; onGo(id: string): void }) {
  const id = resumeOf.quoteEntryId;
  if (!resumeOf.quoteText) return null;
  const line = resumeOf.quoteText.split(/\r?\n/).find((l) => l.trim()) ?? '';
  if (!id) return <div className="reply-quotes"><span className="reply-quote"><span className="reply-quote-text">{line}</span></span></div>;
  return (
    <div className="reply-quotes">
      <button type="button" className="reply-quote" title={resumeOf.quoteText} aria-label={t('chapters.quote.jump', { text: line })} onClick={() => onGo(id)}>
        <span className="reply-quote-text">{line}</span>
      </button>
    </div>
  );
}

/** Copy and Reply of a message from an earlier session: shown on hover and on keyboard focus (CSS). Reply resumes the chapter the message belongs to; a message that belongs to none has no Reply. */
export function OldActions({ entry, canReply, onReply }: { entry: ThreadEntry; canReply: boolean; onReply(entryId: string): void }) {
  if (!entry.text) return null;
  return (
    <div className="old-actions" role="group">
      <CopyButton text={entry.text} label={t('copy.message')} />
      {canReply && (
        <button type="button" className="old-reply" aria-label={t('chapters.old.replyLabel')} onClick={() => onReply(entry.id)}>
          <Undo2 size={14} />
          <span>{t('chapters.old.reply')}</span>
        </button>
      )}
    </div>
  );
}

/** The "New session" divider: a thin line with the date. The tooltip (time, and read from the hq or continued) is one line, kept inside the chat column, below the label when there is no room above. */
export function SessionSeparator({ entry }: { entry: ThreadEntry }) {
  const [show, setShow] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const label = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const id = useId();
  const date = new Date(entry.time);
  const dateText = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  useLayoutEffect(() => {
    const a = label.current;
    const b = tip.current;
    if (!show || !a || !b) return;
    const col = a.closest('.thread-content')?.getBoundingClientRect() ?? a.closest('.thread-body')?.getBoundingClientRect();
    const bounds = col ? { left: col.left, top: a.closest('.thread-body')?.getBoundingClientRect().top ?? col.top, right: col.right, bottom: col.bottom } : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const r = a.getBoundingClientRect();
    const s = b.getBoundingClientRect();
    setPos(placeTip({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, bounds, { width: s.width, height: s.height }));
  }, [show]);
  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShow(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [show]);
  const hide = () => {
    setShow(false);
    setPos(null);
  };
  return (
    <div className="day-sep session-sep">
      <span ref={label} className="session-label" tabIndex={0} aria-describedby={show ? id : undefined} onMouseEnter={() => setShow(true)} onMouseLeave={hide} onFocus={() => setShow(true)} onBlur={hide}>
        {t('chapters.session.label', { date: dateText })}
      </span>
      {show &&
        createPortal(
          <span ref={tip} id={id} role="tooltip" className="session-tip" data-below={pos?.below ? 'true' : 'false'} style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}>
            {sessionDividerLabel(entry)}
          </span>,
          document.body,
        )}
    </div>
  );
}
