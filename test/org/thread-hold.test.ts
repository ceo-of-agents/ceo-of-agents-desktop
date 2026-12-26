// Thread pieces the run guard relies on: holdRestart (quiet restarts wait for background work), interrupt (stop now,
// end the messages not answered) and awaitingReport (the gap before Claude Code's own report turn starts).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeSession, TURN_IDLE_MS } from '../../src/main/claude/session';
import type { ClaudeEvent } from '../../src/main/claude/stream';
import type { Spawner } from '../../src/main/system/exec';
import { Thread } from '../../src/main/org/thread';
import { t } from '../../src/shared/strings';
import { fakeFactory, waitFor } from './helpers';

let dir: string;
const threads: Thread[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-hold-'));
});
afterEach(async () => {
  // Before the threads stop: stopping them needs real timers.
  vi.useRealTimers();
  await Promise.all(threads.splice(0).map((t) => t.stop()));
  fs.rmSync(dir, { recursive: true, force: true });
});

function make(extra: Partial<ConstructorParameters<typeof Thread>[0]> = {}, env: Record<string, string> = {}) {
  const factory = fakeFactory(dir, env);
  let day = new Date(2026, 10, 18, 9, 0, 0);
  let stored: { sessionId: string; day: string } | null = null;
  const th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: factory.makeSession,
    sessions: { get: () => stored, set: (sessionId, d) => (stored = { sessionId, day: d }), clear: () => (stored = null) },
    fresh: { idleMs: () => 0, sizeTokens: () => 0 },
    now: () => day,
    emit: () => undefined,
    ...extra,
  });
  threads.push(th);
  const say = async (text: string, n: number) => {
    th.enqueue(text, 'user', { kind: 'user', author: 'You', text });
    await waitFor(() => th.info().entries.filter((e) => e.kind === 'assistant').length >= n && !th.busy);
  };
  return { th, factory, say, nextDay: () => (day = new Date(day.getTime() + 24 * 3600_000)) };
}

describe('Thread holdRestart', () => {
  it('needsRestart is ignored while background work runs; the process is replaced (with --resume) once it ends', async () => {
    let hold = true;
    const { th, factory, say } = make({ needsRestart: () => true, holdRestart: () => hold });
    await say('one', 1);
    await say('two', 2);
    expect(factory.sessions).toHaveLength(1);
    expect(factory.resumeIds).toEqual([null]);
    hold = false;
    await say('three', 3);
    expect(factory.sessions).toHaveLength(2);
    expect(factory.resumeIds).toEqual([null, 'sid-1']);
    expect(th.info().entries.filter((e) => e.kind === 'assistant')).toHaveLength(3);
  });

  it('without a hold a needed restart still happens at the next message', async () => {
    const { factory, say } = make({ needsRestart: () => true });
    await say('one', 1);
    await say('two', 2);
    expect(factory.sessions).toHaveLength(2);
  });

  it('a new session (new day) does not replace the process while background work runs, and says so once; after it, it does', async () => {
    let hold = true;
    const { th, factory, say, nextDay } = make({ holdRestart: () => hold });
    await say('one', 1);
    nextDay();
    await say('two', 2);
    expect(factory.sessions).toHaveLength(1);
    const held = 'A new session is due, but work is still running in the background, so this message goes to the current session. The new session starts with your first message after that work has ended.';
    expect(th.info().entries.filter((e) => e.kind === 'system').map((e) => e.text)).toEqual([held]);
    hold = false;
    await say('three', 3);
    expect(factory.sessions).toHaveLength(2);
    expect(factory.resumeIds).toEqual([null, null]);
    expect(th.info().entries.filter((e) => e.kind === 'system').map((e) => e.text)).toEqual([held]);
    expect(th.info().entries.filter((e) => e.kind === 'session')).toHaveLength(2);
  });
});

