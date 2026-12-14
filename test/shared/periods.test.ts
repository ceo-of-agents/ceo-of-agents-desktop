import { describe, expect, it } from 'vitest';
import { PERIOD_KEY_RE, PERIODS_SCHEMA, parsePeriodSummaries } from '../../src/shared/periods';

const file = (summaries: unknown, extra: Record<string, unknown> = {}) => ({ schema: PERIODS_SCHEMA, summaries, ...extra });
const ok = { text: 'A quiet week.', written: '2026-12-08' };

describe('parsePeriodSummaries', () => {
  it('keeps valid entries and ignores unknown fields', () => {
    const r = parsePeriodSummaries(file({ '2026-W49': { ...ok, extra: 1 }, '2026-11': ok, '2026-Q4': ok, '2026': ok }, { more: true }));
    expect(r.problems).toEqual([]);
    expect(Object.keys(r.summaries).sort()).toEqual(['2026', '2026-11', '2026-Q4', '2026-W49']);
    expect(r.summaries['2026-W49']).toEqual(ok);
  });

  it('an unknown schema or a wrong shape is a file problem with no summaries', () => {
    for (const raw of [{ schema: 'periods/2', summaries: {} }, { summaries: {} }, { schema: PERIODS_SCHEMA }, { schema: PERIODS_SCHEMA, summaries: [] }, null, 'x', 3, []]) {
      const r = parsePeriodSummaries(raw);
      expect(r.problems).toEqual([{ code: 'badPeriodsFile' }]);
      expect(Object.keys(r.summaries)).toEqual([]);
    }
  });

  it('an empty summaries object is no problem', () => {
    expect(parsePeriodSummaries(file({})).problems).toEqual([]);
  });

  it('drops only the bad entries and reports their keys', () => {
    const r = parsePeriodSummaries(
      file({
        good: ok,
        '2026-13': ok,
        '2026-W54': ok,
        '2026-W01': { text: '   ', written: '2026-12-08' },
        '2026-W02': { text: 'x'.repeat(201), written: '2026-12-08' },
        '2026-W03': { text: 'one\ntwo', written: '2026-12-08' },
        '2026-W04': { text: 'a\rb', written: '2026-12-08' },
        '2026-W05': { text: 'fine', written: '2026-02-30' },
        '2026-W06': { text: 5, written: '2026-12-08' },
        '2026-W07': 'text',
        '2026-W08': null,
        '2026-W09': { text: 'x'.repeat(200), written: '2026-12-08' },
        '2026-10': { text: '  padded  ', written: '2026-11-01' },
      }),
    );
    expect(r.problems.every((p) => p.code === 'badPeriodSummary')).toBe(true);
    expect(r.problems.map((p) => (p.code === 'badPeriodSummary' ? p.key : '')).sort()).toEqual(['2026-13', '2026-W01', '2026-W02', '2026-W03', '2026-W04', '2026-W05', '2026-W06', '2026-W07', '2026-W08', '2026-W54', 'good']);
    expect(Object.keys(r.summaries).sort()).toEqual(['2026-10', '2026-W09']);
    expect(r.summaries['2026-10'].text).toBe('padded');
  });

  it('handles __proto__ and constructor keys safely', () => {
    const raw = JSON.parse('{"schema":"periods/1","summaries":{"__proto__":{"text":"x","written":"2026-12-08"},"constructor":{"text":"x","written":"2026-12-08"},"2026-11":{"text":"y","written":"2026-12-01"}}}');
    const r = parsePeriodSummaries(raw);
    expect(Object.getPrototypeOf(r.summaries)).toBeNull();
    expect(Object.keys(r.summaries)).toEqual(['2026-11']);
    expect(r.problems).toEqual([
      { code: 'badPeriodSummary', key: '__proto__' },
      { code: 'badPeriodSummary', key: 'constructor' },
    ]);
    expect(({} as Record<string, unknown>).text).toBeUndefined();
  });

  it('caps the reported keys', () => {
    const many: Record<string, unknown> = {};
    for (let i = 0; i < 120; i++) many[`bad${i}`] = ok;
    expect(parsePeriodSummaries(file(many)).problems).toHaveLength(50);
  });

  it('key pattern', () => {
    for (const k of ['2026', '2026-01', '2026-12', '2026-W01', '2026-W53', '2026-Q1']) expect(PERIOD_KEY_RE.test(k)).toBe(true);
    for (const k of ['26', '2026-00', '2026-W00', '2026-W54', '2026-Q5', '2026-1', ' 2026']) expect(PERIOD_KEY_RE.test(k)).toBe(false);
  });
});
