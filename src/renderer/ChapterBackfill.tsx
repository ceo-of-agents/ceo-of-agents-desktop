import { useEffect, useRef, useState } from 'react';
import type { BackfillCap, BackfillMode, ChapterBackfillEstimate, ChaptersInfo } from '../shared/chapters';
import { t, tl, type TimelineLocale } from '../shared/strings';
import { api } from './api';
import { shortDate, type BackfillNotice, type BackfillPass } from './chapter-logic';
import { X } from './icons';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

const ERR_CODES = ['timeout', 'commandFailed', 'notSignedIn', 'badOutput', 'unsafeFolder'];
const REFUSED = ['updateOrg', 'unknownOrg', 'cantStart'];

/** The error code the engine stored, as a sentence (an unknown code shows as it is). */
export const backfillReason = (code: string | null): string => (code && ERR_CODES.includes(code) ? t(`chapters.backfill.err.${code}`) : code ?? '');
/** The mode argument of the two calls: none for the first run, so that call stays what it was. */
const modeArg = (mode: BackfillMode): [BackfillMode?] => (mode === 'find' ? [] : [mode]);
const refusedText = (reason: string): string => (REFUSED.includes(reason) ? t(`chapters.backfill.refused.${reason}`) : reason);

/**
 * The one quiet line about the backfill of the earlier chat: the offer, the "update first" note, the progress with Pause, a paused or failed run with Continue,
 * or the result once. It never starts anything by itself: "Review" opens the dialog that shows the estimate first.
 */
