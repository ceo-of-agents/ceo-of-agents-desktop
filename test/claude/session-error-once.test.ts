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
    expect(t.asides).toEqual([{ text: ERR, blockStarts: [0] }]);
    expect(t.ends[0].text).toBe('answer');
  });
});
