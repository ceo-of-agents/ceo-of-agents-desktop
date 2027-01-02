import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkPoliciesPath, checkSetupFolder, keepViewFilesOut } from '../../src/main/setup/folder';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-folder-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('checkSetupFolder', () => {
  it('accepts an empty folder', () => {
    expect(checkSetupFolder(dir)).toEqual({ ok: true, entries: [] });
  });
  it('accepts only .git', () => {
    fs.mkdirSync(path.join(dir, '.git'));
    expect(checkSetupFolder(dir).ok).toBe(true);
  });
  it('accepts only .claude/settings.json (and .git)', () => {
    fs.mkdirSync(path.join(dir, '.git'));
    fs.mkdirSync(path.join(dir, '.claude'));
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{}');
    expect(checkSetupFolder(dir)).toEqual({ ok: true, entries: [] });
  });
  it('lists anything else', () => {
    fs.writeFileSync(path.join(dir, 'README.md'), 'x');
    fs.mkdirSync(path.join(dir, '.claude'));
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{}');
    fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), '{}');
    expect(checkSetupFolder(dir)).toEqual({ ok: false, entries: ['.claude/settings.local.json', 'README.md'] });
  });
  it('does not count a .DS_Store, in the folder or in .claude, and leaves it there', () => {
    fs.writeFileSync(path.join(dir, '.DS_Store'), 'x');
    fs.mkdirSync(path.join(dir, '.claude'));
    fs.writeFileSync(path.join(dir, '.claude', '.DS_Store'), 'x');
    expect(checkSetupFolder(dir)).toEqual({ ok: true, entries: [] });
    expect(fs.readFileSync(path.join(dir, '.DS_Store'), 'utf8')).toBe('x');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
    expect(checkSetupFolder(dir)).toEqual({ ok: false, entries: ['notes.txt'] });
  });
  it('a folder or a link named .DS_Store still counts', () => {
    fs.mkdirSync(path.join(dir, '.DS_Store'));
    expect(checkSetupFolder(dir)).toEqual({ ok: false, entries: ['.DS_Store'] });
  });
  it('adds .DS_Store to the repository exclude list once, keeping what was there', async () => {
    await keepViewFilesOut(dir);
    const exclude = path.join(dir, '.git', 'info', 'exclude');
    fs.writeFileSync(exclude, 'mine');
    await keepViewFilesOut(dir);
    await keepViewFilesOut(dir);
    expect(fs.readFileSync(exclude, 'utf8')).toBe('mine\n.DS_Store\n');
  });
  it('counts Windows folder files (Thumbs.db, desktop.ini) the same way: the wizard lists them too', () => {
    fs.writeFileSync(path.join(dir, 'Thumbs.db'), 'x');
    fs.writeFileSync(path.join(dir, 'desktop.ini'), 'x');
    expect(checkSetupFolder(dir)).toEqual({ ok: false, entries: ['Thumbs.db', 'desktop.ini'] });
  });
  it('refuses a symlinked folder, .claude, .git or settings.json', () => {
    const real = path.join(dir, 'real');
    fs.mkdirSync(real);
    const link = path.join(dir, 'link');
    fs.symlinkSync(real, link);
    expect(checkSetupFolder(link)).toEqual({ ok: false, entries: [], symlink: true });
    for (const name of ['.claude', '.git']) {
      const d = fs.mkdtempSync(path.join(dir, 'x-'));
      fs.symlinkSync(real, path.join(d, name));
      expect(checkSetupFolder(d)).toEqual({ ok: false, entries: [name], symlink: true });
    }
    const d = fs.mkdtempSync(path.join(dir, 'y-'));
    fs.mkdirSync(path.join(d, '.claude'));
    fs.writeFileSync(path.join(real, 'settings.json'), '{}');
    fs.symlinkSync(path.join(real, 'settings.json'), path.join(d, '.claude', 'settings.json'));
    expect(checkSetupFolder(d)).toEqual({ ok: false, entries: ['.claude/settings.json'], symlink: true });
  });
  it('reports a missing folder, and a file', () => {
    expect(checkSetupFolder(path.join(dir, 'nope'))).toEqual({ ok: false, entries: [], missing: true });
    fs.writeFileSync(path.join(dir, 'f'), 'x');
    expect(checkSetupFolder(path.join(dir, 'f')).missing).toBe(true);
  });
});

describe('checkPoliciesPath', () => {
  it('refuses the folder itself and anything inside it, even a path not created yet', () => {
    expect(checkPoliciesPath(dir, dir)).toBe('inside');
    expect(checkPoliciesPath(dir, path.join(dir, 'policies'))).toBe('inside');
    expect(checkPoliciesPath(dir, `${dir}/a/../b`)).toBe('inside');
    expect(checkPoliciesPath(dir, path.join(dir, 'x', 'y', 'z'))).toBe('inside');
  });
  it('refuses an existing folder with content, or a file', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-pol-'));
    try {
      expect(checkPoliciesPath(dir, other)).toBeNull();
      fs.writeFileSync(path.join(other, 'a'), 'x');
      expect(checkPoliciesPath(dir, other)).toBe('notEmpty');
      expect(checkPoliciesPath(dir, path.join(other, 'a'))).toBe('notEmpty');
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
  it('accepts a sibling that does not exist yet; a name that only starts with two dots is inside, not above', () => {
    expect(checkPoliciesPath(dir, `${dir}-policies`)).toBeNull();
    expect(checkPoliciesPath(dir, path.join(dir, '..b'))).toBe('inside');
  });

  it('counts a folder holding only a .DS_Store file as empty, not a folder of that name', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-policies-'));
    try {
      fs.writeFileSync(path.join(other, '.DS_Store'), 'x');
      expect(checkPoliciesPath(dir, other)).toBeNull();
      fs.rmSync(path.join(other, '.DS_Store'));
      fs.mkdirSync(path.join(other, '.DS_Store'));
      expect(checkPoliciesPath(dir, other)).toBe('notEmpty');
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('accepts a folder holding only a .git of its own, not a linked one', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-policies-'));
    try {
      const repo = path.join(other, 'repo');
      fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
      expect(checkPoliciesPath(dir, repo)).toBeNull();
      const linked = path.join(other, 'linked');
      fs.mkdirSync(linked);
      fs.symlinkSync(path.join(repo, '.git'), path.join(linked, '.git'), 'junction');
      expect(checkPoliciesPath(dir, linked)).toBe('notEmpty');
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});
