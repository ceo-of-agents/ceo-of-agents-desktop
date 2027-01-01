// The NSIS include files package-win.mjs generates from the unpacked app. Pure apart from reading the folder.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const nsis = (rel) => rel.replaceAll('$', '$$$$');
const byDepth = (a, b) => b.split('\\').length - a.split('\\').length || (a < b ? -1 : 1);

function walk(root) {
  const files = [];
  const dirs = [];
  const visit = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}\\${e.name}` : e.name;
      if (e.isDirectory()) {
        dirs.push(r);
        visit(join(dir, e.name), r);
      } else files.push(r);
    }
  };
  visit(root, '');
  return { files, dirs: dirs.sort(byDepth) };
}

const lines = (list) => list.join('\r\n') + '\r\n';

/** The uninstaller removes only what the installer wrote: one Delete per file, then RMDir (non-recursive) per folder, deepest first. */
export function uninstallList(root) {
  const { files, dirs } = walk(root);
  return lines([...files.map((f) => `Delete "$INSTDIR\\${nsis(f)}"`), ...dirs.map((d) => `RMDir "$INSTDIR\\${nsis(d)}"`)]);
}

/**
 * Python writes `__pycache__` folders beside the scripts it imports, and the shipped one cannot be told not to. One line per
 * shipped plugin folder that holds a .py file, removing that folder name only (before an update and at uninstall).
 */
export function pycacheList(root) {
  const { files } = walk(root);
  const folders = new Set(
    files.filter((f) => f.startsWith('resources\\plugin\\') && f.endsWith('.py')).map((f) => f.slice(0, f.lastIndexOf('\\'))),
  );
  return lines([...folders].sort(byDepth).map((d) => `RMDir /r "$INSTDIR\\${nsis(d)}\\__pycache__"`));
}
