// What a failed turn's end carries (#224): the full text, and the text without the synthetic message that repeats the
// result, for the thread to use when its error bar shows that result.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeSession, type Aside, type TurnEnd } from '../../src/main/claude/session';
import { waitFor } from '../org/helpers';
import { delta, failure, init, life, ran, result, said, scripted, synthetic } from './scripted-claude';

let dir: string;
let s: ClaudeSession | null = null;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-once-'));
});
afterEach(async () => {
  await s?.stop();
  s = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

function run(steps: unknown[]) {
  s = new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner: scripted(dir, steps) });
  const ends: TurnEnd[] = [];
  const asides: Aside[] = [];
  s.on('turn-end', (r: TurnEnd) => ends.push(r));
  s.on('aside', (a: Aside) => asides.push(a));
  s.send('hi');
  return { ends, asides, end: async () => (await waitFor(() => ends.length > 0), ends[0]) };
}

const ERR = 'API Error: 500 Internal server error';

describe('the turn end of a failed turn', () => {
  it('leaves the synthetic error out of what was written, blocks and their starts kept', async () => {
    const r = await run([init, said('First.'), ...ran, said('Then this.'), synthetic(ERR), failure(ERR, 500)]).end();
    expect(r.text).toBe(`First.\n\nThen this.\n\n${ERR}`);
    expect(r.withoutError).toEqual({ text: 'First.\n\nThen this.', blockStarts: [0, 8] });
  });

  it('has nothing left when only the error came', async () => {
    const r = await run([init, synthetic(ERR), failure(ERR, 500)]).end();
    expect(r.withoutError).toEqual({ text: '' });
  });

  it('streamed text never held the synthetic message', async () => {
    const r = await run([init, delta('Half'), said('Half'), synthetic(ERR), failure(ERR, 500)]).end();
    expect((r.withoutError ?? r).text).toBe('Half');
  });

  it('keeps a synthetic message that is not the result text', async () => {
    const r = await run([init, synthetic('A notice.'), failure(ERR, 500)]).end();
    expect(r.withoutError).toBeUndefined();
    expect(r.text).toBe('A notice.');
  });

  it.each([400, 413, 422])('marks status %i as one that would fail again', async (status) => {
    expect((await run([init, failure(ERR, status)]).end()).noRetry).toBe(true);
  });

  it.each([401, 402, 403, 404, 408, 409, 429, 500, 529, undefined])('leaves status %s open to a new try', async (status) => {
    expect((await run([init, failure(ERR, status)]).end()).noRetry).toBeUndefined();
  });

  it('says when the text of the failure is stderr', async () => {
    const r = await run([init, said('Started.'), { stderr: 'one\ntwo\n' }, { exit: 3 }]).end();
    expect(r).toMatchObject({ isError: true, fromStderr: true, resultText: 'one\ntwo\n', text: 'Started.' });
  });

  it('a held result that ends the message keeps both texts', async () => {
    const r = await run([life('queued'), init, said('Mine.'), synthetic(ERR), failure(ERR, 400), life('completed')]).end();
    expect(r).toMatchObject({ isError: true, noRetry: true, withoutError: { text: 'Mine.' } });
  });

  it('a held result released as an aside keeps the text once', async () => {
    const t = run([life('queued'), init, synthetic(ERR), failure(ERR, 500), life('started'), init, said('answer'), result('answer'), life('completed')]);
    await t.end();
    expect(t.asides).toEqual([{ text: ERR, blockStarts: [0], failure: { resultText: ERR, withoutError: { text: '' } } }]);
    expect(t.ends[0].text).toBe('answer');
  });
});

describe('a failed turn Claude Code started by itself (#229)', () => {
  const answered = [init, said('answer'), result('answer'), init];

  async function own(steps: unknown[]) {
    const r = run([...answered, ...steps]);
    await waitFor(() => r.asides.length > 0);
    return r.asides[0];
  }

  it('carries the failure with the text written before it, and that text without the error', async () => {
    expect(await own([said('Report.'), synthetic(ERR), failure(ERR, 500)])).toEqual({
      text: `Report.\n\n${ERR}`,
      blockStarts: [0],
      failure: { resultText: ERR, withoutError: { text: 'Report.', blockStarts: [0] } },
    });
  });

  it('carries it when only the error came', async () => {
    expect((await own([synthetic(ERR), failure(ERR, 500)])).failure).toEqual({ resultText: ERR, withoutError: { text: '' } });
  });

  it('is emitted with no text and no synthetic message', async () => {
    expect(await own([failure(ERR, 500)])).toEqual({ text: '', failure: { resultText: ERR } });
  });

  it('has no failure when it succeeded', async () => {
    expect(await own([said('Report.'), result('Report.')])).toEqual({ text: 'Report.', blockStarts: [0] });
  });

  it('a held failed result before the process exits stays text only: the turn end says the error', async () => {
    const r = run([life('queued'), init, synthetic(ERR), failure(ERR, 500), { exit: 3 }]);
    expect(await r.end()).toMatchObject({ isError: true, fromStderr: true });
    expect(r.asides).toEqual([{ text: ERR, blockStarts: [0] }]);
  });

  it('a held failed result with no text stays silent when the process exits', async () => {
    const r = run([life('queued'), init, failure('No conversation found with session ID: x'), { exit: 1 }]);
    await r.end();
    expect(r.asides).toEqual([]);
  });
});

describe('the process exits during a turn Claude Code started by itself (#232)', () => {
  const answered = [init, said('answer'), result('answer')];
  const stopped = { resultText: '', fromStderr: true };

  async function exited(steps: unknown[]) {
    const r = run(steps);
    const seen: Array<Aside | 'exit'> = [];
    let running: boolean | undefined;
    s!.on('aside', (a: Aside) => ((running = s!.turnRunning || s!.running), seen.push(a)));
    s!.on('exit', () => seen.push('exit'));
    await waitFor(() => seen.includes('exit'));
    return { ...r, seen, running };
  }

  it.each([1, 0])('emits the text and the failure before the exit (code %i), never the stderr text', async (code) => {
    const r = await exited([...answered, { stderr: 'an old warning\n' }, init, said('Report.'), { exit: code }]);
    expect(r.seen).toEqual([{ text: 'Report.', blockStarts: [0], failure: stopped }, 'exit']);
    expect(r.running).toBe(false);
    expect(r.ends).toHaveLength(1);
  });

  it('keeps streamed text', async () => {
    const r = await exited([...answered, init, delta('Half'), { exit: 1 }]);
    expect(r.asides).toEqual([{ text: 'Half', blockStarts: [0], failure: stopped }]);
  });

  it('emits the failure when nothing was written', async () => {
    const r = await exited([...answered, init, { exit: 1 }]);
    expect(r.asides).toEqual([{ text: '', failure: stopped }]);
  });

  it('emits nothing when the process exits while idle', async () => {
    const r = await exited([...answered, { exit: 1 }]);
    expect(r.asides).toEqual([]);
  });

  it('emits no aside when the message\'s own turn was cut: its turn end says it', async () => {
    const r = await exited([init, said('Started.'), { exit: 1 }]);
    expect(r.asides).toEqual([]);
    expect(r.ends).toHaveLength(1);
    expect(r.ends[0]).toMatchObject({ isError: true, fromStderr: true, text: 'Started.' });
  });
});
