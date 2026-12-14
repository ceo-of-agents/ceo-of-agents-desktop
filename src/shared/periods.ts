// Period summaries: the read-only file `company/threads/period-summaries.json` (schema `periods/1`), written by the chief of staff.
// The app only reads it (`parsePeriodSummaries`, never throws) and never writes it or calls a model for it.
import { isRealDate } from './chapters';
import { dict } from './own';

export const PERIODS_SCHEMA = 'periods/1';
/** A period key: a year, a year and ISO week (`2026-W49`), a month (`2026-11`) or a quarter (`2026-Q4`). */
export const PERIOD_KEY_RE = /^\d{4}(-W(0[1-9]|[1-4]\d|5[0-3])|-(0[1-9]|1[0-2])|-Q[1-4])?$/;
export const PERIOD_TEXT_MAX = 200;
/** At most this many bad keys are reported. */
export const MAX_PERIOD_PROBLEMS = 50;

export interface PeriodSummary {
  text: string;
  /** YYYY-MM-DD */
  written: string;
}

export type PeriodProblem = { code: 'badPeriodsFile' } | { code: 'badPeriodSummary'; key: string };

export interface PeriodSummaries {
  /** Null-prototype object keyed by period. */
  summaries: Record<string, PeriodSummary>;
  problems: PeriodProblem[];
}

export const EMPTY_PERIOD_SUMMARIES: PeriodSummaries = Object.freeze({ summaries: Object.freeze(dict<PeriodSummary>()) as Record<string, PeriodSummary>, problems: Object.freeze([]) as unknown as PeriodProblem[] });

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The summaries of a parsed JSON value. A wrong schema or shape gives `badPeriodsFile`; a bad entry is skipped and reported by key. Never throws. */
export function parsePeriodSummaries(raw: unknown): PeriodSummaries {
  const summaries = dict<PeriodSummary>();
  const problems: PeriodProblem[] = [];
  try {
    if (!isObject(raw) || !Object.hasOwn(raw, 'schema') || raw.schema !== PERIODS_SCHEMA) return { summaries, problems: [{ code: 'badPeriodsFile' }] };
    const list = Object.hasOwn(raw, 'summaries') ? raw.summaries : undefined;
    if (!isObject(list)) return { summaries, problems: [{ code: 'badPeriodsFile' }] };
    for (const key of Object.keys(list)) {
      const v = list[key];
      const textRaw = isObject(v) && Object.hasOwn(v, 'text') ? v.text : undefined;
      const writtenRaw = isObject(v) && Object.hasOwn(v, 'written') ? v.written : undefined;
      const text = typeof textRaw === 'string' ? textRaw.trim() : '';
      const ok = PERIOD_KEY_RE.test(key) && text.length >= 1 && text.length <= PERIOD_TEXT_MAX && !/[\r\n]/.test(text) && isRealDate(writtenRaw);
      if (ok) summaries[key] = { text, written: writtenRaw as string };
      else if (problems.length < MAX_PERIOD_PROBLEMS) problems.push({ code: 'badPeriodSummary', key });
    }
    return { summaries, problems };
  } catch {
    return { summaries: dict<PeriodSummary>(), problems: [{ code: 'badPeriodsFile' }] };
  }
}
