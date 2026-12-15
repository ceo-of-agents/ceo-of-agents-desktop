// The copy of the ceo-of-agents plugin shipped inside the app (`Resources/plugin/ceo-of-agents`, fetched at the version
// pinned in plugin-pin.json by scripts/fetch-plugin.mjs). Sessions load it with `--plugin-dir` only when no installed copy
// is found for the org folder (see `bundledPluginStatus`).
import path from 'node:path';
import { findPluginDir, pluginVersionAt } from '../setup/plugin-data';
import { run, type Runner } from './exec';
import { isPackagedBuild } from './app-update';
import { DEV } from '../config';
import { compareVersions } from './version';

/** Development and test override: a folder that holds `.claude-plugin/plugin.json`, used as the bundled copy. */
export const BUNDLED_PLUGIN_ENV = 'COA_BUNDLED_PLUGIN_DIR';

export interface BundledPluginInput {
  env?: NodeJS.ProcessEnv;
  /** The inputs of `isPackagedBuild`; absent in a plain Node run (no packaged build then). */
  app?: { execPath: string; appPath: string; resourcesPath: string; isPackaged: boolean } | null;
}

export interface BundledPlugin {
  dir: string;
  version: string;
}

/** Pure lookup: the environment override, else the packaged app's resources folder; only a folder with a manifest version counts. */
export function findBundledPlugin(i: BundledPluginInput): BundledPlugin | null {
  const env = i.env ?? process.env;
  const dir = env[BUNDLED_PLUGIN_ENV] || (i.app && isPackagedBuild(i.app) ? path.join(i.app.resourcesPath, 'plugin', 'ceo-of-agents') : null);
  if (!dir) return null;
  const version = pluginVersionAt(dir);
  return version ? { dir, version } : null;
}

let appInputs: BundledPluginInput['app'] = null;
let cached: { value: BundledPlugin | null } | null = null;

/** Called once at startup with the app's paths (`isPackagedBuild` inputs); until then only the environment override counts. */
export function initBundledPlugin(app: BundledPluginInput['app']): void {
  appInputs = app ?? null;
  cached = null;
}

/** The bundled copy of this build, looked up once per run. Null in a development run and in a build without one. */
export function bundledPlugin(): BundledPlugin | null {
  cached ??= { value: findBundledPlugin({ app: appInputs }) };
  return cached.value;
}

/**
 * The copies to try, in order, without duplicates (same folder). The installed copy comes first, unless the bundled one is
 * strictly newer (an empty or unparseable installed version counts as older). With `devFirst` (the development folder is
 * set) the installed copy always stays first.
 */
export function pluginCandidates(installed: BundledPlugin | null, bundled: BundledPlugin | null, devFirst = false): BundledPlugin[] {
  const bundledWins = !!installed && !!bundled && !devFirst && compareVersions(installed.version, bundled.version) < 0;
  const ordered = bundledWins ? [bundled, installed] : [installed, bundled];
  const out: BundledPlugin[] = [];
  for (const c of ordered) if (c && !out.some((o) => o.dir === c.dir)) out.push(c);
  return out;
}

/**
 * The plugin folder for a place with no org folder yet (the setup wizard, the tips): the newer of the installed copy found
 * by `findPluginDir` (or the development folder) and the bundled copy; the installed one wins a tie, the development
 * folder always wins. No hq exists then, so no project copy can conflict.
 */
export async function findPluginDirOrBundled(claudePath: string, runner: Runner = run): Promise<BundledPlugin | null> {
  return pluginCandidates(await findPluginDir(claudePath, runner), bundledPlugin(), !!DEV.pluginDir)[0] ?? null;
}
