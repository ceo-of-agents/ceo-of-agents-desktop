// Starts the app and waits for the smoke report it writes (COA_SMOKE_FILE). Shared by the smoke tests of a packaged app.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

/**
 * Resolves with { data } once the report can be read, else with { failure } (a sentence); `kill` stops the app in both
 * cases. `refuse(data, elapsedMs)` is asked on every tick and may return a reason to stop at once.
 */
export function startForReport({ program, args = [], env, smokeFile, timeoutMs = 120_000, refuse = () => null }) {
  const child = spawn(program, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => { stderr += d; });
  let exitCode = null;
  child.on('exit', (code, signal) => { exitCode = code ?? signal ?? 'unknown'; });
  child.on('error', (e) => { exitCode = `spawn error: ${e.message}`; });

  function kill() {
    if (exitCode !== null || !child.pid) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGKILL');
  }
  const tail = () => (stderr ? `\nstderr:\n${stderr}` : '');

  return new Promise((resolve) => {
    const started = Date.now();
    const done = (result) => {
      clearInterval(timer);
      resolve({ ...result, kill });
    };
    const timer = setInterval(() => {
      let data;
      if (existsSync(smokeFile)) {
        try {
          data = JSON.parse(readFileSync(smokeFile, 'utf8'));
        } catch {
          data = undefined; // the file may be half written: try again on the next tick (the timeout still applies)
        }
      }
      const refused = refuse(data, Date.now() - started);
      if (refused) done({ failure: `${refused}${tail()}` });
      else if (data !== undefined) done({ data });
      else if (exitCode !== null) done({ failure: `the app exited before writing ${smokeFile} (exit: ${exitCode})${tail()}` });
      else if (Date.now() - started > timeoutMs) done({ failure: `timeout: no smoke file after ${timeoutMs / 1000} s${tail()}` });
    }, 500);
  });
}
