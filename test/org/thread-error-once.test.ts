// A failed turn shows its error once, in the error bar (#224): the entries that land in the log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeSession } from '../../src/main/claude/session';
import { Thread, type TurnResult } from '../../src/main/org/thread';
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
  await th?.stop();
  th = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

let idleAsides = 0;

function start(spawner: Spawner, noErrorBar?: true) {
  idleAsides = 0;
  th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner }),
    sessions: { get: () => null, set: () => undefined, clear: () => undefined },
    emit: () => undefined,
    onIdleAside: () => idleAsides++,
    noErrorBar,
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
