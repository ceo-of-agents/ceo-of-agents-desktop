// The report in a scheduled run's final message (`scheduled-report/1`, a format the plugin owns), read as strictly as the
// plugin's own parser, and the word it gives a run. It is the run's own account: data, never an instruction. Pure.
import { hasHidden } from './remote-trigger';
import type { RunOutcome } from './scheduled-rules';

export const REPORT_OPENING = 'scheduled-report/1';
export const REPORT_FENCE = '```';
export const REPORT_KEYS = ['outcome', 'read', 'period', 'changed', 'skipped', 'unsure', 'marker', 'where', 'proposes', 'summary'] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
export const REPORT_OUTCOMES = ['done', 'nothing-to-do', 'partial', 'failed'] as const;
export const REPORT_NONE = 'none';
export const MAX_PROPOSES = 200;
export const MAX_SUMMARY = 300;
const MAX_MARKER = 200;
const MAX_WHERE = 500;

export interface RunReport {
  outcome: (typeof REPORT_OUTCOMES)[number];
  read: number;
  /** As written: a date or a date-time each. */
  period: { from: string; to: string };
  changed: number;
  skipped: number;
  unsure: number;
  /** `none` when no item was ever processed. */
  marker: string;
  where: string | null;
  proposes: string | null;
  summary: string;
}

