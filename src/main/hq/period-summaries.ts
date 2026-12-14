// `company/threads/period-summaries.json` in the hq: read only. The app never writes it and never makes a model call for it.
import { parsePeriodSummaries, type PeriodSummaries } from '../../shared/periods';
import { dict } from '../../shared/own';
import { readHqText } from '../skills/safe-fs';
import { THREADS_DIR } from './threads';

export const PERIODS_FILE = 'period-summaries.json';
/** A file over this is not read. */
export const MAX_PERIODS_BYTES = 64 * 1024;

const bad = (): PeriodSummaries => ({ summaries: dict(), problems: [{ code: 'badPeriodsFile' }] });

/**
 * The period summaries of the hq. Regular file only, no link on the path, real path inside the hq, 64 KB cap.
 * Missing file: no summaries and no problem. Unreadable or invalid: `badPeriodsFile`. Never throws, never writes.
 */
export function readPeriodSummaries(hqPath: string): PeriodSummaries {
  try {
    const r = readHqText(hqPath, [...THREADS_DIR, PERIODS_FILE], MAX_PERIODS_BYTES);
    if (r.kind === 'missing') return { summaries: dict(), problems: [] };
    if (r.kind !== 'ok') return bad();
    let json: unknown;
    try {
      json = JSON.parse((r.text.charCodeAt(0) === 0xfeff ? r.text.slice(1) : r.text));
    } catch {
      return bad();
    }
    return parsePeriodSummaries(json);
  } catch {
    return bad();
  }
}
