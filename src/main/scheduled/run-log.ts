// The raw result text of `RemoteTrigger` `list_runs` and `get_run_log` as typed data. Pure: no I/O.
// A log holds one event per line, oldest first, and every run of whitespace inside an event is one space: nothing a run read
// or wrote can start a line. So an event is what stands at the start of its line, and nothing is looked for anywhere else.
import { multiline } from '../../shared/remote-trigger';
import { parseShownReport, REPORT_FENCE, SHOWN_OPENING, type HeldReport } from '../../shared/scheduled-report';
import { isSessionId } from '../../shared/scheduled-rules';
import { body, claudeUrl, oneLine, time } from './parse';
import { MAX_QUOTE } from './reports-store';
import { defined, isObj, MAX_RUNS } from './store';

const MAX_WORD = 100;

export interface FoundRun {
  session: string;
  startedAt?: string;
  /** The service's word; the set of them is not known. */
  status?: string;
  url?: string;
}

/** The runs of one page of `taskId`, in the order given; `more` when older ones exist. Titles are dropped. Null: not an answer. */
export function parseRuns(raw: string, taskId: string): { runs: FoundRun[]; more: boolean } | null {
  const read = body(raw);
  if (!read || !isObj(read.value)) return null;
  const o = read.value;
  if ((o.error !== undefined && o.error !== null) || !Array.isArray(o.data)) return null;
  if (o.trigger_id !== undefined && o.trigger_id !== taskId) return null;
  const runs = new Map<string, FoundRun>();
  for (const entry of o.data.slice(0, MAX_RUNS)) {
    if (!isObj(entry) || !isSessionId(entry.id) || runs.has(entry.id)) continue;
    runs.set(entry.id, defined({ session: entry.id, startedAt: time(entry.created_at), status: oneLine(entry.status, MAX_WORD), url: claudeUrl(entry.url) }));
  }
  if (o.data.length > 0 && runs.size === 0) return null;
  const more = (o.next_cursor !== undefined && o.next_cursor !== null && o.next_cursor !== '') || o.has_more === true || /older runs exist/.test(read.after);
  return { runs: [...runs.values()], more };
}

export interface RunLog {
  /** How the run's last result says it ended; null when the log has none, or the run went on after it. */
  ended: 'success' | 'error' | null;
  held: HeldReport;
}

/** The kinds of event that matter here, right after the optional time. */
const EVENT = /^(?:\[[^\]]{0,40}\] )?(?:(assistant|user|result):(?: |$)|(tool_use)(?![A-Za-z_]))/;
const CUT = /…\s?\[\+\d{1,9} chars\]$/;
/** Between a result's facts and the run's final text. */
const DASH = ' — ';
const unread = (ended: RunLog['ended']): RunLog => ({ ended, held: { kind: 'unread' } });

interface Said {
  text: string;
  cut: boolean;
}

/** An event's text without the note that it was cut. */
function said(text: string): Said {
  const whole = text.trim();
  const cut = CUT.exec(whole);
  return cut ? { text: whole.slice(0, cut.index).trimEnd(), cut: true } : { text: whole, cut: false };
}

/** A cut text gives a report only from a whole block at its start, with more of the message after it. */
const reportIn = ({ text, cut }: Said) => (!cut || (text.startsWith(SHOWN_OPENING) && text.includes(` ${REPORT_FENCE} `, SHOWN_OPENING.length)) ? parseShownReport(text) : null);

/** The log of `session`: how it ended, and its report, else its final text to quote, else unread. */
export function parseLog(raw: string, session: string): RunLog {
  const read = body(raw);
  if (!read || !isObj(read.value) || read.value.session_id !== session) return unread(null);
  const events = read.after.split('\n').flatMap((line) => {
    const m = EVENT.exec(line);
    return m ? [{ kind: m[1] ?? m[2], rest: line.slice(m[0].length) }] : [];
  });
  const at = events.map((e) => e.kind).lastIndexOf('result');
  // No result, or something after it: the run went on.
  if (at < 0 || at !== events.length - 1) return unread(null);
  const { rest } = events[at];
  const dash = rest.indexOf(DASH);
  const facts = (dash < 0 ? rest : rest.slice(0, dash)).trim().split(' ');
  const ended = facts[0] === 'success' && !facts.includes('is_error=true') ? 'success' : 'error';
  let final = said(dash < 0 ? '' : rest.slice(dash + DASH.length));
  if (final.cut && final.text) {
    // The assistant's own line holds more of it.
    const last = events.slice(0, at).reverse().find((e) => e.kind === 'assistant');
    const longer = last && said(last.rest);
    if (longer && longer.text.startsWith(final.text)) final = longer;
  }
  const report = ended === 'success' ? reportIn(final) : null;
  if (report) return { ended, held: { kind: 'report', report } };
  const quote = multiline(final.text, MAX_QUOTE);
  const text = quote.text.trim();
  return text ? { ended, held: { kind: 'quote', text, ...(quote.cut || final.cut ? { cut: true as const } : {}) } } : unread(ended);
}
