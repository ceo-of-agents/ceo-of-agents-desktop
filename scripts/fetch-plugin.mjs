// Fetches the ceo-of-agents plugin at the version pinned in plugin-pin.json into build/plugin/ceo-of-agents, for the
// package scripts to copy into the app (Resources/plugin/ceo-of-agents). Public repo, no secrets, needs git on PATH.
// Run: npm run fetch-plugin. Fails (non-zero exit) when the fetched commit or version differs from the pin.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Where the fetched plugin lands, relative to the repo root. */
export const PLUGIN_BUILD_DIR = join('build', 'plugin', 'ceo-of-agents');

/** Reads the manifest version of a plugin folder, or null. */
export function manifestVersion(dir) {
  try {
    const v = JSON.parse(readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).version;
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** Reads and checks the pin file. Throws a plain Error when a field is missing. */
export function readPin(file) {
  const pin = JSON.parse(readFileSync(file, 'utf8'));
  for (const k of ['version', 'tag', 'commit', 'repo']) {
    if (typeof pin[k] !== 'string' || !pin[k]) throw new Error(`plugin-pin.json: "${k}" is missing`);
  }
  if (!/^[0-9a-f]{40}$/.test(pin.commit)) throw new Error('plugin-pin.json: "commit" must be a full 40-character SHA');
  return pin;
}

/**
 * Pure check of a fetched plugin against the pin: the commit that was checked out and the manifest version in `dir`.
 * Returns the list of problems (empty when the fetch matches the pin).
 */
export function verifyPlugin(pin, dir, commit) {
  const problems = [];
  if (commit !== pin.commit) problems.push(`commit is ${commit || 'unknown'}, the pin says ${pin.commit}`);
  const version = manifestVersion(dir);
  if (version === null) problems.push('.claude-plugin/plugin.json has no version');
  else if (version !== pin.version) problems.push(`plugin.json version is ${version}, the pin says ${pin.version}`);
  return problems;
}

/** The marker next to the plugin folder (not inside it: the folder stays exactly what was published) that records the fetched commit. */
const markerOf = (dir) => `${dir}.commit`;

/** True when `dir` already holds the pinned version at the pinned commit (the fetch is skipped). */
export function isFetched(pin, dir) {
  if (manifestVersion(dir) !== pin.version) return false;
  try {
    return readFileSync(markerOf(dir), 'utf8').trim() === pin.commit;
  } catch {
    return false;
  }
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

/** Fetches the pinned plugin into `target` (replacing it). Throws when it does not match the pin. */
export function fetchPlugin(pin, target) {
  const tmp = mkdtempSync(join(tmpdir(), 'coa-plugin-'));
  try {
    const clone = join(tmp, 'ceo-of-agents');
    // The files as published, whatever the builder's git is set to: a CRLF shell script does not run.
    git(['-c', 'advice.detachedHead=false', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'clone', '--depth', '1', '--branch', pin.tag, `https://github.com/${pin.repo}.git`, clone]);
    const commit = git(['rev-parse', 'HEAD'], clone);
    const problems = verifyPlugin(pin, clone, commit);
    if (problems.length > 0) throw new Error(`the fetched plugin does not match plugin-pin.json: ${problems.join('; ')}`);
    rmSync(join(clone, '.git'), { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    try {
      renameSync(clone, target);
    } catch {
      cpSync(clone, target, { recursive: true }); // another drive: rename is not possible
    }
    return commit;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Makes sure `<root>/build/plugin/ceo-of-agents` holds the pinned plugin; returns its path. */
export function ensurePlugin(rootDir = root) {
  const pin = readPin(join(rootDir, 'plugin-pin.json'));
  const target = join(rootDir, PLUGIN_BUILD_DIR);
  if (isFetched(pin, target)) {
    console.log(`plugin ${pin.version} already in ${PLUGIN_BUILD_DIR}`);
    return target;
  }
  console.log(`fetching ${pin.repo} ${pin.tag}`);
  const commit = fetchPlugin(pin, target);
  writeFileSync(markerOf(target), `${commit}\n`);
  console.log(`plugin ${pin.version} (${commit.slice(0, 7)}) in ${PLUGIN_BUILD_DIR}`);
  return target;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    ensurePlugin();
  } catch (e) {
    console.error(`fetch-plugin: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
