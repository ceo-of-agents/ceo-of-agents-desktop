// A failed turn shows its error once, in the error bar (#224): the entries that land in the log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeSession, TURN_IDLE_MS, type Aside } from '../../src/main/claude/session';
import { Thread, type ThreadOptions, type TurnResult } from '../../src/main/org/thread';
import type { Spawner } from '../../src/main/system/exec';
import { delta, failure, init, life, nextMessage, ran, result, said, scripted, synthetic } from '../claude/scripted-claude';
import { waitFor } from './helpers';
import { t as tr } from '../../src/shared/strings';

let dir: string;
let th: Thread | null = null;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-once-th-'));
});
afterEach(async () => {
  vi.useRealTimers(); // first: stopping a thread needs them, also after a failed case
  await th?.stop();
  th = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

let idleAsides = 0;
/** What the thread's processes emitted as asides, shown or not. */
let sessionAsides: Aside[] = [];

function start(spawner: Spawner, noErrorBar?: true, options?: Partial<ThreadOptions>) {
  idleAsides = 0;
  sessionAsides = [];
  th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner }).on('aside', (a: Aside) => sessionAsides.push(a)),
    sessions: { get: () => null, set: () => undefined, clear: () => undefined },
    emit: () => undefined,
    onIdleAside: () => idleAsides++,
    noErrorBar,
    ...options,
  });
  const results: TurnResult[] = [];
  th.onTurnEnd((r) => results.push(r));
  th.enqueue('hi', 'user', { kind: 'user', author: 'You', text: 'hi' });
  const entries = () => th!.info().entries;
  const of = (kind: string) => entries().filter((e) => e.kind === kind);
  const texts = (kind: string) => of(kind).map((e) => e.text);
  return { results, entries, of, texts };
}

async function turn(steps: unknown[], before?: () => void, noErrorBar?: true) {
  const t = start(scripted(dir, steps), noErrorBar);
  before?.();
  await waitFor(() => t.results.length > 0);
  return t;
}

const ERR = 'API Error: 500 Internal server error';

