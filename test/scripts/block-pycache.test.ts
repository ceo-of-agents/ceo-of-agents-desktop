import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blockPycache, unblocked } from '../../scripts/block-pycache.mjs';

let root: string;
const write = (file: string, text = '') => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
/** Every path under `root`, with the content of the files. */
const tree = () =>
  (fs.readdirSync(root, { recursive: true }) as string[])
    .sort()
    .map((p) => [p, fs.statSync(path.join(root, p)).isFile() ? fs.readFileSync(path.join(root, p)).toString('base64') : null]);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-pycache-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('blockPycache', () => {
  it('puts an empty file where Python can run, and nowhere else', () => {
    for (const f of ['scripts/a.py', 'scripts/ci/b.py', 'skills/x/SKILL.md', 'templates/hooks/t.py', 'catalog/c.py', 'scripts/ci/fixtures/hq/f.py']) write(f);
    const blocked = blockPycache(root);
    expect(blocked.map((d) => path.relative(root, d).split(path.sep).join('/')).sort()).toEqual(['scripts', 'scripts/ci']);
    for (const dir of blocked) expect(fs.readFileSync(path.join(dir, '__pycache__'), 'utf8')).toBe('');
    const names = (fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => path.basename(p) === '__pycache__');
    expect(names).toHaveLength(2);
  });

  it('replaces a cache folder that is already there', () => {
    write('scripts/a.py');
    write('scripts/__pycache__/a.cpython-312.pyc', 'old');
    blockPycache(root);
    const block = fs.statSync(path.join(root, 'scripts', '__pycache__'));
    expect(block.isFile()).toBe(true);
    expect(block.size).toBe(0);
  });

  it('says which folders lack the empty file', () => {
    write('scripts/a.py');
    write('scripts/ci/b.py');
    expect(unblocked(root)).toHaveLength(2);
    blockPycache(root);
    expect(unblocked(root)).toEqual([]);
    write('scripts/__pycache__', 'not empty');
    fs.rmSync(path.join(root, 'scripts', 'ci', '__pycache__'));
    expect(unblocked(root).map((d) => path.basename(d)).sort()).toEqual(['ci', 'scripts']);
  });

  it('throws when there is no Python to block', () => {
    write('templates/t.py');
    expect(() => blockPycache(root)).toThrow(/no Python file/);
  });
});

const hasPython = process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0;

describe.skipIf(!hasPython)('a real python3 with the block in place', () => {
  // Apple's Python caches under the user's Library by default: the inline reset forces caching beside the sources.
  const run = () => {
    const env = { ...process.env };
    delete env.PYTHONPYCACHEPREFIX;
    delete env.PYTHONDONTWRITEBYTECODE;
    const code = 'import sys, runpy; sys.pycache_prefix = None; sys.path.insert(0, sys.argv[1]); runpy.run_path(sys.argv[1] + "/a.py", run_name="__main__")';
    return execFileSync('python3', ['-c', code, root], { env, encoding: 'utf8' });
  };
  beforeEach(() => {
    write('a.py', 'import b\nprint(b.answer())\n');
    write('b.py', 'def answer():\n    return 42\n');
  });

  it('writes a cache beside the sources without it (the control)', () => {
    expect(run()).toBe('42\n');
    expect(fs.readdirSync(path.join(root, '__pycache__')).some((f) => f.endsWith('.pyc'))).toBe(true);
  });

  it('runs the same and changes nothing with it', () => {
    blockPycache(root);
    const before = tree();
    expect(run()).toBe('42\n');
    expect(run()).toBe('42\n');
    expect(tree()).toEqual(before);
  });
});