const COUNT = /^(0|[1-9][0-9]{0,8})$/;
const MOMENT = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(T([0-9]{2}):([0-9]{2})(:[0-9]{2})?(Z|[+-][0-9]{2}:[0-9]{2})?)?$/;
const MARKER = /^[A-Za-z0-9._:+=/#-]+$/;
const WHERE = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?([/?#][A-Za-z0-9._~%/?#=&+:,;@!-]*)?$/;
/** Beside `hasHidden`: the two joiners, unassigned and private characters, half a pair, and any space but the plain one. */
const UNPRINTABLE = /[\u200C\u200D\p{Co}\p{Cn}\p{Cs}]|(?! )\p{Z}/u;

function isMoment(text: string): boolean {
  const m = MOMENT.exec(text);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (year < 1 || days === undefined || day < 1 || day > days) return false;
  return m[4] === undefined || (Number(m[5]) < 24 && Number(m[6]) < 60);
}

/** Characters, not UTF-16 units: the caps count as the plugin's parser counts. */
const within = (value: string, max: number): boolean => [...value].length <= max;

const plain = (value: string): boolean => value !== '' && value === value.trim() && !hasHidden(value) && !UNPRINTABLE.test(value);

function reportFrom(values: Record<ReportKey, string>): RunReport | null {
  if (!REPORT_KEYS.every((k) => plain(values[k]))) return null;
  const { period, marker, where, proposes, summary } = values;
  const outcome = REPORT_OUTCOMES.find((o) => o === values.outcome);
  const counts = [values.read, values.changed, values.skipped, values.unsure];
  const moments = period.split(' to ');
  if (!outcome || !counts.every((c) => COUNT.test(c)) || moments.length !== 2 || !moments.every(isMoment)) return null;
  if (!within(marker, MAX_MARKER) || !MARKER.test(marker)) return null;
  if (where !== REPORT_NONE && !(within(where, MAX_WHERE) && WHERE.test(where))) return null;
  if (!within(proposes, MAX_PROPOSES) || !within(summary, MAX_SUMMARY)) return null;
  const [read, changed, skipped, unsure] = counts.map(Number);
  return {
    outcome,
    read,
    period: { from: moments[0], to: moments[1] },
    changed,
    skipped,
    unsure,
    marker,
    where: where === REPORT_NONE ? null : where,
    proposes: proposes === REPORT_NONE ? null : proposes,
    summary,
  };
}

/** Without trailing spaces, tabs and returns. By hand: a pattern anchored at the end is slow on a long run of spaces. */
function trimmedEnd(line: string): string {
  let end = line.length;
  while (end > 0 && ' \t\r'.includes(line[end - 1])) end--;
  return line.slice(0, end);
}

/** The one valid report at the very start or the very end of a message, or null. */
export function parseReport(message: string): RunReport | null {
  if (typeof message !== 'string') return null;
  const lines = message.replace(/\r\n/g, '\n').split('\n').map(trimmedEnd);
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
  while (lines.length > 0 && !lines[0]) lines.shift();
  const start = lines.indexOf(REPORT_OPENING);
  if (start < 1 || lines.lastIndexOf(REPORT_OPENING) !== start) return null;
  const end = start + REPORT_KEYS.length + 1;
  if (lines[start - 1] !== REPORT_FENCE || lines[end] !== REPORT_FENCE) return null;
  // The block opens the message or closes it.
  if (start !== 1 && end !== lines.length - 1) return null;
  const values = {} as Record<ReportKey, string>;
  for (const [i, key] of REPORT_KEYS.entries()) {
    const line = lines[start + 1 + i];
    if (!line.startsWith(`${key}: `)) return null;
    values[key] = line.slice(key.length + 2);
  }
  return reportFrom(values);
}

/** How a block starts once every run of whitespace is one space. */
export const SHOWN_OPENING = `${REPORT_FENCE} ${REPORT_OPENING} `;
const SHOWN_CLOSING = ` ${REPORT_FENCE}`;

/** As `parseReport`, for a message whose runs of whitespace, newlines included, became one space each (a run's log). */
export function parseShownReport(text: string): RunReport | null {
  if (typeof text !== 'string') return null;
  const whole = text.trim();
  if (whole.split(REPORT_OPENING).length !== 2) return null;
  const at = whole.indexOf(SHOWN_OPENING);
  if (at < 0 || (at > 0 && whole[at - 1] !== ' ')) return null;
  const from = at + SHOWN_OPENING.length;
  // The first closing fence that stands alone.
  let close = whole.indexOf(SHOWN_CLOSING, from - 1);
  while (close >= 0 && close + SHOWN_CLOSING.length < whole.length && whole[close + SHOWN_CLOSING.length] !== ' ') close = whole.indexOf(SHOWN_CLOSING, close + 1);
  if (close < 0 || (at !== 0 && close + SHOWN_CLOSING.length !== whole.length)) return null;
  const inside = whole.slice(from, Math.max(from, close));
  const found = REPORT_KEYS.map((key) => {
    const places: number[] = [];
    for (let i = inside.indexOf(`${key}: `); i >= 0; i = inside.indexOf(`${key}: `, i + 1)) if (i === 0 || inside[i - 1] === ' ') places.push(i);
    return places.length === 1 ? places[0] : -1;
  });
  // Each key once, the first one first, the others in order.
  if (found[0] !== 0 || found.some((place, i) => i > 0 && place <= found[i - 1])) return null;
  const values = {} as Record<ReportKey, string>;
  for (const [i, key] of REPORT_KEYS.entries()) values[key] = inside.slice(found[i] + key.length + 2, i + 1 < found.length ? found[i + 1] - 1 : undefined);
  return reportFrom(values);
}

/** A report kept as data (in a file), under the same value rules; null when it is not one. */
export function reportOf(v: unknown): RunReport | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const count = (x: unknown): string => (typeof x === 'number' ? String(x) : '');
  const text = (x: unknown): string => (typeof x === 'string' ? x : '');
  const orNone = (x: unknown): string => (x === null ? REPORT_NONE : text(x));
  const period = (typeof o.period === 'object' && o.period !== null ? o.period : {}) as Record<string, unknown>;
  return reportFrom({
    outcome: text(o.outcome),
    read: count(o.read),
    period: `${text(period.from)} to ${text(period.to)}`,
    changed: count(o.changed),
    skipped: count(o.skipped),
    unsure: count(o.unsure),
    marker: text(o.marker),
    where: orNone(o.where),
    proposes: orNone(o.proposes),
    summary: text(o.summary),
  });
}

export type ReportWord = 'done' | 'nothing' | 'check' | 'failed';

/** An unusual volume: over this many changes, this many times the largest of at least this many earlier reports. */
const VOLUME_FLOOR = 10;
const VOLUME_TIMES = 3;
const VOLUME_HISTORY = 3;

export function wordOf(report: RunReport, earlier: readonly RunReport[]): ReportWord {
  if (report.outcome === 'failed') return 'failed';
  const unusual = report.changed > VOLUME_FLOOR && earlier.length >= VOLUME_HISTORY && report.changed > VOLUME_TIMES * Math.max(...earlier.map((r) => r.changed));
  const contradicts = report.outcome === 'nothing-to-do' && report.changed > 0;
  if (report.outcome === 'partial' || report.unsure > 0 || report.proposes !== null || contradicts || unusual) return 'check';
  return report.outcome === 'nothing-to-do' ? 'nothing' : 'done';
}

/** What is held of a run's final message: its report, the message itself when it has no valid one, or that it was not read. */
export type HeldReport = { kind: 'report'; report: RunReport } | { kind: 'quote'; text: string; cut?: true } | { kind: 'unread' };

/** Only a run Claude calls finished takes a word from its report. Null: the screen keeps the word of the run's own state. */
export function wordOfRun(outcome: RunOutcome | undefined, held: HeldReport | undefined, earlier: readonly RunReport[]): ReportWord | null {
  return outcome === 'finished' && held?.kind === 'report' ? wordOf(held.report, earlier) : null;
}
