// The time of one task, changed in the app where nothing else of it can be, which it says. The kind (repeating or once) never changes. When the
// time is not one of the form's shapes, the fields start empty and what is written on Claude is shown.
import { useId, useRef, useState } from 'react';
import { Button, Dialog, LinkButton } from '@ceo-of-agents/design-system';
import type { ScheduledActionResult } from '../shared/scheduled';
import type { ScheduleForm } from '../shared/scheduled-form';
import { t } from '../shared/strings';
import { actionErrorText, checksOnClaude, alarmOf } from './scheduled-actions';
import { checkValues, plainValues, REPEATING, ScheduleFields, useScheduleFields, valuesOf, type TimeValues } from './ScheduleFields';

/** The task as it was when the dialog opened: what is sent as seen. */
export interface TimeTarget {
  id: string;
  name: string;
  cron?: string;
  once?: string;
  form: ScheduleForm | null;
  /** Why nothing else of the task can be changed here. */
  why: 'changed' | 'notComparable' | 'text';
}

/** A time that is not one of the form's shapes starts the fields empty. */
function initial(target: TimeTarget): TimeValues {
  if (target.form) return valuesOf(target.form);
  const empty = Object.fromEntries(Object.keys(plainValues('')).map((f) => [f, ''])) as TimeValues;
  return { ...empty, kind: target.cron === undefined ? 'once' : '' };
}

interface Props {
  target: TimeTarget;
  /** Null: nobody is left to tell. */
  onSave(schedule: ScheduleForm): Promise<ScheduledActionResult | null>;
  onClose(): void;
  onOpenClaude(): void;
}

export function ScheduledTimeDialog({ target, onSave, onClose, onOpenClaude }: Props) {
  /** `claude`: the label of the button that opens Claude, when the message has one. */
  const [failure, setFailure] = useState<{ text: string; claude?: string } | null>(null);
  const { values, errors, set, setErrors } = useScheduleFields(() => initial(target), () => setFailure(null));
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const id = useId();

  const save = async () => {
    if (sending.current) return;
    setFailure(null);
    const checked = checkValues(values);
    if ('errors' in checked) return setErrors(checked.errors);
    if ('bad' in checked) return setFailure({ text: actionErrorText('badTime') });
    const { form } = checked;
    sending.current = true;
    setBusy(true);
    const result = await onSave(form);
    sending.current = false;
    if (!result) return;
    setBusy(false);
    if (result.ok || result.reason === 'unconfirmed' || alarmOf(result)) onClose();
    else if (result.reason === 'past' && form.kind === 'once') setErrors({ at: t('scheduled.form.past') });
    else {
      const text = result.reason === 'changed' ? t('scheduled.action.error.timeChanged') : actionErrorText(result.reason);
      const claude = result.reason === 'moreRuns' ? 'scheduled.openOnClaude' : checksOnClaude(text) ? 'scheduled.checkOnClaude' : null;
      setFailure({ text, ...(claude ? { claude: t(claude) } : {}) });
    }
  };

  const written = target.cron ?? target.once;

  return (
    <Dialog
      open
      onClose={() => {
        // What was sent cannot be taken back.
        if (!busy) onClose();
      }}
      title={t('scheduled.form.editTitle', { name: target.name })}
      error={failure?.text}
      errorActionLabel={failure?.claude}
      onErrorAction={onOpenClaude}
      actions={
        <>
          <Button variant="quiet" disabled={busy} onClick={onClose}>
            {t('tab.closeDialog.cancel')}
          </Button>
          <Button type="submit" form={id} variant="primary" loading={busy}>
            {t('scheduled.form.save')}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="scheduled-time"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {!target.form && written !== undefined && <p className="scheduled-line scheduled-text">{t('scheduled.diff.expression', { expression: written })}</p>}
        <ScheduleFields values={values} errors={errors} onChange={set} kinds={target.cron === undefined ? undefined : REPEATING} own={target.form} />
        <p className="scheduled-line">
          {t(`scheduled.edit.onlyTime.${target.why}`)}{' '}
          <LinkButton aria-label={`${t('scheduled.openOnClaude')}, ${t('scheduled.opensBrowser')}`} onClick={onOpenClaude}>
            {t('scheduled.openOnClaude')}
          </LinkButton>
        </p>
      </form>
    </Dialog>
  );
}
