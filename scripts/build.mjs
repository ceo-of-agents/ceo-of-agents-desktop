// Bundles the main process, the preload script, the MCP permission server, the renderer and its lazy icon set with esbuild.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { localesEsbuildPlugin } from './locales-plugin.mjs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/renderer', { recursive: true });

const common = { bundle: true, sourcemap: true, logLevel: 'warning', plugins: [localesEsbuildPlugin()] };
const browser = { platform: 'browser', format: 'iife', target: 'chrome140', jsx: 'automatic', loader: { '.json': 'json' } };
await Promise.all([
  build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist/main.js', platform: 'node', format: 'cjs', target: 'node22', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.js', platform: 'node', format: 'cjs', target: 'node22', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/mcp/permission-server.ts'], outfile: 'dist/permission-server.js', platform: 'node', format: 'cjs', target: 'node22' }),
  // The PreToolUse hook of a scheduled-task change (see src/main/scheduled/hook.ts).
  build({ ...common, entryPoints: ['src/main/scheduled/hook.ts'], outfile: 'dist/scheduled-hook.js', platform: 'node', format: 'cjs', target: 'node22' }),
  // The PreToolUse hook of a scheduled task's trial (see src/main/scheduled/trial-hook.ts).
  build({ ...common, entryPoints: ['src/main/scheduled/trial-hook.ts'], outfile: 'dist/scheduled-trial-hook.js', platform: 'node', format: 'cjs', target: 'node22' }),
  build({ ...common, entryPoints: ['src/renderer/styles.css'], outfile: 'dist/renderer/styles.css', target: 'chrome140', loader: { '.css': 'css', '.woff2': 'file' }, assetNames: 'assets/[name]-[hash]' }),
  build({ ...common, ...browser, entryPoints: ['src/renderer/main.tsx'], outfile: 'dist/renderer/renderer.js', define: { 'process.env.NODE_ENV': '"production"', __ICON_SET_SCRIPT__: 'true' } }),
  // The Lucide icon set, loaded by renderer.js on first use (see src/renderer/look-icon.tsx).
  build({ ...common, ...browser, entryPoints: ['src/renderer/icon-set.ts'], outfile: 'dist/renderer/icon-set.js', define: { 'process.env.NODE_ENV': '"production"' } }),
]);
cpSync('src/renderer/index.html', 'dist/renderer/index.html');
cpSync('assets/icon/icon-1024.png', 'dist/icon-1024.png');
