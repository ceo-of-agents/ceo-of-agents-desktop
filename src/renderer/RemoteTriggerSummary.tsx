// What the permission card says for a `RemoteTrigger` request (the user's cloud scheduled tasks). The card puts its summary in a
// paragraph, so everything here is phrasing content: spans laid out as blocks, and buttons that open the long texts.
import { useId, useState, type ReactNode } from 'react';
import { LinkButton } from '@ceo-of-agents/design-system';
import { actionSentence, onceText, parseRemoteTrigger, plainSchedule, withCut, type Connectors, type Shown, type ShownList } from '../shared/remote-trigger';
import { t } from '../shared/strings';

function items(l: ShownList): string {
  const all = l.items.map(withCut);
  if (l.more > 0) all.push(t('task.more', { count: l.more }));
  return all.length > 0 ? all.join(', ') : t('task.none');
}

function connectorsValue(c: Connectors): ReactNode {
  switch (c.kind) {
    case 'names':
      return items(c.names);
    case 'none':
      return t('task.none');
    case 'all':
      return <span className="task-warning">{t('task.connectors.all')}</span>;
    case 'unchanged':
      return t('task.unchanged');
    case 'unclear':
      return <span className="task-warning">{c.names ? t('task.connectors.unclearNames', { names: items(c.names) }) : t('task.unclear')}</span>;
  }
}

/** A long text, closed at first; shown in full as plain text. */
function Fold({ show, hide, text }: { show: string; hide: string; text: Shown }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="task-fold">
      <LinkButton aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {open ? hide : show}
      </LinkButton>
      <span id={id} hidden={!open} className="task-text">
        {open ? text.text : null}
      </span>
      {open && text.cut ? <span className="task-warning">{t('task.textCut')}</span> : null}
    </span>
  );
}

export function RemoteTriggerSummary({ input }: { input: unknown }) {
  const f = parseRemoteTrigger(input);
  const writes = f.action === 'create' || f.action === 'update';
  const rows: Array<[string, ReactNode]> = [];
  const add = (label: string, value: ReactNode) => rows.push([label, value]);
  if (f.taskId) add(t('task.row.id'), withCut(f.taskId));
  if (f.name) add(t('task.row.name'), f.name.text ? withCut(f.name) : t('task.empty'));
  if (f.once) add(t('task.row.when'), onceText(f.once));
  if (f.repeat) {
    const plain = plainSchedule(f.repeat.text);
    add(
      t('task.row.when'),
      <>
        {plain ? <span className="task-line">{plain}</span> : null}
        <span className="task-line">
          {t('task.when.written')} <span className="task-code">{withCut(f.repeat)}</span>
        </span>
        <span className="task-line task-note">{t('task.when.zone')}</span>
      </>,
    );
  }
  if (f.enabled !== undefined) add(t('task.row.state'), t(f.enabled ? 'task.state.on' : 'task.state.off'));
  if (f.connectors) add(t('task.row.connectors'), connectorsValue(f.connectors));
  if (f.repositories) add(t('task.row.repositories'), items(f.repositories));
  if (f.allowedTools) add(t('task.row.allowedTools'), items(f.allowedTools));
  if (f.blockedTools) add(t('task.row.blockedTools'), items(f.blockedTools));
  if (f.model) add(t('task.row.model'), withCut(f.model));
  if (f.environment) add(t('task.row.environment'), withCut(f.environment));
  return (
    <span className="task-request">
      <span className="task-action">{actionSentence(f.action)}</span>
      {rows.length > 0 ? (
        <span className="task-rows">
          {rows.map(([label, value], i) => (
            <span key={i} className="task-row">
              <span className="task-label">{label}</span>
              <span className="task-value">{value}</span>
            </span>
          ))}
        </span>
      ) : null}
      {f.unread.length > 0 ? <span className="task-warning">{t('task.unread', { fields: f.unread.join(', ') })}</span> : null}
      {f.instructions ? <Fold show={t('task.instructions.show')} hide={t('task.instructions.hide')} text={f.instructions} /> : null}
      {writes || f.unread.length > 0 ? <Fold show={t('task.request.show')} hide={t('task.request.hide')} text={f.raw} /> : null}
    </span>
  );
}
