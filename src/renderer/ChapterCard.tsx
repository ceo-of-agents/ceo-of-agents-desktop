import type { Chapter } from '../shared/chapters';
import { t } from '../shared/strings';
import { StateChip } from './ChapterIndex';
import { shortDate } from './chapter-logic';
import { X } from './icons';
import { InlineMarkdown } from './Markdown';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

/** The detail card of a chapter: title, state, dates, summary, where it stands and what is still open, with Resume and Show in chat. A card with problems lists them quietly. */
export function ChapterCard({ chapter, onClose, onResume, onShow }: { chapter: Chapter | null; onClose(): void; onResume(c: Chapter): void; onShow(c: Chapter): void }) {
  return (
    <Modal open={chapter !== null} onClose={onClose} label={chapter ? chapter.title : t('chapters.index.label')}>
      {chapter && <CardBody chapter={chapter} onClose={onClose} onResume={onResume} onShow={onShow} />}
    </Modal>
  );
}

function CardBody({ chapter, onClose, onResume, onShow }: { chapter: Chapter; onClose(): void; onResume(c: Chapter): void; onShow(c: Chapter): void }) {
  const card = chapter.card;
  const summary = card?.summary || chapter.summary || '';
  const stands = card?.whereItStands ?? '';
  const stillOpen = card?.stillOpen ?? [];
  const opened = shortDate(card?.opened || chapter.firstTime);
  const updated = shortDate(card?.updated || chapter.lastTime);
  const closed = chapter.state === 'closed' ? shortDate(card?.closed || '') : '';
  return (
    <div className="ch-card">
      <div className="ch-card-head">
        <h2>{chapter.title}</h2>
        <button type="button" className="icon-btn s24 ch-card-x" aria-label={t('chapters.card.close')} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="ch-card-meta">
        <StateChip state={chapter.state} />
        {opened && <span>{t('chapters.card.opened', { date: opened })}</span>}
        {updated && updated !== opened && <span>{t('chapters.card.updated', { date: updated })}</span>}
        {closed && <span>{t('chapters.card.closed', { date: closed })}</span>}
      </div>
      {summary ? <p className="ch-card-summary"><InlineMarkdown text={summary} noLinks /></p> : <p className="ch-card-empty">{t('chapters.card.noDetails')}</p>}
      {stands && (
        <section>
          <h3>{t('chapters.card.stands')}</h3>
          <p><InlineMarkdown text={stands} noLinks /></p>
        </section>
      )}
      {stillOpen.length > 0 && (
        <section>
          <h3>{t('chapters.card.stillOpen')}</h3>
          <ul>
            {stillOpen.map((s, i) => (
              <li key={i}><InlineMarkdown text={s} noLinks /></li>
            ))}
          </ul>
        </section>
      )}
      {card && card.problems.length > 0 && (
        <div className="ch-card-problems">
          <span>{t('chapters.card.problems')}</span>
          <ul>
            {card.problems.map((p) => (
              <li key={p}>{t(`chapters.problem.${p}`)}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="row end">
        {chapter.startEntryId !== null && (
          <Button variant="quiet" onClick={() => onShow(chapter)}>
            {t('chapters.card.show')}
          </Button>
        )}
        <Button variant="primary" onClick={() => onResume(chapter)}>
          {t('chapters.card.resume')}
        </Button>
      </div>
    </div>
  );
}
