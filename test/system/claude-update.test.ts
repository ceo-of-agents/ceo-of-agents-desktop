import { describe, expect, it } from 'vitest';
import { updateClaude } from '../../src/main/system/claude-update';
import { fail, mockRunner, ok } from './helpers';

const native = { found: true, path: '/Users/me/.local/bin/claude' };

describe('updateClaude', () => {
  it('runs `claude update` with a few minutes of time and reports success', async () => {
    const seen: { timeoutMs?: number } = {};
    const { runner, calls } = mockRunner(() => ok('Updated'));
    const wrapped: typeof runner = (cmd, args, opts) => {
      seen.timeoutMs = opts?.timeoutMs;
      return runner(cmd, args, opts);
    };
    expect(await updateClaude(native, wrapped)).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ cmd: native.path, args: ['update'] });
    expect(seen.timeoutMs).toBeGreaterThanOrEqual(180_000);
  });
  it('a failure carries the first line as the reason and the full text as details', async () => {
    const { runner } = mockRunner(() => fail('Permission denied\nmore'));
    const r = await updateClaude(native, runner);
    expect(r).toMatchObject({ ok: false, detail: 'Permission denied\nmore' });
    expect(r.ok === false && r.error).toContain('Permission denied');
  });
  it('a timeout says it took too long', async () => {
    const { runner } = mockRunner(() => ({ code: null, stdout: '', stderr: '', error: 'timeout' }));
    const r = await updateClaude(native, runner);
    expect(r.ok === false && r.error).toContain('too long');
  });
  it('does nothing for a Homebrew install or when Claude Code is missing', async () => {
    const { runner, calls } = mockRunner(() => ok());
    expect((await updateClaude({ found: true, path: '/opt/homebrew/bin/claude' }, runner)).ok).toBe(false);
    expect((await updateClaude({ found: true, path: '/usr/local/bin/claude', realPath: '/usr/local/Caskroom/claude-code/1/claude' }, runner)).ok).toBe(false);
    expect((await updateClaude(null, runner)).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