describe('a failed turn shows its error once', () => {
  it('after streamed text', async () => {
    const t = await turn([init, delta('Half an answer.'), said('Half an answer.'), synthetic(ERR), failure(ERR, 500)]);
    expect(t.texts('assistant')).toEqual(['Half an answer.']);
    expect(t.texts('error')).toEqual([ERR]);
  });

  it('after blocks that were not streamed, with their steps and the message they answer', async () => {
    const link = '[Topic](coa:chapter/topic)';
    const t = await turn([init, said('First.'), ...ran, said(link), synthetic(ERR), failure(ERR, 500)]);
    const [reply] = t.of('assistant');
    expect(t.texts('assistant')).toEqual([`First.\n\n${link}`]);
    expect(reply.blockStarts).toEqual([0, 8]);
    expect(reply.answers).toEqual([t.of('user')[0].id]);
    expect(t.of('activity')[0].steps).toHaveLength(1);
    expect(t.texts('error')).toEqual([ERR]);
  });

  it('with no message at all when nothing else was written; listeners still get the failure', async () => {
    const t = await turn([init, synthetic(ERR), failure(ERR, 500)]);
    expect(t.of('assistant')).toEqual([]);
    expect(t.texts('error')).toEqual([ERR]);
    expect(t.texts('system')).toEqual([]);
    expect(t.results[0]).toMatchObject({ isError: true, resultText: ERR });
  });

  it('keeps every line of the error', async () => {
    const long = 'API Error: 500\nThe server said:\nplease wait';
    const t = await turn([init, synthetic(long), failure(`${long}\n`, 500)]);
    expect(t.texts('error')).toEqual([long]);
    expect(t.of('assistant')).toEqual([]);
  });

  it('keeps only the last line of stderr, and the text not in the bar stays', async () => {
    const t = await turn([init, synthetic(ERR), { stderr: 'trace\nsegmentation fault\n' }, { exit: 3 }]);
    expect(t.texts('error')).toEqual(['segmentation fault']);
    expect(t.texts('assistant')).toEqual([ERR]);
  });

  it('keeps only the last line of stderr when the process cannot start', async () => {
    const t = start(() => {
      throw new Error('trace\nspawn failed');
    });
    await waitFor(() => t.results.length > 0);
    expect(t.texts('error')).toEqual(['spawn failed']);
  });

  it('a usage limit: the app says it, the raw text shows nowhere', async () => {
    const raw = 'Claude usage limit reached · try later';
    const t = await turn([init, synthetic(raw), failure(raw, 429)]);
    expect(t.of('assistant')).toEqual([]);
    expect(t.texts('error')).toHaveLength(1);
    expect(t.texts('error')[0]).toMatch(/^Usage limit reached/);
  });

  it('a step limit: the bar does not show the notice, so the notice stays', async () => {
    const t = await turn([init, said('Start.'), synthetic('A notice.'), result('A notice.', { subtype: 'error_max_turns', is_error: true })]);
    expect(t.texts('assistant')).toEqual(['Start.\n\nA notice.']);
    expect(t.texts('error')).toEqual(['Claude Code reached its step limit before it finished.']);
  });

  it('a turn the user stopped has no bar, so its text stays', async () => {
    const t = await turn([init, said('Start.'), synthetic(ERR), failure(ERR)], () => {
      (th as unknown as { interruptedAt: number }).interruptedAt = Date.now();
    });
    expect(t.of('error')).toEqual([]);
    expect(t.texts('assistant')).toEqual([`Start.\n\n${ERR}`]);
  });

  it('a held result that was the message\'s own', async () => {
    const t = await turn([life('queued'), init, said('Mine.'), synthetic(ERR), failure(ERR, 500), life('completed')]);
    expect(t.texts('assistant')).toEqual(['Mine.']);
    expect(t.texts('error')).toEqual([ERR]);
  });

  it('a held result of a turn of its own shows its error once, in the bar', async () => {
    const t = await turn([life('queued'), init, synthetic(ERR), failure(ERR, 500), life('started'), init, said('answer'), result('answer'), life('completed')]);
    expect(t.texts('assistant')).toEqual(['answer']);
    expect(t.texts('error')).toEqual([ERR]);
    expect(t.of('error')[0].ownTurn).toBe(true);
    expect(idleAsides).toBe(0);
  });

  it('a turn of its own after the reply shows its error once, in the bar', async () => {
    const t = await turn([life('queued'), life('started'), init, said('answer'), result('answer'), life('completed'), init, synthetic(ERR), failure(ERR, 500)]);
    await waitFor(() => t.of('error').length === 1);
    expect(t.texts('assistant')).toEqual(['answer']);
    expect(t.texts('error')).toEqual([ERR]);
  });

  it('marks the bar of a request that would fail again, and no other', async () => {
    const first = (await turn([init, failure('API Error: 413', 413)])).of('error')[0];
    expect(first.noRetry).toBe(true);
    expect(first.ownTurn).toBeUndefined();
    await th?.stop();
    fs.rmSync(path.join(dir, 'log.jsonl'));
    expect((await turn([init, failure(ERR, 529)])).of('error')[0].noRetry).toBeUndefined();
  });
});

