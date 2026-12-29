import { describe, expect, it } from 'vitest';
import { saveTurnFor, saveTurnText, unsavedRecordPaths } from '../../src/main/org/unsaved-records';
import type { Runner } from '../../src/main/system/exec';

const ok = (stdout: string): Runner => async () => ({ code: 0, stdout, stderr: '', error: null });

describe('unsaved record changes before a renewal', () => {
  it('lists the changed paths, renames by their new name', async () => {
    const r = ok(' M company/state.md\n?? inbox/a.md\nR  old.md -> decisions/0001.md\n');
    expect(await unsavedRecordPaths('/hq', r)).toEqual(['company/state.md', 'inbox/a.md', 'decisions/0001.md']);
  });

  it('runs git status limited to the record folders, with a short timeout', async () => {
    const calls: Array<{ cmd: string; args: string[]; timeoutMs?: number }> = [];
    const r: Runner = async (cmd, args, opts) => (calls.push({ cmd, args, timeoutMs: opts?.timeoutMs }), { code: 0, stdout: '', stderr: '', error: null });
    await unsavedRecordPaths('/hq', r);
    expect(calls).toEqual([{ cmd: 'git', args: ['-C', '/hq', 'status', '--porcelain', '--', 'company', 'decisions', 'initiatives', 'streams', 'inbox'], timeoutMs: 5000 }]);
  });

  it('clean, not a repo, git missing, a timeout or a throw: nothing to save', async () => {
    expect(await saveTurnFor('/hq', ok(''))).toBeNull();
    expect(await saveTurnFor('/hq', async () => ({ code: 128, stdout: '', stderr: 'fatal: not a git repository', error: null }))).toBeNull();
    expect(await saveTurnFor('/hq', async () => ({ code: null, stdout: '', stderr: '', error: 'spawn git ENOENT' }))).toBeNull();
    expect(await saveTurnFor('/hq', async () => ({ code: null, stdout: '', stderr: '', error: 'timeout' }))).toBeNull();
    expect(await saveTurnFor('/hq', () => Promise.reject(new Error('boom')))).toBeNull();
  });

  it('the turn names up to 10 paths, then how many more', () => {
    expect(saveTurnText(['company/state.md'])).toBe('Before this chat is renewed: unsaved hq record changes exist (company/state.md). Record and commit them now, briefly.');
    const many = Array.from({ length: 13 }, (_, i) => `inbox/n${i}.md`);
    const text = saveTurnText(many);
    expect(text).toContain('inbox/n9.md, +3 more)');
    expect(text).not.toContain('inbox/n10.md');
  });
});
