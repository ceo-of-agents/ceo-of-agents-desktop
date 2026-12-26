// The Scheduled view's rules: groups, result of the last run, when-texts and which state to show. Pure.
// A fact that is not known is never shown as good or bad, and no text says that a task did not run.
import { formatDayMonth, formatDayMonthTime, formatTime, formatWeekday } from '../shared/format';
import type { ScheduledMissing, ScheduledOwnTask, ScheduledTaskFacts, ScheduledTimeInfo, ScheduledViewData } from '../shared/scheduled';
import type { ScheduleForm } from '../shared/scheduled-form';
import type { ReportWord } from '../shared/scheduled-report';
import { byClaude, hasEnded, LATE_MS, outcomeOf } from '../shared/scheduled-rules';
import { frequencyOf, parseCron, planned, sameDay, time, timeless, whenText } from '../shared/scheduled-when';
import { intlLocale, t } from '../shared/strings';

export { byClaude, frequencyOf, whenText };

/** A task with no name says so; its id is never shown. */
export const nameOf = (task: { name?: string | null }): string => task.name ?? t('scheduled.noName');

/** A repeating form in the words used for a task that is on. */
function formWords(form: Exclude<ScheduleForm, { kind: 'once' }>, locale: string): string {
  const clock = (hour: number, minute = 0) => formatTime(new Date(2001, 0, 1, hour, minute), locale);
  if (form.kind === 'hours') return t(`scheduled.freq.${form.every === 1 ? 'hour' : 'hours'}.${form.days}`, { count: form.every, from: clock(form.from), to: clock(form.to) });
  const [hour, minute] = form.at.split(':').map(Number);
  const time = clock(hour, minute);
  // 1 January 2023 was a Sunday.
  if (form.kind === 'weekly') return t('scheduled.freq.weekly', { day: formatWeekday(new Date(2023, 0, 1 + form.day), locale), time });
  if (form.kind === 'monthly') return t('scheduled.freq.monthly', { day: form.day, time });
  return t(`scheduled.freq.${form.kind}`, { time });
}

/** The words of its schedule. A task with no next run to tell them (one that is paused) takes them from its time form. */
export function wordsOf(task: ScheduledTaskFacts & { time?: ScheduledTimeInfo }, now: Date, locale: string): string | undefined {
  const words = frequencyOf(task, now, locale);
  const form = task.time?.form;
  return task.cron !== undefined && form && form.kind !== 'once' && (words === undefined || timeless(words)) ? formWords(form, locale) : words;
}

/**
 * When it runs, for a row and the head of the detail. A time that the words cannot say, or say with no time, shows what is
 * written on Claude too. Undefined when the task has no schedule to show.
 */
export function whenLabel(task: ScheduledTaskFacts & { time?: ScheduledTimeInfo }, now: Date, locale: string): string | undefined {
  const words = wordsOf(task, now, locale);
  if (task.cron === undefined) return words;
  const written = t('scheduled.diff.expression', { expression: task.cron });
  if (words === undefined) return written;
  return timeless(words) ? `${words}, ${written}` : words;
}

// ---------- the last run ----------

export interface ResultMark {
  text: string;
  tone: 'failed' | 'stopped' | 'unknown' | 'action' | 'fine';
  /** Known, but with no word on how it went: said in plain text, with no mark. */
  plain?: true;
}

/** The word a run's report gives it. Only a report gives one. */
export function reportMark(word: ReportWord): ResultMark {
  if (word === 'done') return { text: t('scheduled.result.done'), tone: 'fine' };
  if (word === 'nothing') return { text: t('scheduled.result.nothing'), tone: 'fine' };
  if (word === 'check') return { text: t('scheduled.result.check'), tone: 'action' };
  return { text: t('scheduled.result.failed'), tone: 'failed' };
}

/**
 * For a task of no org: it is on and had at least two planned times since its last run. The zone of the expression is not
 * established: the smaller count holds. A task of the org has main's `missing` instead.
 */
export function laterRunsMissing(task: ScheduledTaskFacts, now: Date): boolean {
  const last = time(task.lastRun?.startedAt);
  if (task.enabled !== true || task.cron === undefined || Number.isNaN(last)) return false;
  const cron = parseCron(task.cron);
  return cron !== null && (['utc', 'local'] as const).every((zone) => planned(cron, zone, last, now.getTime() - LATE_MS, 2).length >= 2);
}

const dayOf = (iso: string | undefined, now: Date, locale: string): string => {
  const at = new Date(time(iso));
  return formatDayMonth(at, 'long', at.getFullYear() !== now.getFullYear(), locale);
};

export const staleText = (lastRun: string | undefined, now: Date, locale: string): string => t('scheduled.result.stale', { date: dayOf(lastRun, now, locale) });

