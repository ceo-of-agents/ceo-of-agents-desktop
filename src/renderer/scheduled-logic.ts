// The Scheduled view's rules: groups, result of the last run, frequency in words, when-texts and which state to show. Pure.
// A fact that is not known is never shown as good or bad, and no text says that a task did not run.
import { formatDate, formatDayMonth, formatDayMonthTime, formatTime, formatWeekday } from '../shared/format';
import type { ScheduledOwnTask, ScheduledTaskFacts, ScheduledViewData } from '../shared/scheduled';
import { hasEnded, LATE_MS, outcomeOf } from '../shared/scheduled-rules';
import { intlLocale, t } from '../shared/strings';

/** `kind` values taken to mark a task made by Claude itself. Not proved: the service's own word is not established. */
const BUILT_IN_KINDS = ['built_in', 'builtin', 'built-in', 'system'];
export const byClaude = (task: ScheduledTaskFacts): boolean => BUILT_IN_KINDS.includes(task.kind?.toLowerCase() ?? '');

const time = (v: string | undefined): number => (v === undefined ? NaN : Date.parse(v));
const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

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

function parseCron(expression: string): Cron | null {
  const f = expression.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [minutes, hours, days, months, weekdays] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12), field(f[4], 0, 7)];
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  return { minutes, hours, days: new Set(days), months: new Set(months), weekdays: new Set(weekdays.map((d) => d % 7)), eitherDay: !f[2].startsWith('*') && !f[4].startsWith('*') };
}

type Zone = 'utc' | 'local';
/** The most days looked at: enough for a few yearly times, and an end for an expression that has none. */
const MAX_DAYS = 1500;

/** The planned times in (`after`, `until`], read in `zone`; at most `limit` of them. */
function planned(cron: Cron, zone: Zone, after: number, until: number, limit: number): Date[] {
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

// ---------- the last run ----------

export interface ResultMark {
  text: string;
  tone: 'failed' | 'stopped' | 'unknown';
}

/** A task that is on had at least two planned times since its last run. The zone of the expression is not established: the smaller count holds. */
function laterRunsMissing(task: ScheduledTaskFacts, now: Date): boolean {
  const last = time(task.lastRun?.startedAt);
  if (task.enabled !== true || task.cron === undefined || Number.isNaN(last)) return false;
  const cron = parseCron(task.cron);
  return cron !== null && (['utc', 'local'] as const).every((zone) => planned(cron, zone, last, now.getTime() - LATE_MS, 2).length >= 2);
}

const staleText = (task: ScheduledTaskFacts, now: Date, locale: string): string => {
  const at = new Date(time(task.lastRun?.startedAt));
  return t('scheduled.result.stale', { date: formatDayMonth(at, 'long', at.getFullYear() !== now.getFullYear(), locale) });
};

/** What the last run gave, without its report; null when there is nothing to say. */
export function resultOf(task: ScheduledTaskFacts & { readAt: string | null }, now: Date, locale: string = intlLocale()): ResultMark | null {
  const mark = lastResult(task, now, locale);
  if (mark?.tone !== 'failed' && laterRunsMissing(task, now)) return { text: staleText(task, now, locale), tone: 'unknown' };
  return mark;
}

function lastResult(task: ScheduledTaskFacts & { readAt: string | null }, now: Date, locale: string): ResultMark | null {
  const unconfirmed: ResultMark = { text: t('scheduled.result.unconfirmed'), tone: 'unknown' };
  if (!task.lastRun) {
    const passed = (v: string | undefined) => now.getTime() - time(v) > LATE_MS;
    const due = (task.enabled === true && (passed(task.once) || passed(task.nextRun))) || (task.endedReason === 'run_once_fired' && passed(task.once));
    return due ? unconfirmed : null;
  }
  switch (outcomeOf(task.lastRun.status)) {
    case 'finished':
      return { text: t('scheduled.result.finished'), tone: 'unknown' };
    case 'failed':
      return { text: t('scheduled.result.failed'), tone: 'failed' };
    case 'stopped':
      return { text: t('scheduled.result.stopped'), tone: 'stopped' };
    case 'running': {
      if (task.readAt === null) return unconfirmed;
      const read = new Date(task.readAt);
      return { text: t('scheduled.result.wasRunning', { time: sameDay(read, now) ? formatTime(read, locale) : formatDayMonthTime(read, locale) }), tone: 'unknown' };
    }
    default:
      return unconfirmed;
  }
}

// ---------- frequency ----------

/** The step of an evenly spaced, rising list of two or more; null otherwise. */
function stepOf(values: number[]): number | null {
  const step = values[1] - values[0];
  return values.length > 1 && values.every((v, i) => i === 0 || v - values[i - 1] === step) ? step : null;
}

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
  const monFri = weekdays === '12345';
  let shape: 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'hourly';
  if (domText === '*') {
    if (cron.hours.length > 1) {
      if (stepOf(cron.hours) === null || (!everyDay && !monFri)) return undefined;
      shape = 'hourly';
    } else if (everyDay) shape = 'daily';
    else if (monFri) shape = 'weekdays';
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
  return shape === 'hourly' ? undefined : t(`scheduled.form.${shape}`);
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
      return at.getDate() === zoneDate ? t('scheduled.freq.weekdays', { time: clock }) : t('scheduled.form.weekly');
    case 'monthly': {
      // A move to another day is the same day every month only away from the ends of the month.
      const day = [...cron.days][0];
      const moved = at.getDate() === zoneDate ? day : day + (at.getDate() - zoneDate);
      const exact = at.getDate() === zoneDate || (Math.abs(at.getDate() - zoneDate) === 1 && moved >= 1 && moved <= 28 && day <= 28);
      return exact ? t('scheduled.freq.monthly', { day: moved, time: clock }) : t('scheduled.form.monthly');
    }
    case 'hourly': {
      const times = cron.hours.map((h) => new Date(at.getTime() + (h - zoneHour) * 60 * 60_000));
      // Monday to Friday holds only when no time moves to another day.
      if (!everyDay && times.some((d) => d.getDate() !== (zone === 'utc' ? d.getUTCDate() : d.getDate()))) return null;
      times.sort((a, b) => a.getHours() * 60 + a.getMinutes() - (b.getHours() * 60 + b.getMinutes()));
      const step = stepOf(times.map((d) => d.getHours()));
      if (step === null || step !== stepOf(cron.hours)) return null;
      const key = `scheduled.freq.${step === 1 ? 'hour' : 'hours'}.${everyDay ? 'daily' : 'weekdays'}`;
      return t(key, { count: step, from: formatTime(times[0], locale), to: formatTime(times[times.length - 1], locale) });
    }
  }
}

