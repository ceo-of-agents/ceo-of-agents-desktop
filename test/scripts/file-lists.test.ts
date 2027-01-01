import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PYTHON_MARKER_LINE, POWERSHELL_LINE_MAX, powershellLine, pycacheList, pythonDefines, uninstallList } from '../../scripts/windows/file-lists.mjs';

let root: string;
const write = (...parts: string[]) => {
  const file = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
};
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-lists-'));
  write('app.exe');
  write('resources', 'python', 'python315.dll');
  write('resources', 'python', 'as-python3', 'python3.exe');
  write('resources', 'python-notes.txt');
  write('resources', 'plugin', 'p', 'scripts', 'a.py');
  write('resources', 'plugin', 'p', 'scripts', 'ci', 'b.py');
  write('resources', 'plugin', 'p', 'docs', 'c.md');
  write('resources', 'plugin', 'p', '$odd', 'd.py');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('the NSIS file lists', () => {
  it('uninstall: a Delete per file, then the folders deepest first, never recursive', () => {
    const list = uninstallList(root).trimEnd().split('\r\n');
    expect(list.filter((l) => /resources\\python(\\|")/.test(l))).toEqual([]); // macros of installer.nsi own that folder
    expect(list).toContain('Delete "$INSTDIR\\resources\\python-notes.txt"');
    expect(list).toContain('Delete "$INSTDIR\\resources\\plugin\\p\\$$odd\\d.py"');
    expect(list.at(-1)).toBe('RMDir "$INSTDIR\\resources"');
    expect(list.some((l) => l.includes('/r'))).toBe(false);
  });
  it('__pycache__: one line beside the .py files of the plugin, nothing recursive', () => {
    expect(pycacheList(root).trimEnd().split('\r\n').sort()).toEqual([
      '!insertmacro RemovePycache "$INSTDIR\\resources\\plugin\\p\\$$odd"',
      '!insertmacro RemovePycache "$INSTDIR\\resources\\plugin\\p\\scripts"',
      '!insertmacro RemovePycache "$INSTDIR\\resources\\plugin\\p\\scripts\\ci"',
    ]);
  });
});

describe('the defines for the shipped Python', () => {
  const repo = path.join(__dirname, '..', '..', 'scripts', 'windows');
  const script = fs.readFileSync(path.join(repo, 'stop-shipped-python.ps1'), 'utf8');
  const installer = fs.readFileSync(path.join(repo, 'installer.nsi'), 'utf8');

  it('one line: comments and empty lines dropped, the rest joined', () => {
    expect(powershellLine("# why\r\n$a = 1;\r\n\r\n  if ($a) {\r\n    $a\r\n  }\r\n")).toBe('$a = 1; if ($a) { $a }');
  });
  it('refuses a double quote, a backtick and a line NSIS would cut', () => {
    expect(() => powershellLine('$a = "x";')).toThrow(/double quote/);
    expect(() => powershellLine("# don`t\n$a = 1;")).toThrow(/backtick/);
    expect(() => powershellLine(`'${'x'.repeat(POWERSHELL_LINE_MAX)}';`)).toThrow(/more than/);
  });
  it('defines the marker line and the script, with every $ escaped', () => {
    const [marker, stop] = pythonDefines(script).trimEnd().split('\r\n');
    expect(marker).toBe(`!define PYTHON_MARKER_LINE "${PYTHON_MARKER_LINE}"`);
    const value = /^!define STOP_PYTHON_PS "(.*)"$/.exec(stop)![1];
    expect(value.replaceAll('$$', '')).not.toContain('$');
    expect(value.replaceAll('$$', '$')).toBe(powershellLine(script));
  });
  it('the script stops nothing without a proper folder, and skips itself', () => {
    const line = powershellLine(script);
    expect(line).toMatch(/^\$ErrorActionPreference = 'Stop'; try \{/);
    expect(line).toMatch(/\} catch \{\}$/);
    expect(line).toContain("$d -match '\\\\resources\\\\python\\\\$'");
    expect(line).toContain('$_.ProcessId -ne $PID');
  });
  it('the installer runs that script and deletes nothing recursively', () => {
    const code = installer.split('\n').filter((l) => !l.trim().startsWith(';'));
    expect(code.filter((l) => /RMDir\s+\/r/i.test(l))).toEqual([]);
    expect(installer).toContain('-Command "${STOP_PYTHON_PS}"`');
    expect(installer).not.toContain('Get-CimInstance');
    expect(installer).toContain('!insertmacro MarkShippedPython\n  SetOutPath');
  });
});
