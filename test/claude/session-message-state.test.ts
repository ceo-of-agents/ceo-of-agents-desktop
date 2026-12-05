// The ticks of a message come only from Claude Code's own lifecycle events (`ClaudeSession.messageState`).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeSession } from '../../src/main/claude/session';
import type { Spawner } from '../../src/main/system/exec';

vi.setConfig({ testTimeout: 40_000 });

const FAKE = path.join(__dirname, '..', 'fixtures', 'claude', 'fake-claude-lifecycle.mjs');

let dir: string;
const sessions: ClaudeSession[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-ms-'));
});
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.stop()));
  fs.rmSync(dir, { recursive: true, force: true });
});

function make(scenario: string, env: Record<string, string> = {}) {
  const spawner: Spawner = (_c, _a, opts) => spawn(process.execPath, [FAKE], { ...opts, env: { ...process.env, FAKE_SCENARIO: scenario, FAKE_SLOW_MS: '400', ...env } });
  const s = new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner, holdMs: 80 });
  sessions.push(s);
  return s;
}

const until = async (cond: () => boolean, ms = 20_000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('ClaudeSession.messageState', () => {
  it('is queued while Claude Code holds the message, taken once its turn starts, and null once answered', async () => {
    const s = make('queued-behind-long');
    const seen: Array<string | null> = [];
    let id = '';
    s.on('state', () => {
      if (id) seen.push(s.messageState(id));
    });
    id = s.send('question');
    await until(() => s.messageState(id) === 'queued');
    // Two own turns of Claude Code run first (about 400 ms of silence): still queued.
    await new Promise((r) => setTimeout(r, 150));
    expect(s.messageState(id)).toBe('queued');
    await s.idle();
    expect(seen).toContain('taken');
    expect(seen.indexOf('queued')).toBeLessThan(seen.indexOf('taken'));
    expect(s.messageState(id)).toBeNull();
  });

  it('is null (no tick) when Claude Code sends no lifecycle events: the state is never guessed', async () => {
    const s = make('no-lifecycle-slow');
    const uuid = s.send('question');
    await until(() => s.running);
    await new Promise((r) => setTimeout(r, 100));
    expect(s.messageState(uuid)).toBeNull();
    await s.idle();
  });

  it('is null for a message that is not pending', () => {
    expect(make('absorbed').messageState('nope')).toBeNull();
  });
});

describe('ClaudeSession.cancelQueued (interrupt with cancel_queued)', () => {
  const start = async (env: Record<string, string> = {}) => {
    const s = make('cancel-queued', env);
    const first = s.send('long step');
    await until(() => s.messageState(first) === 'taken');
    return { s, first };
  };

  it('is offered only after an init that lists interrupt_cancel_queued_v1', async () => {
    const { s } = await start();
    await until(() => s.canCancelQueued);
    const none = await start({ FAKE_NOCAP: '1' });
    await new Promise((r) => setTimeout(r, 100));
    expect(none.s.canCancelQueued).toBe(false);
    expect(await none.s.cancelQueued()).toBeNull();
  });

  it('returns the uuids Claude Code lists as cancelled; they leave pending, the interrupted message ends with its error result', async () => {
    const { s, first } = await start();
    await until(() => s.canCancelQueued);
    const b = s.send('second');
    const c = s.send('third');
    await until(() => s.messageState(b) === 'queued' && s.messageState(c) === 'queued');
    const ends: string[][] = [];
    const gone: string[] = [];
    s.on('turn-end', (r: { uuids: string[]; isError: boolean }) => ends.push(r.uuids));
    s.on('cancelled', (u: string) => gone.push(u));
    const cancelled = await s.cancelQueued();
    expect(cancelled).toEqual([b, c]);
    await s.idle();
    expect(gone).toEqual([b, c]);
    expect(ends).toEqual([[first]]);
    expect(s.messageState(b)).toBeNull();
    expect(s.running).toBe(true); // the process is never restarted
  });

  it('gives null when Claude Code does not answer in time', async () => {
    const { s } = await start({ FAKE_NORESPONSE: '1' });
    await until(() => s.canCancelQueued);
    s.send('second');
    expect(await s.cancelQueued(200)).toBeNull();
  });
});