export function BackfillLine({ orgId, notice, info, onReview, onHideDone, variant }: { orgId: string; notice: BackfillNotice; info: ChaptersInfo; onReview(): void; onHideDone(): void; variant: 'banner' }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const b = info.backfill;
  const progress = { done: b.chunksDone, total: b.chunksTotal };
  const resume = () => {
    setBusy(true);
    setError('');
    api()
      .startChapterBackfill(orgId, b.cap)
      .then((res) => {
        if (!res.ok) setError(refusedText(res.reason));
      })
      .catch(() => setError(t('chapters.backfill.refused.cantStart')))
      .finally(() => setBusy(false));
  };
  const pause = () => {
    setBusy(true);
    void api()
      .pauseChapterBackfill(orgId)
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  // A redo reads like the first run; a lines run says what it writes.
  const lines = b.mode === 'lines';
  const by = (key: string) => (lines ? `chapters.backfill.${key}.lines` : `chapters.backfill.${key}`);
  let text = '';
  let action: { label: string; run(): void } | null = null;
  switch (notice) {
    case 'offer':
      text = t('chapters.backfill.banner');
      action = { label: t('chapters.backfill.review'), run: onReview };
      break;
    case 'updateOrg':
      text = t('chapters.backfill.needsUpdate');
      break;
    case 'running':
      text = t(by('running'), progress);
      action = { label: t('chapters.backfill.pause'), run: pause };
      break;
    case 'paused':
      text = t(by('paused'), progress);
      action = { label: t('chapters.backfill.continue'), run: resume };
      break;
    case 'failed':
      text = t(by('failed'), { ...progress, reason: backfillReason(b.error) });
      action = { label: t('chapters.backfill.continue'), run: resume };
      break;
    case 'done':
      text = t(by('done'), { count: info.backfillChapters.length });
      action = { label: t('chapters.backfill.hideDone'), run: onHideDone };
      break;
  }
  return (
    <div className={`ch-notice ${variant}`} role="status" data-notice={notice}>
      <span className="ch-notice-text">{text}</span>
      {action && (
        <Button variant="quiet" small disabled={busy} onClick={action.run}>
          {action.label}
        </Button>
      )}
      {error && <span className="ch-notice-error" role="alert">{error}</span>}
    </div>
  );
}

/**
 * The dialog behind "Review": what would be read and about what it costs in tokens (no model call to get it), the range to choose, and Start, Not now, Don't ask again.
 * With a `pass` it offers that pass for a chat that was already backfilled (redo the topics, write the missing lines), titled in the chat's language; `busy` (a run is
 * going) disables Start.
 */
export function BackfillDialog({ orgId, cosName, open, onClose, pass, locale, busy }: { orgId: string; cosName: string; open: boolean; onClose(): void; pass?: BackfillPass | null; locale?: TimelineLocale; busy?: boolean }) {
  const label = pass ? tl(locale ?? 'en', `timeline.backfill.${pass}`) : t('chapters.backfill.title');
  return (
    <Modal open={open} onClose={onClose} label={label}>
      {open && <DialogBody orgId={orgId} cosName={cosName} onClose={onClose} mode={pass ?? 'find'} title={label} busy={busy ?? false} />}
    </Modal>
  );
}

function DialogBody({ orgId, cosName, onClose, mode, title, busy }: { orgId: string; cosName: string; onClose(): void; mode: BackfillMode; title: string; busy: boolean }) {
  const [cap, setCap] = useState<BackfillCap>('30d');
  const [estimate, setEstimate] = useState<ChapterBackfillEstimate | null>(null);
  const [problem, setProblem] = useState('');
  const [starting, setStarting] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setEstimate(null);
    setProblem('');
    api()
      .estimateChapterBackfill(orgId, cap, ...modeArg(mode))
      .then((res) => {
        if (mine !== seq.current) return;
        if (res.ok) setEstimate(res.estimate);
        else setProblem(refusedText(res.reason));
      })
      .catch(() => mine === seq.current && setProblem(t('chapters.backfill.refused.cantStart')));
  }, [orgId, cap, mode]);
  const start = () => {
    setStarting(true);
    setProblem('');
    api()
      .startChapterBackfill(orgId, cap, ...modeArg(mode))
      .then((res) => {
        if (res.ok) onClose();
        else {
          setProblem(refusedText(res.reason));
          setStarting(false);
        }
      })
      .catch(() => {
        setProblem(t('chapters.backfill.refused.cantStart'));
        setStarting(false);
      });
  };
  const never = () => {
    void api()
      .dismissChapterBackfill(orgId)
      .catch(() => undefined)
      .finally(onClose);
  };
  const from = estimate?.from ? shortDate(estimate.from) : '';
  const to = estimate?.to ? shortDate(estimate.to) : '';
  return (
    <div className="ch-backfill">
      <div className="ch-card-head">
        <h2>{title}</h2>
        <button type="button" className="icon-btn s24 ch-card-x" aria-label={t('chapters.card.close')} onClick={onClose}>
          <X />
        </button>
      </div>
      {mode === 'find' && <p>{t('chapters.backfill.offer', { cosName })}</p>}
      {mode !== 'lines' && (
      <fieldset>
        <legend className="sr-only">{t('chapters.backfill.capLabel')}</legend>
        {(['30d', 'all'] as const).map((c) => (
          <label key={c} className="radio">
            <input type="radio" name="ch-cap" checked={cap === c} onChange={() => setCap(c)} />
            <span>{t(`chapters.backfill.cap.${c}`)}</span>
          </label>
        ))}
      </fieldset>
      )}
      <div className="ch-estimate" aria-live="polite">
        {estimate === null && !problem && <span className="muted">{t('chapters.backfill.estimating')}</span>}
        {estimate && estimate.entries === 0 && <span>{t('chapters.backfill.nothing')}</span>}
        {estimate && estimate.entries > 0 && (
          <>
            <span>{t('chapters.backfill.estimate', { entries: estimate.entries, calls: estimate.calls, model: estimate.model, input: estimate.inputTokens, output: estimate.outputTokens })}</span>
            {from && to && <span className="muted">{t('chapters.backfill.range', { from, to })}</span>}
          </>
        )}
        {problem && <span className="ch-notice-error" role="alert">{problem}</span>}
      </div>
      <div className="row end">
        {mode === 'find' && (
          <Button variant="quiet" onClick={never}>
            {t('chapters.backfill.never')}
          </Button>
        )}
        <Button variant="quiet" onClick={onClose}>
          {t('chapters.backfill.dismiss')}
        </Button>
        <Button variant="primary" disabled={!estimate || estimate.entries === 0 || starting || busy} onClick={start}>
          {t('chapters.backfill.start')}
        </Button>
      </div>
    </div>
  );
}
