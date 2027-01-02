import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackfillDialog, Button, Checkbox, Dialog } from '@ceo-of-agents/design-system';
import { SUGGESTIONS_SHOWN, type StreamFind, type StreamFindEstimate } from '../shared/streams';
import { t, tn } from '../shared/strings';
import { formatNumber } from '../shared/format';
import { api } from './api';
import { refusedText } from './streams-logic';

/** What the search would read and cost, before any model call, then Start or Not now. */
export function FindStreamsDialog({ orgId, cosName, open, onClose, onStarted, onNeedsUpdate }: { orgId: string; cosName: string; open: boolean; onClose(): void; onStarted(): void; /** Refused because the org needs its update: the dialog has no button for it, the section does. */ onNeedsUpdate?(): void }) {
  const [estimate, setEstimate] = useState<StreamFindEstimate | null>(null);
  const [problem, setProblem] = useState('');
  const needsUpdate = useRef(onNeedsUpdate);
  needsUpdate.current = onNeedsUpdate;
  const [starting, setStarting] = useState(false);
  const claimed = useRef(false);
  const seq = useRef(0);
  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    claimed.current = false;
    setEstimate(null);
    setProblem('');
    setStarting(false);
    api()
      .estimateStreamFind(orgId)
      .then((res) => {
        if (mine !== seq.current) return;
        if (res.ok) setEstimate(res.estimate);
        else if (res.reason === 'updateOrg' && needsUpdate.current) needsUpdate.current();
        else setProblem(refusedText(res.reason));
      })
      .catch(() => mine === seq.current && setProblem(refusedText('cantStart')));
  }, [open, orgId]);
  const start = () => {
    if (claimed.current) return;
    claimed.current = true;
    setStarting(true);
    setProblem('');
    const failed = (reason: string) => {
      claimed.current = false;
      setStarting(false);
      setProblem(reason);
    };
    api()
      .startStreamFind(orgId)
      .then((res) => {
        if (!res.ok && res.reason === 'updateOrg' && needsUpdate.current) return needsUpdate.current();
        if (!res.ok) return failed(refusedText(res.reason));
        onClose();
        onStarted();
      })
      .catch(() => failed(refusedText('cantStart')));
  };
  let text: string | undefined;
  if (estimate)
    text = t('streams.intro.estimate', {
      topics: tn('streams.intro.topics', estimate.topics),
      calls: tn('streams.intro.calls', estimate.calls),
      model: estimate.model,
      input: formatNumber(estimate.inputTokens),
      output: formatNumber(estimate.outputTokens),
    });
  else if (!problem) text = t('chapters.backfill.estimating');
  return (
    <BackfillDialog
      open={open}
      onClose={onClose}
      title={t('streams.intro.title')}
      closeLabel={t('chapters.card.close')}
      offer={t('streams.intro.what', { cosName })}
      // No range to choose: the group is drawn empty.
      rangeLabel={t('streams.intro.title')}
      ranges={[]}
      range=""
      estimate={text}
      estimating={!estimate && !problem}
      problem={problem || undefined}
      notNowLabel={t('chapters.backfill.dismiss')}
      startLabel={t('chapters.backfill.start')}
      startDisabled={!estimate || starting}
      onStart={start}
    />
  );
}

interface ChooseProps {
  orgId: string;
  open: boolean;
  find: StreamFind | null;
  onClose(): void;
  onRetried(): void;
  /** The retry did not start: why, as a sentence. The dialog is gone by then. */
  onRefused(reason: string): void;
  /** Nothing failed and streams were made: their new slugs. */
  onCreated(slugs: string[]): void;
  /** Not all were made: the org's streams are to be read again. */
  onPartly(): void;
  fallbackFocus(): HTMLElement | null;
}

/** The suggestions, none ticked: the tick is the user's OK. */
export function ChooseStreamsDialog({ orgId, open, find, onClose, onRetried, onRefused, onCreated, onPartly, fallbackFocus }: ChooseProps) {
  // The list as it was when the dialog opened: a re-read never moves it under the person.
  const [list, setList] = useState<StreamFind['suggestions']>([]);
  const [incomplete, setIncomplete] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const claimed = useRef(false);
  const made = useRef<string[]>([]);
  const fallback = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [refocus, setRefocus] = useState(0);
  // The filled button turns disabled with nothing ticked: the first of the remaining boxes takes the focus.
  useLayoutEffect(() => {
    if (refocus) listRef.current?.querySelector('input')?.focus();
  }, [refocus]);
  useEffect(() => {
    if (!open) return;
    claimed.current = false;
    made.current = [];
    setList(find?.suggestions ?? []);
    setIncomplete(!!find?.incomplete);
    setTicked(new Set());
    setAll(false);
    setBusy(false);
    setError('');
    fallback.current = fallbackFocus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, as the dialog opens
  }, [open]);

  const chosen = list.filter((s) => ticked.has(s.id)).map((s) => s.id);
  const failedText = (n: number) => tn('streams.intro.createFailed', n);
  const create = () => {
    if (claimed.current || chosen.length === 0) return;
    claimed.current = true;
    setBusy(true);
    setError('');
    const settle = () => {
      claimed.current = false;
      setBusy(false);
    };
    api()
      .createStreams(orgId, chosen)
      .then((res) => {
        settle();
        made.current = [...made.current, ...res.created];
        if (res.failed.length === 0 && made.current.length > 0) return onCreated(made.current);
        const failed = new Set(res.failed);
        // What was made or was there already leaves the list.
        const left = list.filter((s) => failed.has(s.id) || (!ticked.has(s.id) && !res.existing.includes(s.id)));
        setList(left);
        setTicked(failed);
        if (failed.size > 0) setError(failedText(failed.size));
        else if (left.length === 0) onClose();
        else setRefocus((n) => n + 1);
        onPartly();
      })
      .catch(() => {
        settle();
        setError(failedText(chosen.length));
      });
  };
  const retry = () => {
    void api()
      .startStreamFind(orgId, { retry: true })
      .then((res) => (res.ok ? onRetried() : onRefused(refusedText(res.reason))))
      .catch(() => onRefused(refusedText('cantStart')));
    onClose();
  };
  const shown = all ? list : list.slice(0, SUGGESTIONS_SHOWN);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={t('streams.intro.chooseTitle')}
      fallbackFocus={fallback}
      error={error || undefined}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>{t('chapters.backfill.dismiss')}</Button>
          <Button variant="primary" loading={busy} disabled={chosen.length === 0} onClick={create}>
            {chosen.length === 0 ? t('streams.intro.create.none') : tn('streams.intro.create', chosen.length)}
          </Button>
        </>
      }
    >
      <div className="streams-choose">
        <ul className="streams-choose__list" ref={listRef}>
          {shown.map((s) => (
            <li key={s.id}>
              <Checkbox
                label={s.title}
                hint={s.line}
                checked={ticked.has(s.id)}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setTicked((old) => {
                    const next = new Set(old);
                    if (on) next.add(s.id);
                    else next.delete(s.id);
                    return next;
                  });
                }}
              />
            </li>
          ))}
        </ul>
        {!all && list.length > SUGGESTIONS_SHOWN && (
          <Button size="sm" variant="ghost" className="streams-choose__more" onClick={() => setAll(true)}>{t('streams.intro.more', { count: list.length - SUGGESTIONS_SHOWN })}</Button>
        )}
        {incomplete && (
          <p className="streams-choose__incomplete">
            <span>{t('streams.intro.incomplete')}</span>
            <Button size="sm" variant="ghost" onClick={retry}>{t('streams.tryAgain')}</Button>
          </p>
        )}
      </div>
    </Dialog>
  );
}
