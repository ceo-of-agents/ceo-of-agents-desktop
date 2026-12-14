import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../src/shared/strings/en.json';
import itJson from '../../src/shared/strings/it.json';
import { timelineLocale, tl, tln } from '../../src/shared/strings';
import {
  composedSummary, countText, fmtRange, fmtShortDate, monthLong, monthName, monthShort, periodMeta, quarterName,
  railAriaLabel, railLabel, shortcutText, upToName, upToSummary, weekRangeName, yearName, yearSpan,
} from '../../src/shared/timeline-format';

const enTl = Object.entries(en as Record<string, string>).filter(([k]) => k.startsWith('timeline.'));
const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('timeline strings', () => {
  it('it.json has exactly the timeline keys of en.json, non-empty, same placeholders', () => {
    const itT = itJson as Record<string, string>;
    expect(Object.keys(itT).sort()).toEqual(enTl.map(([k]) => k).sort());
    for (const [k, v] of enTl) {
      expect(itT[k].trim(), k).not.toBe('');
      expect(ph(itT[k]), k).toEqual(ph(v));
    }
  });
  it('picks the locale', () => {
    expect(timelineLocale('it')).toBe('it');
    expect(timelineLocale('it-IT')).toBe('it');
    expect(timelineLocale('fr')).toBe('en');
    expect(timelineLocale(null)).toBe('en');
    expect(tl('it', 'timeline.title')).toBe('Percorso');
    expect(tl('en', 'timeline.title')).toBe('Timeline');
    expect(tln('it', 'timeline.messages', 1)).toBe('1 messaggio');
    expect(tln('en', 'timeline.messages', 4)).toBe('4 messages');
  });
  it('T6: no abbreviations like Sett. or Prec.', () => {
    const src = readFileSync('src/shared/timeline-format.ts', 'utf8');
    for (const text of [JSON.stringify(en), JSON.stringify(itJson), src]) {
      expect(text).not.toContain('Sett.');
      expect(text).not.toContain('Prec.');
    }
  });
});

describe('dates', () => {
  it('month names', () => {
    expect(monthShort(11, 'it')).toBe('dic');
    expect(monthShort(11, 'en')).toBe('Dec');
    expect(monthShort(8, 'en')).toBe('Sep');
    expect(monthLong(10, 'it')).toBe('novembre');
    expect(monthLong(10, 'en')).toBe('November');
  });
  it('T5: fmtRange', () => {
    expect(fmtRange('2026-12-09', '2026-12-09', 'it')).toBe('9 dic');
    expect(fmtRange('2026-12-09', '2026-12-09', 'en')).toBe('9 Dec');
    expect(fmtRange('2026-12-07', '2026-12-10', 'it')).toBe('7-10 dic');
    expect(fmtRange('2026-12-07', '2026-12-10', 'en')).toBe('7-10 Dec');
    expect(fmtRange('2026-11-28', '2026-12-03', 'it')).toBe('28 nov-3 dic');
    expect(fmtRange('2026-11-28', '2026-12-03', 'en')).toBe('28 Nov-3 Dec');
    expect(fmtRange('2025-12-28', '2026-01-03', 'it')).toBe('28 dic 2025-3 gen');
    expect(fmtRange('2025-12-28', '2026-01-03', 'en')).toBe('28 Dec 2025-3 Jan');
  });
  it('short date and period names', () => {
    expect(fmtShortDate('2026-12-09', 'it')).toBe('9 dic');
    expect(fmtShortDate('2026-12-09', 'en')).toBe('9 Dec');
    expect(weekRangeName('2026-11-09', '2026-11-15', 'it')).toBe('9-15 nov');
    expect(weekRangeName('2026-11-09', '2026-11-15', 'en')).toBe('9-15 Nov');
    expect(monthName(2026, 10, 2026, 'it')).toBe('Novembre');
    expect(monthName(2025, 10, 2026, 'it')).toBe('Novembre 2025');
    expect(monthName(2026, 10, 2026, 'en')).toBe('November');
    expect(monthName(2025, 10, 2026, 'en')).toBe('November 2025');
    expect(quarterName(2026, 6, 8, 'it')).toBe('Lug-set 2026');
    expect(quarterName(2026, 6, 8, 'en')).toBe('Jul-Sep 2026');
    expect(quarterName(2026, 6, 6, 'it')).toBe('Luglio 2026');
    expect(quarterName(2026, 6, 6, 'en')).toBe('July 2026');
    expect(yearName(2025)).toBe('2025');
    expect(yearSpan(0, 11, 'it')).toBe('gen-dic');
    expect(yearSpan(0, 11, 'en')).toBe('Jan-Dec');
    expect(yearSpan(4, 4, 'en')).toBe('May');
    expect(upToName(2023, 'it')).toBe('Fino al 2023');
    expect(upToName(2023, 'en')).toBe('Up to 2023');
  });
});

