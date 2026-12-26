// What one opened task says: its runs, what it does and what changed since it was approved. Pure.
// What is set on Claude is said only when it was read back; what the task is asked to do comes from the org's record.
import { formatDate, formatDayMonthTime, formatTime, localTimeZone } from '../shared/format';
import type { ScheduledChange, ScheduledRun, ScheduledTaskView } from '../shared/scheduled';
import { REMOVED_TOOLS, type ScheduledOwnerRules, type ScheduledPlanCard } from '../shared/scheduled-plan';
import { connectorStateText } from './scheduled-create-logic';
import { LATE_MS, outcomeOf } from '../shared/scheduled-rules';
import { frequencyOf, parseCron, planned, recordWhen, sameDay, time, timeless } from '../shared/scheduled-when';
import type { HeldReport, RunReport } from '../shared/scheduled-report';
import { intlLocale, t, tn } from '../shared/strings';
import { reportMark, wordsOf, type ResultMark } from './scheduled-logic';

export interface RunLine {
  id: string;
  when: string;
  tone: ResultMark['tone'];
  label: string;
  /** Set for a run that is not confirmed: it says so and sends to Claude. */
  note?: string;
  /** Claude's page of the run. */
  url?: string;
  /** What its final message gave: the run's own text. */
  held?: HeldReport;
  /** The org's record holds the run; `when`: when the app recorded it, if it did. */
  recorded?: { when?: string };
}

/** Day and time, with the year when it is not this one. */
function dayTime(at: Date, now: Date, locale: string): string {
  if (at.getFullYear() === now.getFullYear()) return formatDayMonthTime(at, locale);
  return t('format.dateTime', { date: formatDate(at, locale), time: formatTime(at, locale) });
}

/** Only an https address on claude.ai is a link. */
function claudeLink(url: string | undefined): string | undefined {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' && u.hostname === 'claude.ai' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

const unconfirmed = (id: string, at: Date, now: Date, locale: string): RunLine => ({
  id,
  when: dayTime(at, now, locale),
  tone: 'unknown',
  label: t('scheduled.result.unconfirmed'),
  // The time alone only for today: another day would read as today's.
  note: t('scheduled.runs.unconfirmed', { time: sameDay(at, now) ? formatTime(at, locale) : dayTime(at, now, locale) }),
});

function runLine(run: ScheduledRun, readAt: string | null, now: Date, locale: string): RunLine {
  const at = new Date(time(run.startedAt));
  const id = run.session ?? run.startedAt!;
  const line = (tone: RunLine['tone'], label: string): RunLine => {
    const url = claudeLink(run.url);
    const kept = run.recorded?.at;
    const recorded = run.recorded ? { recorded: kept ? { when: dayTime(new Date(kept), now, locale) } : {} } : {};
    return { id, when: dayTime(at, now, locale), tone, label, ...(url ? { url } : {}), ...(run.report ? { held: run.report.held } : {}), ...recorded };
  };
  // A run that has a session exists: only its state is not known.
  const unsaid = () => (run.session === undefined ? unconfirmed(id, at, now, locale) : line('unknown', t('scheduled.connector.unknown')));
  switch (outcomeOf(run.status)) {
    case 'finished': {
      const mark = run.report?.word ? reportMark(run.report.word) : null;
      return mark ? line(mark.tone, mark.text) : line('unknown', t('scheduled.result.finished'));
    }
    case 'failed':
      return line('failed', t('scheduled.result.failed'));
    case 'stopped':
      return line('stopped', t('scheduled.result.stopped'));
    case 'running': {
      if (readAt === null) return unsaid();
      const read = new Date(readAt);
      return line('unknown', t('scheduled.result.wasRunning', { time: sameDay(read, now) ? formatTime(read, locale) : dayTime(read, now, locale) }));
    }
    default:
      return unsaid();
  }
}

/** Newest first. With no run at all, a planned time that has passed is one line that is not confirmed. */
export function runLines({ task, runs }: ScheduledTaskView, now: Date, locale: string = intlLocale()): RunLine[] {
  const seen = runs.filter((r) => !Number.isNaN(time(r.startedAt)));
  if (seen.length > 0 || task.lastRun) return seen.map((r) => runLine(r, task.readAt, now, locale));
  const passed = (v: string | undefined): boolean => now.getTime() - time(v) > LATE_MS;
  const fired = task.enabled === true || task.endedReason === 'run_once_fired';
  const missed = fired && passed(task.once) ? task.once : task.enabled === true && passed(task.nextRun) ? task.nextRun : undefined;
  return missed === undefined ? [] : [unconfirmed(missed, new Date(time(missed)), now, locale)];
}

// ---------- what a run reported ----------

/** A date, or a date and time, as the report writes it. With no zone it is read as local. */
function reportDate(text: string, now: Date, locale: string): string {
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  if (day) return formatDate(new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])), locale);
  const at = new Date(text);
  // The format lets through seconds and zones no clock has: those are shown as written.
  return Number.isNaN(at.getTime()) ? text : dayTime(at, now, locale);
}

