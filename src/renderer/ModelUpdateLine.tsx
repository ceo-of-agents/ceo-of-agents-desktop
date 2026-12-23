import { CommandBox, Disclosure, ErrorPlate } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { ClaudeUpdateStatus, ThreadEntry } from '../shared/types';
import { api } from './api';
import { useClaudeManualCheck } from './claude-manual';
import { commandBox } from './command-box';
import { modelUpdateView } from './model-update-view';
import { isWindows } from './platform';
import { errorReason } from './thread-logic';

const LABELS = { update: 'claudeUpdate.action', retryUpdate: 'model.needsUpdate.retryUpdate', retry: 'activity.retry', check: 'claudeUpdate.checkAgain' } as const;

/**
 * The error line of the last message when Claude Code was too old for the model. The plate keeps one button through every
 * state, so the focus stays on it while its label changes; the message goes again only on a click.
 */
export function ModelUpdateLine({ text, need, status, canRetry, onRetry }: { /** The entry's own words, while nothing is known. */ text: string; need: NonNullable<ThreadEntry['modelUpdate']>; status: ClaudeUpdateStatus | null; canRetry: boolean; onRetry(): void }) {
  const view = modelUpdateView(need, status, canRetry);
  const manual = !!view?.command;
  const { checking, still, check } = useClaudeManualCheck(manual);
  const action = view?.action ?? null;
  const run = action === 'retry' ? onRetry : action === 'check' ? check : () => void api().updateClaude().catch(() => undefined);
  return (
    <ErrorPlate
      groupLabel={t('thread.errorLabel')}
      actionLabel={action ? t(LABELS[action]) : undefined}
      actionBusy={view?.busy || (action === 'check' && checking)}
      onAction={action ? run : undefined}
    >
      {errorReason(manual && still ? t('claudeUpdate.still', { current: still }) : (view?.text ?? text))}
      {view?.command && (
        <Disclosure label={t('model.needsUpdate.command')} open>
          <CommandBox {...commandBox(view.command, isWindows())} />
        </Disclosure>
      )}
    </ErrorPlate>
  );
}
