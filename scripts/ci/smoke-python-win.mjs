// Smoke test of the Python shipped in the installed Windows app: node scripts/ci/smoke-python-win.mjs <app exe>
// Makes the environment of a PC without Python (no Python on PATH, a fake Store shortcut first), starts the app in it, and
// with exactly the PATH the app gives its children creates an org with the bundled plugin, saves it, runs its hooks and
// check scripts through Git Bash. Prints one PASS line per proof and exits 1 at the first failure. The lines "CRLF:",
// "NODE CPSYNC:" and "CLAUDE HOOKS:" only report. Never signs in to Claude; no secrets.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { startForReport } from './smoke-run.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = process.argv[2];
if (process.platform !== 'win32' || !exe || !existsSync(exe)) {
  console.error('usage (Windows only): node scripts/ci/smoke-python-win.mjs <path-to-the-installed-app-exe>');
  process.exit(1);
}
const resources = join(dirname(exe), 'resources');
const plugin = join(resources, 'plugin', 'ceo-of-agents').replaceAll('\\', '/');
const pythonDir = join(resources, 'python');
const pin = JSON.parse(readFileSync(join(root, 'python-pin.json'), 'utf8'));
const pluginPin = JSON.parse(readFileSync(join(root, 'plugin-pin.json'), 'utf8'));
const BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

class Failed extends Error {}
const check = (ok, what, detail = '') => {
  if (!ok) throw new Failed(`${what}${detail ? `\n${detail}` : ''}`);
};
const pass = (what) => console.log(`PASS ${what}`);
const shown = (r) => `exit ${r.status}${r.error ? ` (${r.error.message})` : ''}\nstdout: ${String(r.stdout).slice(0, 2000)}\nstderr: ${String(r.stderr).slice(0, 2000)}`;

const tmp = mkdtempSync(join(tmpdir(), 'coa-python-smoke-'));
const empty = join(tmp, 'empty');
mkdirSync(empty);

const pathOf = (env) => env[Object.keys(env).find((k) => k.toLowerCase() === 'path')] ?? '';
const withPath = (env, value) => ({ ...Object.fromEntries(Object.entries(env).filter(([k]) => k.toLowerCase() !== 'path')), Path: value });
const names = (dir) => {
  try {
    return readdirSync(dir).map((f) => f.toLowerCase());
  } catch {
    return [];
  }
};

