// A real child that ends at once without reading its input: with more input than a pipe buffer holds, the write fails.
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/main/system/exec';

const spy = vi.hoisted(() => ({ children: [] as ChildProcess[] }));
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>();
  return {
    ...real,
    execFile: (...args: Parameters<typeof real.execFile>) => {
      const child = (real.execFile as (...a: unknown[]) => ChildProcess)(...args);
      spy.children.push(child);
      return child;
    },
  };
});

afterEach(() => spy.children.splice(0));

const input = 'x'.repeat(1024 * 1024);
const exitAtOnce = ['-e', 'process.exit(3)'];

describe('run with input the child never reads', () => {
  it('still gives the result of the child, and the broken pipe goes to a listener of its own', async () => {
    let failed: NodeJS.ErrnoException | null = null;
    const done = run(process.execPath, exitAtOnce, { input });
    const stdin = spy.children[0].stdin!;
    // Not counted below: it only records that the write really did fail.
    stdin.once('error', (e) => (failed = e));
    const listeners = stdin.listenerCount('error');
    const r = await done;
    expect(r.code).toBe(3);
    await vi.waitFor(() => expect(failed).not.toBeNull());
    // Without the listener `run` adds, this error is uncaught.
    expect(listeners).toBeGreaterThan(1);
  });

  it('raises no uncaught error', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => run(process.execPath, exitAtOnce, { input })));
    await new Promise((r) => setTimeout(r, 200));
    expect(results.map((r) => r.code)).toEqual([3, 3, 3, 3, 3]);
  });
});
