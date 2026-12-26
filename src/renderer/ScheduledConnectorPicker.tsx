// The connectors a new scheduled task may use, for the form of the task. Controlled: nothing is ticked by itself. The
// choices are of one owner: on another one the form of a new task passes a new `value` (empty), so nothing stays ticked
// unseen; the form of a change keeps the ticks, and each says whether that owner has it.
import { Checkbox, FormField } from '@ceo-of-agents/design-system';
import { pickable, type ScheduledConnectorChoice } from '../shared/scheduled-plan';
import { t } from '../shared/strings';
import { connectorStateText } from './scheduled-create-logic';

interface Props {
  choices: readonly ScheduledConnectorChoice[];
  /** The account's list of tasks was read whole; without it nothing more can be ticked. */
  complete: boolean;
  ownerName: string;
  /** The ids ticked. */
  value: readonly string[];
  onChange(ids: string[]): void;
  error?: string;
  /** Some are ticked already, as in a change: the help that says none is would be untrue. */
  ticked?: boolean;
}

export function ScheduledConnectorPicker({ choices, complete, ownerName, value, onChange, error, ticked: already }: Props) {
  const warn = choices.some((c) => c.state === 'unknown' && value.includes(c.id));
  // In the order shown; an id that is no choice any more goes.
  const set = (id: string, on: boolean) => onChange(choices.filter((c) => (c.id === id ? on : value.includes(c.id))).map((c) => c.id));
  return (
    <FormField group label={t('scheduled.plan.uses')} hint={already ? undefined : t('scheduled.form.connectorsHelp')} error={error}>
      {(control) => (
        <div role="group" className="scheduled-connectors" aria-labelledby={control['aria-labelledby']} aria-describedby={control['aria-describedby']}>
          {choices.map((c) => {
            const ticked = value.includes(c.id);
            return <Checkbox key={c.id} label={c.name} hint={connectorStateText(c.state, ownerName)} checked={ticked} disabled={!ticked && (!complete || !pickable(c.state))} onChange={(e) => set(c.id, e.target.checked)} />;
          })}
          {complete && choices.length === 0 && <p className="scheduled-line">{t('scheduled.form.noConnectors', { owner: ownerName })}</p>}
          {!complete && <p className="scheduled-line">{t('scheduled.connector.listUnread')}</p>}
          {warn && <p className="scheduled-line">{t('scheduled.connector.unknownWarn')}</p>}
        </div>
      )}
    </FormField>
  );
}