/** The words of a run not found, on the card and in the detail. */
export function missingWords(name: string | undefined, { first, count, after }: ScheduledMissing, now: Date, locale: string = intlLocale()): { title: string; body: string } {
  return count > 1 && after !== undefined
    ? { title: t('scheduled.missing.many', { name: nameOf({ name }), date: dayOf(after, now, locale) }), body: t('scheduled.missing.manyBody') }
    : { title: t('scheduled.missing.one', { name: nameOf({ name }), when: whenText(new Date(first), now, locale) }), body: t('scheduled.missing.oneBody') };
}

/** When something was read, as a time of today or with its day. */
export const readTime = (readAt: string, now: Date, locale: string = intlLocale()): string => {
  const read = new Date(readAt);
  return sameDay(read, now) ? formatTime(read, locale) : formatDayMonthTime(read, locale);
};

/** What the last run gave; null when there is nothing to say. */
export function resultOf(task: ScheduledTaskFacts & { readAt: string | null; switchedOn?: true; missing?: ScheduledMissing }, now: Date, locale: string = intlLocale()): ResultMark | null {
  // A deleted task that is on again says that, in place of its last result.
  if (task.switchedOn) return { text: t('scheduled.result.switchedOn'), tone: 'action' };
  const mark = lastResult(task, now, locale);
  const { missing } = task;
  if (mark?.tone !== 'failed' && mark?.tone !== 'action' && missing) {
    return { text: missing.after === undefined ? t('scheduled.result.unconfirmed') : staleText(missing.after, now, locale), tone: 'unknown' };
  }
  return mark;
}

const notKnown = (): ResultMark => ({ text: t('scheduled.connector.unknown'), tone: 'unknown' });

function lastResult(task: ScheduledTaskFacts & { readAt: string | null }, now: Date, locale: string): ResultMark | null {
  const unconfirmed: ResultMark = { text: t('scheduled.result.unconfirmed'), tone: 'unknown' };
  if (!task.lastRun) {
    const passed = (v: string | undefined) => now.getTime() - time(v) > LATE_MS;
    const due = (task.enabled === true && (passed(task.once) || passed(task.nextRun))) || (task.endedReason === 'run_once_fired' && passed(task.once));
    return due ? unconfirmed : null;
  }
  switch (outcomeOf(task.lastRun.status)) {
    case 'finished': {
      const word = task.lastRun.report?.word;
      return word ? reportMark(word) : { text: t('scheduled.result.finished'), tone: 'unknown', plain: true };
    }
    case 'failed':
      return { text: t('scheduled.result.failed'), tone: 'failed' };
    case 'stopped':
      return { text: t('scheduled.result.stopped'), tone: 'stopped' };
    case 'running': {
      if (task.readAt === null) return task.lastRun.session ? notKnown() : unconfirmed;
      return { text: t('scheduled.result.wasRunning', { time: readTime(task.readAt, now, locale) }), tone: 'unknown' };
    }
    default:
      // A run that has a session exists: only its state is not known.
      return task.lastRun.session ? notKnown() : unconfirmed;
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

export function nextText(task: ScheduledTaskFacts, now: Date, locale: string): string | undefined {
  const next = time(task.nextRun);
  if (task.enabled !== true || task.cron === undefined || !(next >= now.getTime())) return undefined;
  return t('scheduled.next', { when: whenText(new Date(next), now, locale) });
}

const named = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const byName = (a: { name?: string }, b: { name?: string }): number => nameOf(a).localeCompare(nameOf(b));
/** Unknown times go last. */
const byTime = (a: number, b: number): number => (Number.isNaN(a) ? (Number.isNaN(b) ? 0 : 1) : Number.isNaN(b) ? -1 : a - b);

/** `current` is false for facts that may be old: they give no next run. */
function ownRow(task: ScheduledOwnTask, current: boolean, now: Date, locale: string): OwnRow {
  return named<OwnRow>({
    id: task.id,
    name: task.name,
    owner: task.owner,
    frequency: whenLabel(task, now, locale) ?? task.when,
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
        frequency: whenLabel(task, now, locale),
        next: current ? nextText(task, now, locale) : undefined,
        lastRun: missing ? staleText(task.lastRun?.startedAt, now, locale) : Number.isNaN(last) ? undefined : t('scheduled.lastRun', { when: whenText(new Date(last), now, locale) }),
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
  // Only a whole reading may say there is nothing. One with pages left unread is still a reading.
  const incomplete = data.reason === 'morePages';
  const current = (data.reason === null || incomplete) && data.readAt !== null && data.others !== null;
  const kind = !current ? 'failed' : !incomplete && data.own.length === 0 && data.gone.length === 0 && !data.recordUnread && !data.otherAccount ? 'empty' : 'list';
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
    notices: [...(incomplete ? [t('scheduled.incomplete')] : []), ...data.gone.map((name) => t('scheduled.gone', { name: nameOf({ name }) }))],
  });
}