export interface ReportedSection {
  id: 'read' | 'changed' | 'left' | 'unsure' | 'asks';
  label: string;
  items: { id: string; text: string }[];
  emptyLabel?: string;
}

/** The counts and lines of a report, all plain text: the place changed is written out, never a link. */
export function reportSections(report: RunReport, now: Date, locale: string = intlLocale()): ReportedSection[] {
  const section = (id: ReportedSection['id'], label: string, ...texts: (string | null)[]): ReportedSection => ({
    id,
    label,
    items: texts.filter((x): x is string => x !== null).map((text, i) => ({ id: String(i), text })),
  });
  const { read, period, changed, skipped, unsure, where, proposes } = report;
  return [
    section('read', t('scheduled.runs.read'), tn('scheduled.report.readFrom', read, { from: reportDate(period.from, now, locale), to: reportDate(period.to, now, locale) })),
    ...(changed > 0 ? [section('changed', t('scheduled.runs.changed'), tn('scheduled.report.changes', changed), where)] : []),
    ...(skipped > 0 ? [section('left', t('scheduled.runs.left'), tn('scheduled.report.items', skipped))] : []),
    { ...section('unsure', t('scheduled.runs.unsure'), unsure > 0 ? tn('scheduled.report.items', unsure) : null), emptyLabel: t('scheduled.nothing') },
    ...(proposes === null ? [] : [section('asks', t('scheduled.report.asks'), proposes)]),
  ];
}

// ---------- what it does ----------

/** What is said under the one in charge about that department's rules; nothing when there is nothing to say. */
export const ownerRulesNote = (rules: ScheduledOwnerRules | undefined, owner: string): string | undefined => (rules === undefined ? undefined : t(`scheduled.owner.${rules}`, { owner }));

export interface Row {
  id: string;
  label: string;
  value?: string | string[];
  detail?: string;
  /** A line with the warning mark. */
  warning?: string;
  lines?: { id: string; text: string; state: string }[];
  action?: { label: string; accessibleName?: string; onClick(): void };
}
export interface Group {
  id: 'set' | 'asked';
  title: string;
  items: Row[];
  notes: string[];
}

/** "Rome" of "Europe/Rome". */
const city = (): string => (localTimeZone().split('/').pop() ?? '').replace(/_/g, ' ');

/** Never absent: what is approved says its schedule, as written when the words cannot say it or carry no time. */
export function whenRow(task: Pick<ScheduledTaskView['task'], 'cron' | 'once' | 'nextRun' | 'time' | 'owner' | 'id' | 'readAt'>, now: Date, locale: string): Row {
  const row = { id: 'when', label: t('scheduled.plan.when') };
  const late = t('scheduled.plan.late');
  const words = wordsOf(task, now, locale);
  const written = task.cron === undefined ? undefined : t('scheduled.diff.expression', { expression: task.cron });
  const noWords = t('scheduled.plan.whenNoWords');
  if (words === undefined) {
    if (written === undefined) return { ...row, value: t('scheduled.connector.unknown'), warning: t('scheduled.plan.unsaid') };
    return { ...row, value: written, detail: late, warning: noWords };
  }
  // Words with no time take no time zone.
  if (timeless(words) && written !== undefined) return { ...row, value: [words, written], detail: late, warning: noWords };
  return { ...row, value: `${words}, ${t('scheduled.zone', { city: city() })}`, detail: late };
}

