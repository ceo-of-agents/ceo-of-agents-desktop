import { RunningWorkSheet } from '@ceo-of-agents/design-system';
import type { Dispatch } from '../shared/types';
import { t } from '../shared/strings';
import { formatDuration } from '../shared/duration';
import { dispatchElapsedMs, dispatchQuietText, isLive } from './dispatch-logic';
import { HelperList, QuietNote } from './HelperList';
import { modelName } from './org-chart-logic';
import { useNow } from './useDispatchAck';

interface Props {
  open: boolean;
  /** The item to show (the last one seen when it has left the list): a snapshot is fine, the view shows the state it was given. */
  dispatch: Dispatch | null;
  onClose(): void;
}

/** Who runs the task: a department's persona, a helper's agent name; a sub-agent of a department chat says whose it is. */
export const dispatchWho = (d: Dispatch): string => (d.by ? `${d.by.name} ${t('dispatch.subAgent', { agent: d.agent })}` : d.name);

/** The full view of one running-work line (a helper or a department task), over the whole window (the design system's `RunningWorkSheet`). Only data the app has. */
export function DispatchFocus({ open, dispatch: d, onClose }: Props) {
  const now = useNow(d ? isLive(d) : false);
  if (!d) return null;
  const latest = d.state === 'running' ? (d.latest ?? '').replace(/\s+/g, ' ').trim() : '';
  const elapsed = dispatchElapsedMs(d, now);
  const quiet = dispatchQuietText(d, now);
  const model = d.by ? modelName(d.model) : '';
  return (
    <RunningWorkSheet
      open={open}
      onClose={onClose}
      title={t('dispatch.focus.title')}
      backLabel={t('view.back')}
      taskHeading={t('dispatch.focus.task')}
      task={d.description.trim() || t('dispatch.focus.noTask')}
      nowHeading={latest ? t('dispatch.focus.now') : undefined}
      now={latest || undefined}
      facts={[
        { term: t('dispatch.focus.who'), value: dispatchWho(d) },
        ...(model ? [{ term: t('dispatch.focus.model'), value: model }] : []),
        { term: t('dispatch.focus.state'), value: quiet === null ? t(`dispatch.state.${d.state}`) : <>{t(`dispatch.state.${d.state}`)}<QuietNote text={quiet} /></> },
        ...(elapsed !== null ? [{ term: t('dispatch.focus.elapsed'), value: formatDuration(elapsed) }] : []),
        ...(d.helpers?.length ? [{ term: t('dispatch.focus.helpers'), value: <HelperList dispatch={d} now={now} /> }] : []),
      ]}
    />
  );
}
