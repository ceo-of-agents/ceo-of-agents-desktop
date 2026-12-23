// When a scheduled task runs, in words: shared by the view (renderer) and the record the app writes (main). Pure.
import { formatDate, formatDayMonthTime, formatTime, formatWeekday } from './format';
import { LATE_MS } from './scheduled-rules';
import { intlLocale, t } from './strings';

export const time = (v: string | undefined): number => (v === undefined ? NaN : Date.parse(v));
export const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "today at 09:00", "tomorrow at 09:00", "yesterday at 09:00", else the date and time. */
export function whenText(at: Date, now: Date, locale: string = intlLocale()): string {
  for (const [offset, key] of [[0, 'scheduled.today'], [1, 'scheduled.tomorrow'], [-1, 'scheduled.yesterday']] as const) {
    if (sameDay(at, new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset))) return t(key, { time: formatTime(at, locale) });
  }
  if (at.getFullYear() === now.getFullYear()) return formatDayMonthTime(at, locale);
  return t('format.dateTime', { date: formatDate(at, locale), time: formatTime(at, locale) });
}

// ---------- five-field cron ----------

interface Cron {
  minutes: number[];
  hours: number[];
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  /** Day of month and day of week both restricted: either one is enough. */
  eitherDay: boolean;
}

function field(text: string, min: number, max: number): number[] | null {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(?:\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) return null;
    const from = m[1] === undefined ? min : Number(m[1]);
    const to = m[2] !== undefined ? Number(m[2]) : m[1] === undefined || m[3] !== undefined ? max : from;
    const step = m[3] === undefined ? 1 : Number(m[3]);
    if (from < min || to > max || from > to || step < 1) return null;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

export function parseCron(expression: string): Cron | null {
  const f = expression.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [minutes, hours, days, months, weekdays] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12), field(f[4], 0, 7)];
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  return { minutes, hours, days: new Set(days), months: new Set(months), weekdays: new Set(weekdays.map((d) => d % 7)), eitherDay: !f[2].startsWith('*') && !f[4].startsWith('*') };
}

export type Zone = 'utc' | 'local';
/** The most days looked at: enough for a few yearly times, and an end for an expression that has none. */
const MAX_DAYS = 1500;

