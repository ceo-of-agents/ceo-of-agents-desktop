// The chat timeline: topics (one per chapter) placed into periods, newest first. Pure: no DOM, no clock (`today` is an input).
// All dates are local calendar dates as 'YYYY-MM-DD' strings; everything is computed from the parts of the string.
import { localDayOf, isRealDate, type BackfillChapter, type Chapter } from './chapters';
import { own } from './own';
import type { PeriodSummaries } from './periods';
import { t, type TimelineLocale } from './strings';
import {
  composedSummary, countText, fmtRange, monthName, periodMeta, quarterName, railAriaLabel, railLabel, upToName, upToSummary, weekRangeName,
  yearName, yearSpan, type RailNode,
} from './timeline-format';
import type { ThreadEntry } from './types';

// ---------- topics ----------

export interface TimelineTopic {
  id: string;
  title: string;
  /** First local day of an entry of the topic, YYYY-MM-DD. */
  start: string;
  /** Last local day of an entry of the topic. */
  end: string;
  line?: string;
  lineAsOf?: string;
  resumedFrom?: string;
  startEntryId: string | null;
}

/** The topics of a chat: one per chapter. Days come from the entries the chapter owns (all its segments), else from the card's dates. Never uses a summary. */
export function topicsFromChapters(chapters: Chapter[], entries: ThreadEntry[], owners: ReadonlyMap<string, string>, backfill: BackfillChapter[]): TimelineTopic[] {
  const first = new Map<string, string>();
  const last = new Map<string, string>();
  for (const e of entries) {
    const slug = owners.get(e.id);
    if (!slug) continue;
    const day = localDayOf(e.time);
    if (!day) continue;
    if (!first.has(slug) || day < (first.get(slug) as string)) first.set(slug, day);
    if (!last.has(slug) || day > (last.get(slug) as string)) last.set(slug, day);
  }
  const backfillBySlug = new Map<string, BackfillChapter>();
  for (const b of backfill) if (!backfillBySlug.has(b.slug)) backfillBySlug.set(b.slug, b);

  const out: TimelineTopic[] = [];
  const pendingResume: Array<string | undefined> = [];
  for (const c of chapters) {
    let start = first.get(c.slug);
    let end = last.get(c.slug);
    if (!start || !end) {
      if (c.segments.length > 0) {
        start = localDayOf(c.firstTime);
        end = localDayOf(c.lastTime);
      } else {
        const opened = isRealDate(c.card?.opened) ? c.card?.opened : undefined;
        const updated = isRealDate(c.card?.updated) ? c.card?.updated : undefined;
        start = opened ?? updated;
        end = updated ?? opened;
      }
    }
    if (!start || !end) continue;
    // Card dates only ever move the last day later (a reused card keeps an old `opened`); a missing or invalid date is skipped.
    for (const d of [c.card?.updated, c.card?.lineAsOf]) if (isRealDate(d) && d > end) end = d;
    if (end < start) [start, end] = [end, start];
    const card = c.card;
    const bf = backfillBySlug.get(c.slug);
    const useCard = card?.line !== undefined;
    const line = useCard ? card?.line : bf?.line;
    const lineAsOf = useCard ? card?.lineAsOf : bf?.lineAsOf;
    const topic: TimelineTopic = { id: c.slug, title: c.title, start, end, startEntryId: c.startEntryId };
    if (line) {
      topic.line = line;
      if (lineAsOf) topic.lineAsOf = lineAsOf;
    }
    out.push(topic);
    pendingResume.push(card?.resumedFrom ?? bf?.resumedFrom);
  }
  const ids = new Set(out.map((t) => t.id));
  out.forEach((t, i) => {
    const r = pendingResume[i];
    if (r && r !== t.id && ids.has(r)) t.resumedFrom = r;
  });
  return out;
}

