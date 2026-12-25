import { useRef } from 'react';
import { ChapterCard as ChapterCardDialog } from '@ceo-of-agents/design-system';
import type { Chapter } from '../shared/chapters';
import { t } from '../shared/strings';
import { shortDate } from './chapter-logic';
import { InlineMarkdown } from './Markdown';
import { stripMarkdown } from './markdown-safety';

/** The details of a topic: title, dates, summary, where it stands and what is still open, with Go to chat (unavailable, with the reason, when the topic has no messages here) and Resume. A card with problems lists them quietly. */
export function ChapterCard({ chapter, onClose, onResume, onShow }: { chapter: Chapter | null; onClose(): void; onResume(c: Chapter): void; onShow(c: Chapter): void }) {
  // The card keeps its words while it fades out, after the chapter is gone.
  const last = useRef<Chapter | null>(null);
  if (chapter) last.current = chapter;
  const shown = chapter ?? last.current;
  const card = shown?.card;
  const summary = card?.summary || shown?.summary || '';
  const stands = card?.whereItStands ?? '';
  const stillOpen = card?.stillOpen ?? [];
  const opened = shown ? shortDate(card?.opened || shown.firstTime) : '';
  const updated = shown ? shortDate(card?.updated || shown.lastTime) : '';
  const meta = [opened && t('chapters.card.opened', { date: opened }), updated && updated !== opened && t('chapters.card.updated', { date: updated })].filter((m): m is string => !!m);
  return (
    <ChapterCardDialog
      open={chapter !== null}
      onClose={onClose}
      title={shown ? shown.title : t('topic.label')}
      closeLabel={t('chapters.card.close')}
      meta={meta}
      summary={summary ? <InlineMarkdown text={summary} noLinks /> : t('chapters.card.noDetails')}
      standsHeading={stands ? t('chapters.card.stands') : undefined}
      stands={stands ? <InlineMarkdown text={stands} noLinks /> : undefined}
      openHeading={stillOpen.length > 0 ? t('chapters.card.stillOpen') : undefined}
      stillOpen={stillOpen.map(stripMarkdown)}
      problemsLabel={t('chapters.card.problems')}
      problems={card?.problems.map((p) => t(`chapters.problem.${p}`))}
      showLabel={t('topic.goTo')}
      showDisabledReason={shown && shown.startEntryId === null ? t('topic.notHere') : undefined}
      onShow={() => shown && onShow(shown)}
      resumeLabel={t('chapters.card.resume')}
      onResume={() => shown && onResume(shown)}
    />
  );
}
