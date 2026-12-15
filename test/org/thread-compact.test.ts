import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Thread } from '../../src/main/org/thread';
import { t } from '../../src/shared/strings';
import { fakeFactory, waitFor, type Factory } from './helpers';

let dir: string;
let th: Thread | null = null;
let factory: Factory;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-compact-'));
});
afterEach(async () => {
  await th?.stop();
  th = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

const log = () => path.join(dir, 'fake.log');
const wire = () =>
  fs
    .readFileSync(log(), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => (l.startsWith('ARGS') ? 'START' : (JSON.parse(l).message.content as string)));

function setup(env: Record<string, string>) {
  factory = fakeFactory(dir, { FAKE_LOG: log(), FAKE_TOOL_RESULTS: '1', FAKE_TOOLS: JSON.stringify([{ name: 'Read', input: { file_path: '/x/a.md' } }]), ...env });
  th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: factory.makeSession,
    sessions: { get: () => null, set: () => undefined, clear: () => undefined },
    fresh: { idleMs: () => 30 * 60_000, sizeTokens: () => 100_000 },
    emit: () => undefined,
    now: () => new Date(2026, 2, 10, 12, 0),
  });
  return th;
}
const user = (text: string) => ({ kind: 'user' as const, author: 'You', text });
const idle = (x: Thread) => waitFor(() => !x.busy);

describe('Thread: Claude Code compacts the context inside a turn', () => {
  it('one system line, the message sent and answered once, and no continued session for the next message', async () => {
    const x = setup({ FAKE_COMPACT: '1', FAKE_REPLY: 'Done.' });
    x.enqueue('long job', 'user', user('long job'));
    await idle(x);
    // the turn ended with the context already small again (below the limit): the size trigger stays off
    factory.sessions[0].emit('context', 40_000);
    expect(wire()).toEqual(['START', 'long job']);
    const entries = x.info().entries;
    expect(entries.filter((e) => e.kind === 'system').map((e) => e.text)).toEqual([t('thread.compacted')]);
    expect(entries.filter((e) => e.kind === 'assistant').map((e) => e.text)).toEqual(['Done.']);
    expect(entries.filter((e) => e.kind === 'user')).toHaveLength(1);
    expect(entries.filter((e) => e.kind === 'error')).toHaveLength(0);
    // the next message goes to the same process: no new session, no continuation text
    x.enqueue('again', 'user', user('again'));
    await idle(x);
    expect(factory.sessions).toHaveLength(1);
    expect(wire()).toEqual(['START', 'long job', 'again']);
    expect(x.info().entries.filter((e) => e.kind === 'session')).toHaveLength(1);
  });

  it('a compaction with no turn open adds nothing', async () => {
    const x = setup({});
    x.enqueue('hi', 'user', user('hi'));
    await idle(x);
    const before = x.info().entries.length;
    factory.sessions[0].emit('compacted', 'manual', 90_000);
    expect(x.info().entries).toHaveLength(before);
  });
});