describe('a failed turn Claude Code started by itself (#229)', () => {
  const answered = [init, said('answer'), result('answer'), init];
  const stopNow = () => {
    (th as unknown as { interruptedAt: number }).interruptedAt = Date.now();
  };

  async function own(steps: unknown[], before?: () => void, noErrorBar?: true) {
    const t = await turn([...answered, ...steps], before, noErrorBar);
    await waitFor(() => idleAsides === 1);
    return t;
  }

  it('keeps the text, then one error entry marked as its own', async () => {
    const t = await own([said('Report.'), synthetic(ERR), failure(ERR, 500)]);
    expect(t.entries().slice(-2).map((e) => [e.kind, e.text])).toEqual([['assistant', 'Report.'], ['error', ERR]]);
    expect(t.of('error')).toHaveLength(1);
    expect(t.of('error')[0].ownTurn).toBe(true);
  });

  it('in a chat whose view shows no error entries, the message keeps the error text', async () => {
    const t = await own([said('Report.'), synthetic(ERR), failure(ERR, 500)], undefined, true);
    expect(t.texts('assistant')).toEqual(['answer', `Report.\n\n${ERR}`]);
    expect(t.texts('error')).toEqual([ERR]);
  });

  it('with no synthetic message, keeps every line of the result', async () => {
    const long = 'API Error: 500\nplease wait';
    const t = await own([failure(long, 500)]);
    expect(t.texts('assistant')).toEqual(['answer']);
    expect(t.texts('error')).toEqual([long]);
  });

  it('a usage limit: the app says it, the raw text shows nowhere', async () => {
    const raw = 'Claude usage limit reached · try later';
    const t = await own([synthetic(raw), failure(raw, 429)]);
    expect(t.texts('assistant')).toEqual(['answer']);
    expect(t.texts('error')[0]).toMatch(/^Usage limit reached/);
    expect(t.of('error')[0].ownTurn).toBe(true);
  });

  it('with no error text, says so in the app\'s words, never that the process stopped', async () => {
    const t = await own([failure('', 500)]);
    expect(t.texts('error')).toEqual([tr('thread.unfinished')]);
  });

  it('a model that needs a newer Claude Code carries what the update line needs', async () => {
    const old = 'API Error: 400 Claude Code 2.1.354 does not support this model; version 2.1.400 or newer is required';
    const t = await own([synthetic(old), failure(old, 400)]);
    expect(t.of('error')[0]).toMatchObject({ ownTurn: true, modelUpdate: { had: '2.1.354', required: '2.1.400' } });
  });

  it('just after Stop: no error entry, the text as it was', async () => {
    const t = await own([said('Report.'), synthetic(ERR), failure(ERR)], stopNow);
    expect(t.of('error')).toEqual([]);
    expect(t.texts('assistant')).toEqual(['answer', `Report.\n\n${ERR}`]);
    expect((th as unknown as { interruptedAt: number | null }).interruptedAt).not.toBeNull();
  });

  it('a normal message still works after it', async () => {
    const t = await own([synthetic(ERR), failure(ERR, 500), nextMessage, init, said('again'), result('again')]);
    th!.enqueue('more', 'user', { kind: 'user', author: 'You', text: 'more' });
    await waitFor(() => t.results.length === 2);
    expect(t.texts('assistant')).toEqual(['answer', 'again']);
    expect(t.texts('error')).toEqual([ERR]);
    expect(t.results[1].isError).toBe(false);
  });
});

