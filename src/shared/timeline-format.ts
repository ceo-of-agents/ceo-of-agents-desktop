// Pure formatting for the chat timeline. No DOM. Dates are local calendar dates as 'YYYY-MM-DD' strings;
// everything is computed from the parts of the string, never from the machine's time zone.
import { tl, tln, type TimelineLocale } from './strings';

const intlTag = (locale: TimelineLocale): string => (locale === 'it' ? 'it' : 'en-US');

function monthIntl(m0: number, locale: TimelineLocale, style: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(intlTag(locale), { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2001, m0, 1)));
}

export function monthShort(m0: number, locale: TimelineLocale): string {
  return monthIntl(m0, locale, 'short');
}

export function monthLong(m0: number, locale: TimelineLocale): string {
  return monthIntl(m0, locale, 'long');
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

interface Ymd {
  y: number;
  m0: number;
  d: number;
}

function parseDay(day: string): Ymd {
  const [y, m, d] = day.split('-').map(Number);
  return { y, m0: m - 1, d };
}

/** "9 dic", "7-10 dic", "28 nov-3 dic", "28 dic 2025-3 gen". */
export function fmtRange(start: string, end: string, locale: TimelineLocale): string {
  const a = parseDay(start);
  const b = parseDay(end);
  if (a.y === b.y && a.m0 === b.m0 && a.d === b.d) return `${a.d} ${monthShort(a.m0, locale)}`;
  if (a.y === b.y && a.m0 === b.m0) return `${a.d}-${b.d} ${monthShort(b.m0, locale)}`;
  const first = `${a.d} ${monthShort(a.m0, locale)}${a.y !== b.y ? ` ${a.y}` : ''}`;
  return `${first}-${b.d} ${monthShort(b.m0, locale)}`;
}

export function fmtShortDate(day: string, locale: TimelineLocale): string {
  const a = parseDay(day);
  return `${a.d} ${monthShort(a.m0, locale)}`;
}

export function weekRangeName(from: string, to: string, locale: TimelineLocale): string {
  return fmtRange(from, to, locale);
}

export function monthName(year: number, m0: number, todayYear: number, locale: TimelineLocale): string {
  const name = cap(monthLong(m0, locale));
  return year === todayYear ? name : `${name} ${year}`;
}

export function quarterName(year: number, firstM0: number, lastM0: number, locale: TimelineLocale): string {
  if (firstM0 === lastM0) return `${cap(monthLong(firstM0, locale))} ${year}`;
  return `${cap(monthShort(firstM0, locale))}-${monthShort(lastM0, locale)} ${year}`;
}

export function yearName(year: number): string {
  return String(year);
}

export function yearSpan(firstM0: number, lastM0: number, locale: TimelineLocale): string {
  if (firstM0 === lastM0) return monthShort(firstM0, locale);
  return `${monthShort(firstM0, locale)}-${monthShort(lastM0, locale)}`;
}

export function upToName(year: number, locale: TimelineLocale): string {
  return tl(locale, 'timeline.period.upTo', { year });
}

export function countText(n: number, locale: TimelineLocale): string {
  return n === 0 ? tl(locale, 'timeline.count.none') : tln(locale, 'timeline.count', n);
}

export function periodMeta(span: string | null, n: number, locale: TimelineLocale): string {
  const c = countText(n, locale);
  return span ? `${span}, ${c}` : c;
}

/** Titles are newest-active first. */
export function composedSummary(titles: string[], locale: TimelineLocale): string {
  const n = titles.length;
  if (n === 0) return '';
  if (n === 1) return tl(locale, 'timeline.summary.one', { a: titles[0] });
  if (n === 2) return tl(locale, 'timeline.summary.two', { a: titles[0], b: titles[1] });
  return tl(locale, 'timeline.summary.many', { a: titles[0], b: titles[1], count: n - 2 });
}

export function upToSummary(n: number, fromYear: number, toYear: number, locale: TimelineLocale): string {
  return tl(locale, 'timeline.summary.upTo', { count: n, from: fromYear, to: toYear });
}

/** What the column label needs from a period; independent of the tree type. */
export type RailNode =
  | { kind: 'week'; start: string }
  | { kind: 'month'; year: number; m0: number }
  | { kind: 'quarter'; year: number; quarter: number }
  | { kind: 'year'; year: number }
  | { kind: 'upTo'; year: number };

/** Two-line label for the column, no abbreviations beyond month names. `start` of a week is its Monday. */
export function railLabel(node: RailNode, todayYear: number, locale: TimelineLocale): { lines: [string] | [string, string] } {
  switch (node.kind) {
    case 'week': {
      const a = parseDay(node.start);
      return { lines: [String(a.d), monthShort(a.m0, locale)] };
    }
    case 'month': {
      const m = monthShort(node.m0, locale);
      return node.year === todayYear ? { lines: [m] } : { lines: [m, String(node.year)] };
    }
    case 'quarter':
      return { lines: [tl(locale, 'timeline.rail.quarter', { n: node.quarter }), String(node.year)] };
    case 'year':
      return { lines: [String(node.year)] };
    case 'upTo':
      return { lines: [tl(locale, 'timeline.rail.upTo'), String(node.year)] };
  }
}

export function railAriaLabel(fullName: string, count: number, locale: TimelineLocale): string {
  return tl(locale, 'timeline.openPeriod', { name: fullName, count: countText(count, locale) });
}

export function shortcutText(platform: string): string {
  return platform === 'darwin' ? '⌘J' : 'Ctrl+J';
}
