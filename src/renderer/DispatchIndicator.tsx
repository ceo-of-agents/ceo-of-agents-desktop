// Department liveness: what the chief of staff has dispatched, shown on the org chart node, under the department's row in
// the side panel, and (helpers) in a block of their own. It opens no transcript and no chat. A side panel line wraps to two
// lines, shows its full text on hover and focus, and a click or Enter opens it in a full view (`DispatchFocus`).
import { useEffect, useState } from 'react';
import type { Dispatch } from '../shared/types';
import { t } from '../shared/strings';
import { Check } from './icons';
import {
  departmentNodeDispatch, dispatchPanelText, dispatchPanelWords, dispatchTip, dispatchTipLines, helpersNodeDispatch, helpersPanelHeader, isRunning,
  runningHelpers, scheduleHide, shownHelpers, type LineParts, type NodeDispatch,
} from './dispatch-logic';
import { useNow } from './useDispatchAck';
import { Tooltip } from './ui/Tooltip';

type Shown = Dispatch['state'];

/** The mark of a state: a pulsing dot while running, a static mark once ended (never colour alone: the text says it too). */
function Mark({ state }: { state: Shown }) {
  return (
    <span className="dp-mark" data-state={state} aria-hidden="true">
      {state === 'running' ? <span className="tab-dot dp-pulse" /> : state === 'done' ? <Check size={12} /> : state === 'failed' ? '!' : state === 'unknown' ? '?' : <span className="dp-square" />}
    </span>
  );
}

/** The text of a line: the description is the part that is cut with an ellipsis, the state and the time stay whole. */
function LineText({ parts }: { parts: LineParts }) {
  return (
    <span className="dp-text">
      <span className="dp-before">{parts.before}</span>
      {parts.description && <span className="dp-desc">{parts.description}</span>}
      {parts.after && <span className="dp-after">{parts.after}</span>}
    </span>
  );
}

/** One dispatch under a department row (or in the helpers block) of the side panel: its summary wraps to two lines; hover or focus shows it whole, a click or Enter opens it in a full view (`DispatchFocus`). */
function Row({ dispatch, now, cosName, onOpen }: { dispatch: Dispatch; now: number; cosName: string; onOpen?(d: Dispatch): void }) {
  const tip = dispatchTip(dispatch, now, cosName);
  const label = [dispatchPanelWords(dispatch), tip].filter(Boolean).join('\n');
  return (
    <li className="dp-row" data-state={dispatch.state}>
      <Mark state={dispatch.state} />
      <Tooltip label={label} placement="top">
        <button type="button" className="dp-line" aria-label={dispatchPanelWords(dispatch)} onClick={() => onOpen?.(dispatch)}>
          {dispatchPanelText(dispatch, now)}
        </button>
      </Tooltip>
    </li>
  );
}

/** The dispatches of one department in the side panel (nothing when there are none). Ticks once per second while one runs. */
export function DepartmentDispatches({ dispatches, name, cosName, onOpen }: { dispatches: Dispatch[]; name: string; cosName: string; onOpen?(d: Dispatch): void }) {
  const now = useNow(dispatches.some(isRunning));
  if (dispatches.length === 0) return null;
  return (
    <ul className="dp-list" aria-label={t('dispatch.list.label', { name })}>
      {[...dispatches].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)).map((d) => (
        <Row key={d.id} dispatch={d} now={now} cosName={cosName} onOpen={onOpen} />
      ))}
    </ul>
  );
}

/** The one status line of an org chart node (same box as the node's other statuses: one line, fixed 200 px node). */
function NodeLine({ view }: { view: NodeDispatch }) {
  return (
    <div className="oc-status dp-status" data-state={view.state}>
      <span className="oc-mark">
        <Mark state={view.state} />
      </span>
      <LineText parts={view.parts} />
    </div>
  );
}

/** The status line of a department node: its dispatch (one), "n tasks working" (several running), or the newest ended one. */
export function DepartmentDispatchLine({ dispatches }: { dispatches: Dispatch[] }) {
  const now = useNow(dispatches.some(isRunning));
  const view = departmentNodeDispatch(dispatches, now);
  return view ? <NodeLine view={view} /> : null;
}

/** The status line of the chief of staff node for helpers (`reader`, `worker`): "2 helpers working · 20 s". */
export function HelpersDispatchLine({ dispatches }: { dispatches: Dispatch[] }) {
  const now = useNow(runningHelpers(dispatches).length > 0);
  const view = helpersNodeDispatch(dispatches, now);
  return view ? <NodeLine view={view} /> : null;
}

/** Every dispatch of a node as a line of its tooltip (the node's one status line may summarise them). */
export function DispatchTip({ dispatches, named }: { dispatches: Dispatch[]; named: boolean }) {
  const now = useNow(dispatches.some(isRunning));
  return (
    <>
      {dispatchTipLines(dispatches, now, named).map((line, i) => (
        <div key={i}>{line}</div>
      ))}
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
    <section className="panel-section dp-helpers" aria-label={t('dispatch.helpersList.label', { cosName })}>
      <div className="dp-helpers-head" role="status">
        <Mark state={running ? 'running' : 'done'} />
        <span className="dp-helpers-title">{header}</span>
      </div>
      <ul className="dp-list dp-helpers-list">
        {shown.map((d) => (
          <Row key={d.id} dispatch={d} now={now} cosName={cosName} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}