// ---------- rows, groups, state ----------

export interface OwnRow {
  id: string;
  name?: string;
  owner: string;
  frequency?: string;
  /** "Next: ..."; only for a repeating task that is on, with a next run Claude gave. */
  next?: string;
  result: ResultMark | null;
  task: ScheduledOwnTask;
}

export interface OtherRow {
  id: string;
  name?: string;
  frequency?: string;
  next?: string;
  /** "Last run ...", or that later runs are not confirmed. */
  lastRun?: string;
  /** `lastRun` says that later runs are not confirmed. */
  laterMissing?: true;
  byClaude: boolean;
  task: ScheduledTaskFacts;
}

export interface Groups {
  on: OwnRow[];
  paused: OwnRow[];
  ended: OwnRow[];
}

function nextText(task: ScheduledTaskFacts, now: Date, locale: string): string | undefined {
  const next = time(task.nextRun);
  if (task.enabled !== true || task.cron === undefined || !(next >= now.getTime())) return undefined;
  return t('scheduled.next', { when: whenText(new Date(next), now, locale) });
}

const named = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const byName = (a: { name?: string; id: string }, b: { name?: string; id: string }): number => (a.name ?? a.id).localeCompare(b.name ?? b.id);
/** Unknown times go last. */
const byTime = (a: number, b: number): number => (Number.isNaN(a) ? (Number.isNaN(b) ? 0 : 1) : Number.isNaN(b) ? -1 : a - b);

/** `current` is false for facts that may be old: they give no next run. */
function ownRow(task: ScheduledOwnTask, current: boolean, now: Date, locale: string): OwnRow {
  return named<OwnRow>({
    id: task.id,
    name: task.name,
    owner: task.owner,
    frequency: frequencyOf(task, now, locale),
    next: current && !task.stale ? nextText(task, now, locale) : undefined,
    result: resultOf(task, now, locale),
    task,
  });
}

