// Smoke test of a packaged app: node scripts/ci/smoke-packaged.mjs <path-to-exe>
// Starts the app with COA_SMOKE_FILE set; the app writes its first prerequisite check there as JSON
// ({ ok, platform, packaged, claude: { found, path, version, supported }, git: { found, version }, bundledPlugin: { found, version } }).
// Exit 0 when ok and claude was found and the app found its bundled plugin at the manifest's version;
// exit 1 on timeout, early exit of the app, claude missing or the bundled plugin not found. Never signs in to Claude.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const exe = process.argv[2];
if (!exe || !existsSync(exe)) {
  console.error(`usage: node scripts/ci/smoke-packaged.mjs <path-to-exe> (not found: ${exe ?? 'no argument'})`);
  process.exit(1);
}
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
const TIMEOUT_MS = 120_000;
const tmp = mkdtempSync(join(tmpdir(), 'coa-smoke-'));
const smokeFile = join(tmp, 'smoke.json');
const empty = join(tmp, 'empty');
mkdirSync(empty);

// The override must not mask the real lookup in the packaged app.
const childEnv = { ...process.env, COA_SMOKE_FILE: smokeFile, COA_USER_DATA: join(tmp, 'userdata'), COA_SCAN_ROOT: empty };
delete childEnv.COA_BUNDLED_PLUGIN_DIR;
const child = spawn(exe, [], {
  env: childEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stdout.on('data', () => {});
child.stderr.on('data', (d) => { stderr += d; });
let exitCode = null;
child.on('exit', (code, signal) => { exitCode = code ?? signal ?? 'unknown'; });
child.on('error', (e) => { exitCode = `spawn error: ${e.message}`; });

function killApp() {
  if (exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}
function finish(code, message) {
  if (message) (code === 0 ? console.log : console.error)(message);
  killApp();
  setTimeout(() => {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* temp folder may still be locked; ignore */ }
    process.exit(code);
  }, 1500);
}

const started = Date.now();
const timer = setInterval(() => {
  let data;
  if (existsSync(smokeFile)) {
    try {
      data = JSON.parse(readFileSync(smokeFile, 'utf8'));
    } catch {
      data = undefined; // the file may be half written: try again on the next tick (the timeout still applies)
    }
  }
  if (data !== undefined) {
    clearInterval(timer);
    console.log(JSON.stringify(data, null, 2));
    if (data.claude?.supported === false) {
      console.log(`::warning::Claude Code ${data.claude.version ?? '(unknown version)'} is outside the supported range`);
    }
    if (data.bundledPlugin?.found !== true || data.bundledPlugin.version !== manifestVersion) {
      finish(1, `smoke test failed: the app did not find its bundled plugin at version ${manifestVersion} (report: ${JSON.stringify(data.bundledPlugin)})`);
    } else if (data.ok === true && data.claude?.found === true) finish(0, 'smoke test passed');
    else finish(1, `smoke test failed: ok=${data.ok}, claude.found=${data.claude?.found}`);
  } else if (exitCode !== null) {
    clearInterval(timer);
    finish(1, `the app exited before writing ${smokeFile} (exit: ${exitCode})${stderr ? `\nstderr:\n${stderr}` : ''}`);
  } else if (Date.now() - started > TIMEOUT_MS) {
    clearInterval(timer);
    finish(1, `timeout: no smoke file after ${TIMEOUT_MS / 1000} s${stderr ? `\nstderr:\n${stderr}` : ''}`);
  }
}, 500);