describe('counts and summaries', () => {
  it('counts', () => {
    expect(countText(0, 'it')).toBe('nessun argomento');
    expect(countText(1, 'it')).toBe('1 argomento');
    expect(countText(3, 'it')).toBe('3 argomenti');
    expect(countText(0, 'en')).toBe('no topics');
    expect(countText(1, 'en')).toBe('1 topic');
    expect(countText(3, 'en')).toBe('3 topics');
    expect(periodMeta('Jan-Dec', 3, 'en')).toBe('Jan-Dec, 3 topics');
    expect(periodMeta(null, 1, 'it')).toBe('1 argomento');
  });
  it('composed summary', () => {
    expect(composedSummary([], 'it')).toBe('');
    expect(composedSummary(['A'], 'it')).toBe('Hai seguito «A».');
    expect(composedSummary(['A', 'B'], 'it')).toBe('Hai seguito «A» e «B».');
    expect(composedSummary(['A', 'B', 'C', 'D'], 'it')).toBe('Hai seguito «A», «B» e altri 2.');
    expect(composedSummary(['A'], 'en')).toBe('You followed “A”.');
    expect(composedSummary(['A', 'B'], 'en')).toBe('You followed “A” and “B”.');
    expect(composedSummary(['A', 'B', 'C'], 'en')).toBe('You followed “A”, “B” and 1 more.');
    expect(upToSummary(12, 2021, 2023, 'it')).toBe('Hai seguito 12 argomenti dal 2021 al 2023.');
    expect(upToSummary(12, 2021, 2023, 'en')).toBe('You followed 12 topics from 2021 to 2023.');
  });
});

describe('column labels', () => {
  it('rail labels', () => {
    expect(railLabel({ kind: 'week', start: '2026-12-07' }, 2026, 'it').lines).toEqual(['7', 'dic']);
    expect(railLabel({ kind: 'week', start: '2026-12-07' }, 2026, 'en').lines).toEqual(['7', 'Dec']);
    expect(railLabel({ kind: 'month', year: 2026, m0: 10 }, 2026, 'it').lines).toEqual(['nov']);
    expect(railLabel({ kind: 'month', year: 2026, m0: 10 }, 2026, 'en').lines).toEqual(['Nov']);
    expect(railLabel({ kind: 'month', year: 2025, m0: 10 }, 2026, 'it').lines).toEqual(['nov', '2025']);
    expect(railLabel({ kind: 'month', year: 2025, m0: 10 }, 2026, 'en').lines).toEqual(['Nov', '2025']);
    expect(railLabel({ kind: 'quarter', year: 2026, quarter: 3 }, 2026, 'it').lines).toEqual(['T3', '2026']);
    expect(railLabel({ kind: 'quarter', year: 2026, quarter: 3 }, 2026, 'en').lines).toEqual(['Q3', '2026']);
    expect(railLabel({ kind: 'year', year: 2025 }, 2026, 'it').lines).toEqual(['2025']);
    expect(railLabel({ kind: 'upTo', year: 2023 }, 2026, 'it').lines).toEqual(['fino al', '2023']);
    expect(railLabel({ kind: 'upTo', year: 2023 }, 2026, 'en').lines).toEqual(['up to', '2023']);
  });
  it('T6: aria label carries the full name', () => {
    expect(railAriaLabel('Novembre 2025', 3, 'it')).toBe('Novembre 2025, 3 argomenti. Apri il percorso su questo periodo');
    expect(railAriaLabel('November 2025', 3, 'en')).toBe('November 2025, 3 topics. Open the timeline on this period');
  });
  it('shortcut', () => {
    expect(shortcutText('darwin')).toBe('⌘J');
    expect(shortcutText('win32')).toBe('Ctrl+J');
  });
});
