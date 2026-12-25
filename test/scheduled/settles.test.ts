// A call and a trial end when their process has exited, also while something it started still holds its output.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { runScheduledCall } from '../../src/main/scheduled/run';
import { runTrial } from '../../src/main/scheduled/trial-run';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-holds.mjs');
/** The call's own timeout; the process left behind lives 60 s. */
const TIMEOUT_MS = 40_000;
const LIMIT_MS = 15_000;

let tmp: string;
let pidFile: string;
let broker: PermissionBroker;
let running: Promise<unknown> | undefined;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const held = (): number | null => (fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : null);

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-settles-'));
  pidFile = path.join(tmp, 'held.pid');
  broker = new PermissionBroker();
  await broker.start(defaultSocketPath());
});
afterEach(async () => {
  const pid = held();
  if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
  while (pid && alive(pid)) await sleep(20);
  await running;
  await broker.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
}, 90_000);

const options = (mode: string) => ({
  spawn: (cmd: string, args: readonly string[], opts: { env?: NodeJS.ProcessEnv }) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, HOLD_MODE: mode, HOLD_PID: pidFile } }),
  claudePath: FAKE,
  broker,
  serverScript: '/app/permission-server.js',
  nodePath: process.execPath,
  tmpRoot: tmp,
  hqPaths: [],
  timeoutMs: TIMEOUT_MS,
});

/** What it answered, or that it had not after `LIMIT_MS`. */
async function inTime<T>(mode: string, run: Promise<T>): Promise<T | 'not settled'> {
  running = run;
  const answer = await Promise.race([run, sleep(LIMIT_MS).then(() => 'not settled' as const)]);
  // Still there: it held the output all along. Not checked for 'early' on Windows: the app stops the fake while it is
  // alive, and that ends its whole tree (`taskkill /T`), the held process included.
  if (mode !== 'early' || process.platform !== 'win32') expect(alive(held()!)).toBe(true);
  return answer;
}

const call = (mode: string) => inTime(mode, runScheduledCall({ ...options(mode), model: 'haiku' }, { action: 'list' }));
const trial = (mode: string) =>
  inTime(mode, runTrial(options(mode), { subject: { instructions: 'Do it', scope: { connectors: [], others: [], repository: null }, account: 'a' }, hq: null }, new AbortController().signal));

const READ = { ok: true, raw: 'HTTP 200\n{"data":[]}' };
const PASSED = { status: 'passed', report: { read: ['2 notes'], would: ['a line on the page'], unsure: [], refused: [] } };

describe('a process that exits while something it started holds its output', { timeout: 90_000 }, () => {
  it.each(['early', 'last'])('a call answers with the result it read (%s)', async (mode) => {
    expect(await call(mode)).toEqual(READ);
  });

  it('a call with no result fails', async () => {
    expect(await call('none')).toEqual({ ok: false, reason: 'badOutput' });
  });

  it.each(['early', 'last'])('a trial answers with the result it read (%s)', async (mode) => {
    expect(await trial(mode)).toEqual(PASSED);
  });

  it('a trial with no result fails', async () => {
    expect(await trial('none')).toEqual({ status: 'failed', failure: 'commandFailed' });
  });
});
