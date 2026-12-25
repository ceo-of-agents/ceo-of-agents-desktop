// Records finished runs in the org: the locked process words them (`draftBatch`), then the app writes, per task, the waiting
// item when a run asks for one, and the lines of its record, and reads both back (`writeDraft`). A run counts as recorded only
// then. The process takes its time and writes nothing; the writing is one synchronous step, so the caller chooses when.
import { t } from '../../shared/strings';
import { localDay } from '../../shared/scheduled-when';
import { canWriteResults, openItemOf, orgOf, writeItem, writeResults } from './recorder-files';
import type { RecorderResult } from './recorder-run';
import { parseRecorderAnswer, recorderPrompt, resultLine, type PromptRun } from './recorder-text';
import { readRecords, type OrgRecord } from './record';
import { recorded, type ResultRun } from './results';

const keyOf = (run: ResultRun): string => `${run.task_id}\n${run.run_id}`;
/** A run that failed or was cancelled has its own card in the app; one with no report asks nothing. */
const asks = (run: ResultRun): boolean => run.state === 'succeeded' && !!run.report && (run.word === 'check' || run.word === 'failed');
const asRecorded = (run: ResultRun) => ({ session: run.run_id, startedAt: run.started_at, ...(run.url ? { url: run.url } : {}) });

export interface Draft {
  runs: ResultRun[];
  /** Tasks of which nothing is written: the process or its answer failed them. */
  blocked: Set<string>;
  /** Per run: the sentence of its line. */
  lines: Map<string, string>;
  /** Per task: the sentence of its item, the runs it was made from and the sentence that was waiting then. */
  asked: Map<string, { ask: string | null; from: string; open: string | null }>;
}

const byTask = (runs: readonly ResultRun[]): Map<string, ResultRun[]> => {
  const out = new Map<string, ResultRun[]>();
  for (const run of runs) out.set(run.task_id, [...(out.get(run.task_id) ?? []), run]);
  return out;
};
const recordsById = (hq: string): Map<string, OrgRecord> => new Map(readRecords(hq).tasks.map((r) => [r.id, r]));
const fromOf = (runs: readonly ResultRun[]): string => runs.map((r) => r.run_id).join('\n');

/** Words the runs. No process when none has a report. Writes nothing; never throws what the process or a report said. */
export async function draftBatch(hq: string, runs: ResultRun[], call: (prompt: string) => Promise<RecorderResult>): Promise<Draft> {
  const draft: Draft = { runs, blocked: new Set(), lines: new Map(), asked: new Map() };
  const tasks = byTask(runs);
  const withReport = [...tasks].filter(([, list]) => list.some((r) => r.report));
  if (withReport.length === 0) return draft;
  const records = recordsById(hq);
  const promptRuns: PromptRun[] = [];
  const promptTasks: Array<{ n: number; open: string | null; id: string; from: string }> = [];
  withReport.forEach(([id, list], i) => {
    const reported = list.filter((r) => r.report);
    for (const run of reported) promptRuns.push({ task: i + 1, run, asks: asks(run) });
    const slug = records.get(id)?.slug;
    if (list.some(asks)) promptTasks.push({ n: i + 1, open: (slug && openItemOf(hq, slug)?.ask) || null, id, from: fromOf(list) });
  });
  const answered = await call(recorderPrompt({ runs: promptRuns, tasks: promptTasks.map(({ n, open }) => ({ n, open })) }, orgOf(hq)));
  const answer = answered.ok ? parseRecorderAnswer(answered.text, { runs: promptRuns.length, tasks: promptTasks.map((x) => x.n) }) : null;
  if (!answer) {
    for (const [id] of withReport) draft.blocked.add(id);
    return draft;
  }
  promptRuns.forEach(({ run }, i) => {
    const line = answer.runs.get(i + 1);
    if (line !== undefined) draft.lines.set(keyOf(run), line);
  });
  for (const task of promptTasks) draft.asked.set(task.id, { ask: answer.tasks.get(task.n) ?? null, from: task.from, open: task.open });
  return draft;
}

/** One task: the item first, then the record, then both read back. */
function writeTask(hq: string, record: OrgRecord, runs: ResultRun[], draft: Draft, now: Date): boolean {
  const change = { id: record.id, runs: runs.map((run) => ({ run: asRecorded(run), line: resultLine(run, record, draft.lines.get(keyOf(run)) ?? null) })), ended: runs.some((r) => r.final) };
  // No item that points at a record which cannot be written.
  if (!canWriteResults(hq, record.slug, change)) return false;
  const asking = runs.filter(asks);
  if (asking.length > 0) {
    const open = openItemOf(hq, record.slug);
    const said = draft.asked.get(record.id);
    // Words made from other runs, or with an item that is not there any more, are not written.
    const ask = said && said.from === fromOf(runs) && said.open === (open?.ask ?? null) ? said.ask : null;
    const proposes = asking.some((r) => r.report!.proposes !== null);
    const item = {
      title: record.name,
      unnamed: t('scheduled.noName'),
      lead: proposes ? { ask: t('scheduled.record.itemProposes'), bare: t('scheduled.record.itemProposesBare') } : { ask: t('scheduled.record.itemCheck'), bare: t('scheduled.record.itemCheckBare') },
      ask,
      // Two proposals never share one approval.
      kind: asking.length === 1 && proposes && !open ? ('ok' as const) : ('do' as const),
      today: localDay(now),
    };
    if (!writeItem(hq, record.slug, item)) return false;
  }
  if (!writeResults(hq, record.slug, change)) return false;
  const back = recordsById(hq).get(record.id);
  return !!back && runs.every((run) => recorded(back, asRecorded(run))) && (asking.length === 0 || openItemOf(hq, record.slug) !== null);
}

/** Writes what of the draft can still go (`still`) and gives the runs that are now in the org. One task failing stops no other. */
export function writeDraft(hq: string, draft: Draft, still: readonly ResultRun[], now: Date): ResultRun[] {
  const can = new Set(still.map(keyOf));
  const out: ResultRun[] = [];
  for (const [id, runs] of byTask(draft.runs.filter((r) => can.has(keyOf(r))))) {
    try {
      const record = recordsById(hq).get(id);
      if (record && !draft.blocked.has(id) && writeTask(hq, record, runs, draft, now)) out.push(...runs);
    } catch {
      // the runs stay to be recorded
    }
  }
  return out;
}
