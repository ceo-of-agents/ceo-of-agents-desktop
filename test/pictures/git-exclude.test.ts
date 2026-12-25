import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { excludePictures } from '../../src/main/pictures/git-exclude';

let root: string;
let hq: string;
let exclude: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args]).toString();
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-excl-'));
  hq = path.join(root, 'hq');
  fs.mkdirSync(hq);
  git(hq, 'init', '-q');
  exclude = path.join(hq, '.git', 'info', 'exclude');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('excludePictures', () => {
  it('adds the line once, keeps the rest byte for byte and leaves .gitignore alone', async () => {
    const old = Buffer.from('# mine\r\ncaf\xe9\n*.tmp', 'latin1');
    fs.writeFileSync(exclude, old);
    await excludePictures(hq);
    await excludePictures(hq);
    expect(fs.readFileSync(exclude)).toEqual(Buffer.concat([old, Buffer.from('\n/pictures/\n')]));
    expect(fs.existsSync(path.join(hq, '.gitignore'))).toBe(false);
    write(path.join(hq, 'pictures', 'a.png'), 'x');
    expect(git(hq, 'status', '--porcelain')).toBe('');
  });

  it('makes the file when there is none', async () => {
    fs.rmSync(path.dirname(exclude), { recursive: true, force: true });
    await excludePictures(hq);
    expect(fs.readFileSync(exclude, 'utf8')).toBe('/pictures/\n');
  });

  it('does nothing when something under pictures/ is tracked', async () => {
    write(path.join(hq, 'pictures', 'logo.svg'), 'x');
    git(hq, 'add', 'pictures');
    fs.writeFileSync(exclude, '');
    await excludePictures(hq);
    expect(fs.readFileSync(exclude, 'utf8')).toBe('');
  });

  it('writes the exclude of a worktree where git reads it', async () => {
    git(hq, 'commit', '-q', '--allow-empty', '-m', 'x');
    const tree = path.join(root, 'tree');
    git(hq, 'worktree', 'add', '-q', tree);
    await excludePictures(tree);
    expect(fs.readFileSync(exclude, 'utf8')).toContain('/pictures/\n');
    write(path.join(tree, 'pictures', 'a.png'), 'x');
    expect(git(tree, 'status', '--porcelain')).toBe('');
  });

  it('does nothing for a folder that is not a repo, or not its top', async () => {
    const plain = path.join(root, 'plain');
    const below = path.join(hq, 'sub');
    fs.mkdirSync(plain);
    fs.mkdirSync(below);
    const before = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : null;
    await excludePictures(plain);
    await excludePictures(below);
    await excludePictures(path.join(root, 'none'));
    expect(fs.readdirSync(plain)).toEqual([]);
    expect(fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : null).toBe(before);
  });
});
