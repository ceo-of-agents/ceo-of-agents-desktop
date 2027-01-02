import { useEffect, useRef, useState } from 'react';
import { BackfillBanner, BackfillDialog as BackfillDialogView, type BackfillState } from '@ceo-of-agents/design-system';
import type { BackfillCap, BackfillMode, ChapterBackfillEstimate, ChaptersInfo } from '../shared/chapters';
import { t } from '../shared/strings';
import { api } from './api';
import { shortDate, type BackfillNotice, type BackfillPass } from './chapter-logic';
import { Details } from './command-box';
import { useOrgUpdate } from './OrgUpdateFix';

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
export function BackfillLine({ orgId, notice, info, onReview, onHideDone }: { orgId: string; notice: BackfillNotice; info: ChaptersInfo; onReview(): void; onHideDone(): void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const orgUpdate = useOrgUpdate();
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
  let state: BackfillState = 'offer';
  switch (notice) {
    case 'offer':
      text = t('chapters.backfill.banner');
      action = { label: t('chapters.backfill.review'), run: onReview };
      break;
    case 'updateOrg':
      state = 'update';
      text = t('chapters.backfill.needsUpdate');
      if (orgUpdate) action = { label: orgUpdate.label, run: () => !orgUpdate.busy && orgUpdate.run() };
      break;
    case 'running':
      state = 'running';
      text = t(by('running'), progress);
      action = { label: t('chapters.backfill.pause'), run: pause };
      break;
    case 'paused':
      state = 'paused';
      text = t(by('paused'), progress);
      action = { label: t('chapters.backfill.continue'), run: resume };
      break;
    case 'failed':
      state = 'failed';
      text = t(by('failed'), { ...progress, reason: backfillReason(b.error) });
      action = { label: t('chapters.backfill.continue'), run: resume };
      break;
    case 'done':
      state = 'done';
      text = t(by('done'), { count: info.backfillChapters.length });
      action = { label: t('chapters.backfill.hideDone'), run: onHideDone };
      break;
  }
  const updating = notice === 'updateOrg' ? orgUpdate : null;
  const problem = error || updating?.error;
  const banner = (
    <BackfillBanner
      state={state}
      text={problem ? `${text} ${problem}` : text}
      actionBusy={updating?.busy}
      actionLabel={action?.label}
      // The package banner has no disabled state: a press while a call is in flight does nothing.
      onAction={action ? () => !busy && action.run() : undefined}
      data-notice={notice}
    />
  );
  return (
    <>
      {banner}
      {updating?.detail ? <Details detail={updating.detail} /> : null}
    </>
  );
}

/**
 * The dialog behind "Review": what would be read and about what it costs in tokens (no model call to get it), the range to choose, and Start, Not now, Don't ask again.
 * With a `pass` it offers that pass for a chat that was already backfilled (redo the topics, write the missing lines), titled in the chat's language; `busy` (a run is
 * going) disables Start.
 */
export function BackfillDialog({ orgId, cosName, open, onClose, pass, busy }: { orgId: string; cosName: string; open: boolean; onClose(): void; pass?: BackfillPass | null; busy?: boolean }) {
  const mode: BackfillMode = pass ?? 'find';
  const title = pass ? t(`timeline.backfill.${pass}`) : t('chapters.backfill.title');
  const [cap, setCap] = useState<BackfillCap>('30d');
  const [estimate, setEstimate] = useState<ChapterBackfillEstimate | null>(null);
  const [problem, setProblem] = useState('');
  const [starting, setStarting] = useState(false);
  const seq = useRef(0);
  // The estimate is asked while the dialog is open (no model call); a new opening starts from the last 30 days again.
  useEffect(() => {
    if (!open) return;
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
  }, [open, orgId, cap, mode]);
  useEffect(() => {
    if (!open) return;
    setCap('30d');
    setStarting(false);
  }, [open, mode]);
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
  let estimateText: string | undefined;
  if (estimate === null && !problem) estimateText = t('chapters.backfill.estimating');
  else if (estimate && estimate.entries === 0) estimateText = t('chapters.backfill.nothing');
  else if (estimate) estimateText = t('chapters.backfill.estimate', { entries: estimate.entries, calls: estimate.calls, model: estimate.model, input: estimate.inputTokens, output: estimate.outputTokens });
  return (
    <BackfillDialogView
      open={open}
      onClose={onClose}
      title={title}
      closeLabel={t('chapters.card.close')}
      offer={mode === 'find' ? t('chapters.backfill.offer', { cosName }) : undefined}
      rangeLabel={t('chapters.backfill.capLabel')}
      ranges={mode === 'lines' ? [] : (['30d', 'all'] as const).map((c) => ({ value: c, label: t(`chapters.backfill.cap.${c}`) }))}
      range={cap}
      onRangeChange={(v) => setCap(v as BackfillCap)}
      estimate={estimateText}
      estimating={estimate === null && !problem}
      rangeText={estimate && estimate.entries > 0 && from && to ? t('chapters.backfill.range', { from, to }) : undefined}
      problem={problem || undefined}
      dontAskLabel={mode === 'find' ? t('chapters.backfill.never') : undefined}
      onDontAsk={never}
      notNowLabel={t('chapters.backfill.dismiss')}
      startLabel={t('chapters.backfill.start')}
      startDisabled={!estimate || estimate.entries === 0 || starting || !!busy}
      onStart={start}
    />
  );
}