/** True exactly when the topic has a line and a line date and the topic's last activity is after that date. */
export function isLineStale(topic: Pick<TimelineTopic, 'line' | 'lineAsOf' | 'end'>): boolean {
  return !!topic.line && !!topic.lineAsOf && topic.end > topic.lineAsOf;
}

// ---------- the tree ----------

export type TimelineKind = 'week' | 'month' | 'quarter' | 'year' | 'upTo';

export type TimelineChildren =
  /** `topics` are the rows shown; `hiddenTopics` (a week of more than 7 topics: 6 are shown) wait behind "and N more". `hiddenCount === hiddenTopics.length`. */
  | { type: 'topics'; topics: TimelineTopic[]; hiddenTopics: TimelineTopic[]; hiddenCount: number }
  | { type: 'periods'; nodes: TimelineNode[] };

export interface TimelineNode {
  id: string;
  kind: TimelineKind;
  /** The full display name. */
  name: string;
  /** First and last calendar day of the period (a week row in a month is clamped to the month; "up to" spans its folded years). */
  from: string;
  to: string;
  /** Every topic under the node, hidden ones included. */
  topicCount: number;
  /** The dates `meta` starts with, when it names them. */
  span: string | null;
  /** "[span, ]N topics". */
  meta: string;
  summary: string;
  /** Top level only. */
  rail?: { lines: [string] | [string, string] };
  /** Top level only. */
  ariaLabel?: string;
  children: TimelineChildren;
  openByDefault?: boolean;
}

export const MAX_ROWS = 7;
export const MAX_TOP_ROWS = 6;
export const WEEK_SHOWN = 6;

// ----- dates -----

const DAY_MS = 86400000;
const dayNum = (day: string): number => {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};
const numDay = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
const mondayNum = (n: number): number => n - ((n + 3) % 7);
const pad = (n: number): string => String(n).padStart(2, '0');
const ym = (y: number, m0: number): string => `${y}-${pad(m0 + 1)}`;
const monthFirst = (y: number, m0: number): string => `${ym(y, m0)}-01`;
const monthLast = (y: number, m0: number): string => numDay(Date.UTC(y, m0 + 1, 0) / DAY_MS);
const yearOf = (day: string): number => Number(day.slice(0, 4));
const m0Of = (day: string): number => Number(day.slice(5, 7)) - 1;

/** The Monday of the ISO week of `day`. */
export function weekMonday(day: string): string {
  return numDay(mondayNum(dayNum(day)));
}

/** The ISO week key 'YYYY-Www' of a day (the ISO week-year: 2027-01-01 is in 2026-W53). */
export function isoWeekKey(day: string): string {
  const thursday = mondayNum(dayNum(day)) + 3;
  const y = new Date(thursday * DAY_MS).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(y, 0, 1) / DAY_MS) / 7) + 1;
  return `${y}-W${pad(week)}`;
}

export const monthKey = (y: number, m0: number): string => ym(y, m0);
export const quarterKey = (y: number, q: number): string => `${y}-Q${q}`;

// ----- ordering -----