export function whatGroups(detail: ScheduledTaskView, account: string | null, now: Date, locale: string = intlLocale()): Group[] {
  const { task, matches, stated, approvedAccount, orgRepo } = detail;
  const read = task.readAt !== null;
  const connectors = read ? task.connectors : undefined;
  // The read did not say: it may have some.
  const connectorsUnsaid = read && task.connectors === undefined;
  const mayUseConnectors = connectorsUnsaid || !!connectors?.length;
  const unknown = t('scheduled.connector.unknown');
  const set: Row[] = [];
  const setNotes: string[] = [];
  if (read) {
    set.push({ id: 'runsOn', label: t('scheduled.plan.runsOn'), value: t('scheduled.plan.runsOnClaude') });
    // Main says when its one repository is the org's: it is never guessed here.
    if (orgRepo) set.push({ id: 'knows', label: t('scheduled.plan.knows'), value: t('scheduled.plan.knowsOrg'), detail: t('scheduled.plan.knowsAsOf'), ...(mayUseConnectors ? { warning: t('scheduled.plan.knowsSharedWarn') } : {}) });
    else if (matches === true && task.repositories?.length === 0) set.push({ id: 'knows', label: t('scheduled.plan.knows'), value: t('scheduled.plan.knowsInstructions') });
    if (task.repositories?.length) set.push({ id: 'repositories', label: t('scheduled.diff.repositories'), value: task.repositories.map((name) => name || unknown) });
    set.push(whenRow(task, now, locale));
    // Only "none" is proved to hold on Claude; a list of connectors goes with what it is asked.
    if (matches === true && connectors?.length === 0) set.push({ id: 'uses', label: t('scheduled.plan.uses'), value: t('scheduled.plan.usesNone') });
    const email = approvedAccount === 'other' ? t('scheduled.anotherAccount') : account;
    if (email) set.push({ id: 'account', label: t('scheduled.plan.account'), value: email });
    if (mayUseConnectors) setNotes.push(t('scheduled.plan.actsAsYou'), t('scheduled.plan.othersData'));
  }

  const asked: Row[] = [];
  if (connectors?.length) {
    // The app does not check a connector's state: one line says so for all of them.
    asked.push({ id: 'uses', label: t('scheduled.plan.uses'), lines: connectors.map((name, i) => ({ id: String(i), text: name || unknown, state: unknown })), warning: t('scheduled.connector.unknownWarn') });
  } else if (connectorsUnsaid) {
    asked.push({ id: 'uses', label: t('scheduled.plan.uses'), value: unknown, warning: t('scheduled.plan.unsaid') });
  }
  if (read && task.repositories === undefined) asked.push({ id: 'repositories', label: t('scheduled.diff.repositories'), value: unknown, warning: t('scheduled.plan.unsaid') });
  for (const [key, label] of [['reads', 'scheduled.plan.reads'], ['updates', 'scheduled.plan.updates'], ['never', 'scheduled.plan.never'], ['ifUnsure', 'scheduled.plan.unsure']] as const) {
    const value = stated[key];
    if (value !== undefined) asked.push({ id: key, label: t(label), value });
  }
  const askedNotes = [
    t(mayUseConnectors ? 'scheduled.plan.askedNoteAlt' : 'scheduled.plan.askedNote'),
    ...(orgRepo ? [t('scheduled.plan.askedNoteOrg'), t('scheduled.plan.orgRules')] : [t(task.repositories?.length ? 'scheduled.plan.repoRules' : 'scheduled.plan.onlyThese')]),
  ];

  return [
    ...(set.length > 0 ? [{ id: 'set' as const, title: t('scheduled.plan.onClaude'), items: set, notes: setNotes }] : []),
    { id: 'asked', title: t('scheduled.plan.asked'), items: asked, notes: askedNotes },
  ];
}

