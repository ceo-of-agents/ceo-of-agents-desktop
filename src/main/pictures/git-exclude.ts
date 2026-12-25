// Keeps the hq's `pictures/` folder (the pictures an agent saves only to explain something, #272) out of git on this computer: one line
// in the repository's `info/exclude`. `.gitignore` is never touched. Never throws.
import fs from 'node:fs';
import path from 'node:path';
import { gitPath } from '../git/git';
import { run, type Runner } from '../system/exec';

export const EXCLUDE_LINE = '/pictures/';

export async function excludePictures(hq: string, runner: Runner = run): Promise<void> {
  try {
    // No hook of the repository's runs for these reads.
    const safe: Runner = (cmd, args, opts) => runner(cmd, ['-c', 'core.fsmonitor=false', ...args], opts);
    const git = (...args: string[]) => safe('git', ['-C', hq, ...args], { timeoutMs: 15_000 });
    const top = await git('rev-parse', '--show-toplevel');
    if (top.code !== 0 || !top.stdout.trim()) return;
    if (fs.realpathSync.native(top.stdout.trim()) !== fs.realpathSync.native(hq)) return;
    // Something there is tracked: the folder is the org's own.
    const tracked = await git('ls-files', '--', ':(icase)pictures');
    if (tracked.code !== 0 || tracked.stdout.trim()) return;
    const file = await gitPath(hq, 'info/exclude', safe);
    if (!file) return;
    let old = '';
    try {
      old = await fs.promises.readFile(file, 'latin1');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return;
    }
    if (old.split('\n').some((line) => line.replace(/\r$/, '') === EXCLUDE_LINE)) return;
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    // Appended only: what is there stays byte for byte.
    await fs.promises.appendFile(file, `${old && !old.endsWith('\n') ? '\n' : ''}${EXCLUDE_LINE}\n`);
  } catch (e) {
    console.error('could not keep pictures/ out of git', e);
  }
}
