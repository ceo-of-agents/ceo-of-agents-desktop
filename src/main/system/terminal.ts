import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { run, type Runner } from './exec';

export interface TerminalOptions {
  platform?: NodeJS.Platform;
  spawn?: (cmd: string, args: string[], opts: SpawnOptions) => ChildProcess;
}

export async function openTerminal(runner: Runner = run, o: TerminalOptions = {}): Promise<void> {
  if ((o.platform ?? process.platform) === 'win32') {
    // `start` opens a new console window for cmd.exe; this one is not waited for. windowsHide stays off: the window is the point.
    // Verbatim arguments keep the empty title "" as typed (Node would escape the quotes).
    const child = (o.spawn ?? spawn)('cmd.exe', ['/d', '/c', 'start', '""', 'cmd.exe'], { detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true });
    child.on('error', () => undefined);
    child.unref();
    return;
  }
  await runner('open', ['-a', 'Terminal'], { timeoutMs: 10000 });
}
