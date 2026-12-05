import { useRef } from 'react';
import type { Dispatch } from '../shared/types';
import { t } from '../shared/strings';
import { formatDuration } from '../shared/duration';
import { dispatchElapsedMs, isRunning } from './dispatch-logic';
import { BackButton } from './ui/BackButton';
import { useDismiss, useFocusTrap } from './ui/hooks';
import { Presence } from './ui/Presence';
import { useNow } from './useDispatchAck';

interface Props {
  open: boolean;
  /** The item to show (the last one seen when it has left the list): a snapshot is fine, the view shows the state it was given. */
  dispatch: Dispatch | null;
  onClose(): void;
}

/** Who runs the task: a department's persona, a helper's agent name; a sub-agent of a department chat says whose it is. */
export const dispatchWho = (d: Dispatch): string => (d.by ? `${d.by.name} ${t('dispatch.subAgent', { agent: d.agent })}` : d.name);

/** The full view of one running-work line (a helper or a department task), over the whole window. Only data the app has. */
export function DispatchFocus({ open, dispatch, onClose }: Props) {
  return (
    <Presence present={open && dispatch !== null} exitMs={120}>
      {(state) => (dispatch ? <Body dispatch={dispatch} state={state} onClose={onClose} /> : null)}
    </Presence>
  );
}

function Body({ dispatch: d, state, onClose }: { dispatch: Dispatch; state: 'open' | 'closed'; onClose(): void }) {
  const open = state === 'open';
  const sheet = useRef<HTMLDivElement>(null);
  const now = useNow(isRunning(d));
  useFocusTrap(sheet, open);
  useDismiss(open, onClose);
  const task = d.description.trim();
  const latest = d.state === 'running' ? (d.latest ?? '').replace(/\s+/g, ' ').trim() : '';
  const elapsed = dispatchElapsedMs(d, now);
  return (
    <div className="modal-backdrop fv-backdrop" data-state={state} onClick={onClose}>
      <div ref={sheet} className="fv-sheet dpf-sheet" role="dialog" aria-modal="true" aria-label={t('dispatch.focus.label')} onClick={(e) => e.stopPropagation()}>
        <header className="fv-head dpf-head">
          <BackButton onClick={onClose} />
          <span className="fv-title">{t('dispatch.focus.title')}</span>
        </header>
        <div className="fv-body">
          <section className="fv-section">
            <h3 className="fv-label">{t('dispatch.focus.task')}</h3>
            <p className="dpf-task" data-testid="dpf-task">{task || t('dispatch.focus.noTask')}</p>
          </section>
          {latest && (
            <section className="fv-section">
              <h3 className="fv-label">{t('dispatch.focus.now')}</h3>
              <p className="dpf-now" data-testid="dpf-now">{latest}</p>
            </section>
          )}
          <dl className="dpf-facts">
            <div>
              <dt>{t('dispatch.focus.who')}</dt>
              <dd data-testid="dpf-who">{dispatchWho(d)}</dd>
            </div>
            <div>
              <dt>{t('dispatch.focus.state')}</dt>
              <dd data-testid="dpf-state">{t(`dispatch.state.${d.state}`)}</dd>
            </div>
            {elapsed !== null && (
              <div>
                <dt>{t('dispatch.focus.elapsed')}</dt>
                <dd className="tnum" data-testid="dpf-elapsed">{formatDuration(elapsed)}</dd>
              </div>
            )}
          </dl>
        </div>
      </div>
    </div>
  );
}
