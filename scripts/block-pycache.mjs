// Keeps Python from writing its cache inside the Mac app: a Python that caches beside its sources (Homebrew, python.org)
// would add files to the signed bundle and break its signature. An empty file named __pycache__ stands where the cache
// folder would go: Python fails to write there, ignores it and runs as usual. No environment variable is involved.
import { lstatSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Data that is copied or compared, never run (a renderer would take the extra file for a template). */
const DATA = new Set(['templates', 'catalog', 'fixtures']);

/** Every folder of `pluginDir` that holds Python which can run: where the file goes. Throws when there is none. */
export function pythonDirs(pluginDir) {
  const found = [];
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const e of entries) if (e.isDirectory() && e.name !== '__pycache__' && !DATA.has(e.name)) walk(join(dir, e.name));
    if (entries.some((e) => e.isFile() && e.name.endsWith('.py'))) found.push(dir);
  };
  walk(pluginDir);
  if (found.length === 0) throw new Error(`no Python file found in ${pluginDir}`);
  return found;
}

/** Puts the file in each of those folders; returns them. */
export function blockPycache(pluginDir) {
  const blocked = pythonDirs(pluginDir);
  for (const dir of blocked) {
    const block = join(dir, '__pycache__');
    rmSync(block, { recursive: true, force: true }); // a fetched copy that was already run may hold a cache folder
    writeFileSync(block, '');
  }
  return blocked;
}

/** The folders of `pythonDirs` that lack the file: none in an app that still carries what the build put there. */
export function unblocked(pluginDir) {
  return pythonDirs(pluginDir).filter((dir) => {
    const block = lstatSync(join(dir, '__pycache__'), { throwIfNoEntry: false });
    return !(block?.isFile() && block.size === 0);
  });
}
