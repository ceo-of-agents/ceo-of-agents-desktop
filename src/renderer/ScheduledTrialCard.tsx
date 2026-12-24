// The trial of a task before it is created: what it says, above the plan card, and the yes asked for when it cannot be tried.
// The plan card's own buttons are in `scheduled-trial-logic.ts`. Every text of a trial was written by the run: plain text only,
// never markdown, HTML or a link.
import { useEffect, useRef, useState } from 'react';
import { Banner, Button, Card, ConfirmDialog, FactList } from '@ceo-of-agents/design-system';
import type { TrialState } from '../shared/scheduled-trial';
import { t } from '../shared/strings';
import { canTryAgain, failureText, trialAnnouncement, trialFacts } from './scheduled-trial-logic';

interface ResultProps {
  state: TrialState;
  onStop(): void;
  onAgain(): void;
}

export function ScheduledTrialResult({ state, onStop, onAgain }: ResultProps) {
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const said = trialAnnouncement(state);
  // Said after the region exists, or it is not announced.
  const [status, setStatus] = useState('');
  useEffect(() => setStatus(said), [said]);
  // A button pressed here goes with what it was on: the focus stays here. It is never taken from elsewhere.
  useEffect(() => {
    if (!pressed.current) return;
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
    else if (box.current?.contains(document.activeElement)) return;
    pressed.current = false;
  });
  const press = (act: () => void) => () => {
    pressed.current = true;
    act();
  };

  return (
    <div ref={box} className="scheduled-trial" tabIndex={-1}>
      <Shown state={state} onStop={press(onStop)} onAgain={press(onAgain)} />
      <span role="status" className="ds-visually-hidden">
        {status}
      </span>
    </div>
  );
}

function Shown({ state, onStop, onAgain }: ResultProps) {
  const { report, failure, silent } = state;
  switch (state.status) {
    case 'none':
      return null;
    case 'running':
      return (
        <Card
          title={t('scheduled.trial.running')}
          actions={
            <Button size="sm" onClick={onStop}>
              {t('scheduled.trial.stop')}
            </Button>
          }
        >
          {t('scheduled.trial.runningNote')}
        </Card>
      );
    case 'passed':
      return (
        <Card title={t('scheduled.trial.title')}>
          <FactList items={report ? trialFacts(report) : []} notes={[t('scheduled.trial.not')]} />
        </Card>
      );
    case 'failed':
      if (!failure) return null;
      return (
        <>
          <Banner tone="neutral" {...(canTryAgain(failure) ? { actionLabel: t('scheduled.tryAgain'), onAction: onAgain } : {})}>
            {failureText(failure)}
          </Banner>
          {failure === 'unreadable' && state.said ? (
            <>
              <h3 className="scheduled-trial__heading">{t('scheduled.trial.said')}</h3>
              <blockquote className="scheduled-trial__said">{state.said}</blockquote>
            </>
          ) : null}
        </>
      );
    case 'impossible':
      return <Card title={t('scheduled.trial.unavailable')}>{silent?.length ? t('scheduled.trial.silent', { names: silent.join(', ') }) : null}</Card>;
  }
}

interface SkipProps {
  open: boolean;
  /** The task is being created. */
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
}

/** Asked before creating a task that cannot be tried and writes where others read. */
export function SkipTrialDialog({ open, busy, onConfirm, onCancel }: SkipProps) {
  return (
    <ConfirmDialog
      open={open}
      variant="choice"
      title={t('scheduled.trial.skipTitle')}
      confirmLabel={t('scheduled.create')}
      cancelLabel={t('tab.closeDialog.cancel')}
      busy={busy}
      cancelDisabled={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {t('scheduled.trial.skipBody')}
    </ConfirmDialog>
  );
}