/** On (by next run), Paused (by name) and Ended (latest first). */
export function groupsOf(tasks: ScheduledOwnTask[], current: boolean, now: Date, locale: string = intlLocale()): Groups {
  const groups: Groups = { on: [], paused: [], ended: [] };
  for (const task of tasks) {
    const group = hasEnded(task, now) ? 'ended' : task.enabled === false ? 'paused' : 'on';
    groups[group].push(ownRow(task, current, now, locale));
  }
  const nextAt = (r: OwnRow) => time(r.task.nextRun ?? (r.task.enabled === true ? r.task.once : undefined));
  const endedAt = (r: OwnRow) => -time(r.task.lastRun?.startedAt ?? r.task.once);
  groups.on.sort((a, b) => byTime(nextAt(a), nextAt(b)) || byName(a, b));
  groups.paused.sort(byName);
  groups.ended.sort((a, b) => byTime(endedAt(a), endedAt(b)) || byName(a, b));
  return groups;
}

/** The account's other tasks by name, those made by Claude last. */
export function otherRows(tasks: ScheduledTaskFacts[], current: boolean, now: Date, locale: string = intlLocale()): OtherRow[] {
  return tasks
    .map((task) => {
      const last = time(task.lastRun?.startedAt);
      const missing = laterRunsMissing(task, now);
      return named<OtherRow>({
        id: task.id,
        name: task.name,
        frequency: frequencyOf(task, now, locale),
        next: current ? nextText(task, now, locale) : undefined,
        lastRun: missing ? staleText(task, now, locale) : Number.isNaN(last) ? undefined : t('scheduled.lastRun', { when: whenText(new Date(last), now, locale) }),
        laterMissing: missing || undefined,
        byClaude: byClaude(task),
        task,
      });
    })
    .sort((a, b) => Number(a.byClaude) - Number(b.byClaude) || byName(a, b));
}

export type ScheduledState =
  | { kind: 'loading' }
  | { kind: 'notSignedIn' | 'unavailable'; title: string }
  | {
      /** `empty`: a whole reading, and the org's record names no task. `failed`: the facts shown, if any, are old or from the record. */
      kind: 'list' | 'empty' | 'failed';
      /** The heading of `empty` and `failed`. */
      title?: string;
      /** "Last checked ...", only for `failed` with an earlier reading. */
      checked?: string;
      groups: Groups;
      /** Tasks known from the org's record only: no next run, no mark. */
      unread: OwnRow[];
      /** Null when the account's other tasks are not known. */
      others: OtherRow[] | null;
      /** One line for each task that is no longer on the account. */
      notices: string[];
    };

/** What the view shows for `data` (null while the first reading runs). */
export function scheduledState(data: ScheduledViewData | null, now: Date, locale: string = intlLocale()): ScheduledState {
  if (!data) return { kind: 'loading' };
  if (data.reason === 'notSignedIn') return { kind: 'notSignedIn', title: t('scheduled.notSignedIn') };
  if (data.reason === 'unavailable') return { kind: 'unavailable', title: t('scheduled.notAvailable') };
  // Only a reading that succeeded may say there is nothing.
  const current = data.reason === null && data.readAt !== null && data.others !== null;
  const kind = !current ? 'failed' : data.own.length === 0 && data.gone.length === 0 ? 'empty' : 'list';
  const readAt = time(data.readAt ?? undefined);
  return named({
    kind,
    title: kind === 'empty' ? t('scheduled.empty.title') : kind === 'failed' ? t('scheduled.readFailed') : undefined,
    checked: kind === 'failed' && !Number.isNaN(readAt) ? t('scheduled.lastChecked', { when: whenText(new Date(readAt), now, locale) }) : undefined,
    groups: groupsOf(data.own.filter((x) => x.readAt !== null), current, now, locale),
    unread: data.own
      .filter((x) => x.readAt === null)
      .map((x) => ownRow(x, false, now, locale))
      .sort(byName),
    others: data.others && otherRows(data.others, current, now, locale),
    notices: data.gone.map((name) => t('scheduled.gone', { name })),
  });
}
