// The fields of a task's time, shared by the time dialog and the form of a new task: the values as the selects hold them,
// the options, the check before anything is sent, and the selects themselves.
import { useState } from 'react';
import { FormField, Select } from '@ceo-of-agents/design-system';
import { formatTime, formatWeekday, formatWeekdayDayMonth } from '../shared/format';
import { onceAt, runsPerDay, scheduleFormOf, type ScheduleForm } from '../shared/scheduled-form';
import { localDay } from '../shared/scheduled-when';
import { t, tn } from '../shared/strings';

export type Field = 'kind' | 'date' | 'weekday' | 'monthDay' | 'at' | 'every' | 'from' | 'to' | 'days';
export type TimeValues = Record<Field, string>;
export type TimeErrors = Partial<Record<Field, string>>;
export type Kind = ScheduleForm['kind'];

export const REPEATING: readonly Kind[] = ['weekdays', 'daily', 'weekly', 'monthly', 'hours'];

const two = (n: number): string => String(n).padStart(2, '0');
/** Half-hour steps. */
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${two(Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`);
const HOURS = Array.from({ length: 24 }, (_, i) => i);
/** Monday first; 0 is Sunday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** Today, tomorrow and the next 14 days. */
const DAYS_AHEAD = 16;

const clock = (at: string): string => formatTime(new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))));

const dayOf = (date: string): Date => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const tomorrow = (now: Date = new Date()): string => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));

/** What the fields start from when nothing says otherwise. */
export const plainValues = (kind: string): TimeValues => ({ kind, date: '', weekday: '1', monthDay: '1', at: '08:30', every: '3', from: '9', to: '18', days: 'daily' });

/** The values of a time that is known. A day that has passed has to be chosen again. */
export function valuesOf(form: ScheduleForm, date = ''): TimeValues {
  const values = { ...plainValues(form.kind), date };
  if (form.kind === 'hours') return { ...values, every: String(form.every), from: String(form.from), to: String(form.to), days: form.days };
  values.at = form.at;
  if (form.kind === 'weekly') values.weekday = String(form.day);
  if (form.kind === 'monthly') values.monthDay = String(form.day);
  if (form.kind === 'once') values.date = form.date >= localDay(new Date()) ? form.date : '';
  return values;
}

/** The fields the chosen kind asks for. */
export function fieldsOf(kind: string): Field[] {
  if (kind === '') return ['kind'];
  if (kind === 'hours') return ['every', 'from', 'to', 'days'];
  if (kind === 'weekly') return ['weekday', 'at'];
  if (kind === 'monthly') return ['monthDay', 'at'];
  if (kind === 'once') return ['date', 'at'];
  return ['at'];
}

/** The form of the chosen values; null while one is missing. */
export function formFrom(v: TimeValues): ScheduleForm | null {
  if (fieldsOf(v.kind).some((f) => v[f] === '')) return null;
  if (v.kind === 'hours') return scheduleFormOf({ kind: 'hours', every: Number(v.every), from: Number(v.from), to: Number(v.to), days: v.days });
  return scheduleFormOf({ kind: v.kind, at: v.at, date: v.date, day: Number(v.kind === 'weekly' ? v.weekday : v.monthDay) });
}

/** What can be told before asking main: the form to send, the fields to correct, or `bad` for a time it cannot be. */
export function checkValues(values: TimeValues): { form: ScheduleForm } | { errors: TimeErrors } | { bad: true } {
  const missing = fieldsOf(values.kind).filter((f) => values[f] === '');
  if (missing.length > 0) return { errors: Object.fromEntries(missing.map((f) => [f, t('scheduled.form.required')])) };
  const form = formFrom(values);
  if (!form) return { bad: true };
  if (form.kind === 'hours' && runsPerDay(form) < 2) return { errors: { to: t('scheduled.form.window') } };
  if (form.kind === 'once' && !((onceAt(form)?.getTime() ?? 0) > Date.now())) return { errors: { at: t('scheduled.form.past') } };
  return { form };
}

export function useScheduleFields(start: () => TimeValues, onChange?: () => void) {
  const [values, setValues] = useState(start);
  const [errors, setErrors] = useState<TimeErrors>({});
  const set = (field: Field, value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors({});
    onChange?.();
  };
  return { values, errors, set, setErrors };
}

interface Props {
  values: TimeValues;
  errors: TimeErrors;
  onChange(field: Field, value: string): void;
  /** "How often", with these; absent when the kind cannot change. */
  kinds?: readonly Kind[];
  /** A time and a day of the task's own, offered too when the usual ones do not hold them. */
  own?: ScheduleForm | null;
}

export function ScheduleFields({ values, errors, onChange, kinds, own }: Props) {
  const field = (name: Field, label: string, options: { value: string; label: string }[]) => (
    <FormField label={label} error={errors[name]}>
      {(control) => (
        <Select {...control} value={values[name]} onChange={(e) => onChange(name, e.target.value)}>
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

  const at = own && own.kind !== 'hours' ? own.at : null;
  const times = [...new Set([...HALF_HOURS, ...(at ? [at] : [])])].sort().map((v) => ({ value: v, label: clock(v) }));
  const hours = HOURS.map((h) => ({ value: String(h), label: clock(`${two(h)}:00`) }));
  const now = new Date();
  const ahead = Array.from({ length: DAYS_AHEAD }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i));
  const dates = ahead.map((d, i) => ({ value: localDay(d), label: i === 0 ? t('scheduled.form.today') : i === 1 ? t('scheduled.form.tomorrow') : formatWeekdayDayMonth(d) }));
  // A later date than these stays.
  const date = own?.kind === 'once' ? own.date : null;
  if (date && date > dates[dates.length - 1].value) dates.push({ value: date, label: formatWeekdayDayMonth(dayOf(date)) });
  const chosen = formFrom(values);
  const count = values.kind === 'hours' && chosen ? runsPerDay(chosen) : 0;

  return (
    <>
      {kinds && field('kind', t('scheduled.form.often'), kinds.map((k) => ({ value: k, label: t(`scheduled.form.${k}`) })))}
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
    </>
  );
}
