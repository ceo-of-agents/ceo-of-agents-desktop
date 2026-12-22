// A topic marker that opens a later text block of a turn (after a tool call) still opens the topic.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeSession } from '../../src/main/claude/session';
import { Thread, type TurnResult } from '../../src/main/org/thread';
import type { Spawner } from '../../src/main/system/exec';
import { chaptersFromEntries, type ThreadCard } from '../../src/shared/chapters';
import { waitFor } from '../org/helpers';

const FAKE = path.join(__dirname, '..', 'fixtures', 'claude', 'fake-claude.mjs');
const MARKER = '[Price](coa:chapter/price)';

let dir: string;
const threads: Thread[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-later-'));
});
afterEach(async () => {
  await Promise.all(threads.splice(0).map((t) => t.stop()));
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A part of a turn: a text block (the strings are its deltas) or a tool call. */
type Part = string[] | 'tool';

/** The stream of one turn; `partial` false leaves the deltas out (only the whole `assistant` blocks). */
function stream(parts: Part[], partial: boolean): string {
  const lines: unknown[] = [{ type: 'system', subtype: 'init', session_id: 's1', model: 'm' }];
  parts.forEach((p, i) => {
    if (p === 'tool') {
      lines.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'Read', input: {} }] } });
      lines.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'x' }] } });
      return;
    }
    if (partial) for (const text of p) lines.push({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
    lines.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: p.join('') }] } });
  });
  lines.push({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, result: 'ok', session_id: 's1' });
  return lines.map((l) => JSON.stringify(l)).join('\n');
}

async function reply(parts: Part[], partial = true) {
  const file = path.join(dir, 'turn.jsonl');
  fs.writeFileSync(file, stream(parts, partial));
  const spawner: Spawner = (_c, _a, opts) => spawn(process.execPath, [FAKE], { ...opts, env: { ...process.env, FAKE_FIXTURE: file } });
  const th = new Thread({ orgId: 'o1', threadId: 'cos', title: 'T', speaker: 'Ada', logFile: path.join(dir, 'log.jsonl'), makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner }), emit: () => undefined });
  threads.push(th);
  const results: TurnResult[] = [];
  th.onTurnEnd((r) => results.push(r));
  th.enqueue('go', 'user', { kind: 'user', author: 'You', text: 'go' });
  await waitFor(() => results.length === 1);
  const entries = th.info().entries;
  return { entries, entry: entries.find((e) => e.kind === 'assistant')! };
}

const card = (opened: string): ThreadCard => ({ slug: 'price', title: 'Price', schema: 'thread/2', theme: '', opened, updated: opened, source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 0, problems: [] });

describe('a topic marker after a tool call', () => {
  it.each([
    ['streamed', true],
    ['whole blocks', false],
  ])('opens the topic at that reply (%s)', async (_name, partial) => {
    const { entries, entry } = await reply([['Let me look.'], 'tool', [`${MARKER}\n\nThe price is flat.`]], partial);
    expect(entry.text).toBe(`Let me look.\n\n${MARKER}\n\nThe price is flat.`);
    const chapter = chaptersFromEntries(entries, [], [card('2000-01-01')]).find((c) => c.slug === 'price');
    expect(chapter?.startEntryId).toBe(entry.id);
  });

  const starts = (text: string, offsets?: number[]) => offsets?.map((o) => text.slice(o));

  it('gives exact block starts over several deltas, several tools in a row and more blocks', async () => {
    for (const partial of [true, false]) {
      const { entry } = await reply([['On', 'e.'], 'tool', 'tool', ['Tw', 'o.'], 'tool', [MARKER, '\n\nThree.']], partial);
      expect(starts(entry.text, entry.blockStarts)).toEqual([`One.\n\nTwo.\n\n${MARKER}\n\nThree.`, `Two.\n\n${MARKER}\n\nThree.`, `${MARKER}\n\nThree.`]);
      fs.rmSync(path.join(dir, 'log.jsonl'));
    }
  });

  it('starts at 0 when a tool ran before any text, and for a single block', async () => {
    expect((await reply(['tool', [`${MARKER}\n\nHi.`]])).entry.blockStarts).toEqual([0]);
    fs.rmSync(path.join(dir, 'log.jsonl'));
    expect((await reply([[`See ${MARKER}.`]], false)).entry.blockStarts).toEqual([0]);
  });

  it('keeps no block starts on a reply with no topic link', async () => {
    const { entry } = await reply([['One.'], 'tool', ['Two.']]);
    expect(entry).not.toHaveProperty('blockStarts');
  });
});
