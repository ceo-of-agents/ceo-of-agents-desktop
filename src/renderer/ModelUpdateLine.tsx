import { Disclosure, ErrorPlate } from '@ceo-of-agents/design-system';
import { removedByInstall } from '../shared/claude-update';
import { t } from '../shared/strings';
import type { ClaudeUpdateStatus, ThreadEntry } from '../shared/types';
import { api } from './api';
import { ManualClaude, useClaudeInstall } from './ClaudeFix';
import { useClaudeManualCheck } from './claude-manual';
import { OutputBox } from './command-box';
import { modelUpdateView } from './model-update-view';
import { PrereqFixProgress } from './PrereqFixProgress';
import { errorReason } from './thread-logic';

const LABELS = { update: 'claudeUpdate.action', retryUpdate: 'model.needsUpdate.retryUpdate', retry: 'activity.retry', check: 'claudeUpdate.checkAgain' } as const;

/**
 * The error line of the last message when Claude Code was too old for the model. The plate keeps one button through every
 * state, so the focus stays on it while its label changes; the message goes again only on a click.
 */
export function ModelUpdateLine({ text, need, status, canRetry, onRetry }: { /** The entry's own words, while nothing is known. */ text: string; need: NonNullable<ThreadEntry['modelUpdate']>; status: ClaudeUpdateStatus | null; canRetry: boolean; onRetry(): void }) {
  const view = modelUpdateView(need, status, canRetry);
  const install = useClaudeInstall();
  // An install that runs or failed shows on the plate, whatever the update status says meanwhile.
  const installing = view?.action === 'install';
  const { checking, check } = useClaudeManualCheck(view?.action === 'check');
  const step = installing ? install.actions[0] : undefined;
  const action = view && view.action !== 'install' ? view.action : null;
  const run = action === 'retry' ? onRetry : action === 'check' ? check : () => void api().updateClaude().catch(() => undefined);
  const failure = installing ? install.failure : null;
  return (
    <ErrorPlate
      groupLabel={t('thread.errorLabel')}
      actionLabel={installing ? (step?.loading ? step.loadingLabel : step?.label) : action ? t(LABELS[action]) : undefined}
      actionBusy={installing ? step?.loading : view?.busy || (action === 'check' && checking)}
      onAction={installing ? step?.onClick : action ? run : undefined}
    >
      {errorReason(failure?.error ?? view?.text ?? text)}
      {installing && <PrereqFixProgress view={{ ...install, failure: null }} />}
      {installing && !install.running && view.command && removedByInstall(view.command) && <p className="claude-manual-text">{t('claudeUpdate.replaces')}</p>}
      {installing && view.command && (
        <Disclosure label={t('req.plugin.showDetails')}>
          {failure?.detail ? <OutputBox text={failure.detail} /> : null}
          <ManualClaude command={view.command} />
        </Disclosure>
      )}
    </ErrorPlate>
  );
}
