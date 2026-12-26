// "Stop and replace": Thread.withdrawQueued sends the interrupt with cancel_queued and marks a message withdrawn only
// after Claude Code lists it as cancelled (fake Claude Code: fake-claude-lifecycle.mjs, scenario cancel-queued).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeSession } from '../../src/main/claude/session';
import type { ClaudeEvent } from '../../src/main/claude/stream';
import type { Spawner } from '../../src/main/system/exec';
import { Thread } from '../../src/main/org/thread';
import { waitFor } from './helpers';

const FAKE = path.join(__dirname, '..', 'fixtures', 'claude', 'fake-claude-lifecycle.mjs');

let dir: string;
const threads: Thread[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-wd-'));
});
afterEach(async () => {
  await Promise.all(threads.splice(0).map((t) => t.stop()));
  fs.rmSync(dir, { recursive: true, force: true });
});

function make(env: Record<string, string> = {}, extra: Partial<ConstructorParameters<typeof Thread>[0]> = {}) {
  let sessions = 0;
  let live: ClaudeSession | null = null;
  const th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: () => {
      sessions++;
      const spawner: Spawner = (_c, _a, opts) => spawn(process.execPath, [FAKE], { ...opts, env: { ...process.env, FAKE_SCENARIO: 'cancel-queued', ...env } });
      return (live = new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner }));
    },
    sessions: { get: () => null, set: () => undefined, clear: () => undefined },
    emit: () => undefined,
    ...extra,
  });
  threads.push(th);
  const say = (text: string) => th.enqueue(text, 'user', { kind: 'user', author: 'You', text });
  const userIds = () => th.info().entries.filter((e) => e.kind === 'user').map((e) => e.id);
  return { th, say, userIds, sessions: () => sessions, live: () => live! };
}

describe('Thread.withdrawQueued', () => {
  it('gives a withdrawn message back with its quote', async () => {
    const { th, say, userIds } = make();
    say('first');
    await waitFor(() => th.state().busy);
    const quote = { entryId: 'e1', author: 'Ada', time: '2026-01-05T10:00:00Z', text: 'the passage' };
    th.enqueue('wire', 'user', { kind: 'user', author: 'You', text: 'second', quote });
    await waitFor(() => th.state().canWithdraw === true);
    expect(await th.withdrawQueued()).toEqual({ withdrawn: [{ id: userIds()[1], text: 'second', quote }] });
  });

  it('withdraws the queued messages Claude Code lists, returns their text, keeps the process and shows no error', async () => {
    const { th, say, userIds, sessions } = make();
    say('long step');
    await waitFor(() => th.state().messageStates?.[userIds()[0]!] === 'taken');
    expect(th.canWithdraw()).toBe(false); // nothing waits yet
    say('second');
    say('third');
    await waitFor(() => th.canWithdraw());
    expect(th.state().canWithdraw).toBe(true);
    const [, b, c] = userIds();
    const res = await th.withdrawQueued();
    expect(res).toEqual({ withdrawn: [{ id: b, text: 'second' }, { id: c, text: 'third' }] });
    expect(th.state().messageStates).toMatchObject({ [b!]: 'withdrawn', [c!]: 'withdrawn' });
    await waitFor(() => !th.busy);
    const entries = th.info().entries;
    expect(entries.some((e) => e.kind === 'error')).toBe(false);
    expect(entries.filter((e) => e.kind === 'system').map((e) => e.text).join(' ')).toMatch(/withdrew 2 messages/);
    expect(sessions()).toBe(1);
    expect(th.canWithdraw()).toBe(false);
  });

  it('is not offered while background work runs (holdRestart) and does nothing then', async () => {
    let hold = false;
    const { th, say, userIds } = make({}, { holdRestart: () => hold });
    say('long step');
    await waitFor(() => th.state().messageStates?.[userIds()[0]!] === 'taken');
    say('second');
    await waitFor(() => th.canWithdraw());
    hold = true;
    expect(th.state().canWithdraw).toBe(false);
    expect(await th.withdrawQueued()).toBeNull();
    expect(th.info().entries.filter((e) => e.kind === 'system')).toHaveLength(0);
    hold = false;
    expect(await th.withdrawQueued()).not.toBeNull();
  });

  it('is offered during a normal reply and during a turn Claude Code started by itself', async () => {
    const { th, say, userIds, live } = make();
    say('long step');
    await waitFor(() => th.state().messageStates?.[userIds()[0]!] === 'taken');
    say('second');
    await waitFor(() => th.canWithdraw());
    expect(th.turnActive).toBe(true); // the normal reply
    expect(await th.withdrawQueued()).not.toBeNull();
    await waitFor(() => !th.busy && !th.turnActive);
    const ownInit: ClaudeEvent = { kind: 'init', sessionId: 'sid-lc', model: null, mcpFailed: [], mcpServers: [], capabilities: ['interrupt_cancel_queued_v1'] };
    (live() as any).handleEvents([ownInit]); // eslint-disable-line @typescript-eslint/no-explicit-any
    say('third');
    await waitFor(() => th.canWithdraw());
    expect(th.turnActive).toBe(true);
    expect((await th.withdrawQueued())?.withdrawn.map((w) => w.text)).toEqual(['third']);
  });

  it('is not offered when Claude Code does not list the capability', async () => {
    const { th, say, userIds } = make({ FAKE_NOCAP: '1' });
    say('long step');
    await waitFor(() => th.state().messageStates?.[userIds()[0]!] === 'taken');
    say('second');
    await waitFor(() => th.state().messageStates?.[userIds()[1]!] === 'queued');
    expect(th.canWithdraw()).toBe(false);
    expect(await th.withdrawQueued()).toBeNull();
  });

  it('marks nothing withdrawn when Claude Code gives no answer', async () => {
    const { th, say, userIds } = make({ FAKE_NORESPONSE: '1' });
    say('long step');
    await waitFor(() => th.state().messageStates?.[userIds()[0]!] === 'taken');
    say('second');
    await waitFor(() => th.canWithdraw());
    // The default wait is 5 s; the fake answers nothing.
    expect(await th.withdrawQueued()).toBeNull();
    expect(Object.values(th.state().messageStates ?? {})).not.toContain('withdrawn');
  }, 15_000);
});
