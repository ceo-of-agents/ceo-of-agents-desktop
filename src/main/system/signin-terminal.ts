// The sign-in in a window of the system, for a page that shows a code: the command and the script are fixed, made from the
// path of the Claude Code the app uses and from the app's own config folder variables. Nothing from the window, the page or
// a process's output gets in, and the app never sees what is typed there.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, type Runner } from './exec';
import { makeTempFolder, removeTempFolder } from './temp-folders';
import { t } from '../../shared/strings';

/** Claude Code keeps its sign-in under a name that depends on these, even when one names the default folder. */
const CONFIG_VARS = ['CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR'] as const;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** The file, beside the script or named to the command window, that says the sign-in ended well. */
export const SIGNED_IN_MARK = 'signed-in';

export interface SignInWindowOptions {
  /** Leave `SIGNED_IN_MARK` in the returned folder when the sign-in ends well. */
  mark?: boolean;
  platform?: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  runner?: Runner;
  spawn?: (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;
  tmpDir?: string;
}

/** A single quoted word of sh. */
export const shQuote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`;

/** Whether the path (and on macOS the config folders) can be written into a command. */
export function canRunInWindow(claudePath: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): boolean {
  if (CONTROL.test(claudePath)) return false;
  // On Windows the config folders go through the environment only.
  if (platform === 'win32') return path.win32.isAbsolute(claudePath) && !claudePath.includes('"');
  if (platform !== 'darwin') return path.posix.isAbsolute(claudePath);
  return path.posix.isAbsolute(claudePath) && CONFIG_VARS.every((v) => !CONTROL.test(env[v] ?? ''));
}

/**
 * The command a person can run by hand. On macOS a window opened by hand has the shell's variables, not the app's, so each
 * config variable is set to the app's value or removed. A Windows command window has the app's own environment.
 */
export function signInCommand(claudePath: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return `"${claudePath}" auth login`;
  const unset = CONFIG_VARS.filter((v) => env[v] === undefined).flatMap((v) => ['-u', v]);
  const set = CONFIG_VARS.flatMap((v) => (env[v] === undefined ? [] : [`${v}=${shQuote(env[v])}`]));
  return [...(unset.length ? ['env', ...unset] : []), ...set, shQuote(claudePath), 'auth', 'login'].join(' ');
}

export function signInScript(claudePath: string, env: NodeJS.ProcessEnv, mark = false): string {
  const say = (text: string): string => `printf '\\n%s\\n' ${shQuote(text)}`;
  return [
    '#!/bin/sh',
    ...CONFIG_VARS.map((v) => (env[v] === undefined ? `unset ${v}` : `export ${v}=${shQuote(env[v])}`)),
    'clear 2>/dev/null',
    say(t('signin.script.intro')),
    `if ${shQuote(claudePath)} auth login; then`,
    ...(mark ? [`  : > "\${0%/*}/${SIGNED_IN_MARK}"`] : []),
    `  ${say(t('signin.script.done'))}`,
    'else',
    `  ${say(t('signin.script.failed', { again: t('prereq.signIn.again') }))}`,
    'fi',
    '',
  ].join('\n');
}

/**
 * Opens the window with the sign-in already started. Rejects when it cannot. It returns the private folder it made, if any (on
 * macOS the script's, on Windows the mark's), which the caller removes once the window has surely read it.
 */
export async function openSignInWindow(claudePath: string, o: SignInWindowOptions): Promise<string | null> {
  const platform = o.platform ?? process.platform;
  if (platform === 'win32') {
    const cmd = path.win32.join(o.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    // The path travels in the environment and is read by delayed expansion (/v:on), after cmd has parsed the line, so
    // & ^ % ! in it stay plain characters. /s drops the outer pair of quotes. `start` opens the new console.
    const folder = o.mark ? makeTempFolder(o.tmpDir ?? os.tmpdir(), 'signin') : null;
    // The mark's path travels like Claude Code's.
    const marked = folder ? ' && type nul > "!COA_DONE!"' : '';
    const child = (o.spawn ?? spawn)(cmd, ['/d', '/c', 'start', '""', `"${cmd}"`, '/d', '/s', '/v:on', '/k', `""!COA_CLAUDE!" auth login${marked}"`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      windowsVerbatimArguments: true,
      env: { ...o.env, COA_CLAUDE: claudePath, ...(folder ? { COA_DONE: path.join(folder, SIGNED_IN_MARK) } : {}) },
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', () => resolve());
        child.on('error', reject);
      });
    } catch (e) {
      if (folder) await removeTempFolder(folder);
      throw e;
    }
    child.unref();
    return folder;
  }
  if (platform !== 'darwin') throw new Error('no window to open');
  const folder = makeTempFolder(o.tmpDir ?? os.tmpdir(), 'signin');
  try {
    const file = path.join(folder, 'sign-in.command');
    fs.writeFileSync(file, signInScript(claudePath, o.env, o.mark), { flag: 'wx', mode: 0o700 });
    fs.chmodSync(file, 0o700);
    // Opening the file needs no permission to control Terminal, unlike telling it what to type.
    const r = await (o.runner ?? run)('/usr/bin/open', ['-a', 'Terminal', file], { timeoutMs: 10000 });
    if (r.code !== 0 || r.error) throw new Error('open failed');
  } catch (e) {
    await removeTempFolder(folder);
    throw e;
  }
  return folder;
}
