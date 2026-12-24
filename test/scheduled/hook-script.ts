// The hook as the app ships it, bundled once per test file.
import { buildSync } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOOK = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-hook-')), 'scheduled-hook.js');
buildSync({ entryPoints: [path.resolve(__dirname, '../../src/main/scheduled/hook.ts')], outfile: HOOK, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error' });
