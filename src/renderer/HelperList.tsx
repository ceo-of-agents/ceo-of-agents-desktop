// The active helpers of a dispatched agent (one level down), the one list of the side panel, the running work sheet and the
// org chart tooltip. Not interactive: it also sits in a tooltip. Where it is drawn gives its indent (styles/helpers.css).
import { Chip, StatusMark, useListMotion } from '@ceo-of-agents/design-system';
import type { Dispatch } from '../shared/types';
import { t } from '../shared/strings';
import { helperLine } from './dispatch-logic';

/** The possibly-stuck hint (nothing while `text` is null). */
export function QuietNote({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <div className="quiet-note">
      <Chip tone="warning" icon="alert">{text}</Chip>
    </div>
  );
}

/** `moving`: lines that come and go move (the side panel); the sheet and the tooltip just show the current ones. */
export function HelperList({ dispatch, now, moving }: { dispatch: Dispatch; now: number; moving?: boolean }) {
  const rows = (dispatch.helpers ?? []).map((h) => {
    const line = helperLine(h, dispatch.agent, now);
    return (
      <li className="helper-list__item" key={h.id}>
        <StatusMark tone={line.quiet === null ? 'working' : 'waiting'} />
        <span className="helper-list__who">
          <span className="helper-list__type">{line.type}</span>{' '}
          {line.model && <span className="helper-list__model">{line.model}</span>}
        </span>{' '}
        <span className="helper-list__time">{line.time}</span>
        {line.step && <span className="helper-list__step">{line.step}</span>}
        <QuietNote text={line.quiet} />
      </li>
    );
  });
  const motion = useListMotion<HTMLUListElement>(rows, { filtered: !moving });
  if (rows.length === 0) return null;
  return (
    <ul ref={motion.ref} className="helper-list" aria-label={t('dispatch.helper.listLabel', { name: dispatch.name })}>
      {motion.children}
    </ul>
  );
}
