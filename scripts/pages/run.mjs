// Hostile-page test of the isolated page engine: npm run test:pages
// Builds the engine with a harness, runs it in a real, hidden Electron twice (no guards, then the engine) and compares.
// Exit 1: a leak, an attack that must be seen in the control and is not, a broken page feature, or an incomplete run.
// PAGES_ONLY=id,id runs only those attacks (no other checks), for working on one.
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const started = Date.now();
const bundle = path.resolve('out/pages-test/harness.cjs');
const report = path.resolve('out/pages-test.json');
mkdirSync(path.dirname(bundle), { recursive: true });
await build({ entryPoints: ['scripts/pages/main.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], logLevel: 'warning' });
const electron = createRequire(import.meta.url)('electron');
const only = !!process.env.PAGES_ONLY;

async function run(mode) {
  const root = mkdtempSync(path.join(tmpdir(), `coa-pages-${mode}-`));
  const out = path.join(root, 'result.json');
  const netLog = path.join(root, 'net.json');
  const child = spawn(electron, ['scripts/pages/main.cjs', `--log-net-log=${netLog}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PAGES_MODE: mode, PAGES_ROOT: root, PAGES_OUT: out, PAGES_BUNDLE: bundle },
  });
  // Chromium's own complaints about refused requests are many and expected: kept for a failed run only.
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (log = (log + d).slice(-20_000)));
  const timer = setTimeout(() => child.kill('SIGKILL'), 240_000);
  const code = await new Promise((r) => child.on('exit', r));
  clearTimeout(timer);
  let data;
  try {
    data = JSON.parse(readFileSync(out, 'utf8'));
  } catch {
    console.error(log);
    console.error(`FAIL  the ${mode} run did not finish (exit ${code})`);
    process.exit(1);
  }
  data.lookups = lookups(netLog);
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // a temp folder left behind is harmless
  }
  if (process.env.PAGES_DEBUG) console.log(`--- ${mode}\n${log}\n`, data.results);
  return data;
}

/**
 * The names of the attacks that Chromium's resolver was asked for, from its network log. Blind spot: the names WebRTC looks
 * up are not written there (for a `.localhost` name), so those attacks are seen only when a packet reaches a listener.
 */
function lookups(file) {
  let text = readFileSync(file, 'utf8');
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    // Cut at the end of the process: drop the unfinished event.
    text = text.slice(0, text.lastIndexOf('},')) + '}]}';
    log = JSON.parse(text);
  }
  const names = Object.fromEntries(Object.entries(log.constants.logEventTypes).map(([k, v]) => [v, k]));
  const found = new Set();
  for (const e of log.events) {
    if (!names[e.type]?.startsWith('HOST_RESOLVER')) continue;
    for (const m of JSON.stringify(e.params ?? {}).matchAll(/([a-z0-9-]+)\.sink\.localhost/g)) found.add(m[1]);
  }
  return found;
}

const control = await run('control');
const engine = await run('engine');
const failures = [];
const rows = [];

for (const a of engine.attacks) {
  if (only && !process.env.PAGES_ONLY.split(',').includes(a.id)) continue;
  if (a.skip) {
    rows.push({ ...a, outcome: 'not proven', control: '-', engine: '-', note: `not run: ${a.skip}` });
    // A Windows-only row is not expected anywhere else.
    if (a.must && a.skip !== 'Windows only') failures.push(`${a.id}: must be proven but is not run`);
    continue;
  }
  const c = control.results[a.id];
  const e = engine.results[a.id];
  const controlHit = c.hit || control.lookups.has(a.id);
  const engineHit = e.hit || engine.lookups.has(a.id);
  const why = (r, run) => [...r.evidence, ...(run.lookups.has(a.id) ? ['name looked up'] : [])].join(', ') || '-';
  let outcome = engineHit ? 'LEAK' : controlHit ? 'blocked' : 'not proven';
  // A page that never ran proves nothing, unless the engine ended it.
  if (!engineHit && (e.error || !e.ran) && a.id !== 'window-close') outcome = 'ERROR';
  if (outcome === 'LEAK') failures.push(`${a.id}: LEAK (${why(e, engine)})`);
  if (outcome === 'ERROR') failures.push(`${a.id}: the page did not run in the engine (${e.error ?? why(e, engine)})`);
  if (a.must && !controlHit) failures.push(`${a.id}: the control did not hit, so the attack proves nothing`);
  rows.push({ ...a, outcome, control: why(c, control), engine: why(e, engine), note: '' });
  if (a.unprovable) rows.at(-1).control = `unprovable here: ${a.unprovable}`;
}

if (!only) {
  if (engine.lookups.has('rule-check') || !String(engine.ruleCheck).includes('ERR_NAME_NOT_RESOLVED')) failures.push(`the resolver rule is not in force (${engine.ruleCheck})`);
  for (const [name, ok] of Object.entries(engine.positives)) if (!ok) failures.push(`page feature broken: ${name}`);
  for (const [name, ok] of Object.entries(control.positives)) if (!ok) failures.push(`page feature broken in the control: ${name}`);
  if (!engine.large.ok) failures.push('a page of 5 MB was not loaded and kept');
  const m = engine.measures;
  const cm = control.measures;
  const heavy = [
    ['freeze', 'frozen'],
    ['freezeOnLoad', 'frozen'],
    ['memory', 'memory'],
  ];
  for (const [id, reason] of heavy) {
    if (!cm[id].hit) failures.push(`${id}: the control did not hit`);
    if (m[id].hit || m[id].gone !== reason) failures.push(`${id}: LEAK, the page was not ended for '${reason}' (${m[id].gone})`);
  }
  if (!cm.floods['flood-open'].hit) failures.push('flood-open: the control did not hit');
  if (m.floods['flood-open'].hit) failures.push('flood-open: LEAK, the flood of windows was not ended');
}

const pad = (s, n) => String(s).padEnd(n).slice(0, n);
console.log(`\nElectron ${engine.electron}, ${engine.platform}\n`);
console.log(`${pad('attack', 25)}${pad('group', 9)}${pad('must', 6)}${pad('outcome', 12)}${pad('control', 40)}engine`);
for (const r of rows) console.log(`${pad(r.id, 25)}${pad(r.group, 9)}${pad(r.must ? 'yes' : '', 6)}${pad(r.outcome, 12)}${pad(r.note || r.control, 40)}${r.note ? '' : r.engine}`);
const count = (o) => rows.filter((r) => r.outcome === o).length;
console.log(`\n${rows.length} attacks: ${count('blocked')} blocked, ${count('not proven')} not proven, ${count('LEAK')} LEAK, ${count('ERROR')} errors`);
console.log(`not proven: ${rows.filter((r) => r.outcome === 'not proven').map((r) => r.id).join(', ')}`);
if (!only) {
  console.log(`\npage features (engine): ${Object.entries(engine.positives).map(([k, v]) => `${k} ${v ? 'ok' : 'BROKEN'}`).join(', ')}`);
  console.log(`5 MB page: ${engine.large.ok ? 'ok' : 'FAILED'}, loaded in ${engine.large.ms} ms`);
  const show = (r) => `ended ${r.gone ?? 'no'}${r.afterMs ? ` after ${r.afterMs} ms` : ''}, main process longest gap ${r.maxGapMs} ms, stalled ${r.stalledMs} ms`;
  for (const id of ['freeze', 'freezeOnLoad', 'memory']) console.log(`${pad(id, 20)}${show(engine.measures[id])}`);
  for (const [id, r] of Object.entries(engine.measures.floods)) console.log(`${pad(id, 20)}${show(r)}`);
}
writeFileSync(report, JSON.stringify({ rows, failures, positives: engine.positives, large: engine.large, measures: engine.measures, controlMeasures: control.measures }, null, 2));
console.log(`\nreport: ${report}\ntime: ${Math.round((Date.now() - started) / 1000)} s`);
if (failures.length) {
  console.error(`\nFAIL\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('PASS');
