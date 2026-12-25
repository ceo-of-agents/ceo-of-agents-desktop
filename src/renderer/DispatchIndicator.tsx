// Department liveness in the side panel: what the chief of staff has dispatched, under the department's row and (helpers) in a
// block of its own, drawn by the design system's `DispatchList` and `HelpersBlock`. A line opens the running work sheet
// (`DispatchFocus`). The org chart node shows the same state in its status line (`OrgChart.tsx`).
import { useEffect, useState, type RefObject } from 'react';
import { DispatchList, HelpersBlock as DsHelpersBlock, useCalmRemoval } from '@ceo-of-agents/design-system';
import type { Dispatch, ScheduledTrialRun } from '../shared/types';
import { t } from '../shared/strings';
import { helpersPanelHeader, isLive, runningHelpers, scheduleHide, shownHelpers } from './dispatch-logic';
import { dispatchItemOf } from './process-lines';
import { trialItem } from './trial-lines';
import { useNow } from './useDispatchAck';

/** The key of a dispatch in the lists that hold ended lines back (`useCalmRemoval`). */
export const keyOfDispatch = (d: Dispatch): string => d.id;

const NO_TRIALS: ScheduledTrialRun[] = [];
const isTrialRunning = (x: ScheduledTrialRun): boolean => x.state === 'running';

/**
 * The dispatches of one department in the side panel, its trials after them (nothing when there are none). Ticks once per
 * second while one is live. One list, whatever its lines have under them: a line that moved to another list would be mounted
 * again, and the lines below would jump instead of following. `fallbackFocus` takes the focus when the line that had it goes
 * and no other is left.
 */
export function DepartmentDispatches({ dispatches, trials = NO_TRIALS, name, cosName, onOpen, onOpenTrial, fallbackFocus }: { dispatches: Dispatch[]; trials?: ScheduledTrialRun[]; name: string; cosName: string; onOpen?(d: Dispatch): void; onOpenTrial?(x: ScheduledTrialRun): void; fallbackFocus?: RefObject<HTMLElement | null> }) {
  const now = useNow(dispatches.some(isLive) || trials.some(isTrialRunning));
  if (dispatches.length === 0 && trials.length === 0) return null;
  const sorted = [...dispatches].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  return (
    <DispatchList
      label={t('dispatch.list.label', { name })}
      items={[...sorted.map((d) => dispatchItemOf(d, now, cosName)), ...trials.map((x) => trialItem(x, now))]}
      onOpen={(item) => {
        const trial = trials.find((x) => x.id === item.id);
        if (trial) onOpenTrial?.(trial);
        else onOpen?.(sorted.find((d) => d.id === item.id) as Dispatch);
      }}
      fallbackFocus={fallbackFocus}
    />
  );
}

/**
 * The block at the top of the side panel, outside any collapsible section so a busy chief of staff is visible without a
 * click: "Ada: 2 at work", one line per helper (workers, readers), then the chief of staff's trials and, last, those of
 * someone the org does not have. A finished or failed helper stays a few seconds, then goes. Nothing when there is none: the
 * block then closes its space.
 */
export function HelpersBlock({ dispatches, trials = NO_TRIALS, unknownTrials = NO_TRIALS, cosName, onOpen, onOpenTrial, fallbackFocus }: { dispatches: Dispatch[]; trials?: ScheduledTrialRun[]; unknownTrials?: ScheduledTrialRun[]; cosName: string; onOpen?(d: Dispatch): void; onOpenTrial?(x: ScheduledTrialRun): void; fallbackFocus?: RefObject<HTMLElement | null> }) {
  const [expired, bump] = useState(0);
  // A helper that ended with its own helpers still at work keeps their times running.
  const running = runningHelpers(dispatches).length > 0 || dispatches.some((d) => d.departmentId === null && !d.by && isLive(d)) || [...trials, ...unknownTrials].some(isTrialRunning);
  const now = useNow(running);
  // Ended helpers wait while the pointer or the focus is on the block, and go in groups. A trial's line goes when App says.
  const { items: shown, ref } = useCalmRemoval(shownHelpers(dispatches, now), keyOfDispatch);
  // A timer for the moment the next ended helper goes (no tick runs once all are ended), set again after each one.
  useEffect(() => scheduleHide(dispatches, Date.now(), () => bump((n) => n + 1)), [dispatches, expired]);
  const header = helpersPanelHeader(shown, cosName, trials, unknownTrials);
  // With nothing but a stranger's trial the block is nobody's.
  const nobody = shown.length + trials.length === 0 && unknownTrials.length > 0;
  // Always rendered: `open` closes and opens the space, and the package keeps what it showed last while it closes.
  return (
    <DsHelpersBlock
      ref={ref}
      open={header !== null}
      label={nobody ? (header ?? '') : t('dispatch.helpersList.label', { cosName })}
      head={header ?? ''}
      listLabel={t('dispatch.helpers.listLabel')}
      items={[...shown.map((d) => dispatchItemOf(d, now, cosName)), ...trials.map((x) => trialItem(x, now)), ...unknownTrials.map((x) => trialItem(x, now, true))]}
      onOpen={(item) => {
        const trial = [...trials, ...unknownTrials].find((x) => x.id === item.id);
        if (trial) onOpenTrial?.(trial);
        else onOpen?.(shown.find((d) => d.id === item.id) as Dispatch);
      }}
      fallbackFocus={fallbackFocus}
    />
  );
}
