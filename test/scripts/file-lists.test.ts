import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pycacheList, uninstallList } from '../../scripts/windows/file-lists.mjs';

let root: string;
const write = (...parts: string[]) => {
  const file = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
};
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-lists-'));
  write('app.exe');
  write('resources', 'python', 'python3.exe');
  write('resources', 'plugin', 'p', 'scripts', 'a.py');
  write('resources', 'plugin', 'p', 'scripts', 'ci', 'b.py');
  write('resources', 'plugin', 'p', 'docs', 'c.md');
  write('resources', 'plugin', 'p', '$odd', 'd.py');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('the NSIS file lists', () => {
  it('uninstall: a Delete per file, then the folders deepest first, never recursive', () => {
    const list = uninstallList(root).trimEnd().split('\r\n');
    expect(list).toContain('Delete "$INSTDIR\\resources\\python\\python3.exe"');
    expect(list).toContain('Delete "$INSTDIR\\resources\\plugin\\p\\$$odd\\d.py"');
    expect(list.at(-1)).toBe('RMDir "$INSTDIR\\resources"');
    expect(list.some((l) => l.includes('/r'))).toBe(false);
  });
  it('__pycache__: only beside the .py files of the plugin', () => {
    expect(pycacheList(root).trimEnd().split('\r\n').sort()).toEqual([
      'RMDir /r "$INSTDIR\\resources\\plugin\\p\\$$odd\\__pycache__"',
      'RMDir /r "$INSTDIR\\resources\\plugin\\p\\scripts\\__pycache__"',
      'RMDir /r "$INSTDIR\\resources\\plugin\\p\\scripts\\ci\\__pycache__"',
    ]);
  });
});
