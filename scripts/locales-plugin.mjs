// Finds the interface translations: every src/shared/strings/<code>.json except en.json (English is imported directly
// by src/shared/strings.ts). Adding a language is adding one file there; no code change.
// The virtual module `virtual:ui-locales` exports `{ [code]: table }`. One source for both bundlers:
// `localesEsbuildPlugin()` for scripts/build.mjs and `localesVitePlugin()` for vitest.config.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE = 'virtual:ui-locales';
const DIR = fileURLToPath(new URL('../src/shared/strings', import.meta.url));

/** The JS source of the virtual module. */
export function localesModuleSource(dir = DIR) {
  const tables = {};
  for (const f of readdirSync(dir).sort()) {
    const m = /^(.+)\.json$/.exec(f);
    if (!m || m[1] === 'en') continue;
    tables[m[1]] = JSON.parse(readFileSync(resolve(dir, f), 'utf8'));
  }
  return `export default ${JSON.stringify(tables)};`;
}

export function localesEsbuildPlugin(dir = DIR) {
  return {
    name: 'ui-locales',
    setup(build) {
      build.onResolve({ filter: /^virtual:ui-locales$/ }, () => ({ path: MODULE, namespace: 'ui-locales', watchDirs: [dir] }));
      build.onLoad({ filter: /.*/, namespace: 'ui-locales' }, () => ({ contents: localesModuleSource(dir), loader: 'js', watchDirs: [dir] }));
    },
  };
}

export function localesVitePlugin(dir = DIR) {
  const id = '\0' + MODULE;
  return {
    name: 'ui-locales',
    resolveId: (source) => (source === MODULE ? id : null),
    load: (loaded) => (loaded === id ? localesModuleSource(dir) : null),
  };
}