interface PlanRows {
  /** The name of the one in charge. */
  owner?: string;
  /** Makes a summary with the other value of what it knows; none: no link. */
  onChangeKnows?(): void;
}

/**
 * The rows of a task that is not created yet, all from the card main made: what is set on Claude, then what it is asked to
 * do. The row `text` is shown whole, line breaks kept.
 */
export type PlanSource = Pick<ScheduledPlanCard, 'scope' | 'stated' | 'account' | 'task' | 'like'> & { input: Pick<ScheduledPlanCard['input'], 'owner' | 'what' | 'reads' | 'updates'> };

export function planGroups(card: PlanSource, now: Date, locale: string = intlLocale(), { owner = '', onChangeKnows }: PlanRows = {}): Group[] {
  const { input, scope, stated, account } = card;
  const task = { ...card.task, owner: input.owner, readAt: now.toISOString() };
  const org = scope.knows === 'org';
  const connectors = scope.connectors;
  const unknown = t('scheduled.connector.unknown');
  // Others write what it reads and see what it writes.
  const mixes = scope.shared && scope.readsOthers;

  const knows: Row = {
    id: 'knows',
    label: t('scheduled.plan.knows'),
    ...(org
      ? { value: t('scheduled.plan.knowsOrg'), detail: t('scheduled.plan.knowsAsOf'), ...(mixes ? { warning: t('scheduled.plan.knowsSharedWarn') } : {}) }
      : { value: t('scheduled.plan.knowsInstructions'), ...(mixes ? { detail: t('scheduled.plan.knowsShared') } : {}) }),
    ...(onChangeKnows ? { action: { label: t('scheduled.plan.knowsChange'), accessibleName: t('scheduled.plan.knowsChangeName'), onClick: onChangeKnows } } : {}),
  };
  const uses: Row = {
    id: 'uses',
    label: t('scheduled.plan.uses'),
    ...(connectors.length
      ? {
          lines: connectors.map((c) => ({ id: c.id, text: c.name, state: connectorStateText(c.state, owner) })),
          ...(connectors.some((c) => c.state === 'unknown') ? { warning: t('scheduled.connector.unknownWarn') } : {}),
        }
      : { value: t('scheduled.plan.usesNone') }),
  };
  const set: Row[] = [
    { id: 'runsOn', label: t('scheduled.plan.runsOn'), value: t('scheduled.plan.runsOnClaude') },
    knows,
    ...(task.repositories?.length ? [{ id: 'repositories', label: t('scheduled.diff.repositories'), value: task.repositories.map((name) => name || unknown) }] : []),
    whenRow(task, now, locale),
    uses,
    // Said only when the request itself removes every one of them.
    ...(Object.values(REMOVED_TOOLS).flat().every((tool) => task.blockedTools?.includes(tool)) ? [{ id: 'tools', label: t('scheduled.diff.tools'), value: t('scheduled.diff.toolsOff') }] : []),
    ...(account ? [{ id: 'account', label: t('scheduled.plan.account'), value: account }] : []),
  ];

  /** Not stated, with a connector, is not known; with none there is nothing to say. */
  const place = (id: 'reads' | 'updates', value: string | undefined, nothing?: string): Row[] => {
    const said = value === undefined ? (connectors.length ? unknown : undefined) : value || nothing;
    return said === undefined ? [] : [{ id, label: t(`scheduled.plan.${id}`), value: said }];
  };
  const asked: Row[] = [
    // Slot (c), the report: a row of this group.
    { id: 'text', label: t('scheduled.create.text'), value: input.what },
    ...place('reads', input.reads),
    ...place('updates', input.updates, t('scheduled.plan.noUpdate')),
    { id: 'never', label: t('scheduled.plan.never'), value: stated.never },
    { id: 'ifUnsure', label: t('scheduled.plan.unsure'), value: stated.ifUnsure },
  ];

  return [
    {
      id: 'set',
      title: t('scheduled.plan.onClaude'),
      items: set,
      notes: [
        ...(connectors.length || org ? [t('scheduled.plan.actsAsYou')] : []),
        ...(connectors.length ? [t('scheduled.plan.othersData')] : []),
        ...(card.like === undefined ? [] : [t('scheduled.create.like', { like: card.like })]),
      ],
    },
    {
      id: 'asked',
      title: t('scheduled.plan.asked'),
      items: asked,
      // With a connector, that the others are closed is not proved.
      notes: [t(connectors.length ? 'scheduled.plan.askedNoteAlt' : 'scheduled.plan.askedNote'), ...(org ? [t('scheduled.plan.askedNoteOrg'), t('scheduled.plan.orgRules')] : [t('scheduled.plan.onlyThese')])],
    },
  ];
}

