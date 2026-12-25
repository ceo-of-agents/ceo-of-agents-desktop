// The one place that formats dates, times and numbers for the interface, in the UI locale (`intlLocale()`).
// Word order of a date (day before month or after) is a string template (`format.*` keys), not code.
// Every function takes an optional `locale` (the Intl tag) for tests and for callers that already hold it.
import { intlLocale, t } from './strings';

/** The name of a month (`m0`: 0 to 11), as a stand-alone word. */
export function monthName(m0: number, style: 'short' | 'long', locale: string = intlLocale()): string {
  return new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2001, m0, 1)));
}

/** "14 Dec" or "14 December"; with `year`, "14 Dec 2026". `d` is read in the machine's zone (a local day). */
export function formatDayMonth(d: Date, style: 'short' | 'long', year: boolean, locale: string = intlLocale()): string {
  const vars = { day: d.getDate(), month: monthName(d.getMonth(), style, locale), year: d.getFullYear() };
  return t(year ? 'format.dayMonthYear' : 'format.dayMonth', vars);
}

/** "14 Dec 2026". */
export function formatDate(d: Date, locale: string = intlLocale()): string {
  return formatDayMonth(d, 'short', true, locale);
}

/** "14 December 2026" (the month in full). */
export function formatDateLong(d: Date, locale: string = intlLocale()): string {
  return formatDayMonth(d, 'long', true, locale);
}

/** "14 December 2026, 09:30" (a 24-hour clock, as a stamp reads). */
export function formatDateLongTime(d: Date, locale: string = intlLocale()): string {
  return t('format.dateTime', { date: formatDateLong(d, locale), time: formatTime24(d, locale) });
}

/** "Monday". */
export function formatWeekday(d: Date, locale: string = intlLocale()): string {
  return d.toLocaleDateString(locale, { weekday: 'long' });
}

/** "Monday, 14 December". */
export function formatWeekdayDayMonth(d: Date, locale: string = intlLocale()): string {
  return t('format.weekdayDayMonth', { weekday: d.toLocaleDateString(locale, { weekday: 'long' }), day: d.getDate(), month: monthName(d.getMonth(), 'long', locale) });
}

/** "09:30" in the locale's clock (12 or 24 hours). */
export function formatTime(d: Date, locale: string = intlLocale()): string {
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

/** "09:30" on a 24-hour clock whatever the locale. */
export function formatTime24(d: Date, locale: string = intlLocale()): string {
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
}

/** "14 Dec, 09:30". */
export function formatDayMonthTime(d: Date, locale: string = intlLocale()): string {
  return t('format.dateTime', { date: formatDayMonth(d, 'short', false, locale), time: formatTime(d, locale) });
}

/** "Fri 09:30". */
export function formatWeekdayTime(d: Date, locale: string = intlLocale()): string {
  return t('format.weekdayTime', { weekday: d.toLocaleDateString(locale, { weekday: 'short' }), time: formatTime(d, locale) });
}

/** A whole number with the locale's grouping ("20,000"). */
export function formatNumber(n: number, locale: string = intlLocale()): string {
  return n.toLocaleString(locale);
}

/** The computer's time zone ("Europe/Rome"). */
export function localTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** `YYYY-MM-DD HH:MM` in a time zone, UTC when it is not one. For what is written in an org's files, never for the screen. */
export function stampIn(d: Date, timeZone: string | undefined): string {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timeZone || 'UTC' });
  } catch {
    format = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' });
  }
  const at = Object.fromEntries(format.formatToParts(d).map((p) => [p.type, p.value]));
  return `${at.year}-${at.month}-${at.day} ${at.hour}:${at.minute}`;
}
