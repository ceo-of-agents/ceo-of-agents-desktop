import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionFolderRoot } from '../../src/main/pictures/session-folder';
import { scratchpad, SESSION_ID } from './helpers';

const posix = process.platform !== 'win32';

let root: string;
let folder: string;

const at = (p: string, sessionId = SESSION_ID) => sessionFolderRoot({ path: p, sessionId });
const make = (...parts: string[]) => {
  const dir = path.join(root, ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-sf-')));
  folder = scratchpad(root);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('sessionFolderRoot', () => {
  it('takes the layouts of Claude Code', () => {
    expect(at(folder)).toEqual({ given: folder, real: folder });
    for (const dir of [make('claude', 'slug', SESSION_ID, 'scratchpad'), make('claude', 's', '123456789012', 'scratchpad'), make('claude-503', 's', '000000000001', 'scratchpad')]) {
      expect(at(dir), dir).toEqual({ given: dir, real: dir });
    }
  });

  it('takes no other folder', () => {
    const session = path.dirname(folder);
    const slug = path.dirname(session);
    const others = [
      root,
      path.dirname(slug),
      slug,
      session,
      make('claude-501', 'slug', SESSION_ID, 'other'),
      make('other-501', 'slug', SESSION_ID, 'scratchpad'),
      make('claude-501', 's', '12345', 'scratchpad'),
      make('claude-501', 't', '123456789012', 'scratchpad'),
      path.join(root, 'claude-9', 'slug', SESSION_ID, 'scratchpad'),
    ];
    for (const dir of others) expect(at(dir), dir).toBeNull();
    expect(at(folder, 'ffffffff-1111-2222-3333-444455556666')).toBeNull();
    expect(at(make('claude-501', 'slug', 'sid-1', 'scratchpad'), 'sid-1')).toBeNull();
    expect(at(make('claude-501', 's', '123456789012', 'scratchpad'), 'sid-1')).toBeNull();
    expect(sessionFolderRoot(null)).toBeNull();
    expect(sessionFolderRoot(undefined)).toBeNull();
  });

  it('takes no relative path, also one that leads to the folder', () => {
    // From `root`: from the repo's folder, on another Windows drive, `path.relative` gives an absolute path.
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    try {
      const relative = path.relative(root, folder);
      expect(path.resolve(relative)).toBe(folder);
      expect(at(relative)).toBeNull();
    } finally {
      cwd.mockRestore();
    }
  });

  it('takes no file', () => {
    fs.rmdirSync(folder);
    fs.writeFileSync(folder, 'x');
    expect(at(folder)).toBeNull();
  });

  it.runIf(posix)('refuses a link put in its place, also one made later', () => {
    const elsewhere = make('elsewhere', 'scratchpad');
    expect(at(folder)).not.toBeNull();
    fs.rmdirSync(folder);
    fs.symlinkSync(elsewhere, folder, 'dir');
    expect(at(folder)).toBeNull();
    fs.rmSync(path.dirname(folder), { recursive: true });
    fs.symlinkSync(path.join(root, 'elsewhere'), path.dirname(folder), 'dir');
    expect(at(folder)).toBeNull();
  });

  it.runIf(posix)('takes a link above the last four names', () => {
    const alias = path.join(root, 'alias');
    fs.symlinkSync(root, alias, 'dir');
    const given = path.join(alias, path.relative(root, folder));
    expect(at(given)).toEqual({ given, real: folder });
  });
});
