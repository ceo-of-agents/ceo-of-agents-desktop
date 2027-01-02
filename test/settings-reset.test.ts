// "Reset to defaults" for the app's settings file of an org: a copy of the bytes first, and nothing changed when that fails.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsStore } from '../src/main/settings';

const BAD = Buffer.from('{"autoPush": false,, \u00e9 broken');
const NOW = new Date('2026-05-04T10:00:00Z');
let dir: string;
let file: string;
let store: SettingsStore;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-reset-'));
  file = path.join(dir, 'orgs', 'o1', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, BAD);
  store = new SettingsStore({ dataDir: dir, userFile: path.join(dir, 'user.json') });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('resetUnreadable', () => {
  it('keeps the old bytes beside it and turns automatic sending back on', () => {
    expect(store.autoPush('o1')).toBe(false);
    const done = store.resetUnreadable('o1', NOW);
    expect(done).toEqual({ backup: `${file}.2026-05-04.backup` });
    expect(fs.readFileSync(done!.backup!)).toEqual(BAD);
    expect(store.unreadableFile('o1')).toBeNull();
    expect(store.autoPush('o1')).toBe(true);
    expect(store.get('o1', dir).unreadableSettingsFile).toBeNull();
  });
  it('never writes over an earlier copy', () => {
    fs.writeFileSync(`${file}.2026-05-04.backup`, 'first');
    expect(store.resetUnreadable('o1', NOW)).toEqual({ backup: `${file}.2026-05-04.backup-2` });
    expect(fs.readFileSync(`${file}.2026-05-04.backup`, 'utf8')).toBe('first');
  });
  it('changes nothing when the copy cannot be kept', () => {
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('EPERM');
    });
    expect(store.resetUnreadable('o1', NOW)).toBeNull();
    expect(fs.readFileSync(file)).toEqual(BAD);
    expect(store.autoPush('o1')).toBe(false);
  });
  it('leaves a file that reads fine alone', () => {
    fs.writeFileSync(file, '{"autoPush": false}');
    expect(store.resetUnreadable('o1', NOW)).toEqual({ backup: null });
    expect(store.autoPush('o1')).toBe(false);
  });
});
