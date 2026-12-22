// Department liveness in the side panel: what the chief of staff has dispatched, under the department's row and (helpers) in a
// block of its own, drawn by the design system's `DispatchList` and `HelpersBlock`. A line opens the running work sheet
// (`DispatchFocus`). The org chart node shows the same state in its status line (`OrgChart.tsx`).
import { useEffect, useState } from 'react';
import { DispatchList, HelpersBlock as DsHelpersBlock, useCalmRemoval, useListMotion, type DispatchItem, type DispatchState } from '@ceo-of-agents/design-system';
import type { Dispatch } from '../shared/types';
import { formatDuration } from '../shared/duration';
import { t } from '../shared/strings';
import { dispatchElapsedMs, dispatchQuietText, dispatchSummary, dispatchTip, helpersPanelHeader, isLive, runningHelpers, scheduleHide, shownHelpers } from './dispatch-logic';
import { HelperList, QuietNote } from './HelperList';
import { useNow } from './useDispatchAck';

const STATE: Record<Dispatch['state'], DispatchState> = { running: 'working', done: 'done', failed: 'failed', stopped: 'stopped', unknown: 'unknown' };

/** A dispatch as a row of the design system: the state word, the task (with what it does now while it runs) and the time. */
export function dispatchItemOf(d: Dispatch, now: number, cosName: string): DispatchItem {
  const elapsed = dispatchElapsedMs(d, now);
  const tip = dispatchTip(d, now, cosName);
  return {
    id: d.id,
    state: STATE[d.state],
    stateLabel: t(`dispatch.state.${d.state}`),
    description: dispatchSummary(d),
    time: elapsed === null ? undefined : formatDuration(elapsed),
    tooltip: tip || undefined,
  };
}

/** The key of a dispatch in the lists that hold ended lines back (`useCalmRemoval`). */
export const keyOfDispatch = (d: Dispatch): string => d.id;

/**
 * What a dispatch has under its line: the possibly-stuck hint of a department chat's own sub-agent, and its helpers. A list of
 * its own that is always there, so each part comes and goes with the line motion and the dispatch keeps its place.
 */
function DispatchDetail({ dispatch, now }: { dispatch: Dispatch; now: number }) {
  const quiet = dispatchQuietText(dispatch, now);
  const motion = useListMotion<HTMLDivElement>([
    quiet === null ? null : <QuietNote key="quiet" text={quiet} />,
    dispatch.helpers?.length ? <HelperList key="helpers" dispatch={dispatch} now={now} moving /> : null,
  ]);
  return <div className="dispatch-detail" ref={motion.ref}>{motion.children}</div>;
}

/**
 * The dispatches of one department in the side panel (nothing when there are none). Ticks once per second while one is live.
 * One list, whatever its lines have under them: a line that moved to another list would be mounted again, and the lines below
 * would jump instead of following.
 */
export function DepartmentDispatches({ dispatches, name, cosName, onOpen }: { dispatches: Dispatch[]; name: string; cosName: string; onOpen?(d: Dispatch): void }) {
  const now = useNow(dispatches.some(isLive));
  if (dispatches.length === 0) return null;
  const sorted = [...dispatches].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  return (
    <DispatchList
      label={t('dispatch.list.label', { name })}
      items={sorted.map((d) => ({ ...dispatchItemOf(d, now, cosName), detail: <DispatchDetail dispatch={d} now={now} /> }))}
      onOpen={(item) => onOpen?.(sorted.find((d) => d.id === item.id) as Dispatch)}
    />
  );
}

/**
 * The chief of staff's helpers (workers, readers) in the side panel, outside any collapsible section so a busy chief of
 * staff is visible without a click: "Ada: 2 helpers working" and one summary per helper. A finished or failed helper
 * stays a few seconds, then goes. Nothing when none is running or just ended: the block then closes its space.
 */
export function HelpersBlock({ dispatches, cosName, onOpen }: { dispatches: Dispatch[]; cosName: string; onOpen?(d: Dispatch): void }) {
  const [expired, bump] = useState(0);
  const running = runningHelpers(dispatches).length > 0;
  const now = useNow(running);
  // Ended helpers wait while the pointer or the focus is on the block, and go in groups.
  const { items: shown, ref } = useCalmRemoval(shownHelpers(dispatches, now), keyOfDispatch);
  // A timer for the moment the next ended helper goes (no tick runs once all are ended), set again after each one.
  useEffect(() => scheduleHide(dispatches, Date.now(), () => bump((n) => n + 1)), [dispatches, expired]);
  const header = helpersPanelHeader(shown, cosName);
  // Always rendered: `open` closes and opens the space, and the package keeps what it showed last while it closes.
  return (
    <DsHelpersBlock
      ref={ref}
      open={header !== null}
      label={t('dispatch.helpersList.label', { cosName })}
      head={header ?? ''}
      working={running}
      listLabel={t('dispatch.helpers.listLabel')}
      items={shown.map((d) => dispatchItemOf(d, now, cosName))}
      onOpen={(item) => onOpen?.(shown.find((d) => d.id === item.id) as Dispatch)}
    />
  );
}