/** Topics in a list: last activity newest first, then start newest first, then title (and id, so the order is total). */
export function compareTopics(a: TimelineTopic, b: TimelineTopic): number {
  if (a.end !== b.end) return a.end < b.end ? 1 : -1;
  if (a.start !== b.start) return a.start < b.start ? 1 : -1;
  return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// ----- building -----

interface Ctx {
  today: string;
  todayYear: number;
  todayMonth: number;
  locale: TimelineLocale;
  periods?: PeriodSummaries;
}

type MonthMap = Map<number, TimelineTopic[]>;

const sortedTopics = (topics: TimelineTopic[]): TimelineTopic[] => [...topics].sort(compareTopics);

function summaryOf(ctx: Ctx, topics: TimelineTopic[], key: string | null, from: string, to: string): string {
  if (key && ctx.periods && !(from <= ctx.today && ctx.today <= to)) {
    const s = own(ctx.periods.summaries, key);
    if (s && s.text) return s.text;
  }
  return composedSummary(sortedTopics(topics).map((t) => t.title));
}

function decorate(ctx: Ctx, node: TimelineNode, rail: RailNode | null): TimelineNode {
  if (rail) {
    node.rail = railLabel(rail, ctx.todayYear, ctx.locale);
    node.ariaLabel = railAriaLabel(node.name, node.topicCount);
  }
  return node;
}

function topicsChildren(topics: TimelineTopic[]): TimelineChildren {
  const sorted = sortedTopics(topics);
  if (sorted.length <= MAX_ROWS) return { type: 'topics', topics: sorted, hiddenTopics: [], hiddenCount: 0 };
  return { type: 'topics', topics: sorted.slice(0, WEEK_SHOWN), hiddenTopics: sorted.slice(WEEK_SHOWN), hiddenCount: sorted.length - WEEK_SHOWN };
}

interface WeekOpts {
  id: string;
  name: string;
  /** Display range (clamped to a month for a week row inside a month). */
  from: string;
  to: string;
  monday: string;
  /** This week is never summarised by a written text. */
  composedOnly?: boolean;
  top: boolean;
}

function weekNode(ctx: Ctx, topics: TimelineTopic[], o: WeekOpts): TimelineNode {
  const sunday = numDay(dayNum(o.monday) + 6);
  const whole = o.from === o.monday && o.to === sunday;
  const key = !o.composedOnly && whole ? isoWeekKey(o.monday) : null;
  const span = o.top ? fmtRange(o.monday, sunday, ctx.locale) : null;
  const node: TimelineNode = {
    id: o.id,
    kind: 'week',
    name: o.name,
    from: o.from,
    to: o.to,
    topicCount: topics.length,
    span,
    meta: periodMeta(span, topics.length),
    summary: summaryOf(ctx, topics, key, o.monday, sunday),
    children: topicsChildren(topics),
  };
  return decorate(ctx, node, o.top ? { kind: 'week', start: o.monday } : null);
}

function monthNode(ctx: Ctx, y: number, m0: number, topics: TimelineTopic[], top: boolean): TimelineNode {
  const from = monthFirst(y, m0);
  const to = monthLast(y, m0);
  let children: TimelineChildren;
  if (topics.length <= MAX_ROWS) {
    children = topicsChildren(topics);
  } else {
    const byWeek = new Map<string, TimelineTopic[]>();
    for (const t of topics) {
      const mon = weekMonday(t.end);
      const list = byWeek.get(mon);
      if (list) list.push(t);
      else byWeek.set(mon, [t]);
    }
    const nodes = [...byWeek.keys()]
      .sort()
      .reverse()
      .map((mon, i) => {
        const wf = mon < from ? from : mon;
        const sun = numDay(dayNum(mon) + 6);
        const wt = sun > to ? to : sun;
        const n = weekNode(ctx, byWeek.get(mon) as TimelineTopic[], { id: `month:${ym(y, m0)}/week:${mon}`, name: weekRangeName(wf, wt, ctx.locale), from: wf, to: wt, monday: mon, top: false });
        if (i === 0) n.openByDefault = true;
        return n;
      });
    children = { type: 'periods', nodes };
  }
  const node: TimelineNode = {
    id: `month:${ym(y, m0)}`,
    kind: 'month',
    name: monthName(y, m0, ctx.todayYear, ctx.locale),
    from,
    to,
    topicCount: topics.length,
    span: null,
    meta: countText(topics.length),
    summary: summaryOf(ctx, topics, ym(y, m0), from, to),
    children,
  };
  return decorate(ctx, node, top ? { kind: 'month', year: y, m0 } : null);
}

const monthsDesc = (months: MonthMap): number[] => [...months.keys()].filter((m) => (months.get(m) as TimelineTopic[]).length > 0).sort((a, b) => b - a);
const flat = (months: MonthMap): TimelineTopic[] => [...months.values()].flat();

/** A bucket of one calendar quarter; a bucket holding a single non-empty month is shown as that month. */
function quarterNode(ctx: Ctx, y: number, q: number, months: MonthMap, top: boolean): TimelineNode {
  const ms = monthsDesc(months);
  if (ms.length === 1) return monthNode(ctx, y, ms[0], months.get(ms[0]) as TimelineTopic[], top);
  const topics = flat(months);
  const from = monthFirst(y, (q - 1) * 3);
  const to = monthLast(y, q * 3 - 1);
  const node: TimelineNode = {
    id: `quarter:${quarterKey(y, q)}`,
    kind: 'quarter',
    name: quarterName(y, ms[ms.length - 1], ms[0], ctx.locale),
    from,
    to,
    topicCount: topics.length,
    span: null,
    meta: countText(topics.length),
    summary: summaryOf(ctx, topics, quarterKey(y, q), from, to),
    children: { type: 'periods', nodes: ms.map((m) => monthNode(ctx, y, m, months.get(m) as TimelineTopic[], false)) },
  };
  return decorate(ctx, node, { kind: 'quarter', year: y, quarter: q });
}

function yearNode(ctx: Ctx, y: number, months: MonthMap, top: boolean): TimelineNode {
  const ms = monthsDesc(months);
  const topics = flat(months);
  let nodes: TimelineNode[];
  if (ms.length <= MAX_ROWS) {
    nodes = ms.map((m) => monthNode(ctx, y, m, months.get(m) as TimelineTopic[], false));
  } else {
    const byQuarter = new Map<number, MonthMap>();
    for (const m of ms) {
      const q = Math.floor(m / 3) + 1;
      if (!byQuarter.has(q)) byQuarter.set(q, new Map());
      (byQuarter.get(q) as MonthMap).set(m, months.get(m) as TimelineTopic[]);
    }
    nodes = [...byQuarter.keys()].sort((a, b) => b - a).map((q) => quarterNode(ctx, y, q, byQuarter.get(q) as MonthMap, false));
  }
  const from = `${y}-01-01`;
  const to = `${y}-12-31`;
  const span = yearSpan(ms[ms.length - 1], ms[0], ctx.locale);
  const node: TimelineNode = {
    id: `year:${y}`,
    kind: 'year',
    name: yearName(y),
    from,
    to,
    topicCount: topics.length,
    span,
    meta: periodMeta(span, topics.length),
    summary: summaryOf(ctx, topics, String(y), from, to),
    children: { type: 'periods', nodes },
  };
  return decorate(ctx, node, top ? { kind: 'year', year: y } : null);
}

interface YearEntry {
  year: number;
  months: MonthMap;
}

/** "Up to <year>": the folded years. More than 7 folded years nest again: the 6 newest, then one more "up to" row. Always composed. */
function upToNode(ctx: Ctx, years: YearEntry[], top: boolean): TimelineNode {
  const newestYear = years[0].year;
  const oldestYear = years[years.length - 1].year;
  const count = years.reduce((n, y) => n + flat(y.months).length, 0);
  const nodes =
    years.length <= MAX_ROWS
      ? years.map((y) => yearNode(ctx, y.year, y.months, false))
      : [...years.slice(0, MAX_ROWS - 1).map((y) => yearNode(ctx, y.year, y.months, false)), upToNode(ctx, years.slice(MAX_ROWS - 1), false)];
  const node: TimelineNode = {
    id: `upTo:${newestYear}`,
    kind: 'upTo',
    name: upToName(newestYear),
    from: `${oldestYear}-01-01`,
    to: `${newestYear}-12-31`,
    topicCount: count,
    span: null,
    meta: countText(count),
    summary: upToSummary(count, oldestYear, newestYear),
    children: { type: 'periods', nodes },
  };
  return decorate(ctx, node, top ? { kind: 'upTo', year: newestYear } : null);
}

type Unit =
  | { t: 'week'; which: 0 | 1; topics: TimelineTopic[] }
  | { t: 'month'; y: number; m0: number; topics: TimelineTopic[] }
  | { t: 'quarter'; y: number; q: number; months: MonthMap }
  | { t: 'year'; y: number; months: MonthMap };

function planUnits(weeks: Unit[], monthList: Array<{ y: number; m0: number; topics: TimelineTopic[] }>, M: number, Q: number, ctx: Ctx): Unit[] {
  const units: Unit[] = [...weeks];
  const age = (y: number, m0: number): number => ctx.todayYear * 12 + ctx.todayMonth - (y * 12 + m0);
  for (const m of monthList) {
    const a = age(m.y, m.m0);
    if (a <= M) {
      units.push({ t: 'month', ...m });
    } else if (a <= Q) {
      const q = Math.floor(m.m0 / 3) + 1;
      const last = units[units.length - 1];
      if (last && last.t === 'quarter' && last.y === m.y && last.q === q) last.months.set(m.m0, m.topics);
      else units.push({ t: 'quarter', y: m.y, q, months: new Map([[m.m0, m.topics]]) });
    } else {
      const last = units[units.length - 1];
      if (last && last.t === 'year' && last.y === m.y) last.months.set(m.m0, m.topics);
      else units.push({ t: 'year', y: m.y, months: new Map([[m.m0, m.topics]]) });
    }
  }
  return units;
}

function buildUnit(ctx: Ctx, u: Unit, mondays: [string, string]): TimelineNode {
  switch (u.t) {
    case 'week': {
      const monday = mondays[u.which];
      const sunday = numDay(dayNum(monday) + 6);
      return weekNode(ctx, u.topics, {
        id: `week:${isoWeekKey(monday)}`,
        name: t(u.which === 0 ? 'timeline.period.thisWeek' : 'timeline.period.lastWeek'),
        from: monday,
        to: sunday,
        monday,
        composedOnly: u.which === 0,
        top: true,
      });
    }
    case 'month':
      return monthNode(ctx, u.y, u.m0, u.topics, true);
    case 'quarter':
      return quarterNode(ctx, u.y, u.q, u.months, true);
    case 'year':
      return yearNode(ctx, u.y, u.months, true);
  }
}

/**
 * The top-level rows of the timeline, newest first: at most 6, built by the rules of the spec.
 * Placement rule: a topic sits once, in the period of its latest activity (`end`), never of its start. `end` is the last day of
 * an entry the chat log gives the topic, or the card's `updated` / `line_as_of`, whichever is latest, so a topic opened last
 * month and resumed today is shown today. `start` (the opening day) is kept for display only.
 * Same input and `today` always give the same output.
 */
export function buildTimeline(topics: TimelineTopic[], today: string, locale: TimelineLocale, periods?: PeriodSummaries): TimelineNode[] {
  const ctx: Ctx = { today, todayYear: yearOf(today), todayMonth: m0Of(today), locale, periods };
  const w0 = weekMonday(today);
  const w1 = numDay(dayNum(w0) - 7);
  const thisWeek: TimelineTopic[] = [];
  const lastWeek: TimelineTopic[] = [];
  const byMonth = new Map<string, { y: number; m0: number; topics: TimelineTopic[] }>();
  for (const t of topics) {
    if (t.end >= w0) thisWeek.push(t);
    else if (t.end >= w1) lastWeek.push(t);
    else {
      const key = t.end.slice(0, 7);
      const m = byMonth.get(key);
      if (m) m.topics.push(t);
      else byMonth.set(key, { y: yearOf(t.end), m0: m0Of(t.end), topics: [t] });
    }
  }
  const weeks: Unit[] = [];
  if (thisWeek.length) weeks.push({ t: 'week', which: 0, topics: thisWeek });
  if (lastWeek.length) weeks.push({ t: 'week', which: 1, topics: lastWeek });
  const monthList = [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([, v]) => v);

  let units: Unit[] | null = null;
  for (let M = 6; M >= 0 && !units; M--) {
    for (let Q = 12; Q >= M; Q--) {
      const plan = planUnits(weeks, monthList, M, Q, ctx);
      if (plan.length <= MAX_TOP_ROWS) {
        units = plan;
        break;
      }
    }
  }
  let nodes: TimelineNode[];
  if (units) {
    nodes = units.map((u) => buildUnit(ctx, u, [w0, w1]));
  } else {
    const plan = planUnits(weeks, monthList, 0, 0, ctx);
    const kept = plan.slice(0, MAX_TOP_ROWS - 1);
    const folded = plan.slice(MAX_TOP_ROWS - 1);
    nodes = kept.map((u) => buildUnit(ctx, u, [w0, w1]));
    // At (0, 0) everything older than this month is a year bucket, so the folded rows are years.
    nodes.push(upToNode(ctx, folded.filter((u): u is Extract<Unit, { t: 'year' }> => u.t === 'year').map((u) => ({ year: u.y, months: u.months })), true));
  }

  // The row that holds the newest topic opens by default.
  const newest = topics.length ? [...topics].sort(compareTopics)[0] : null;
  for (const n of nodes) n.openByDefault = false;
  if (newest) {
    const holder = nodes.find((n) => holds(n, newest.id));
    if (holder) holder.openByDefault = true;
  }
  return nodes;
}

function holds(node: TimelineNode, id: string): boolean {
  const c = node.children;
  if (c.type === 'topics') return c.topics.some((t) => t.id === id) || c.hiddenTopics.some((t) => t.id === id);
  return c.nodes.some((n) => holds(n, id));
}

// ---------- invariants (used by the tests) ----------

/** The ids of every topic in the tree, hidden ones included, in tree order. */
export function topicIdsInTree(nodes: TimelineNode[]): string[] {
  const out: string[] = [];
  const walk = (n: TimelineNode): void => {
    if (n.children.type === 'topics') out.push(...n.children.topics.map((t) => t.id), ...n.children.hiddenTopics.map((t) => t.id));
    else n.children.nodes.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

/** The length of the longest list in the tree; a week with hidden topics counts its shown rows plus the "and N more" row. */
export function maxListLength(nodes: TimelineNode[]): number {
  let max = nodes.length;
  const walk = (n: TimelineNode): void => {
    if (n.children.type === 'topics') max = Math.max(max, n.children.topics.length + (n.children.hiddenCount > 0 ? 1 : 0));
    else {
      max = Math.max(max, n.children.nodes.length);
      n.children.nodes.forEach(walk);
    }
  };
  nodes.forEach(walk);
  return max;
}

/** The "and N more topics" text of a week with hidden topics. */
export const moreTopicsText = (n: number): string => t('timeline.moreTopics', { count: n });

// ---------- filtering ----------

/**
 * The tree with only the topics in `shown`; null shows all and returns `nodes` itself. It prunes and does not build again, so the
 * periods, their ids and their names stay: a period with no topic left goes, the others count what is left, and a week splits its
 * rows from "and N more" again.
 */
export function filterTimeline(nodes: TimelineNode[], shown: ReadonlySet<string> | null): TimelineNode[] {
  if (!shown) return nodes;
  return nodes.flatMap((node): TimelineNode[] => {
    const c = node.children;
    let children: TimelineChildren;
    let count: number;
    if (c.type === 'topics') {
      const left = [...c.topics, ...c.hiddenTopics].filter((topic) => shown.has(topic.id));
      children = topicsChildren(left);
      count = left.length;
    } else {
      const inner = filterTimeline(c.nodes, shown);
      children = { type: 'periods', nodes: inner };
      count = inner.reduce((sum, n) => sum + n.topicCount, 0);
    }
    return count === 0 ? [] : [{ ...node, topicCount: count, meta: periodMeta(node.span, count), children }];
  });
}
