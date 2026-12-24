// The form of a new task: it only asks main for a summary; nothing is created here. What was typed is handed to the caller at
// each change. A summary that arrives after the dialog is gone is discarded.
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Dialog, FormField, Select, Textarea, TextInput } from '@ceo-of-agents/design-system';
import type { ScheduledPlanCard, ScheduledPlanError, ScheduledPlanInput } from '../shared/scheduled-plan';
import { localDay } from '../shared/scheduled-when';
import { COS_ROLE } from '../shared/skills';
import { t } from '../shared/strings';
import type { OrgChart, OrgId } from '../shared/types';
import { api } from './api';
import { checkValues, formFrom, REPEATING, ScheduleFields, plainValues, tomorrow, useScheduleFields, type Field, type TimeValues } from './ScheduleFields';
import { planErrorText } from './scheduled-create-logic';

export interface FormValues {
  name: string;
  what: string;
  owner: string;
  time: TimeValues;
}

export const blankForm = (): FormValues => ({ name: '', what: '', owner: COS_ROLE, time: plainValues('weekdays') });

const KINDS = [...REPEATING, 'once'] as const;

interface Props {
  orgId: OrgId;
  cosName: string;
  chart: OrgChart | null;
  start: FormValues;
  onChange(values: FormValues): void;
  onPlanned(card: ScheduledPlanCard): void;
  onClose(): void;
}

type Errors = Partial<Record<'name' | 'what' | 'owner', string>>;

export function ScheduledForm({ orgId, cosName, chart, start, onChange, onPlanned, onClose }: Props) {
  const [name, setName] = useState(start.name);
  const [what, setWhat] = useState(start.what);
  const [owner, setOwner] = useState(start.owner);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const time = useScheduleFields(
    // A single day that is not said yet, or has passed since, is tomorrow.
    () => ({ ...start.time, date: start.time.date >= localDay(new Date()) ? start.time.date : tomorrow() }),
    () => setFailure(''),
  );
  const sending = useRef(false);
  const alive = useRef(true);
  const id = useId();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const owners = [COS_ROLE, ...(chart?.departments.map((d) => d.id) ?? [])];
  const inCharge = owners.includes(owner) ? owner : COS_ROLE;
  const ownerName = (role: string) => chart?.departments.find((d) => d.id === role)?.displayName ?? cosName;
  const kept = useRef(onChange);
  kept.current = onChange;
  useEffect(() => kept.current({ name, what, owner, time: time.values }), [name, what, owner, time.values]);

  const edit = (field: keyof Errors, set: (v: string) => void) => (value: string) => {
    set(value);
    setErrors(({ [field]: _old, ...rest }) => rest);
    setFailure('');
  };

  const refused = (error: ScheduledPlanError | undefined, field?: keyof ScheduledPlanInput) => {
    const text = planErrorText(error, field);
    if (field === 'name' || field === 'what' || field === 'owner') setErrors({ [field]: text });
    else if (field === 'schedule') {
      const at: Field = time.values.kind === 'hours' ? 'to' : 'at';
      time.setErrors({ [at]: text });
    } else setFailure(text);
  };

  const submit = async () => {
    if (sending.current) return;
    setFailure('');
    setErrors({});
    const checked = checkValues(time.values);
    if ('errors' in checked) return time.setErrors(checked.errors);
    const schedule = 'bad' in checked ? formFrom(time.values) : checked.form;
    if (!schedule) return refused('badTime', 'schedule');
    sending.current = true;
    setBusy(true);
    const result = await api()
      .planScheduledTask(orgId, { name, what, schedule, owner: inCharge })
      .catch(() => null);
    sending.current = false;
    if (!alive.current) {
      if (result?.ok) void api().discardScheduledPlan(orgId, result.card.planId);
      return;
    }
    setBusy(false);
    if (result?.ok) onPlanned(result.card);
    else refused(result?.error, result?.field);
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      // A click beside it is not a decision to leave the form.
      dismissOnScrim={false}
      title={t('scheduled.form.newTitle')}
      error={failure || undefined}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('tab.closeDialog.cancel')}
          </Button>
          <Button type="submit" form={id} variant="primary" loading={busy}>
            {t('scheduled.form.submit')}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="scheduled-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div role="group" aria-labelledby={`${id}-what`} className="scheduled-form__group">
          <h3 id={`${id}-what`}>{t('scheduled.form.groupWhat')}</h3>
          <FormField label={t('scheduled.form.name')} error={errors.name}>
            {(control) => <TextInput {...control} data-autofocus="" value={name} onChange={(e) => edit('name', setName)(e.target.value)} />}
          </FormField>
          {/* Nothing is cut while typing or pasting: what is over the limit is said, with the limit. */}
          <FormField label={t('scheduled.form.what')} hint={t('scheduled.form.whatHelp')} error={errors.what}>
            {(control) => <Textarea {...control} rows={5} value={what} onChange={(e) => edit('what', setWhat)(e.target.value)} />}
          </FormField>
          {/* Slot (c), the report: its field ends this group. */}
        </div>
        {/* Slot (a), what the task knows and can use (the connector picker): a group of its own here. */}
        <div role="group" aria-labelledby={`${id}-when`} className="scheduled-form__group scheduled-form__group--pairs">
          <h3 id={`${id}-when`}>{t('scheduled.form.groupWhen')}</h3>
          <ScheduleFields values={time.values} errors={time.errors} onChange={time.set} kinds={KINDS} own={formFrom(start.time)} />
          <FormField variant="readonly" label={t('scheduled.plan.runsOn')}>
            {t('scheduled.plan.runsOnClaude')}
          </FormField>
          <FormField label={t('scheduled.plan.owner')} error={errors.owner}>
            {(control) => (
              <Select {...control} value={inCharge} onChange={(e) => edit('owner', setOwner)(e.target.value)}>
                {owners.map((role) => (
                  <option key={role} value={role}>
                    {ownerName(role)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </div>
      </form>
    </Dialog>
  );
}
