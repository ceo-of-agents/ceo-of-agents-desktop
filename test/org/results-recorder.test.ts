// When the results of scheduled runs are recorded: only once the chat is idle, the process beside the chat, the writing for
// the runs that can still go. The chat and the source are fakes; only the timers are Vitest's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INBOX_SETTLE_MS } from '../../src/main/org/inbox-offer';
import { OrgSession } from '../../src/main/org/org-session';
import { recordsResults, ResultsRecorder, type Commit, type ResultsSource } from '../../src/main/org/results-recorder';
import type { ResultRun, ResultsBatch } from '../../src/main/scheduled/results';
import type { PluginStatus } from '../../src/shared/types';

const run = (n: number): ResultRun => ({ task_id: 'trig_a', run_id: `cse_${n}`, started_at: `2027-02-1${n}T07:00:00.000Z`, state: 'succeeded', report: null });
const batchOf = (...ns: number[]): ResultsBatch => ({ runs: ns.map(run), since: {} });

function make() {
  const chat = {
    working: false,
    reason: null as string | null,
    writable: true,
    /** The runs ready now. */
    ready: [1] as number[],
    records: true,
    drafts: [] as Array<{ batch: ResultsBatch; signal: AbortSignal; end: () => void }>,
    held: false,
    committed: [] as string[][],
    lines: [] as string[][],
    prepare: vi.fn(() => Promise.resolve()),
  };
  const source: ResultsSource = {
    prepare: () => chat.prepare(),
    next: () => (chat.ready.length ? batchOf(...chat.ready) : null),
    waiting: () => chat.ready.length,
    writable: () => chat.writable,
    draft: (batch, signal) =>
      new Promise<Commit>((resolve) => {
        const commit: Commit = (still) => {
          chat.committed.push(still.runs.map((r) => r.run_id));
          if (!chat.records) return [];
          chat.ready = chat.ready.filter((n) => !still.runs.some((r) => r.run_id === `cse_${n}`));
          return still.runs;
        };
        const end = () => resolve(commit);
        chat.drafts.push({ batch, signal, end });
        if (!chat.held) end();
      }),
  };
  const recorder = new ResultsRecorder({ source, canStart: () => chat.reason, working: () => chat.working, recorded: (runs) => void chat.lines.push(runs.map((r) => r.run_id)) });
  return { chat, recorder };
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('ResultsRecorder', () => {
  it('records at once from an idle chat, never from the caller, and says it in one line', async () => {
    const { chat, recorder } = make();
    recorder.trigger();
    expect(chat.drafts).toHaveLength(0);
    await tick();
    await tick();
    expect(chat.lines).toEqual([['cse_1']]);
    expect(recorder.state()).toEqual({ count: 0, busy: false });
  });

  it('waits while the chat works, then a moment more, and again before writing', async () => {
    const { chat, recorder } = make();
    chat.working = true;
    chat.held = true;
    recorder.trigger();
    await tick(10_000);
    expect(chat.prepare).not.toHaveBeenCalled();
    chat.working = false;
    recorder.check();
    await tick(INBOX_SETTLE_MS - 1);
    expect(chat.drafts).toHaveLength(0);
    await tick(1);
    expect(chat.drafts).toHaveLength(1);
    chat.working = true;
    chat.drafts[0].end();
    await tick(10_000);
    expect(chat.committed).toEqual([]);
    chat.working = false;
    recorder.check();
    await tick(INBOX_SETTLE_MS);
    await tick();
    expect(chat.committed).toEqual([['cse_1']]);
  });

  it('writes only the runs that can still go after the process, and nothing when none can', async () => {
    for (const [left, committed] of [[[2], [['cse_2']]], [[], []], [[3], []]] as const) {
      const { chat, recorder } = make();
      chat.ready = [1, 2];
      chat.held = true;
      chat.records = false;
      recorder.trigger();
      await tick();
      chat.ready = [...left];
      chat.drafts[0].end();
      await tick();
      await tick();
      expect(chat.committed).toEqual(committed);
    }
  });

  it('remembers a failure, shows the count then only, and tries again at the next trigger', async () => {
    const { chat, recorder } = make();
    chat.records = false;
    expect(recorder.state().count).toBe(0);
    recorder.trigger();
    await tick();
    await tick(INBOX_SETTLE_MS);
    expect([chat.drafts.length, chat.lines.length]).toEqual([1, 0]);
    expect(recorder.state()).toEqual({ count: 1, busy: false });
    chat.records = true;
    recorder.trigger();
    await tick();
    await tick();
    expect(chat.lines).toEqual([['cse_1']]);
    expect(recorder.state().count).toBe(0);
  });

  it('ends the attempt cleanly when a lookup or the process throws', async () => {
    const { chat, recorder } = make();
    chat.prepare.mockRejectedValueOnce(new Error('x'));
    recorder.trigger();
    await tick();
    await tick();
    expect(chat.drafts).toHaveLength(0);
    expect(recorder.state()).toEqual({ count: 1, busy: false });
  });

  it('answers "try again": false at once when the chat is busy, else when the attempt ends', async () => {
    const { chat, recorder } = make();
    chat.working = true;
    await expect(recorder.now()).resolves.toBe(false);
    chat.working = false;
    chat.reason = 'No Claude Code';
    await expect(recorder.now()).resolves.toBe(false);
    chat.reason = null;
    chat.records = false;
    const failed = recorder.now();
    await tick();
    await expect(failed).resolves.toBe(false);
    chat.records = true;
    const ok = recorder.now();
    await tick();
    await expect(ok).resolves.toBe(true);
  });

  it('does nothing when it cannot be kept or a session cannot start', async () => {
    for (const arrange of [(c: ReturnType<typeof make>['chat']) => void (c.writable = false), (c: ReturnType<typeof make>['chat']) => void (c.reason = 'x')]) {
      const { chat, recorder } = make();
      arrange(chat);
      recorder.trigger();
      await tick(INBOX_SETTLE_MS);
      expect(chat.drafts).toHaveLength(0);
    }
  });

  it('stops the process on dispose and writes nothing after', async () => {
    const { chat, recorder } = make();
    chat.held = true;
    recorder.trigger();
    await tick();
    recorder.dispose();
    expect(chat.drafts[0].signal.aborted).toBe(true);
    chat.drafts[0].end();
    recorder.trigger();
    await tick(INBOX_SETTLE_MS);
    expect([chat.committed, chat.drafts.length]).toEqual([[], 1]);
  });
});

describe('the chat of the chief of staff', () => {
  it('gets a line that only shows: no session is started and nothing of a run is in it', async () => {
    vi.useRealTimers();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-rec-org-'));
    let ready = batchOf(1, 2);
    ready.runs[0].report = { outcome: 'done', read: 1, period: { from: '2027-02-11', to: '2027-02-11' }, changed: 0, skipped: 0, unsure: 0, marker: 'none', where: null, proposes: 'PROPOSAL-MARKER', summary: 'SUMMARY-MARKER' };
    const source: ResultsSource = {
      prepare: () => Promise.resolve(),
      next: () => (ready.runs.length ? ready : null),
      waiting: () => ready.runs.length,
      writable: () => true,
      draft: () =>
        Promise.resolve((still) => {
          ready = batchOf();
          return still.runs;
        }),
    };
    const spawned = vi.fn();
    const org = new OrgSession('o1', tmp, path.join(tmp, 'data'), { results: source, canStart: () => null, claudePath: () => 'claude', settings: () => ({ permissionMode: 'default', effort: 'high', cosModel: 'opus' }), spawner: spawned, emit: () => undefined, inboxSettleMs: 5 } as unknown as ConstructorParameters<typeof OrgSession>[3]);
    const send = vi.spyOn(org.cos, 'enqueueChecked');
    const enqueue = vi.spyOn(org.cos, 'enqueue');
    await expect(org.recordResultsNow()).resolves.toBe(true);
    const entries = org.cos.info().entries;
    expect(entries).toMatchObject([{ kind: 'system', author: '', action: 'openScheduled', text: expect.stringContaining('2 results') }]);
    expect(entries[0]).not.toHaveProperty('appMessage');
    expect(JSON.stringify(entries)).not.toContain('MARKER');
    expect([send.mock.calls.length, enqueue.mock.calls.length, spawned.mock.calls.length]).toEqual([0, 0, 0]);
    await org.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('recordsResults', () => {
  const plugin = (installed: string | null, state: PluginStatus['state'] = 'ok') => ({ state, installed }) as PluginStatus;

  it('is true only for an installed plugin new enough', () => {
    expect([plugin('0.49.1'), plugin('0.50.1'), plugin('1.0.0')].map(recordsResults)).toEqual([true, true, true]);
    expect([plugin('0.49.0'), plugin(null), plugin('x'), plugin('0.49.1', 'missing'), plugin('0.49.1', 'unknown'), null, undefined].map(recordsResults)).toEqual(Array(7).fill(false));
  });
});