/** "Approved on 14 Dec 2026"; undefined when the day is not a day. */
export function approvedText(day: string | undefined, locale: string = intlLocale()): string | undefined {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day ?? '');
  return m ? t('scheduled.approvedOn', { date: formatDate(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), locale) }) : undefined;
}

// ---------- what changed ----------

export interface ChangeRow {
  id: 'instructions' | 'when' | 'connectors' | 'repositories' | 'tools';
  label: string;
  now: string | string[];
  approved: string | string[];
  detail?: string;
}

type Schedule = { cron?: string; once?: string; nextRun?: string };

/** The next run of `approved` as Claude would count it, taken from the zone in which `now.nextRun` falls. */
function nextOf(approved: string, now: Schedule): string | undefined {
  const next = time(now.nextRun);
  const [was, is] = [parseCron(approved), parseCron(now.cron ?? '')];
  if (!was || !is || Number.isNaN(next)) return undefined;
  const zone = (['utc', 'local'] as const).find((z) => planned(is, z, next - LATE_MS / 2 - 1, next, 60).length > 0);
  return zone && planned(was, zone, next - 1, next + 400 * 24 * LATE_MS, 1)[0]?.toISOString();
}

function scheduleText(s: Schedule, now: Date, locale: string): string {
  if (s.cron === undefined) return frequencyOf(s, now, locale) ?? t('scheduled.diff.notShown');
  return recordWhen(s, now) ?? t('scheduled.diff.expression', { expression: s.cron });
}

export function changeRows(change: ScheduledChange, now: Date, locale: string = intlLocale()): ChangeRow[] {
  const rows: ChangeRow[] = [];
  const text = (v: string | null): string => v ?? t('scheduled.diff.notShown');
  if (change.instructions) rows.push({ id: 'instructions', label: t('scheduled.plan.asked'), now: text(change.instructions.now), approved: text(change.instructions.approved) });
  if (change.when) {
    const { now: is, approved } = change.when;
    const nextRun = approved.cron === undefined ? undefined : nextOf(approved.cron, is);
    rows.push({ id: 'when', label: t('scheduled.plan.when'), now: scheduleText(is, now, locale), approved: scheduleText({ ...approved, ...(nextRun ? { nextRun } : {}) }, now, locale) });
  }
  if (change.connectors) {
    const list = (names: string[]) => (names.length > 0 ? names.map((n) => n || t('scheduled.connector.unknown')) : t('scheduled.plan.usesNone'));
    rows.push({ id: 'connectors', label: t('scheduled.plan.uses'), now: list(change.connectors.now), approved: list(change.connectors.approved), ...(change.connectors.address ? { detail: t('scheduled.diff.address') } : {}) });
  }
  if (change.repositories) {
    const list = (names: string[]) => (names.length > 0 ? names.map((n) => n || t('scheduled.connector.unknown')) : t('scheduled.diff.none'));
    rows.push({ id: 'repositories', label: t('scheduled.diff.repositories'), now: list(change.repositories.now), approved: list(change.repositories.approved) });
  }
  if (change.tools) rows.push({ id: 'tools', label: t('scheduled.diff.tools'), now: t('scheduled.diff.toolsOpen'), approved: t('scheduled.diff.toolsOff') });
  return rows;
}
