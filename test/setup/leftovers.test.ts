import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAsideLeftovers, snapshotFolder } from '../../src/main/setup/leftovers';
import { t } from '../../src/shared/strings';

let root: string;
let folder: string;
const write = (rel: string, text = 'x') => {
  fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
  fs.writeFileSync(path.join(folder, rel), text);
};
const has = (dir: string, rel: string) => fs.existsSync(path.join(dir, rel));
const sibling = (suffix = '') => path.join(root, `${t('setup.unfinishedFolder', { name: 'Acme', date: '2027-01-02' })}${suffix}`);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-leftovers-'));
  folder = path.join(root, 'Acme');
  fs.mkdirSync(folder);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('setAsideLeftovers', () => {
  it('moves only what came after the start, and never what the person had', () => {
    write('.claude/settings.json', '{"mine":true}');
    write('.git/HEAD', 'mine');
    write('.DS_Store');
    const snapshot = snapshotFolder(folder);
    write('org.yaml');
    write('company/state.md');
    write('.claude/agents/a.md');
    write('.claude/.DS_Store');
    expect(setAsideLeftovers(snapshot, '2027-01-02')).toEqual({ ok: true, movedTo: sibling() });
    expect(fs.readdirSync(folder).sort()).toEqual(['.DS_Store', '.claude', '.git']);
    expect(fs.readdirSync(path.join(folder, '.claude')).sort()).toEqual(['.DS_Store', 'settings.json']);
    expect(fs.readFileSync(path.join(folder, '.claude/settings.json'), 'utf8')).toBe('{"mine":true}');
    for (const rel of ['org.yaml', 'company/state.md', '.claude/agents/a.md']) expect(has(sibling(), rel), rel).toBe(true);
  });

  it('a folder that was empty gives up everything, .git and .claude included', () => {
    const snapshot = snapshotFolder(folder);
    write('.git/HEAD');
    write('.claude/settings.json');
    expect(setAsideLeftovers(snapshot, '2027-01-02')).toEqual({ ok: true, movedTo: sibling() });
    expect(fs.readdirSync(folder)).toEqual([]);
    expect(has(sibling(), '.git/HEAD')).toBe(true);
  });

  it('takes a free name when the first is taken', () => {
    fs.mkdirSync(sibling());
    fs.writeFileSync(sibling(' 2'), 'a file of that name');
    const snapshot = snapshotFolder(folder);
    write('org.yaml');
    expect(setAsideLeftovers(snapshot, '2027-01-02')).toEqual({ ok: true, movedTo: sibling(' 3') });
    expect(fs.readdirSync(sibling())).toEqual([]);
    expect(fs.readFileSync(sibling(' 2'), 'utf8')).toBe('a file of that name');
  });

  it('does nothing when nothing was left, also for a folder that never existed', () => {
    expect(setAsideLeftovers(snapshotFolder(folder), '2027-01-02')).toEqual({ ok: true, movedTo: null });
    expect(setAsideLeftovers(snapshotFolder(path.join(root, 'none')), '2027-01-02')).toEqual({ ok: true, movedTo: null });
    expect(fs.readdirSync(root)).toEqual(['Acme']);
  });

  it('a failed rename puts back what had moved and leaves no new folder', () => {
    const snapshot = snapshotFolder(folder);
    write('a.txt');
    write('b.txt');
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('b.txt')) throw new Error('EBUSY');
      rename(from, to);
    });
    expect(setAsideLeftovers(snapshot, '2027-01-02')).toEqual({ ok: false, partly: null });
    expect(fs.readdirSync(folder).sort()).toEqual(['a.txt', 'b.txt']);
    expect(fs.readdirSync(root)).toEqual(['Acme']);
  });

  it('says where the files are when they cannot be moved back', () => {
    const snapshot = snapshotFolder(folder);
    write('a.txt');
    write('b.txt');
    const rename = fs.renameSync;
    let calls = 0;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (++calls > 1) throw new Error('EBUSY');
      rename(from, to);
    });
    expect(setAsideLeftovers(snapshot, '2027-01-02')).toEqual({ ok: false, partly: sibling() });
    expect(has(sibling(), 'a.txt')).toBe(true);
    expect(has(folder, 'b.txt')).toBe(true);
  });
});