describe('a message sent during a turn Claude Code started by itself', () => {
  // No message of ours is unanswered: the thread counts as idle while the process works.
  const ownInit: ClaudeEvent = { kind: 'init', sessionId: 'sid-1', model: null, mcpFailed: [], mcpServers: [], capabilities: [] };
  const inject = (s: ClaudeSession, ...events: ClaudeEvent[]) => (s as any).handleEvents(events); // eslint-disable-line @typescript-eslint/no-explicit-any
  const lines = (th: Thread) => th.info().entries.filter((e) => e.kind === 'system').map((e) => e.text);
  const ownLine = () => t('thread.restartHeldOwnTurn', { name: 'Ada' });

  it('settings changed: the process stays and says so once; the next message after the turn replaces it', async () => {
    let changed = false;
    const { th, factory, say } = make({ needsRestart: () => changed });
    await say('one', 1);
    inject(factory.sessions[0], ownInit);
    changed = true;
    await say('two', 2);
    expect(factory.sessions).toHaveLength(1);
    expect(lines(th)).toEqual([ownLine()]);
    await say('three', 3);
    expect(factory.sessions).toHaveLength(2);
    expect(factory.resumeIds).toEqual([null, 'sid-1']);
    expect(lines(th)).toEqual([ownLine()]);
  });

  it('a new session (new day) waits for the turn to end', async () => {
    const { th, factory, say, nextDay } = make();
    await say('one', 1);
    inject(factory.sessions[0], ownInit);
    nextDay();
    await say('two', 2);
    expect(factory.sessions).toHaveLength(1);
    expect(lines(th)).toEqual([t('thread.newSessionHeld')]);
    await say('three', 3);
    expect(factory.sessions).toHaveLength(2);
    expect(factory.resumeIds).toEqual([null, null]);
    expect(lines(th)).toEqual([t('thread.newSessionHeld')]);
    expect(th.info().entries.filter((e) => e.kind === 'session')).toHaveLength(2);
  });

  it('a turn that never ends and stays silent stops holding at the limit', async () => {
    let changed = false;
    const { th, factory, say } = make({ needsRestart: () => changed });
    await say('one', 1);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    inject(factory.sessions[0], ownInit);
    await vi.advanceTimersByTimeAsync(TURN_IDLE_MS);
    vi.useRealTimers();
    expect(th.turnRunning).toBe(true);
    expect(th.turnActive).toBe(false);
    changed = true;
    await say('two', 2);
    expect(factory.sessions).toHaveLength(2);
    expect(lines(th)).toEqual([]);
  });

  it('requestNewSession says the new session waits for the current work', async () => {
    const { th, factory, say } = make();
    await say('one', 1);
    inject(factory.sessions[0], ownInit);
    expect(th.requestNewSession()).toBe(true);
    expect(lines(th)).toEqual([t('thread.newSessionNextBusy')]);
  });

  it('says each reason once: the turn of its own, then background work', async () => {
    let changed = false;
    let hold = false;
    const { th, factory, say } = make({ needsRestart: () => changed, holdRestart: () => hold });
    await say('one', 1);
    inject(factory.sessions[0], ownInit);
    changed = true;
    await say('two', 2);
    hold = true;
    await say('three', 3);
    await say('four', 4);
    expect(factory.sessions).toHaveLength(1);
    expect(lines(th)).toEqual([ownLine(), t('thread.restartHeld')]);
  });

  it('a normal reply is not such a turn: no line, no new process', async () => {
    let changed = false;
    const gate = path.join(dir, 'reply-gate');
    fs.writeFileSync(gate, '');
    const { th, factory, say } = make({ needsRestart: () => changed }, { FAKE_GATE: gate });
    await say('one', 1);
    fs.rmSync(gate);
    th.enqueue('two', 'user', { kind: 'user', author: 'You', text: 'two' });
    await waitFor(() => th.turnActive);
    changed = true;
    th.enqueue('three', 'user', { kind: 'user', author: 'You', text: 'three' });
    fs.writeFileSync(gate, '');
    await waitFor(() => th.info().entries.filter((e) => e.kind === 'assistant').length >= 3 && !th.busy);
    expect(factory.sessions).toHaveLength(1);
    expect(lines(th)).toEqual([]);
  });
});

