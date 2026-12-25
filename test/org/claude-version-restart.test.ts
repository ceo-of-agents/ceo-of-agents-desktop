// After Claude Code is updated, a chat moves to the new version at its next message: nothing running is cut.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgSession } from '../../src/main/org/org-session';
import type { Spawner } from '../../src/main/system/exec';
import type { Settings } from '../../src/shared/types';
import { FAKE_ORG, waitFor } from './helpers';

let root: string;
let gate: string;
let key: string | null;
let org: OrgSession;
let spawns: string[][];
let pids: number[];
const denyPending = vi.fn(() => 0);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-version-'));
  const hq = path.join(root, 'hq');
  fs.mkdirSync(hq);
  fs.writeFileSync(path.join(hq, 'org.yaml'), 'org:\n  id: T\n  name: Test Org\n');
  fs.writeFileSync(path.join(hq, 'CLAUDE.md'), '# Test\n');
  gate = path.join(root, 'gate');
  key = '2.1.340';
  spawns = [];
  pids = [];
  denyPending.mockClear();
  const spawner: Spawner = (_c, args, opts) => {
    spawns.push(args);
    const child = spawn(process.execPath, [FAKE_ORG, ...args], { ...opts, env: { ...process.env, FAKE_GATE: gate } });
    if (child.pid) pids.push(child.pid);
    return child;
  };
  org = new OrgSession('o1', hq, path.join(root, 'data'), {
    claudePath: () => 'claude',
    claudeKey: () => key,
    spawner,
    settings: () => ({ permissionMode: 'default', effort: 'medium', cosModel: null, modelTiers: [] }) as unknown as Settings,
    broker: { register: () => '{}', unregister: () => undefined, denyPending } as never,
    serverScript: 'server.js',
    nodePath: process.execPath,
    canStart: () => null,
    emit: () => undefined,
  });
});
afterEach(async () => {
  fs.writeFileSync(gate, '');
  await org.stopAll();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const replies = () => org.cos.info().entries.filter((e) => e.kind === 'assistant').length;
const answered = (n: number) => waitFor(() => replies() >= n && !org.cos.busy);

describe('a new Claude Code version', () => {
  it('a running turn is not cut; the idle chat restarts with --resume at its next message', async () => {
    org.send('cos', 'one');
    await waitFor(() => spawns.length === 1);
    key = '2.1.356';
    org.send('cos', 'two'); // while the turn runs: goes to the same process
    expect(spawns).toHaveLength(1);
    fs.writeFileSync(gate, '');
    await answered(2);
    expect(spawns).toHaveLength(1);
    org.send('cos', 'three');
    await answered(3);
    expect(spawns).toHaveLength(2);
    expect(spawns[1][spawns[1].indexOf('--resume') + 1]).toBe('sid-1');
    // Open permission cards are never denied for this.
    expect(denyPending).not.toHaveBeenCalled();
  }, 60_000);

  it('an unknown version changes nothing', async () => {
    fs.writeFileSync(gate, '');
    org.send('cos', 'one');
    await answered(1);
    key = null;
    org.send('cos', 'two');
    await answered(2);
    expect(spawns).toHaveLength(1);
  }, 60_000);
});
