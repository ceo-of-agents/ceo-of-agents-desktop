// The process that started the app can go away: a real child node process writes to stdout and stderr after their reader is gone.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localesEsbuildPlugin } from '../../scripts/locales-plugin.mjs';

let dir: string;
let script: string;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-stdio-'));
  script = path.join(dir, 'child.cjs');
  await build({
    stdin: {
      contents: `
        import fs from 'node:fs';
        import { ignoreStreamErrors } from './src/main/system/unexpected-errors';
        const out = process.argv[2];
        if (process.argv[3] === 'guard') ignoreStreamErrors([process.stdout, process.stderr]);
        let uncaught = 0;
        process.on('uncaughtException', () => uncaught++);
        let n = 0;
        // Wait for the reader to be gone, then write several times over some time.
        process.stdin.on('data', () => {
          const timer = setInterval(() => {
            console.error('line', n);
            console.log('line', n);
            if (++n < 8) return;
            clearInterval(timer);
            setTimeout(() => { fs.writeFileSync(out, String(uncaught)); process.exit(0); }, 100);
          }, 20);
        });
      `,
      resolveDir: path.join(__dirname, '../..'),
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: script,
    plugins: [localesEsbuildPlugin()],
  });
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** How many uncaught errors the child saw. */
function run(mode: 'guard' | 'bare'): Promise<number> {
  const out = path.join(dir, `${mode}.txt`);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, out, mode], { stdio: ['pipe', 'pipe', 'pipe'] });
    child.on('error', reject);
    child.on('exit', () => resolve(Number(fs.readFileSync(out, 'utf8'))));
    child.stdout.destroy();
    child.stderr.destroy();
    setTimeout(() => child.stdin.end('go'), 200);
  });
}

// Windows pipes do not fail the same way; the app's report of this is from macOS.
describe.skipIf(process.platform === 'win32')('a closed stdout and stderr', () => {
  it('gives uncaught errors without the listeners', async () => {
    expect(await run('bare')).toBeGreaterThan(0);
  });

  it('gives none with them', async () => {
    expect(await run('guard')).toBe(0);
  });
});
