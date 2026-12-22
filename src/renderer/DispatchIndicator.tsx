// Department liveness in the side panel: what the chief of staff has dispatched, under the department's row and (helpers) in a
// block of its own, drawn by the design system's `DispatchList` and `HelpersBlock`. A line opens the running work sheet
// (`DispatchFocus`). The org chart node shows the same state in its status line (`OrgChart.tsx`).
import { Fragment, useEffect, useState } from 'react';
import { DispatchList, HelpersBlock as DsHelpersBlock, type DispatchItem, type DispatchState } from '@ceo-of-agents/design-system';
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

/**
 * The dispatches of one department in the side panel (nothing when there are none). Ticks once per second while one is live.
 * The package's list has no nesting slot, so it is cut after a dispatch that has something under it (its helpers, or the
 * possibly-stuck hint of a department chat's own sub-agent).
 */
export function DepartmentDispatches({ dispatches, name, cosName, onOpen }: { dispatches: Dispatch[]; name: string; cosName: string; onOpen?(d: Dispatch): void }) {
  const now = useNow(dispatches.some(isLive));
  if (dispatches.length === 0) return null;
  const sorted = [...dispatches].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const chunks: Dispatch[][] = [];
  let cut = true;
  for (const d of sorted) {
    if (cut) chunks.push([d]);
    else chunks[chunks.length - 1].push(d);
    cut = !!d.helpers?.length || dispatchQuietText(d, now) !== null;
  }
  return (
    <>
      {chunks.map((chunk) => {
        const last = chunk[chunk.length - 1];
        return (
          <Fragment key={chunk[0].id}>
            <DispatchList label={t('dispatch.list.label', { name })} items={chunk.map((d) => dispatchItemOf(d, now, cosName))} onOpen={(item) => onOpen?.(sorted.find((d) => d.id === item.id) as Dispatch)} />
            <QuietNote text={dispatchQuietText(last, now)} />
            <HelperList dispatch={last} now={now} />
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * The chief of staff's helpers (workers, readers) in the side panel, outside any collapsible section so a busy chief of
 * staff is visible without a click: "Ada: 2 helpers working" and one summary per helper. A finished or failed helper
 * stays a few seconds, then goes. Nothing when none is running or just ended.
 */
export function HelpersBlock({ dispatches, cosName, onOpen }: { dispatches: Dispatch[]; cosName: string; onOpen?(d: Dispatch): void }) {
  const [, bump] = useState(0);
  const running = runningHelpers(dispatches).length > 0;
  const now = useNow(running);
  const shown = shownHelpers(dispatches, now);
  // A timer for the moment the next ended helper goes (no tick runs once all are ended).
  useEffect(() => scheduleHide(dispatches, Date.now(), () => bump((n) => n + 1)), [dispatches]);
  const header = helpersPanelHeader(shown, cosName);
  if (header === null) return null;
  return (
    <DsHelpersBlock
      label={t('dispatch.helpersList.label', { cosName })}
      head={header}
      working={running}
      listLabel={t('dispatch.helpers.listLabel')}
      items={shown.map((d) => dispatchItemOf(d, now, cosName))}
      onOpen={(item) => onOpen?.(shown.find((d) => d.id === item.id) as Dispatch)}
    />
  );
}
