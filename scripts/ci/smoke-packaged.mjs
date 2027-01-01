// Smoke test of a packaged app: node scripts/ci/smoke-packaged.mjs <path-to-exe> [--foreground]
// Starts the app with COA_SMOKE_FILE set; the app writes its first prerequisite check there as JSON
// ({ ok, platform, packaged, claude: { found, path, version, supported }, git: { found, version }, bundledPlugin: { found, version } }).
// Exit 0 when ok and claude was found and the app found its bundled plugin at the manifest's version;
// exit 1 on timeout, early exit of the app, claude missing or the bundled plugin not found. Never signs in to Claude.
//
// On macOS the app starts quiet by default (scripts/live/quiet.cjs, loaded through NODE_OPTIONS): no Dock icon, never
// activated, nothing on the screen, so it can run while the computer is used. What starts then is a temporary copy of the
// bundle with LSUIElement set (the app's files are the same; without it the Dock icon shows before any code runs). This
// needs an executable still named "Electron" (Electron then honours NODE_OPTIONS) with that fuse on; when the quiet file
// cannot be applied the script fails and does not start the app in the foreground. `--foreground` is the real start, taking the focus: for CI runners.
// On Windows the app always starts as it is.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import quiet from '../live/quiet.cjs';
import { nodeOptionsFuse } from './electron-fuses.mjs';
import { startForReport } from './smoke-run.mjs';

const args = process.argv.slice(2);
const foreground = args.includes('--foreground');
const exe = args.find((a) => !a.startsWith('--'));
if (!exe || !existsSync(exe) || args.some((a) => a.startsWith('--') && a !== '--foreground')) {
  console.error(`usage: node scripts/ci/smoke-packaged.mjs <path-to-exe> [--foreground] (not found or unknown option: ${args.join(' ') || 'no argument'})`);
  process.exit(1);
}
const quietStart = process.platform === 'darwin' && !foreground;
// The plugin bundled in the app (see scripts/fetch-plugin.mjs and the package scripts) must be in the packaged app.
const mac = /^(.+\.app)\/Contents\/MacOS\//.exec(exe.replaceAll('\\', '/'));
const resourcesDir = mac ? join(mac[1], 'Contents', 'Resources') : join(dirname(exe), 'resources');
const pluginManifest = join(resourcesDir, 'plugin', 'ceo-of-agents', '.claude-plugin', 'plugin.json');
if (!existsSync(pluginManifest)) {
  console.error(`the bundled plugin is missing from the packaged app (${pluginManifest})`);
  process.exit(1);
}
let manifestVersion;
try {
  manifestVersion = JSON.parse(readFileSync(pluginManifest, 'utf8')).version;
} catch (e) {
  console.error(`cannot read the bundled plugin manifest (${pluginManifest}): ${e.message}`);
  process.exit(1);
}
// The quiet file must be certain to load before the app is started at all: once a window shows, it is too late.
if (quietStart) {
  const framework = mac && join(mac[1], 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework');
  const fuse = framework && existsSync(framework) ? nodeOptionsFuse(readFileSync(framework)) : null;
  if (basename(exe) !== 'Electron' || fuse !== true) {
    console.error(`cannot start the app quiet: it would not load the quiet file (executable ${basename(exe)}, NODE_OPTIONS fuse ${fuse === null ? 'not read' : fuse ? 'on' : 'off'}). Not started. --foreground starts it for real and takes the focus.`);
    process.exit(1);
  }
} else if (process.platform === 'darwin') {
  console.log('--foreground: the app starts for real, shows its window and takes the focus of this computer.');
}
/** How long the quiet file has to say it is in place (a first launch of a new build can be slow). */
const QUIET_MS = 30_000;
const tmp = mkdtempSync(join(tmpdir(), 'coa-smoke-'));
const smokeFile = join(tmp, 'smoke.json');
const empty = join(tmp, 'empty');
mkdirSync(empty);

// The override must not mask the real lookup in the packaged app.
const childEnv = { ...process.env, COA_SMOKE_FILE: smokeFile, COA_USER_DATA: join(tmp, 'userdata'), COA_SCAN_ROOT: empty };
delete childEnv.COA_BUNDLED_PLUGIN_DIR;
// Quiet: the same bundle, copied so that macOS gives it no Dock icon (the bundle given is not touched).
let program = exe;
if (quietStart) {
  try {
    program = join(quiet.docklessCopy(mac[1], join(tmp, 'bundle')), 'Contents', 'MacOS', basename(exe));
  } catch (e) {
    console.error(`cannot start the app quiet: the Dock-less copy failed (${e.message}). Not started.`);
    rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }
}
const marker = join(tmp, 'quiet');
if (quietStart) {
  const quietFile = fileURLToPath(new URL('../live/quiet.cjs', import.meta.url));
  childEnv.NODE_OPTIONS = `--require "${quietFile}"`;
  childEnv[quiet.MARKER_ENV] = marker;
  delete childEnv[quiet.REAL_FOCUS_ENV];
}
const run = await startForReport({
  program,
  args: quietStart ? quiet.SWITCHES : [],
  env: childEnv,
  smokeFile,
  refuse: (data, elapsed) => {
    const inPlace = !quietStart || existsSync(marker);
    return !inPlace && (data !== undefined || elapsed > QUIET_MS) ? 'smoke test failed: the quiet file was not applied, the app is stopped' : null;
  },
});
function finish(code, message) {
  if (message) (code === 0 ? console.log : console.error)(message);
  run.kill();
  setTimeout(() => {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* temp folder may still be locked; ignore */ }
    process.exit(code);
  }, 1500);
}

const data = run.data;
if (data !== undefined) {
  console.log(JSON.stringify(data, null, 2));
  if (data.claude?.supported === false) {
    console.log(`::warning::Claude Code ${data.claude.version ?? '(unknown version)'} is outside the supported range`);
  }
  if (data.bundledPlugin?.found !== true || data.bundledPlugin.version !== manifestVersion) {
    finish(1, `smoke test failed: the app did not find its bundled plugin at version ${manifestVersion} (report: ${JSON.stringify(data.bundledPlugin)})`);
  } else if (data.ok === true && data.claude?.found === true) finish(0, `smoke test passed${quietStart ? ' (quiet start)' : ''}`);
  else finish(1, `smoke test failed: ok=${data.ok}, claude.found=${data.claude?.found}`);
} else finish(1, run.failure);
