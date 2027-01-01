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

/** The shipped Python is removed by macros of its own in installer.nsi, which first check that the folder is ours. */
const inPython = (rel) => rel === 'resources\\python' || rel.startsWith('resources\\python\\');

/** The uninstaller removes only what the installer wrote: one Delete per file, then RMDir (non-recursive) per folder, deepest first. */
export function uninstallList(root) {
  const { files, dirs } = walk(root);
  const other = (list) => list.filter((f) => !inPython(f));
  return lines([...other(files).map((f) => `Delete "$INSTDIR\\${nsis(f)}"`), ...other(dirs).map((d) => `RMDir "$INSTDIR\\${nsis(d)}"`)]);
}

/**
 * Python writes `__pycache__` folders beside the scripts it imports, and the shipped one cannot be told not to. One line per
 * shipped plugin folder that holds a .py file; the macro (installer.nsi) removes the .pyc files of its `__pycache__`.
 */
export function pycacheList(root) {
  const { files } = walk(root);
  const folders = new Set(
    files.filter((f) => f.startsWith('resources\\plugin\\') && f.endsWith('.py')).map((f) => f.slice(0, f.lastIndexOf('\\'))),
  );
  return lines([...folders].sort(byDepth).map((d) => `!insertmacro RemovePycache "$INSTDIR\\${nsis(d)}"`));
}

/** The one line of the file by which the installer knows `resources\python` is its own. */
export const PYTHON_MARKER_LINE = 'The folder python next to this file was written by the CEO of Agents installer.';
/** NSIS cuts a string at 1024 characters; the rest of the command line needs about 100 of them. */
export const POWERSHELL_LINE_MAX = 900;

/** A PowerShell file as one line, for `-Command`: comment and empty lines dropped, the others joined with a space. */
export function powershellLine(text) {
  if (/["`]/.test(text)) throw new Error('the PowerShell script must hold no double quote and no backtick');
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .join(' ');
  if (line.length > POWERSHELL_LINE_MAX) throw new Error(`the PowerShell script is ${line.length} characters, more than ${POWERSHELL_LINE_MAX}`);
  return line;
}

/** The include with the marker line and the script of scripts/windows/stop-shipped-python.ps1. */
export function pythonDefines(script) {
  return lines([`!define PYTHON_MARKER_LINE "${PYTHON_MARKER_LINE}"`, `!define STOP_PYTHON_PS "${nsis(powershellLine(script))}"`]);
}