describe('the process exits during a turn Claude Code started by itself (#232)', () => {
  const answered = [init, said('answer'), result('answer')];
  const again = [init, said('again'), result('again')];
  const send = () => th!.enqueue('more', 'user', { kind: 'user', author: 'You', text: 'more' });

  /** The first process plays `first`, each later one a plain reply. */
  function spawning(first: unknown[]): Spawner {
    let n = 0;
    return (c, a, o) => scripted(dir, n++ === 0 ? first : again)(c, a, o);
  }

  async function exited(first: unknown[]) {
    let exits = 0;
    const t = start(spawning(first), undefined, { onSessionExit: () => exits++ });
    await waitFor(() => exits === 1);
    return t;
  }

  it.each([1, 0])('keeps the text, then says once that Claude Code stopped (code %i)', async (code) => {
    const t = await exited([...answered, init, said('Report.'), { exit: code }]);
    expect(t.entries().slice(-2).map((e) => [e.kind, e.text])).toEqual([['assistant', 'Report.'], ['error', tr('thread.processExited')]]);
    expect(t.of('error')).toHaveLength(1);
    expect(t.of('error')[0].ownTurn).toBe(true);
    expect(idleAsides).toBe(1);
  });

  it('says it with no text written', async () => {
    const t = await exited([...answered, { stderr: 'an old warning\n' }, init, { exit: 1 }]);
    expect(t.texts('assistant')).toEqual(['answer']);
    expect(t.texts('error')).toEqual([tr('thread.processExited')]);
    expect(t.of('error')[0].ownTurn).toBe(true);
  });

  it('the next message starts a new process and gets its reply', async () => {
    const t = await exited([...answered, init, { exit: 1 }]);
    send();
    await waitFor(() => t.results.length === 2);
    expect(t.texts('assistant')).toEqual(['answer', 'again']);
    expect(t.texts('error')).toEqual([tr('thread.processExited')]);
    expect(t.results[1].isError).toBe(false);
  });

  it('an exit while idle says nothing', async () => {
    const t = await exited([...answered, { exit: 1 }]);
    expect(sessionAsides).toEqual([]);
    expect(t.of('error')).toEqual([]);
    expect(idleAsides).toBe(0);
  });

  it('an exit during a message\'s turn says it once, not as a turn of its own', async () => {
    const t = await exited([init, said('Started.'), { exit: 1 }]);
    await waitFor(() => t.results.length === 1);
    expect(t.texts('error')).toEqual([tr('thread.processExited')]);
    expect(t.of('error')[0].ownTurn).toBeUndefined();
    expect(sessionAsides).toEqual([]);
  });

  describe('the app stops it: nothing is said', () => {
    async function running(options?: Partial<ThreadOptions>) {
      const t = start(spawning([...answered, init, said('Working.')]), undefined, options);
      await waitFor(() => t.results.length === 1 && th!.turnRunning);
      return t;
    }

    /** The stop did cut a turn of its own (the process said so), and the chat shows none of it. */
    function silent(t: ReturnType<typeof start>) {
      expect(sessionAsides).toHaveLength(1);
      expect(sessionAsides[0].failure).toEqual({ resultText: '', fromStderr: true });
      expect(t.of('error')).toEqual([]);
      expect(t.texts('assistant')).not.toContain('Working.');
      expect(idleAsides).toBe(0);
    }

    /** The running turn stays silent past its idle limit, on a fake clock: it is open, but no longer counts as running. */
    async function pastLimit() {
      const session = (th as any).session; // eslint-disable-line @typescript-eslint/no-explicit-any
      // Its last line has arrived: one read later would start the limit over.
      await waitFor(() => session.blocks.some((b: { text: string }) => b.text === 'Working.'));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      session.handleEvents([{ kind: 'activity' }]); // the idle limit starts over, on the fake clock
      await vi.advanceTimersByTimeAsync(TURN_IDLE_MS);
      vi.useRealTimers();
      expect(th!.turnRunning).toBe(true);
      expect(th!.turnActive).toBe(false);
    }

    it('the chat closes', async () => {
      const t = await running();
      await th!.dispose();
      silent(t);
    });

    it('the app quits (what `OrgSession.stopAll` does to each chat)', async () => {
      const t = await running();
      th!.stopCommands();
      await th!.stop();
      silent(t);
    });

    it('a restart after a plugin update waits for the turn; when the wait is up the chat is stopped', async () => {
      const t = await running();
      const restarted = th!.restart();
      await th!.stop(0); // what `OrgSession.restartSessions` does when its wait is up
      await restarted;
      silent(t);
    });

    it('a settings restart at the next message, once the turn has been silent past its limit', async () => {
      let changed = false;
      const t = await running({ needsRestart: () => changed });
      changed = true;
      await pastLimit();
      send();
      await waitFor(() => t.results.length === 2);
      silent(t);
      expect(t.texts('assistant')).toEqual(['answer', 'again']);
    });

    it('a new session at the next message, once the turn has been silent past its limit', async () => {
      const t = await running({ fresh: { idleMs: () => 0, sizeTokens: () => 0 } });
      await pastLimit();
      expect(th!.requestNewSession()).toBe(true);
      send();
      await waitFor(() => t.results.length === 2);
      silent(t);
      expect(t.of('session').length).toBeGreaterThan(0);
      expect(t.texts('assistant')).toEqual(['answer', 'again']);
    });
  });
});
