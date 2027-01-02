// "Start keeping history": a history on this computer for an org folder that has none, with one first save. Nothing is
// sent, the person's `.gitignore` is never touched and no file is ever deleted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StartHistoryResult } from '../../shared/types';
import { run, type Runner } from '../system/exec';
import * as g from './git';
import { prepareIdentity } from './identity';

/** What an org keeps on this computer only: the add-on's `.gitignore` lines, local files, secrets and system files. */
export const PRIVATE_PATTERNS = ['*.local.*', 'accounts.local.yaml', '.claude/settings.local.json', '.env', '.env.*', '/private/', '.DS_Store'];

const isPrivate = (file: string): boolean => {
  const parts = file.split('/');
  const name = parts[parts.length - 1].toLowerCase();
  return /\.local\./.test(name) || name === 'accounts.local.yaml' || name === '.env' || name.startsWith('.env.') || name === '.ds_store' || file.startsWith('private/') || file.endsWith('.claude/settings.local.json');
};

const real = (p: string): string => fs.realpathSync.native(p);

function refusal(folder: string, home: string): 'home' | 'root' | 'nested' | null {
  if (path.dirname(folder) === folder) return 'root';
  let own: string | null = null;
  try {
    own = real(home);
  } catch {
    // no home to compare with
  }
  // Also the home of another account of this computer.
  if (folder === own || /^(\/Users|\/home|[A-Za-z]:\\Users)$/i.test(path.dirname(folder))) return 'home';
  for (let dir = path.dirname(folder); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return 'nested';
  }
  return null;
}

/** True when the folder's own history has no save yet. */
export async function hasNoSave(hq: string, runner: Runner = run): Promise<boolean> {
  const top = await runner('git', ['-C', hq, 'rev-parse', '--show-toplevel'], { timeoutMs: 15_000 });
  if (top.code !== 0 || !top.stdout.trim() || real(top.stdout.trim()) !== real(hq)) return false;
  return (await g.headSha(hq, runner)) === null;
}

export async function startHistory(hq: string, runner: Runner = run, home: string = os.homedir()): Promise<StartHistoryResult> {
  try {
    const folder = real(hq);
    const refused = refusal(folder, home);
    if (refused) return { ok: false, reason: refused };
    const git = async (...args: string[]) => {
      const r = await runner('git', ['-c', 'core.fsmonitor=false', '-C', folder, ...args], { timeoutMs: 120_000 });
      if (r.code !== 0 || r.error) throw new Error(`git ${args[0]}: ${r.error ?? r.stderr.trim()}`);
      return r.stdout;
    };
    if (!fs.existsSync(path.join(folder, '.git'))) {
      await git('init', '--quiet');
      // `init -b` needs git 2.28.
      await git('symbolic-ref', 'HEAD', 'refs/heads/main');
    }
    if (real((await git('rev-parse', '--show-toplevel')).trim()) !== folder) return { ok: false, reason: 'nested' };
    // Someone else made the first save meanwhile: nothing to add to it.
    if (await g.headSha(folder, runner)) return { ok: true };
    await prepareIdentity(folder, runner);
    const exclude = await g.gitPath(folder, 'info/exclude', runner);
    if (!exclude) return { ok: false, reason: 'failed' };
    const old = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
    const lines = new Set(old.split(/\r?\n/));
    const missing = PRIVATE_PATTERNS.filter((p) => !lines.has(p));
    if (missing.length) {
      fs.mkdirSync(path.dirname(exclude), { recursive: true });
      fs.appendFileSync(exclude, `${old && !old.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
    }
    await git('add', '--all');
    // A `!` line in a `.gitignore` beats info/exclude: take those out of the save too (out of the index, the file stays).
    const kept = (await git('ls-files', '-z')).split('\0').filter((f) => f && isPrivate(f));
    if (kept.length) await git('rm', '--cached', '--quiet', '--force', '--', ...kept.map((f) => `:(literal)${f}`));
    await git('commit', '--quiet', '--allow-empty', '-m', 'chore: start history');
    return { ok: true };
  } catch (e) {
    console.error('could not start the history', e);
    return { ok: false, reason: 'failed' };
  }
}
