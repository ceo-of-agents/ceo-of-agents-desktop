// The time of one task, changed in the app: nothing else of it is. The kind (repeating or once) never changes. When the
// time is not one of the form's shapes, the fields start empty and what is written on Claude is shown.
import { useId, useRef, useState } from 'react';
import { Button, Dialog, FormField, LinkButton, Select } from '@ceo-of-agents/design-system';
import { formatTime, formatWeekday, formatWeekdayDayMonth } from '../shared/format';
import type { ScheduledActionResult } from '../shared/scheduled';
import { onceAt, runsPerDay, scheduleFormOf, type ScheduleForm } from '../shared/scheduled-form';
import { localDay } from '../shared/scheduled-when';
import { t, tn } from '../shared/strings';
import { actionErrorText, checksOnClaude, alarmOf } from './scheduled-actions';

/** The task as it was when the dialog opened: what is sent as seen. */
export interface TimeTarget {
  id: string;
  name: string;
  cron?: string;
  once?: string;
  form: ScheduleForm | null;
}

type Field = 'kind' | 'date' | 'weekday' | 'monthDay' | 'at' | 'every' | 'from' | 'to' | 'days';
type Values = Record<Field, string>;

const two = (n: number): string => String(n).padStart(2, '0');
/** Half-hour steps. */
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${two(Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`);
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const KINDS = ['weekdays', 'daily', 'weekly', 'monthly', 'hours'] as const;
/** Monday first; 0 is Sunday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** Today, tomorrow and the next 14 days. */
const DAYS_AHEAD = 16;

const clock = (at: string): string => formatTime(new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))));

const dayOf = (date: string): Date => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
};

function initial(target: TimeTarget): Values {
  const { form } = target;
  const empty: Values = { kind: target.cron === undefined ? 'once' : '', date: '', weekday: '', monthDay: '', at: '', every: '', from: '', to: '', days: '' };
  if (!form) return empty;
  const values: Values = { kind: form.kind, date: '', weekday: '1', monthDay: '1', at: '08:30', every: '3', from: '9', to: '18', days: 'daily' };
  if (form.kind === 'hours') return { ...values, every: String(form.every), from: String(form.from), to: String(form.to), days: form.days };
  values.at = form.at;
  if (form.kind === 'weekly') values.weekday = String(form.day);
  if (form.kind === 'monthly') values.monthDay = String(form.day);
  // A day that has passed has to be chosen again.
  if (form.kind === 'once' && form.date >= localDay(new Date())) values.date = form.date;
  return values;
}

/** The fields the chosen kind asks for. */
function fieldsOf(kind: string): Field[] {
  if (kind === '') return ['kind'];
  if (kind === 'hours') return ['every', 'from', 'to', 'days'];
  if (kind === 'weekly') return ['weekday', 'at'];
  if (kind === 'monthly') return ['monthDay', 'at'];
  if (kind === 'once') return ['date', 'at'];
  return ['at'];
}

/** The form of the chosen values; null while one is missing. */
function formFrom(v: Values): ScheduleForm | null {
  if (fieldsOf(v.kind).some((f) => v[f] === '')) return null;
  if (v.kind === 'hours') return scheduleFormOf({ kind: 'hours', every: Number(v.every), from: Number(v.from), to: Number(v.to), days: v.days });
  return scheduleFormOf({ kind: v.kind, at: v.at, date: v.date, day: Number(v.kind === 'weekly' ? v.weekday : v.monthDay) });
}

interface Props {
  target: TimeTarget;
  /** Null: nobody is left to tell. */
  onSave(schedule: ScheduleForm): Promise<ScheduledActionResult | null>;
  onClose(): void;
  onOpenClaude(): void;
}

export function ScheduledTimeDialog({ target, onSave, onClose, onOpenClaude }: Props) {
  const [values, setValues] = useState(() => initial(target));
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  /** `claude`: the label of the button that opens Claude, when the message has one. */
  const [failure, setFailure] = useState<{ text: string; claude?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const id = useId();

  const set = (field: Field, value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors({});
    setFailure(null);
  };

  const save = async () => {
    if (sending.current) return;
    setFailure(null);
    const missing = fieldsOf(values.kind).filter((f) => values[f] === '');
    if (missing.length > 0) return setErrors(Object.fromEntries(missing.map((f) => [f, t('scheduled.form.required')])));
    const form = formFrom(values);
    if (!form) return setFailure({ text: actionErrorText('badTime') });
    if (form.kind === 'hours' && runsPerDay(form) < 2) return setErrors({ to: t('scheduled.form.window') });
    if (form.kind === 'once' && !((onceAt(form)?.getTime() ?? 0) > Date.now())) return setErrors({ at: t('scheduled.form.past') });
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

  const field = (name: Field, label: string, options: { value: string; label: string }[]) => (
    <FormField label={label} error={errors[name]}>
      {(control) => (
        <Select {...control} value={values[name]} onChange={(e) => set(name, e.target.value)}>
          {values[name] === '' && <option value="">{t('scheduled.form.choose')}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );

  // The task's own time is offered too when it is not a half hour.
  const own = target.form && target.form.kind !== 'hours' ? target.form.at : null;
  const times = [...new Set([...HALF_HOURS, ...(own ? [own] : [])])].sort().map((v) => ({ value: v, label: clock(v) }));
  const hours = HOURS.map((h) => ({ value: String(h), label: clock(`${two(h)}:00`) }));
  const now = new Date();
  const ahead = Array.from({ length: DAYS_AHEAD }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i));
  const dates = ahead.map((d, i) => ({ value: localDay(d), label: i === 0 ? t('scheduled.form.today') : i === 1 ? t('scheduled.form.tomorrow') : formatWeekdayDayMonth(d) }));
  // A later date than these stays.
  const date = target.form?.kind === 'once' ? target.form.date : null;
  if (date && date > dates[dates.length - 1].value) dates.push({ value: date, label: formatWeekdayDayMonth(dayOf(date)) });
  const chosen = formFrom(values);
  const count = values.kind === 'hours' && chosen ? runsPerDay(chosen) : 0;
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
        {target.cron !== undefined && field('kind', t('scheduled.form.often'), KINDS.map((k) => ({ value: k, label: t(`scheduled.form.${k}`) })))}
        {values.kind === 'once' && field('date', t('scheduled.form.day'), dates)}
        {values.kind === 'weekly' && field('weekday', t('scheduled.form.day'), WEEK.map((d) => ({ value: String(d), label: formatWeekday(new Date(2023, 0, 1 + d)) })))}
        {values.kind === 'monthly' && field('monthDay', t('scheduled.form.day'), Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })))}
        {values.kind === 'hours' && (
          <>
            {field('every', t('scheduled.form.every'), [1, 2, 3, 4, 6].map((n) => ({ value: String(n), label: n === 1 ? t('scheduled.form.oneHour') : t('scheduled.form.manyHours', { count: n }) })))}
            {field('from', t('scheduled.form.from'), hours)}
            {field('to', t('scheduled.form.to'), hours)}
            {field('days', t('scheduled.form.days'), [{ value: 'daily', label: t('scheduled.form.daily') }, { value: 'weekdays', label: t('scheduled.form.weekdays') }])}
          </>
        )}
        {values.kind !== '' && values.kind !== 'hours' && field('at', t('scheduled.form.at'), times)}
        {/* There before the count, so that a change of it is announced. */}
        <p className="scheduled-line" role="status">
          {count > 0 ? tn('scheduled.perDay', count) : ''}
        </p>
        <p className="scheduled-line">
          {t('scheduled.form.restOnClaude')}{' '}
          <LinkButton aria-label={`${t('scheduled.openOnClaude')}, ${t('scheduled.opensBrowser')}`} onClick={onOpenClaude}>
            {t('scheduled.openOnClaude')}
          </LinkButton>
        </p>
      </form>
    </Dialog>
  );
}