/** The planned times in (`after`, `until`], read in `zone`; at most `limit` of them. */
export function planned(cron: Cron, zone: Zone, after: number, until: number, limit: number): Date[] {
  const out: Date[] = [];
  const start = new Date(after);
  const [y, m, d] = zone === 'utc' ? [start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()] : [start.getFullYear(), start.getMonth(), start.getDate()];
  for (let i = 0; i < MAX_DAYS; i++) {
    const day = new Date(Date.UTC(y, m, d + i));
    // A calendar day ahead of `until` in every zone.
    if (day.getTime() > until + 24 * LATE_MS) break;
    if (!cron.months.has(day.getUTCMonth() + 1)) continue;
    const dom = cron.days.has(day.getUTCDate());
    const dow = cron.weekdays.has(day.getUTCDay());
    if (cron.eitherDay ? !dom && !dow : !dom || !dow) continue;
    for (const h of cron.hours) {
      for (const min of cron.minutes) {
        const parts = [day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, min] as const;
        const at = zone === 'utc' ? new Date(Date.UTC(...parts)) : new Date(...parts);
        if (at.getTime() <= after || at.getTime() > until) continue;
        out.push(at);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

// ---------- frequency ----------

/** The step of an evenly spaced, rising list of two or more; null otherwise. */
function stepOf(values: number[]): number | null {
  const step = values[1] - values[0];
  return values.length > 1 && values.every((v, i) => i === 0 || v - values[i - 1] === step) ? step : null;
}

/** The step of rising hours that may run over midnight: every gap but one is the same. */
function wrappedStep(hours: number[]): number | null {
  if (hours.length < 2) return null;
  const gaps = hours.map((h, i) => (hours[(i + 1) % hours.length] - h + 24) % 24);
  const step = Math.min(...gaps);
  return gaps.filter((g) => g !== step).length <= 1 ? step : null;
}

const MON_FRI = '12345';
const movedDays = (days: Iterable<number>, shift: number): string => [...days].map((d) => (d + shift + 7) % 7).sort().join('');
/** The days from the zone's date of `at` to its local date. */
const dayShift = (at: Date, zone: Zone): number =>
  zone === 'local' ? 0 : Math.round((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())) / (24 * LATE_MS));

/**
 * The schedule in words, in the user's local time; undefined when it cannot be said exactly. The zone of the expression is
 * not established: it is the one (UTC or local) in which a planned time falls at, or at most 30 minutes before, the next
 * run. When neither or both say so with different results, the words carry no time.
 */
export function frequencyOf(task: { cron?: string; once?: string; nextRun?: string }, now: Date, locale: string = intlLocale()): string | undefined {
  if (task.cron === undefined) {
    const once = time(task.once);
    return Number.isNaN(once) ? undefined : t('scheduled.freq.once', { when: whenText(new Date(once), now, locale) });
  }
  const cron = parseCron(task.cron);
  if (!cron) return undefined;
  const [, , domText, monthText, dowText] = task.cron.trim().split(/\s+/);
  if (monthText !== '*' || cron.minutes.length !== 1) return undefined;
  const weekdays = [...cron.weekdays].sort().join('');
  const everyDay = weekdays === '0123456';
  const monFri = weekdays === MON_FRI;
  // Monday to Friday as written in a zone a day away: it can only be said from a next run that shows it.
  const moved = weekdays === '01234' || weekdays === '23456';
  let shape: 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'hourly';
  if (domText === '*') {
    if (cron.hours.length > 1) {
      if ((stepOf(cron.hours) ?? wrappedStep(cron.hours)) === null || (!everyDay && !monFri && !moved)) return undefined;
      shape = 'hourly';
    } else if (everyDay) shape = 'daily';
    else if (monFri || moved) shape = 'weekdays';
    else if (cron.weekdays.size === 1) shape = 'weekly';
    else return undefined;
  } else if (dowText === '*' && cron.days.size === 1 && cron.hours.length === 1) shape = 'monthly';
  else return undefined;

  const next = time(task.nextRun);
  // Undefined: no planned time of this zone fits.
  const words = (zone: Zone): string | null | undefined => {
    const at = planned(cron, zone, next - LATE_MS / 2 - 1, next, 60).pop();
    return at && timedWords(shape, cron, zone, at, everyDay, locale);
  };
  const fits = Number.isNaN(next) ? [] : [words('utc'), words('local')].filter((w) => w !== undefined);
  if (fits.length > 0 && fits.every((w) => w === fits[0])) return fits[0] ?? undefined;
  return shape === 'hourly' || moved ? undefined : t(`scheduled.form.${shape}`);
}

/** The words with times, for a planned time `at` of the expression read in `zone`. Null when they cannot be said exactly. */
function timedWords(shape: 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'hourly', cron: Cron, zone: Zone, at: Date, everyDay: boolean, locale: string): string | null {
  const [zoneDate, zoneHour] = zone === 'utc' ? [at.getUTCDate(), at.getUTCHours()] : [at.getDate(), at.getHours()];
  const clock = formatTime(at, locale);
  switch (shape) {
    case 'daily':
      return t('scheduled.freq.daily', { time: clock });
    case 'weekly':
      return t('scheduled.freq.weekly', { day: formatWeekday(at, locale), time: clock });
    case 'weekdays':
      if (movedDays(cron.weekdays, dayShift(at, zone)) === MON_FRI) return t('scheduled.freq.weekdays', { time: clock });
      return movedDays(cron.weekdays, 0) === MON_FRI ? t('scheduled.form.weekly') : null;
    case 'monthly': {
      // A move to another day is the same day every month only away from the ends of the month.
      const day = [...cron.days][0];
      const moved = at.getDate() === zoneDate ? day : day + (at.getDate() - zoneDate);
      const exact = at.getDate() === zoneDate || (Math.abs(at.getDate() - zoneDate) === 1 && moved >= 1 && moved <= 28 && day <= 28);
      return exact ? t('scheduled.freq.monthly', { day: moved, time: clock }) : t('scheduled.form.monthly');
    }
    case 'hourly': {
      const times = cron.hours.map((h) => new Date(at.getTime() + (h - zoneHour) * 60 * 60_000));
      // Monday to Friday holds only when every time moves by the same days and lands on them.
      const shift = dayShift(times[0], zone);
      if (!everyDay && (times.some((d) => dayShift(d, zone) !== shift) || movedDays(cron.weekdays, shift) !== MON_FRI)) return null;
      times.sort((a, b) => a.getHours() * 60 + a.getMinutes() - (b.getHours() * 60 + b.getMinutes()));
      const step = stepOf(times.map((d) => d.getHours()));
      if (step === null || (step !== stepOf(cron.hours) && step !== wrappedStep(cron.hours))) return null;
      const key = `scheduled.freq.${step === 1 ? 'hour' : 'hours'}.${everyDay ? 'daily' : 'weekdays'}`;
      return t(key, { count: step, from: formatTime(times[0], locale), to: formatTime(times[times.length - 1], locale) });
    }
  }
}

/** Words that name the rhythm but carry no time: what is written on Claude goes with them. */
export const timeless = (words: string): boolean => (['daily', 'weekdays', 'weekly', 'monthly'] as const).some((s) => words === t(`scheduled.form.${s}`));

// ---------- the record ----------

const two = (n: number): string => String(n).padStart(2, '0');
/** The local day as the record writes it: `YYYY-MM-DD`. */
export const localDay = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** When the task runs, for the org's record: words with a time, else the expression itself. Undefined when not known. */
export function recordWhen(task: { cron?: string; once?: string; nextRun?: string }, now: Date): string | undefined {
  if (task.cron === undefined) {
    const once = new Date(time(task.once));
    return Number.isNaN(once.getTime()) ? undefined : `${localDay(once)} ${two(once.getHours())}:${two(once.getMinutes())}`;
  }
  const words = frequencyOf(task, now);
  return words === undefined || timeless(words) ? t('scheduled.diff.expression', { expression: task.cron }) : words;
}
