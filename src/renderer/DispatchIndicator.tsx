// Department liveness in the side panel: what the chief of staff has dispatched, under the department's row and (helpers) in a
// block of its own, drawn by the design system's `DispatchList` and `HelpersBlock`. A line opens the running work sheet
// (`DispatchFocus`). The org chart node shows the same state in its status line (`OrgChart.tsx`).
import { useEffect, useState, type RefObject } from 'react';
import { DispatchList, HelpersBlock as DsHelpersBlock, useCalmRemoval } from '@ceo-of-agents/design-system';
import type { Dispatch } from '../shared/types';
import { t } from '../shared/strings';
import { helpersPanelHeader, isLive, runningHelpers, scheduleHide, shownHelpers } from './dispatch-logic';
import { dispatchItemOf } from './process-lines';
import { useNow } from './useDispatchAck';

/** The key of a dispatch in the lists that hold ended lines back (`useCalmRemoval`). */
export const keyOfDispatch = (d: Dispatch): string => d.id;

/**
 * The dispatches of one department in the side panel (nothing when there are none). Ticks once per second while one is live.
 * One list, whatever its lines have under them: a line that moved to another list would be mounted again, and the lines below
 * would jump instead of following. `fallbackFocus` takes the focus when the line that had it goes and no other is left.
 */
export function DepartmentDispatches({ dispatches, name, cosName, onOpen, fallbackFocus }: { dispatches: Dispatch[]; name: string; cosName: string; onOpen?(d: Dispatch): void; fallbackFocus?: RefObject<HTMLElement | null> }) {
  const now = useNow(dispatches.some(isLive));
  if (dispatches.length === 0) return null;
  const sorted = [...dispatches].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  return (
    <DispatchList
      label={t('dispatch.list.label', { name })}
      items={sorted.map((d) => dispatchItemOf(d, now, cosName))}
      onOpen={(item) => onOpen?.(sorted.find((d) => d.id === item.id) as Dispatch)}
      fallbackFocus={fallbackFocus}
    />
  );
}

/**
 * The chief of staff's helpers (workers, readers) in the side panel, outside any collapsible section so a busy chief of
 * staff is visible without a click: "Ada: 2 at work" and one line per helper. A finished or failed helper stays a few
 * seconds, then goes. Nothing when none is running or just ended: the block then closes its space.
 */
export function HelpersBlock({ dispatches, cosName, onOpen, fallbackFocus }: { dispatches: Dispatch[]; cosName: string; onOpen?(d: Dispatch): void; fallbackFocus?: RefObject<HTMLElement | null> }) {
  const [expired, bump] = useState(0);
  // A helper that ended with its own helpers still at work keeps their times running.
  const running = runningHelpers(dispatches).length > 0 || dispatches.some((d) => d.departmentId === null && !d.by && isLive(d));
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
      listLabel={t('dispatch.helpers.listLabel')}
      items={shown.map((d) => dispatchItemOf(d, now, cosName))}
      onOpen={(item) => onOpen?.(shown.find((d) => d.id === item.id) as Dispatch)}
      fallbackFocus={fallbackFocus}
    />
  );
}
