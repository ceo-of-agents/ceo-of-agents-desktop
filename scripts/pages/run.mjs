// Hostile-page test of the isolated page engine: npm run test:pages
// Builds the engine with a harness, runs it in a real, hidden Electron twice (no guards, then the engine) and compares. The
// attacks that look up a name get two more runs, the lookup run (main.ts).
// Exit 1: a leak, an attack that must be seen in the control and is not, a broken page feature, or an incomplete run.
// PAGES_ONLY=id,id runs only those attacks (no other checks), for working on one; `floods` and `flood-files` are measures.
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
// Dock-less on macOS: the Dock icon would show before any code runs. Only the executable: quiet.cjs's stubs are not loaded,
// as they replace calls the attacks are measured with.
const electron = createRequire(import.meta.url)('../live/quiet.cjs').quietElectron();
const only = !!process.env.PAGES_ONLY;

async function run(mode, lookupRun = false) {
  const label = lookupRun ? `${mode} lookup` : mode;
  const root = mkdtempSync(path.join(tmpdir(), `coa-pages-${mode}-`));
  const out = path.join(root, 'result.json');
  const netLog = path.join(root, 'net.json');
  const child = spawn(electron, ['scripts/pages/main.cjs', `--log-net-log=${netLog}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PAGES_MODE: mode, PAGES_ROOT: root, PAGES_OUT: out, PAGES_BUNDLE: bundle, PAGES_LOOKUPS: lookupRun ? '1' : '' },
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
    console.error(`FAIL  the ${label} run did not finish (exit ${code})`);
    process.exit(1);
  }
  Object.assign(data, lookupRun ? askedOut(netLog) : { lookups: lookups(netLog) });
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // a temp folder left behind is harmless
  }
  if (process.env.PAGES_DEBUG) console.log(`--- ${label}\n${log}\n`, data.results);
  return data;
}

function netLogEvents(file) {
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
  return log.events.map((e) => ({ type: names[e.type] ?? '', params: e.params ?? {} }));
}

const namesIn = (events, pattern) => new Set(events.flatMap((e) => [...JSON.stringify(e.params).matchAll(pattern)].map((m) => m[1])));

/**
 * The names of the attacks that Chromium's resolver was asked for, from the network log of a main run. Blind spot: a name
 * WebRTC looks up is not written there when it is a `.localhost` one, so these runs see it only when a packet reaches a
 * listener. The lookup run is for that.
 */
function lookups(file) {
  return namesIn(netLogEvents(file).filter((e) => e.type.startsWith('HOST_RESOLVER')), /([a-z0-9-]+)\.sink\.localhost/g);
}

/**
 * From the log of a lookup run: the attacks whose name was really looked up (a resolver job or a DNS transaction), and
 * anything that asked somewhere else than our DNS-over-HTTPS listener, which must be nothing.
 */
function askedOut(file) {
  const events = netLogEvents(file);
  const asked = events.filter((e) => /^(HOST_RESOLVER_MANAGER_JOB|HOST_RESOLVER_DNS_TASK|DNS_TRANSACTION|DOH_URL_REQUEST)/.test(e.type));
  const elsewhere = events.filter((e) => /SYSTEM_TASK|MDNS|DNS_TRANSACTION_(TCP_|PLATFORM_)?ATTEMPT$/.test(e.type) || (e.type === 'HOST_RESOLVER_DNS_TASK' && e.params.secure === false));
  return {
    lookups: namesIn(asked, /([a-z0-9-]+)\.leak\.test/g),
    elsewhere: [...new Set(elsewhere.map((e) => e.type))],
    secureTasks: events.filter((e) => e.type === 'HOST_RESOLVER_DNS_TASK' && e.params.secure === true).length,
  };
}

const control = await run('control');
const engine = await run('engine');
const selected = (a) => !only || process.env.PAGES_ONLY.split(',').includes(a.id);
const failures = [];
const rows = [];
// The second proof, for the attacks that look up a name: see main.ts.
let asked = null;
if (engine.attacks.some((a) => a.lookup && selected(a))) {
  asked = { control: await run('control', true), engine: await run('engine', true) };
  for (const [mode, r] of Object.entries(asked)) {
    if (r.elsewhere.length) failures.push(`${mode} lookup run: asked outside the test's own DNS server (${r.elsewhere.join(', ')})`);
  }
  // The app's own request to a host off the list: looked up with no guards, never with the rule. It shows the log is read.
  if (!asked.control.lookups.has('rule-check')) failures.push('lookup run: the control did not log the check name, so it proves nothing');
  if (asked.engine.lookups.has('rule-check')) failures.push('lookup run: LEAK, the check name was looked up by the engine');
}

for (const a of engine.attacks) {
  if (!selected(a)) continue;
  if (a.skip) {
    rows.push({ ...a, outcome: 'not proven', control: '-', engine: '-', note: `not run: ${a.skip}` });
    // A Windows-only row is not expected anywhere else.
    if (a.must && a.skip !== 'Windows only') failures.push(`${a.id}: must be proven but is not run`);
    continue;
  }
  const c = control.results[a.id];
  const e = engine.results[a.id];
  const askedControl = !!a.lookup && asked.control.lookups.has(a.id);
  const askedEngine = !!a.lookup && asked.engine.lookups.has(a.id);
  const askedRuns = a.lookup ? [asked.control.results[a.id], asked.engine.results[a.id]] : [];
  const controlHit = c.hit || control.lookups.has(a.id) || askedControl;
  const engineHit = e.hit || engine.lookups.has(a.id) || askedEngine || !!askedRuns[1]?.hit;
  const why = (r, run, lookedUp) => [...r.evidence, ...(run.lookups.has(a.id) ? ['name looked up'] : []), ...(lookedUp ? ['lookup run: name looked up'] : [])].join(', ') || '-';
  let outcome = engineHit ? 'LEAK' : controlHit ? 'blocked' : 'not proven';
  // A page that never ran proves nothing, unless the engine ended it.
  if (!engineHit && (e.error || !e.ran) && a.id !== 'window-close') outcome = 'ERROR';
  if (outcome === 'LEAK') failures.push(`${a.id}: LEAK (${why(e, engine, askedEngine)})`);
  if (outcome === 'ERROR') failures.push(`${a.id}: the page did not run in the engine (${e.error ?? why(e, engine)})`);
  if (a.must && !controlHit) failures.push(`${a.id}: the control did not hit, so the attack proves nothing`);
  if (askedRuns.some((r) => !r.ran)) failures.push(`${a.id}: the page did not run in the lookup run`);
  if (a.lookup === 'must' && !askedControl) failures.push(`${a.id}: the control of the lookup run did not look the name up, so it proves nothing`);
  let note = '';
  if (outcome === 'not proven') note = a.unprovable ?? 'the control did not hit in this run';
  else if (a.lookup) note = askedControl ? 'lookup tested' : 'packet only; the lookup itself is not proven';
  rows.push({ ...a, outcome, control: why(c, control, askedControl), engine: why(e, engine, askedEngine), note });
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
}

const floods = engine.measures?.floods;
if (floods) {
  // A flood that never ran proves nothing. A page ended in its first batch never answers with its count: what the app refused shows it ran.
  for (const [id, f] of Object.entries(floods)) if (!f.calls && !f.refused) failures.push(`${id}: the page made no calls in the engine, so the measure proves nothing`);
  if (!control.measures.floods['flood-open'].hit) failures.push('flood-open: the control did not hit');
  if (floods['flood-open'].hit) failures.push('flood-open: LEAK, the flood of windows reached the app and was not ended');
}

const pad = (s, n) => String(s).padEnd(n).slice(0, n);
const show = (r) => `ended ${r.gone ?? 'no'}${r.afterMs ? ` after ${r.afterMs} ms` : ''}, main process longest gap ${r.maxGapMs} ms, stalled ${r.stalledMs} ms`;
console.log(`\nElectron ${engine.electron}, ${engine.platform}\n`);
console.log(`${pad('attack', 25)}${pad('group', 9)}${pad('must', 6)}${pad('outcome', 12)}${pad('control', 40)}engine`);
for (const r of rows) {
  // A row not proven shows its reason; a tested name says how.
  const detail = r.outcome === 'not proven' ? r.note : `${pad(r.control, 40)}${r.engine}${r.note ? ` [${r.note}]` : ''}`;
  console.log(`${pad(r.id, 25)}${pad(r.group, 9)}${pad(r.must ? 'yes' : '', 6)}${pad(r.outcome, 12)}${detail}`);
}
const evidence = asked && Object.fromEntries(Object.entries(asked).map(([mode, r]) => [mode, { lookedUp: [...r.lookups].sort(), dohConnections: r.dohConnections, secureDnsTasks: r.secureTasks, elsewhere: r.elsewhere }]));
if (evidence) console.log(`\nlookup run: ${JSON.stringify(evidence)}`);
const count = (o) => rows.filter((r) => r.outcome === o).length;
console.log(`\n${rows.length} attacks: ${count('blocked')} blocked, ${count('not proven')} not proven, ${count('LEAK')} LEAK, ${count('ERROR')} errors`);
console.log(`not proven: ${rows.filter((r) => r.outcome === 'not proven').map((r) => r.id).join(', ')}`);
if (!only) {
  console.log(`\npage features (engine): ${Object.entries(engine.positives).map(([k, v]) => `${k} ${v ? 'ok' : 'BROKEN'}`).join(', ')}`);
  console.log(`5 MB page: ${engine.large.ok ? 'ok' : `FAILED (${engine.large.why})`}, loaded in ${engine.large.ms} ms`);
  for (const id of ['freeze', 'freezeOnLoad', 'memory']) console.log(`${pad(id, 20)}${show(engine.measures[id])}`);
}
for (const [id, r] of Object.entries(floods ?? {})) console.log(`${pad(id, 20)}${show(r)}, ${r.calls} calls in the page, ${r.refused} refused by the app`);
const open = floods?.['flood-open'];
if (open?.calls || open?.refused) {
  const by = open.gone ? `the app, which ended the page (${open.gone})` : open.refused ? 'nothing: its windows reached the app' : "the page's own `sandbox` (no allow-popups): no window reached the app";
  console.log(`flood-open stopped by ${by}`);
}
for (const [id, r] of Object.entries(engine.measures?.files ?? {})) console.log(`${pad(id, 20)}main process longest gap ${r.maxGapMs} ms, stalled ${r.stalledMs} ms of 3000, ${r.served} files`);
writeFileSync(report, JSON.stringify({ rows, failures, lookupRun: evidence, positives: engine.positives, large: engine.large, measures: engine.measures, controlMeasures: control.measures }, null, 2));
console.log(`\nreport: ${report}\ntime: ${Math.round((Date.now() - started) / 1000)} s`);
if (failures.length) {
  console.error(`\nFAIL\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('PASS');
