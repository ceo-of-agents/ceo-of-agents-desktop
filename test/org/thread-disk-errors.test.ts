// A full disk or a permission error while the chat saves itself: these writes run in stream callbacks, where a throw ends nowhere.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Thread, type ThreadOptions } from '../../src/main/org/thread';
import { setReporter } from '../../src/main/system/unexpected-errors';
import type { AppEvent, ThreadEntry } from '../../src/shared/types';
import { fakeFactory, waitFor } from './helpers';

let dir: string;
let reports: string[];
const threads: Thread[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-thread-disk-'));
  reports = [];
  setReporter((source) => reports.push(source));
});
afterEach(async () => {
  setReporter(() => undefined);
  await Promise.all(threads.splice(0).map((t) => t.stop()));
  fs.rmSync(dir, { recursive: true, force: true });
});

function setup(over: Partial<ThreadOptions>) {
  const events: AppEvent[] = [];
  const th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: fakeFactory(dir, {}).makeSession,
    emit: (e) => events.push(e),
    ...over,
  });
  threads.push(th);
  const entries = () => events.filter((e) => e.type === 'thread-entry').map((e) => (e as { entry: ThreadEntry }).entry.kind);
  return { th, entries };
}
const send = async (th: Thread) => {
  th.enqueue('one', 'user', { kind: 'user', author: 'You', text: 'one' });
  await waitFor(() => !th.busy);
};
const full = () => {
  throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
};

describe('Thread when a write fails', () => {
  it('goes on when the session id cannot be saved', async () => {
    const { th, entries } = setup({ sessions: { get: () => null, set: full, clear: () => undefined } });
    await send(th);
    expect(entries()).toContain('assistant');
    expect(reports).toContain('session-store');
  });

  it('sends the messages again when a stale session id cannot be cleared', async () => {
    const factory = fakeFactory(dir, (n) => ({ FAKE_STALE_RESUME: '1', FAKE_SID: `S${n}` }));
    const { th, entries } = setup({ makeSession: factory.makeSession, sessions: { get: () => ({ sessionId: 'GONE', day: '2026-01-01' }), set: () => undefined, clear: full } });
    await send(th);
    expect(factory.resumeIds).toEqual(['GONE', null]);
    expect(entries()).toContain('assistant');
    expect(reports).toContain('session-store');
  });

  it('renews a chat with a full context when its stored session id cannot be cleared', async () => {
    const factory = fakeFactory(dir, { FAKE_FULL: JSON.stringify({ on: 'one', once: path.join(dir, 'full-once'), form: 'result' }) });
    const { th, entries } = setup({ makeSession: factory.makeSession, sessions: { get: () => ({ sessionId: 'OLD', day: '2026-01-01' }), set: () => undefined, clear: full } });
    await send(th);
    const stopped = th.info().entries.at(-1)!;
    expect(stopped.action).toBe('continue');
    expect(th.continueAfterFull(stopped.id)).toBeNull();
    await waitFor(() => !th.busy);
    expect(factory.resumeIds).toHaveLength(2);
    expect(entries()).toEqual(expect.arrayContaining(['session', 'assistant']));
    expect(reports).toContain('session-store');
  });

  it('goes on and still shows the entries when the chat log cannot be written', async () => {
    // The log's folder is a file.
    fs.writeFileSync(path.join(dir, 'blocked'), '');
    const { th, entries } = setup({ logFile: path.join(dir, 'blocked', 'log.jsonl') });
    await send(th);
    expect(entries()).toEqual(expect.arrayContaining(['user', 'assistant']));
    expect(reports).toContain('chat-log');
    th.trackCommand('ls', { done: Promise.resolve({ outcome: 'done', exitCode: 0, stdout: '', stderr: '', truncated: false }), cancel: () => undefined });
    await waitFor(() => !th.commandRunning);
    await waitFor(() => entries().includes('command'));
  });

  it('shows the new session divider when it cannot be written', () => {
    fs.writeFileSync(path.join(dir, 'blocked'), '');
    const { th, entries } = setup({ logFile: path.join(dir, 'blocked', 'log.jsonl') });
    (th as unknown as { appendDivider(): void }).appendDivider();
    expect(entries()).toEqual(['session']);
  });
});
