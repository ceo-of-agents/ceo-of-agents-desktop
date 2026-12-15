import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../src/shared/strings/en.json';
import { t, tn, uiLocale } from '../../src/shared/strings';
import {
  composedSummary, countText, fmtRange, fmtShortDate, monthLong, monthName, monthShort, periodMeta, quarterName,
  railAriaLabel, railLabel, shortcutText, upToName, upToSummary, weekRangeName, yearName, yearSpan,
} from '../../src/shared/timeline-format';

const enTl = Object.entries(en as Record<string, string>).filter(([k]) => k.startsWith('timeline.'));

describe('timeline strings', () => {
  it('every timeline key has a non-empty English text', () => {
    expect(enTl.length).toBeGreaterThan(30);
    for (const [k, v] of enTl) expect(v.trim(), k).not.toBe('');
  });
  it('the labels come from the UI locale', () => {
    expect(uiLocale()).toBe('en');
    expect(t('timeline.title')).toBe('Timeline');
    expect(tn('timeline.messages', 1)).toBe('1 message');
    expect(tn('timeline.messages', 4)).toBe('4 messages');
  });
  it('T6: no abbreviations like Sett. or Prec.', () => {
    const src = readFileSync('src/shared/timeline-format.ts', 'utf8');
    for (const text of [JSON.stringify(en), src]) {
      expect(text).not.toContain('Sett.');
      expect(text).not.toContain('Prec.');
    }
  });
});

describe('dates', () => {
  it('month names', () => {
    expect(monthShort(11, 'en')).toBe('Dec');
    expect(monthShort(8, 'en')).toBe('Sep');
    expect(monthLong(10, 'en')).toBe('November');
  });
  it('T5: fmtRange', () => {
    expect(fmtRange('2026-12-09', '2026-12-09', 'en')).toBe('9 Dec');
    expect(fmtRange('2026-12-07', '2026-12-10', 'en')).toBe('7-10 Dec');
    expect(fmtRange('2026-11-28', '2026-12-03', 'en')).toBe('28 Nov-3 Dec');
    expect(fmtRange('2025-12-28', '2026-01-03', 'en')).toBe('28 Dec 2025-3 Jan');
  });
  it('short date and period names', () => {
    expect(fmtShortDate('2026-12-09', 'en')).toBe('9 Dec');
    expect(weekRangeName('2026-11-09', '2026-11-15', 'en')).toBe('9-15 Nov');
    expect(monthName(2026, 10, 2026, 'en')).toBe('November');
    expect(monthName(2025, 10, 2026, 'en')).toBe('November 2025');
    expect(quarterName(2026, 6, 8, 'en')).toBe('Jul-Sep 2026');
    expect(quarterName(2026, 6, 6, 'en')).toBe('July 2026');
    expect(yearName(2025)).toBe('2025');
    expect(yearSpan(0, 11, 'en')).toBe('Jan-Dec');
    expect(yearSpan(4, 4, 'en')).toBe('May');
    expect(upToName(2023)).toBe('Up to 2023');
  });
});

describe('counts and summaries', () => {
  it('counts', () => {
    expect(countText(0)).toBe('no topics');
    expect(countText(1)).toBe('1 topic');
    expect(countText(3)).toBe('3 topics');
    expect(periodMeta('Jan-Dec', 3)).toBe('Jan-Dec, 3 topics');
  });
  it('composed summary', () => {
    expect(composedSummary(['A'])).toBe('You followed “A”.');
    expect(composedSummary(['A', 'B'])).toBe('You followed “A” and “B”.');
    expect(composedSummary(['A', 'B', 'C'])).toBe('You followed “A”, “B” and 1 more.');
    expect(upToSummary(12, 2021, 2023)).toBe('You followed 12 topics from 2021 to 2023.');
  });
});

describe('column labels', () => {
  it('rail labels', () => {
    expect(railLabel({ kind: 'week', start: '2026-12-07' }, 2026, 'en').lines).toEqual(['7', 'Dec']);
    expect(railLabel({ kind: 'month', year: 2026, m0: 10 }, 2026, 'en').lines).toEqual(['Nov']);
    expect(railLabel({ kind: 'month', year: 2025, m0: 10 }, 2026, 'en').lines).toEqual(['Nov', '2025']);
    expect(railLabel({ kind: 'quarter', year: 2026, quarter: 3 }, 2026, 'en').lines).toEqual(['Q3', '2026']);
    expect(railLabel({ kind: 'upTo', year: 2023 }, 2026, 'en').lines).toEqual(['up to', '2023']);
  });
  it('T6: aria label carries the full name', () => {
    expect(railAriaLabel('November 2025', 3)).toBe('November 2025, 3 topics. Open the timeline on this period');
  });
  it('shortcut', () => {
    expect(shortcutText('darwin')).toBe('⌘J');
    expect(shortcutText('win32')).toBe('Ctrl+J');
  });
});
