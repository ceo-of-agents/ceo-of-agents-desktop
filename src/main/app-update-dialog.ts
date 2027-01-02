// What "Check for Updates…" says and offers for each way a check can end. Pure: index.ts only shows it and acts.
import { t } from '../shared/strings';
import type { ManualCheckResult } from './system/app-update';

export type UpdateDialogAction = 'update' | 'download' | 'retry' | 'none';

export interface UpdateDialog {
  type: 'info' | 'warning';
  message: string;
  detail?: string;
  /** In order; none gives the system's own OK button. The last one is what Escape picks. */
  buttons: Array<{ label: string; action: UpdateDialogAction }>;
}

const later = () => ({ label: t('appUpdate.check.later'), action: 'none' as const });
const download = () => ({ label: t('req.plugin.download'), action: 'download' as const });

export function updateDialog(r: ManualCheckResult): UpdateDialog {
  switch (r.kind) {
    case 'upToDate':
      return { type: 'info', message: t('appUpdate.check.upToDate'), detail: t('appUpdate.check.upToDateDetail', { current: r.current }), buttons: [] };
    case 'available': {
      const message = t('appUpdate.check.available', { latest: r.latest });
      const have = t('appUpdate.check.availableDetail', { current: r.current });
      if (r.next === 'download') return { type: 'info', message, detail: [have, r.reason].filter(Boolean).join(' '), buttons: [download(), later()] };
      return { type: 'info', message, detail: have, buttons: [{ label: t('appUpdate.check.update'), action: 'update' }, later()] };
    }
    case 'failed':
      return { type: 'warning', message: t('appUpdate.check.failed'), detail: r.reason, buttons: [{ label: t('appUpdate.retry'), action: 'retry' }, download(), { label: t('waiting.group.close'), action: 'none' }] };
    case 'dev':
      return { type: 'info', message: t('appUpdate.check.dev'), buttons: [] };
    case 'busy':
      return { type: 'info', message: t('appUpdate.check.busy'), buttons: [] };
  }
}
