// The time of a scheduled task as the form holds it (the user's local time), and the five-field expression Claude takes. Pure.
// The zone of an expression (UTC or local) is not established: it is taken only when a task's next run says which one it is.
import { parseCron, planned, type Zone } from './scheduled-when';
import { LATE_MS } from './scheduled-rules';

export type { Zone };

export type ScheduleForm =
  | { kind: 'weekdays' | 'daily'; at: string }
  /** `day`: 0 is Sunday. */
  | { kind: 'weekly'; day: number; at: string }
  /** `day`: 1 to 28. */
  | { kind: 'monthly'; day: number; at: string }
  /** `from` and `to`: whole hours; the last run is the last step that is not after `to`. */
  | { kind: 'hours'; every: 1 | 2 | 3 | 4 | 6; from: number; to: number; days: 'daily' | 'weekdays' }
  /** `date`: `YYYY-MM-DD`; `at`: `HH:MM`. */
  | { kind: 'once'; date: string; at: string };

const EVERY = [1, 2, 3, 4, 6];
const AT = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY = 24 * 60 * 60_000;
const WEEKDAYS = [1, 2, 3, 4, 5];
const two = (n: number): string => String(n).padStart(2, '0');
const mod = (n: number, m: number): number => ((n % m) + m) % m;
const isHour = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23;

/** A form from anything, field by field; null when it is not one. */
export function scheduleFormOf(v: unknown): ScheduleForm | null {
  if (typeof v !== 'object' || v === null) return null;
  const f = v as Record<string, unknown>;
  if (f.kind === 'hours') {
    const { every, from, to, days } = f;
    if (!EVERY.includes(every as number) || !isHour(from) || !isHour(to) || (days !== 'daily' && days !== 'weekdays')) return null;
    return { kind: 'hours', every: every as 1, from, to, days };
  }
  const { at, day, date } = f;
  if (typeof at !== 'string' || !AT.test(at)) return null;
  if (f.kind === 'daily' || f.kind === 'weekdays') return { kind: f.kind, at };
  if (f.kind === 'weekly') return Number.isInteger(day) && (day as number) >= 0 && (day as number) <= 6 ? { kind: 'weekly', day: day as number, at } : null;
  if (f.kind === 'monthly') return Number.isInteger(day) && (day as number) >= 1 && (day as number) <= 28 ? { kind: 'monthly', day: day as number, at } : null;
  if (f.kind === 'once') return typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) ? { kind: 'once', date, at } : null;
  return null;
}

/** The instant of a single run; null for a day or a time that does not exist. */
export function onceAt(form: { date: string; at: string }): Date | null {
  const [y, m, d] = form.date.split('-').map(Number);
  const [h, min] = form.at.split(':').map(Number);
  const at = new Date(y, m - 1, d, h, min);
  return at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d && at.getHours() === h && at.getMinutes() === min ? at : null;
}

/** The minutes of the day of each run of a repeating form. */
function timesOf(form: Exclude<ScheduleForm, { kind: 'once' }>): number[] {
  if (form.kind !== 'hours') {
    const [h, m] = form.at.split(':').map(Number);
    return [h * 60 + m];
  }
  const out: number[] = [];
  for (let h = form.from; h <= form.to; h += form.every) out.push(h * 60);
  return out;
}

/** The form as its expression says it: the last run of a window is the last step in it. */
export const normal = (form: ScheduleForm): ScheduleForm => (form.kind === 'hours' ? { ...form, to: form.from + Math.floor((form.to - form.from) / form.every) * form.every } : form);

export const runsPerDay = (form: ScheduleForm): number => (form.kind === 'once' ? 1 : timesOf(form).length);

/** The next local day with that clock time for which `on` holds. */
function nextLocal(now: Date, minutes: number, on: (d: Date) => boolean): Date | null {
  for (let i = 0; i < 70; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, Math.floor(minutes / 60), minutes % 60);
    if (d > now && d.getHours() * 60 + d.getMinutes() === minutes && on(d)) return d;
  }
  return null;
}

const dayList = (days: number[]): string => {
  const s = [...days].sort((a, b) => a - b);
  return s.length > 2 && s[s.length - 1] - s[0] === s.length - 1 ? `${s[0]}-${s[s.length - 1]}` : s.join(',');
};

/**
 * The expression of a repeating form, read in `zone`. In UTC the offset is that of the next run, and a time on another day
 * moves the days with it. Null when it cannot be written so: a month day outside 1 to 28, or runs that fall on different days.
 */
export function cronOf(form: ScheduleForm, zone: Zone, now: Date): string | null {
  if (form.kind === 'once' || !scheduleFormOf(form)) return null;
  const times = timesOf(form);
  // A window with one run is a daily time.
  if (times.length === 0 || (form.kind === 'hours' && times.length < 2)) return null;
  let days: number[] | null = form.kind === 'weekly' ? [form.day] : form.kind === 'weekdays' || (form.kind === 'hours' && form.days === 'weekdays') ? WEEKDAYS : null;
  let dom = form.kind === 'monthly' ? form.day : null;
  let shifted = times.map((t) => ({ shift: 0, t }));
  if (zone === 'utc') {
    const on = (d: Date) => (days ? days.includes(d.getDay()) : dom === null || d.getDate() === dom);
    const ref = nextLocal(now, times[0], on);
    if (!ref) return null;
    const offset = ref.getTimezoneOffset();
    shifted = times.map((t) => ({ shift: Math.floor((t + offset) / 1440), t: mod(t + offset, 1440) }));
  }
  const { shift } = shifted[0];
  if ((days || dom !== null) && shifted.some((s) => s.shift !== shift)) return null;
  if (days) days = days.map((d) => mod(d + shift, 7));
  if (dom !== null) {
    dom += shift;
    if (dom < 1 || dom > 28) return null;
  }
  const hours = shifted.map((s) => Math.floor(s.t / 60)).sort((a, b) => a - b);
  return `${shifted[0].t % 60} ${hours.join(',')} ${dom ?? '*'} * ${days ? dayList(days) : '*'}`;
}

