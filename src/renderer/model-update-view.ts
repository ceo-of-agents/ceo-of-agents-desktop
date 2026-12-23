// What the chat's line says when a model needs a newer Claude Code. Pure: from the entry and the live update status only,
// so it is right after a restart too.
import { cmp, SUPPORTED_CLAUDE } from '../shared/claude-update';
import { t } from '../shared/strings';
import type { ClaudeUpdateStatus, ThreadEntry } from '../shared/types';

export interface ModelUpdateView {
  text: string;
  /** `update` and `retryUpdate` run the update, `retry` sends the message again, `check` looks for a new version. */
  action: 'update' | 'retryUpdate' | 'retry' | 'check' | null;
  busy?: boolean;
  /** The command to run by hand, for an install the app cannot update. */
  command?: string;
}

/** Null while nothing is known about the installed Claude Code: the entry's own text stays. */
export function modelUpdateView(need: NonNullable<ThreadEntry['modelUpdate']>, status: ClaudeUpdateStatus | null, canRetry: boolean): ModelUpdateView | null {
  const { model, required, had } = need;
  const vars = { model };
  const beyond: ModelUpdateView = { text: t('model.needsUpdate.unsupported', vars), action: null };
  if (required && cmp(required, SUPPORTED_CLAUDE.maxExclusive) >= 0) return beyond;
  if (!status) return null;
  if (status.state === 'updating') return { text: t('claudeUpdate.running'), action: 'update', busy: true };
  const { current, latest } = status;
  const updated = !!current && cmp(current, SUPPORTED_CLAUDE.maxExclusive) < 0 && (required ? cmp(current, required) >= 0 : !!had && cmp(current, had) > 0);
  if (updated) return { text: t('model.needsUpdate.updated', { version: current }), action: canRetry ? 'retry' : null };
  const none: ModelUpdateView = { text: t('model.needsUpdate.none', vars), action: null };
  const because = (reason: string) => `${t('model.needsUpdate.short', vars)} ${reason}`;
  const have = () => t('model.needsUpdate.have', { model, current: current ?? '' });
  switch (status.state) {
    case 'unsupported':
      return beyond;
    case 'available':
    case 'failed':
      // An update that stops short of the required version would not help.
      if (required && latest && cmp(latest, required) < 0) return none;
      if (!status.native) return { text: have(), action: 'check', command: status.command };
      return status.state === 'available' ? { text: have(), action: 'update' } : { text: t('claudeUpdate.failedReason', { reason: status.error ?? '' }), action: 'retryUpdate' };
    case 'upToDate':
      return none;
    case 'limited':
      return { text: because(t('claudeUpdate.limited', { latest: latest ?? '' })), action: null };
    case 'disabled':
      return { text: because(t('claudeUpdate.disabled')), action: null };
    case 'checkFailed':
      return { text: because(t('claudeUpdate.checkFailed')), action: 'check' };
    default:
      return null;
  }
}