const run = (program, args, { env, cwd = empty, input, timeout = 120_000 }) =>
  spawnSync(program, args, { env, cwd, input, timeout, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
/** As Claude Code runs commands and hooks on Windows: through Git Bash. */
const bash = (command, options) => run(BASH, ['-c', command], options);
const works = (r) => r.status === 0 && r.stdout.trim() === 'ok';

// a. A PC without Python.
const original = { ...process.env };
delete original.COA_BUNDLED_PYTHON_DIR;
delete original.COA_BUNDLED_PLUGIN_DIR;
delete original.ANTHROPIC_API_KEY;
const removed = [];
const kept = pathOf(original)
  .split(';')
  .filter(Boolean)
  .filter((dir) => {
    const has = names(dir).some((f) => /^(python[\d.]*w?|py|pyw)\.exe$/.test(f));
    if (has) removed.push(dir);
    return !has;
  });
const fakeStore = join(tmp, 'Microsoft', 'WindowsApps');
mkdirSync(fakeStore, { recursive: true });
for (const f of ['python.exe', 'python3.exe']) copyFileSync(join(process.env.SystemRoot, 'System32', 'where.exe'), join(fakeStore, f));
const clean = withPath(original, [fakeStore, ...kept].join(';'));

async function startApp(env, label) {
  const smokeFile = join(tmp, `${label}.json`);
  const result = await startForReport({
    program: exe,
    env: { ...env, COA_SMOKE_FILE: smokeFile, COA_USER_DATA: join(tmp, `${label}-data`), COA_SCAN_ROOT: empty },
    smokeFile,
  });
  result.kill();
  check(result.data, `the app wrote its report (${label})`, result.failure);
  console.log(JSON.stringify(result.data.python, null, 2));
  console.log(`PATH the app gives its children:\n  ${result.data.path?.replaceAll(';', '\n  ')}`);
  check(result.data.python && result.data.path, 'the report has the python and path fields');
  return result.data;
}

const lower = (p) => String(p).toLowerCase();
const isShipped = (probe, file) => {
  check(!probe.error, `${file} runs`, probe.error);
  check(lower(probe.executable) === lower(join(pythonDir, file)), `runs from ${join(pythonDir, file)}`, probe.executable);
  check(probe.version === pin.version, `version is ${pin.version}`, probe.version);
  check(probe.utf8Mode === 1 && lower(probe.encoding) === 'utf-8', 'UTF-8 on pipes', `utf8_mode ${probe.utf8Mode}, ${probe.encoding}`);
  check(probe.isolated === 1, 'isolated mode', String(probe.isolated));
};

async function main() {
  console.log(`Removed from PATH (they hold python or py):\n  ${removed.join('\n  ') || '(none)'}`);
  check(existsSync(BASH), `Git Bash is at ${BASH}`);
  for (const name of ['python3', 'python', 'py']) {
    const r = bash(`${name} -c "print('ok')"`, { env: clean });
    check(!works(r), `no working ${name} before the app's PATH`, shown(r));
  }
  pass('a. no working Python in this environment');

  // b. The app's own view.
  const report = await startApp(clean, 'no-python');
  isShipped(report.python.python3, 'python3.exe');
  isShipped(report.python.python, join('as-python', 'python.exe'));
  pass('b. python3 and python are the shipped ones, with UTF-8 and isolated mode');

  // c. An org, with the PATH the app reported.
  const env = { ...withPath(clean, report.path), PLUGIN: plugin };
  const org = join(tmp, 'Org è');
  mkdirSync(org);
  const answers = {
    schema: 'setup-answers/1',
    mode: 'express',
    language: { chat: 'it', files: 'en' },
    org: { purpose: 'job', name: 'Caffè → 日本' },
    ceo: { profile: 'technical' },
    about: { what: 'Lead of the platform team, working with five engineers.' },
    departments: [{ from: 'catalog', id: 'operations' }, { from: 'catalog', id: 'engineering' }],
    render: {
      setup_summary: 'Org configurata: è pronta → 日本',
      items: { 'deferred:names.ceo': { title: 'Imposta il tuo nome', text: 'rispondi alla domanda rimandata in fase di setup' } },
    },
  };
  writeFileSync(join(org, '.setup-answers.json'), JSON.stringify(answers));
  const render = 'python3 "$PLUGIN/scripts/render-hq.py" --answers .setup-answers.json --out .';
  for (const command of [`${render} --check`, render]) {
    const r = bash(command, { env, cwd: org });
    check(r.status === 0, command, shown(r));
    check(r.stdout.includes('Org è'), 'its output is UTF-8', shown(r));
  }
  const read = (file) => readFileSync(join(org, file), 'utf8');
  check(existsSync(join(org, 'org.yaml')), 'org.yaml exists');
  check(read('org.yaml').includes(answers.org.name), 'org.yaml has the name as written');
  check(read('decisions/0001-setup.md').includes(answers.render.setup_summary), 'the setup record has the summary as written');
  pass('c. the org was created, non-ASCII text intact');

  // d. Saving it.
  for (const command of ['git init --quiet', 'git add -A', 'git -c user.name=smoke -c user.email=smoke@example.com commit --quiet -m "chore: setup"', 'git rev-parse --verify HEAD']) {
    const r = bash(command, { env, cwd: org });
    check(r.status === 0, command, shown(r));
  }
  const status = bash('git status --porcelain', { env, cwd: org });
  check(status.status === 0 && status.stdout.trim() === '', 'the tree is clean', shown(status));
  pass('d. the org is committed and the tree is clean');

  // e. Every hook, with its exact command text. A hook that cannot run does not block: assert on what it prints.
  const hooks = [];
  const collect = (events, agent) => {
    for (const [event, entries] of Object.entries(events ?? {})) {
      for (const entry of entries) for (const hook of entry.hooks ?? []) hooks.push({ event, command: hook.command, agent });
    }
  };
  collect(JSON.parse(read('.claude/settings.json')).hooks, null);
  const agents = readdirSync(join(org, '.claude', 'agents')).filter((f) => f.endsWith('.md'));
  for (const file of agents) {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(read(`.claude/agents/${file}`));
    if (front) collect(parse(front[1]).hooks, file.slice(0, -3));
  }
  check(hooks.length > 0, 'the org has hooks');
  const orgPath = org.replaceAll('\\', '/');
  const hookEnv = { ...env, CLAUDE_PROJECT_DIR: orgPath };
  const hook = (command, input, e = hookEnv) => bash(command, { env: e, cwd: org, input: JSON.stringify({ cwd: org, ...input }) });
  const ran = new Set();
  let guard = null;
  for (const h of hooks) {
    const script = /([\w-]+\.py)/.exec(h.command)?.[1];
    const where = `${script} (${h.agent ?? 'settings.json'}, ${h.event})`;
    const succeed = (r) => check(r.status === 0, `${where} exits 0`, shown(r));
    if (script === 'department-bash-guard.py') {
      const call = (command) => ({ tool_name: 'Bash', tool_input: { command }, agent_type: h.agent });
      const denied = hook(h.command, call('rm -rf x'));
      succeed(denied);
      check(denied.stdout.includes('"permissionDecision": "deny"'), `${where} denies rm -rf`, shown(denied));
      const allowed = hook(h.command, call('git status'));
      succeed(allowed);
      check(allowed.stdout === '', `${where} says nothing for git status`, shown(allowed));
      guard = { command: h.command, input: call('rm -rf x') };
    } else if (script === 'department-worker-guard.py') {
      const r = hook(h.command, { tool_name: 'Agent', agent_id: 'a1', tool_input: { prompt: 'x' } });
      succeed(r);
      check(r.stdout && JSON.parse(r.stdout).hookSpecificOutput?.updatedInput?.run_in_background === false, `${where} starts the worker in the foreground`, shown(r));
    } else if (script === 'compact-memory.py' && / precompact\b/.test(h.command)) {
      const r = hook(h.command, { hook_event_name: h.event });
      succeed(r);
      check(r.stdout.startsWith("The hq files on disk are this project's memory."), `${where} prints its instructions`, shown(r));
    } else if (script === 'compact-memory.py' && / restore\b/.test(h.command)) {
      const r = hook(h.command, { hook_event_name: h.event });
      succeed(r);
      const text = (s) => s.replaceAll('\r\n', '\n').trim();
      check(text(r.stdout).includes(text(read('company/state.md'))), `${where} prints company/state.md`, shown(r));
    } else if (script === 'commit-stream-check.py') {
      succeed(hook(h.command, { hook_event_name: 'PostToolUse', tool_input: { command: 'git commit -m x' } }));
    } else {
      check(false, `this test has no case for the hook script ${script ?? '(none)'}: ${h.command}`);
    }
    ran.add(script);
  }
  check(guard, 'the org has a department Bash guard');
  pass(`e. ${hooks.length} hook commands ran (${[...ran].join(', ')})`);
  const without = hook(guard.command, guard.input, { ...clean, CLAUDE_PROJECT_DIR: orgPath });
  check(without.status !== 0 && !without.stdout.includes('"deny"'), 'without the app PATH the guard cannot deny', shown(without));
  pass('e. control: without the shipped Python the same guard command gives no deny');

  // f. The check scripts, as the plugin's skills call them.
  for (const call of ['check-threads.py"', 'check-threads.py" --touched', 'check-looks.py"', 'check-skills.py"', 'check-streams.py"']) {
    const command = `python3 "$PLUGIN/scripts/${call}`;
    const r = bash(command, { env, cwd: org });
    check(r.status === 0 && r.stdout.trim().endsWith('verdict: ok'), command, shown(r));
  }
  pass('f. the check scripts run on the new org');

  // g. The boot set check.
  const boot = bash('sh "$PLUGIN/scripts/check-boot-set.sh"', { env, cwd: org });
  check(boot.status === 0 && boot.stdout.trim().split('\n').at(-1).trim() === 'verdict: ok', 'check-boot-set.sh says ok', shown(boot));
  pass('g. check-boot-set.sh: verdict ok');

  reportCrlf(env, org);
  reportClaudeHooks(env, org);

  // i. A person with their own Python.
  const own = removed.find((dir) => !/\\windowsapps\\?$/i.test(dir) && works(run(join(dir, 'python.exe'), ['-c', "print('ok')"], { env: original })));
  check(own, 'the runner has a real python.exe for the own-Python case');
  const second = await startApp(withPath(clean, [own, pathOf(clean)].join(';')), 'own-python');
  check(!second.python.python.error, "the person's python runs", second.python.python.error);
  check(lower(dirname(second.python.python.executable)) === lower(resolve(own)), `python is the person's (${own})`, second.python.python.executable);
  isShipped(second.python.python3, 'python3.exe');
  pass("i. with an own Python, python is the person's and python3 the shipped one");
}

/** g, report only: do the plugin's shell scripts work from a clone with CRLF line endings? */
function reportCrlf(env, org) {
  const clone = join(tmp, 'crlf-plugin');
  const cloned = run('git', ['clone', '--quiet', '-c', 'core.autocrlf=true', '--depth', '1', '--branch', pluginPin.tag, `https://github.com/${pluginPin.repo}.git`, clone], { env: original });
  if (cloned.status !== 0) {
    console.log(`::warning::CRLF: not checked, the clone failed: ${shown(cloned)}`);
    return;
  }
  const script = join(clone, 'scripts', 'check-boot-set.sh');
  const crlfLines = existsSync(script) ? readFileSync(script, 'utf8').split('\r\n').length - 1 : 0;
  if (crlfLines === 0) {
    console.log('::warning::CRLF: the clone has LF, nothing proved');
    return;
  }
  const version = String(run(BASH, ['--version'], { env }).stdout).split('\n')[0].trim();
  const proof = `${crlfLines} CRLF lines in check-boot-set.sh, ${version}`;
  const r = bash('sh "$CRLF_PLUGIN/scripts/check-boot-set.sh"', { env: { ...env, CRLF_PLUGIN: clone.replaceAll('\\', '/') }, cwd: org });
  if (r.status === 0 && r.stdout.trim().endsWith('verdict: ok')) console.log(`CRLF: works (${proof})`);
  else console.log(`::warning::CRLF: fails (exit ${r.status}; ${proof}): ${(r.stderr || r.stdout).split('\n').slice(0, 3).join(' | ')}`);
}

/** h, report only: does Claude Code itself run an org's hook with this Python? Not signed in, so no model is called. */
function reportClaudeHooks(env, org) {
  try {
    const native = run(process.execPath, ['-e', "require('node:fs').cpSync(process.env.ORG_FROM, process.env.ORG_TO, { recursive: true })"], {
      env: { ...env, ORG_FROM: org, ORG_TO: join(tmp, 'Org cpsync') },
    });
    console.log(native.status === 0 ? 'NODE CPSYNC: ok' : `NODE CPSYNC: dies on a non-ASCII path (exit ${native.status}/${native.signal})`);
    const copy = join(tmp, 'Org hooks');
    // Copied by Git Bash: Node's native cpSync is suspected to crash the process on a non-ASCII path.
    const copied = bash('cp -R "$ORG_FROM" "$ORG_TO"', { env: { ...env, ORG_FROM: org.replaceAll('\\', '/'), ORG_TO: copy.replaceAll('\\', '/') } });
    check(copied.status === 0, 'the org was copied', shown(copied));
    const file = join(copy, '.claude', 'settings.json');
    const settings = JSON.parse(readFileSync(file, 'utf8'));
    for (const entry of settings.hooks?.SessionStart ?? []) entry.matcher = '';
    writeFileSync(file, JSON.stringify(settings, null, 2));
    const config = join(tmp, 'claude-config');
    mkdirSync(config);
    const r = run('claude', ['-p', 'hi', '--output-format', 'stream-json', '--verbose', '--include-hook-events', '--setting-sources', 'project'], {
      env: { ...env, CLAUDE_CONFIG_DIR: config },
      cwd: copy,
      input: '',
      timeout: 60_000,
    });
    const lines = String(r.stdout).split('\n').filter(Boolean);
    const hit = lines.find((l) => l.includes('hook') && l.includes('Re-read from disk after compaction'));
    if (hit) {
      const event = JSON.parse(hit);
      const result = ['exit_code', 'outcome'].filter((k) => event[k] !== undefined).map((k) => `${k} ${event[k]}`);
      console.log(`CLAUDE HOOKS: ran${result.length ? ` (${result.join(', ')})` : ''}: ${String(event.stdout ?? event.output ?? hit).slice(0, 200)}`);
    } else {
      console.log(`CLAUDE HOOKS: not shown (exit ${r.status}${r.error ? `, ${r.error.message}` : ''})\n${[...lines, ...String(r.stderr).split('\n')].slice(0, 12).join('\n').slice(0, 3000)}`);
    }
  } catch (e) {
    console.log(`CLAUDE HOOKS: not shown (${e.message})`);
  }
}

let code = 0;
try {
  await main();
} catch (e) {
  code = 1;
  console.error(`FAIL ${e instanceof Failed ? e.message : e.stack}`);
}
try {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
} catch {
  // a temp folder still locked is left to the runner
}
process.exit(code);
