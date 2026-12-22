import { useLayoutEffect, useRef, useState } from 'react';
import { Button, CommandBox, Popover } from '@ceo-of-agents/design-system';
import type { ClaudeUpdateStatus } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { commandBox } from './command-box';
import { isWindows } from './platform';

/** The top bar's update of an install the app cannot update: the same button, opening the command to run. Mounted only while there is one. */
export function ClaudeManualUpdate({ status }: { status: ClaudeUpdateStatus }) {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [still, setStill] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // The update is gone while the focus is here: it goes to the next control of the bar, not to the page.
  useLayoutEffect(
    () => () => {
      const button = trigger.current;
      const dialog = body.current?.closest('[role="dialog"]');
      if (!button || !(document.activeElement === button || dialog?.contains(document.activeElement))) return;
      const next = [...(button.parentElement?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])].find(
        (el) => !dialog?.contains(el) && button.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      queueMicrotask(() => next?.isConnected && next.focus());
    },
    [],
  );
  const check = () => {
    setChecking(true);
    api()
      .getClaudeUpdate(true)
      .then((s) => setStill(s.state === 'available' ? s.current : null))
      .catch(() => undefined)
      .finally(() => setChecking(false));
  };
  const name = `${t('claudeUpdate.action')}. ${t('claudeUpdate.available', { latest: status.latest ?? '', current: status.current ?? '' })}`;
  return (
    <Popover
      label={t('claudeUpdate.action')}
      title={t('claudeUpdate.action')}
      align="end"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setStill(null);
      }}
      trigger={
        <Button ref={trigger} size="sm" variant="quiet" aria-label={name}>
          {t('claudeUpdate.action')}
        </Button>
      }
      actions={
        <Button size="sm" variant="quiet" loading={checking} onClick={check}>
          {t('claudeUpdate.checkAgain')}
        </Button>
      }
    >
      <div ref={body} className="claude-manual">
        <p className="claude-manual-text" aria-live="polite">
          {still ? t('claudeUpdate.still', { current: still }) : t('claudeUpdate.manual')}
        </p>
        <CommandBox {...commandBox(status.command, isWindows())} />
      </div>
    </Popover>
  );
}
