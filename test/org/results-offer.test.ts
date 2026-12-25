// When the results of scheduled runs go to the chief of staff: only once the chat is idle, and counted only when its turn
// ended well. The chat and the source are fakes; only the timers are Vitest's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INBOX_SETTLE_MS } from '../../src/main/org/inbox-offer';
import { recordsResults, ResultsOffer } from '../../src/main/org/results-offer';
import type { CheckedMessage } from '../../src/main/org/thread';
import { RESULTS_HEADING, type ResultsBatch } from '../../src/main/scheduled/results';
import type { PluginStatus } from '../../src/shared/types';

const run = (n: number) => ({ task_id: 'trig_a', run_id: `cse_${n}`, started_at: '2027-02-11T07:00:00.000Z', state: 'succeeded' as const, report: null });
const batchOf = (...ns: number[]): ResultsBatch => ({ runs: ns.map(run), since: {} });

function make() {
  const chat = {
    working: false,
    busyBeside: false,
    continuedDue: false,
    inFlight: false,
    reason: null as string | null,
    writable: true,
    batch: batchOf(1) as ResultsBatch | null,
    handed: [] as ResultsBatch[],
    sent: [] as Array<() => CheckedMessage | null>,
    prepare: vi.fn(() => Promise.resolve()),
  };
  const offer = new ResultsOffer({
    source: { prepare: () => chat.prepare(), next: () => chat.batch, writable: () => chat.writable, handed: (b) => void chat.handed.push(b) },
    canStart: () => chat.reason,
    working: () => chat.working,
    busyBeside: () => chat.busyBeside,
    continuedDue: () => chat.continuedDue,
    inFlight: () => chat.inFlight,
    send: (prepare) => void chat.sent.push(prepare),
    cosName: () => 'Ada',
  });
  return { chat, offer };
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('ResultsOffer', () => {
  it('sends at once from an idle chat, never from the caller, and counts it when the turn ends well', async () => {
    const { chat, offer } = make();
    offer.trigger();
    expect(chat.sent).toHaveLength(0);
    await tick();
    expect(chat.sent).toHaveLength(1);
    const message = chat.sent[0]()!;
    expect(message.display).toMatchObject({ kind: 'system', author: '' });
    expect(message.display.text).toContain('Ada');
    expect(message.wire.startsWith(`${RESULTS_HEADING}\n`)).toBe(true);
    expect(chat.handed).toEqual([]);
    offer.turnEnded(true);
    expect(chat.handed).toEqual([batchOf(1)]);
  });

  it('counts nothing of a failed turn and tries again at the next trigger only', async () => {
    const { chat, offer } = make();
    offer.trigger();
    await tick();
    chat.sent[0]();
    offer.turnEnded(false);
    offer.check();
    await tick(INBOX_SETTLE_MS);
    expect([chat.sent.length, chat.handed.length]).toEqual([1, 0]);
    offer.trigger();
    await tick();
    expect(chat.sent).toHaveLength(2);
  });

  it('waits while the chat works, then a moment more', async () => {
    const { chat, offer } = make();
    chat.working = true;
    offer.trigger();
    await tick(10_000);
    expect(chat.prepare).not.toHaveBeenCalled();
    chat.working = false;
    offer.check();
    await tick(INBOX_SETTLE_MS - 1);
    expect(chat.sent).toHaveLength(0);
    await tick(1);
    expect(chat.sent).toHaveLength(1);
  });

  it('waits when the chat started working while the account was looked up', async () => {
    const { chat, offer } = make();
    chat.prepare.mockImplementationOnce(async () => void (chat.working = true));
    offer.trigger();
    await tick();
    expect(chat.sent).toHaveLength(0);
    chat.working = false;
    offer.check();
    await tick(INBOX_SETTLE_MS);
    expect(chat.sent).toHaveLength(1);
  });

  it('gives up when a session cannot start, nothing is new, it cannot be kept or the lookup fails', async () => {
    const cases: Array<(c: ReturnType<typeof make>['chat']) => () => void> = [
      (c) => ((c.reason = 'No Claude Code'), () => (c.reason = null)),
      (c) => ((c.batch = null), () => (c.batch = batchOf(1))),
      (c) => ((c.writable = false), () => (c.writable = true)),
      (c) => (c.prepare.mockRejectedValueOnce(new Error('x')), () => undefined),
    ];
    for (const arrange of cases) {
      const { chat, offer } = make();
      const mend = arrange(chat);
      offer.trigger();
      await tick();
      mend();
      offer.check();
      await tick(INBOX_SETTLE_MS);
      expect(chat.sent).toHaveLength(0);
      offer.trigger();
      await tick();
      expect(chat.sent).toHaveLength(1);
    }
  });

  it('keeps asking until a session that must be continued has started', async () => {
    const { chat, offer } = make();
    chat.continuedDue = true;
    offer.trigger();
    await tick();
    expect(chat.sent).toHaveLength(0);
    chat.continuedDue = false;
    offer.check();
    await tick();
    expect(chat.sent).toHaveLength(1);
  });

  it('drops the message when something is beside it (busyBeside), and sends it later', async () => {
    const { chat, offer } = make();
    offer.trigger();
    await tick();
    chat.busyBeside = true;
    expect(chat.sent[0]()).toBeNull();
    chat.busyBeside = false;
    offer.check();
    await tick(INBOX_SETTLE_MS);
    expect(chat.sent).toHaveLength(2);
  });

  it('has nothing to say once the runs went meanwhile, and does not ask twice while one is on its way', async () => {
    const { chat, offer } = make();
    offer.trigger();
    await tick();
    chat.batch = null;
    expect(chat.sent[0]()).toBeNull();
    chat.batch = batchOf(2);
    chat.inFlight = true;
    offer.trigger();
    await tick(INBOX_SETTLE_MS);
    expect(chat.sent).toHaveLength(1);
  });

  it('does nothing after dispose', async () => {
    const { chat, offer } = make();
    offer.trigger();
    offer.dispose();
    offer.trigger();
    await tick(INBOX_SETTLE_MS);
    expect(chat.sent).toHaveLength(0);
  });
});

describe('recordsResults', () => {
  const plugin = (installed: string | null, state: PluginStatus['state'] = 'ok') => ({ state, installed }) as PluginStatus;

  it('is true only for an installed plugin new enough', () => {
    expect([plugin('0.49.1'), plugin('0.50.1'), plugin('1.0.0')].map(recordsResults)).toEqual([true, true, true]);
    expect([plugin('0.49.0'), plugin(null), plugin('x'), plugin('0.49.1', 'missing'), plugin('0.49.1', 'unknown'), null, undefined].map(recordsResults)).toEqual(Array(7).fill(false));
  });
});