describe('Thread interrupt', () => {
  it('stops the process at once; every message not answered yet ends with it, the thread counts as idle, the next message starts a new process', async () => {
    const { th, factory } = make({}, { FAKE_DELAY_MS: '300', FAKE_REPLY: 'answer' });
    th.enqueue('first', 'user', { kind: 'user', author: 'You', text: 'first' });
    await waitFor(() => th.busy);
    th.enqueue('second', 'user', { kind: 'user', author: 'You', text: 'second' });
    await th.interrupt();
    expect(th.busy).toBe(false);
    expect(th.sessionId).toBeNull();
    await th.idle();
    await new Promise((r) => setTimeout(r, 100));
    expect(factory.sessions).toHaveLength(1); // nothing was sent on its own
    expect(th.info().entries.filter((e) => e.kind === 'assistant')).toEqual([]);
    th.enqueue('third', 'user', { kind: 'user', author: 'You', text: 'third' });
    await waitFor(() => th.info().entries.filter((e) => e.kind === 'assistant').length === 1 && !th.busy);
    expect(factory.sessions).toHaveLength(2);
  });

  it('with one message in flight it just stops the process', async () => {
    const { th } = make({}, { FAKE_DELAY_MS: '300' });
    th.enqueue('first', 'user', { kind: 'user', author: 'You', text: 'first' });
    await waitFor(() => th.busy);
    await th.interrupt();
    expect(th.busy).toBe(false);
    expect(th.info().entries.some((e) => e.kind === 'error')).toBe(false);
  });
});

describe('Thread awaitingReport', () => {
  const FIX = path.join(__dirname, '..', 'fixtures', 'claude');
  it('is true from the background agent\'s notification until the result of the report turn (ClaudeSession.reportPending)', async () => {
    const spawner: Spawner = (_c, a, opts) =>
      spawn(process.execPath, [path.join(FIX, 'fake-claude-lifecycle.mjs'), ...a], {
        ...opts,
        env: { ...process.env, FAKE_SCENARIO: 'race-recorded', FAKE_FIXTURE: path.join(FIX, 'dispatch-race.jsonl'), FAKE_DELAY_MS: '5' },
      });
    const atNotification: Array<{ busy: boolean; awaiting: boolean }> = [];
    let sent = false;
    const th: Thread = new Thread({
      orgId: 'o1',
      threadId: 'cos',
      title: 'T',
      speaker: 'Ada',
      logFile: path.join(dir, 'log2.jsonl'),
      makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner }),
      emit: () => undefined,
      onStream: (ev) => {
        if (ev.kind === 'task-ended' && ev.notification && ev.topLevel && !sent) {
          sent = true;
          atNotification.push({ busy: th.busy, awaiting: th.awaitingReport });
          // the 2nd message makes the fake play Claude Code's own report turn
          th.enqueue('B', 'user', { kind: 'user', author: 'You', text: 'B' });
        }
      },
    });
    threads.push(th);
    expect(th.awaitingReport).toBe(false);
    th.enqueue('dispatch', 'user', { kind: 'user', author: 'You', text: 'dispatch' });
    await waitFor(() => th.info().entries.filter((e) => e.kind === 'assistant').some((e) => e.text === 'B') && !th.busy);
    // the first turn had ended (idle) when the notification arrived, and the report was already pending
    expect(atNotification).toEqual([{ busy: false, awaiting: true }]);
    expect(th.awaitingReport).toBe(false);
  });
});

describe('Thread messageStates', () => {
  it('reports a user message as queued, then taken, from Claude Code lifecycle events, and nothing once answered', async () => {
    const lifecycle = path.join(__dirname, '..', 'fixtures', 'claude', 'fake-claude-lifecycle.mjs');
    const spawner: Spawner = (_c, _a, opts) => spawn(process.execPath, [lifecycle], { ...opts, env: { ...process.env, FAKE_SCENARIO: 'queued-behind-long', FAKE_SLOW_MS: '300' } });
    const states: Array<Record<string, string>> = [];
    const { th } = make({
      makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner, holdMs: 60 }),
      emit: (e) => {
        if (e.type === 'thread-state') states.push({ ...e.state.messageStates });
      },
    });
    th.enqueue('question', 'user', { kind: 'user', author: 'You', text: 'question' });
    const id = th.info().entries.find((e) => e.kind === 'user')!.id;
    await waitFor(() => states.some((s) => s[id] === 'queued'));
    await waitFor(() => states.some((s) => s[id] === 'taken'));
    await waitFor(() => !th.busy);
    expect(states.map((s) => s[id]).filter(Boolean)[0]).toBe('queued');
    expect(th.state().messageStates).toEqual({});
  });

  it('shows no tick for a message when Claude Code sends no lifecycle events (nothing is invented)', async () => {
    const states: Array<Record<string, string>> = [];
    const { th, say } = make({ emit: (e) => { if (e.type === 'thread-state') states.push({ ...e.state.messageStates }); } });
    await say('hello', 1);
    expect(states.every((s) => Object.keys(s).length === 0)).toBe(true);
    expect(th.state().messageStates).toEqual({});
  });
});