/** The form of a task's time; null when it is not one of the form's shapes. */
export function formOf(task: { cron?: string; once?: string }, zone: Zone, now: Date): ScheduleForm | null {
  if (task.cron === undefined) {
    const d = new Date(task.once ?? '');
    return Number.isNaN(d.getTime()) ? null : { kind: 'once', date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, at: `${two(d.getHours())}:${two(d.getMinutes())}` };
  }
  const cron = parseCron(task.cron);
  if (!cron || cron.minutes.length !== 1) return null;
  const [, , domText, monthText, dowText] = task.cron.trim().split(/\s+/);
  if (monthText !== '*' || (domText !== '*' && (!/^\d{1,2}$/.test(domText) || dowText !== '*'))) return null;
  // On the eve of a clock change the next run has the old offset and a saved form gets the new one: take the form that
  // writes this very expression, if a day later there is one.
  const read = [now.getTime(), now.getTime() + DAY].map((after) => {
    const ref = planned(cron, zone, after, after + 70 * DAY, 1)[0];
    return ref ? shapeOf(cron, domText, zone, ref) : null;
  });
  return read.find((f) => f !== null && cronOf(f, zone, now) === task.cron) ?? read[0];
}

/** The repeating form of a parsed expression, with the offset of `ref`. */
function shapeOf(cron: NonNullable<ReturnType<typeof parseCron>>, domText: string, zone: Zone, ref: Date): ScheduleForm | null {
  const offset = zone === 'utc' ? ref.getTimezoneOffset() : 0;
  const local = cron.hours.map((h) => h * 60 + cron.minutes[0] - offset).map((t) => ({ shift: Math.floor(t / 1440), t: mod(t, 1440) }));
  local.sort((a, b) => a.t - b.t);
  const { shift, t } = local[0];
  const at = `${two(Math.floor(t / 60))}:${two(t % 60)}`;
  const uniform = local.every((l) => l.shift === shift);
  if (domText !== '*') {
    const day = Number(domText);
    // The same day every month only away from its ends.
    return local.length === 1 && day <= 28 && day + shift >= 1 && day + shift <= 28 ? { kind: 'monthly', day: day + shift, at } : null;
  }
  const everyDay = cron.weekdays.size === 7;
  if (!everyDay && !uniform) return null;
  const days = [...cron.weekdays].map((d) => mod(d + shift, 7)).sort((a, b) => a - b);
  const monFri = days.join('') === WEEKDAYS.join('');
  if (local.length === 1) {
    if (everyDay) return { kind: 'daily', at };
    if (monFri) return { kind: 'weekdays', at };
    return days.length === 1 ? { kind: 'weekly', day: days[0], at } : null;
  }
  const step = local[1].t - local[0].t;
  if ((!everyDay && !monFri) || t % 60 !== 0 || !EVERY.includes(step / 60) || local.some((l, i) => i > 0 && l.t - local[i - 1].t !== step)) return null;
  return { kind: 'hours', every: (step / 60) as 1, from: t / 60, to: local[local.length - 1].t / 60, days: everyDay ? 'daily' : 'weekdays' };
}

// ---------- how many runs ----------

/** The runs of an expression over 28 years, in which days and weekdays come round. Null when it cannot be read. */
function runsIn(expression: string): number | null {
  const cron = parseCron(expression);
  if (!cron) return null;
  let days = 0;
  for (let i = 0; i < 10227; i++) {
    const d = new Date(Date.UTC(2001, 0, 1 + i));
    const dom = cron.days.has(d.getUTCDate());
    const dow = cron.weekdays.has(d.getUTCDay());
    if (cron.months.has(d.getUTCMonth() + 1) && (cron.eitherDay ? dom || dow : dom && dow)) days++;
  }
  return days * cron.hours.length * cron.minutes.length;
}

/** Whether `next` runs more often than `current`; also when that cannot be told. */
export function moreRuns(current: string, next: string): boolean {
  const [a, b] = [runsIn(current), runsIn(next)];
  return a === null || b === null || b > a;
}

// ---------- the zone ----------

/** Whether a planned time of the expression, read in `zone`, falls at `nextRun` or at most 30 minutes before it. */
export function fitsNext(expression: string, nextRun: string, zone: Zone): boolean {
  const cron = parseCron(expression);
  const next = Date.parse(nextRun);
  return cron !== null && !Number.isNaN(next) && planned(cron, zone, next - LATE_MS / 2 - 1, next, 1).length > 0;
}

/** The local zone is UTC all year: both readings of an expression are one. */
const localIsUtc = (now: Date): boolean => Array.from({ length: 12 }, (_, m) => new Date(now.getFullYear(), m, 15)).every((d) => d.getTimezoneOffset() === 0);

/** The zone of expressions, from tasks whose next run fits exactly one reading; null when none says, or two disagree. */
export function zoneOf(tasks: Iterable<{ cron?: string; nextRun?: string }>, now: Date): Zone | null {
  if (localIsUtc(now)) return 'utc';
  const seen = new Set<Zone>();
  for (const { cron, nextRun } of tasks) {
    if (cron === undefined || nextRun === undefined) continue;
    const fits = (['utc', 'local'] as const).filter((z) => fitsNext(cron, nextRun, z));
    if (fits.length === 1) seen.add(fits[0]);
  }
  return seen.size === 1 ? [...seen][0] : null;
}
