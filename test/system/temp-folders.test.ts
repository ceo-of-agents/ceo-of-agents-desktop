// The temporary folders of calls and trials: their removal and the sweep at app start. Every test sweeps a folder of its own.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEFTOVER_AGE_MS, makeTempFolder, removeTempFolder, startRemoval, sweepTempFolders } from '../../src/main/system/temp-folders';

const HOUR = 3_600_000;
const OLD = LEFTOVER_AGE_MS + HOUR;
/** A folder link that needs no right on Windows. */
const LINK = process.platform === 'win32' ? 'junction' : 'dir';

let root: string;
let lines: string[];
const log = (line: string): void => void lines.push(line);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-temp-folders-test-'));
  lines = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const age = (p: string, ms: number): void => {
  const when = new Date(Date.now() - ms);
  fs.utimesSync(p, when, when);
};
/** A folder with contents, as old as asked. */
const mk = (name: string, ageMs = OLD): string => {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, 'work', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'work', 'deep', 'note.md'), 'x');
  age(dir, ageMs);
  return dir;
};
/** The pid of a process that has exited. */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;
const sweep = (opts: Parameters<typeof sweepTempFolders>[2] = {}) => sweepTempFolders(root, Date.now(), { log, ...opts });
const locked = (): NodeJS.ErrnoException => Object.assign(new Error(`EBUSY: resource busy, rmdir '${root}'`), { code: 'EBUSY' });
const really = (dir: string): Promise<void> => fs.promises.rm(dir, { recursive: true, force: true });

describe('makeTempFolder', () => {
  it.each(['scheduled', 'trial'] as const)('names the %s folder after this process', (kind) => {
    const dir = makeTempFolder(root, kind);
    expect(path.dirname(dir)).toBe(root);
    expect(path.basename(dir)).toMatch(new RegExp(`^coa-${kind}-${process.pid}-[A-Za-z0-9]{6}$`));
    expect(fs.statSync(dir).isDirectory()).toBe(true);
  });
});

describe('sweepTempFolders', () => {
  it('removes old folders of calls and trials, of a dead process or with no pid', async () => {
    const dead = deadPid();
    const gone = [mk(`coa-scheduled-${dead}-aB3dE9`), mk(`coa-trial-${dead}-aB3dE9`), mk('coa-scheduled-aB3dE9'), mk('coa-trial-aB3dE9')];
    expect(await sweep()).toBe(4);
    for (const dir of gone) expect(fs.existsSync(dir)).toBe(false);
    expect(lines).toEqual([]);
  });

  it('keeps every other name', async () => {
    const kept = ['coa-setup-aB3dE9', 'coa-trial-folder-aB3dE9', 'coa-chapters-aB3dE9', 'coa-scheduled-aB3dE9x', 'coa-scheduled-aB3dE', 'x-coa-scheduled-aB3dE9', 'coa-trial-x1-aB3dE9'].map((n) => mk(n));
    expect(await sweep()).toBe(0);
    for (const dir of kept) expect(fs.existsSync(dir)).toBe(true);
  });

  it('keeps a file with a matching name', async () => {
    const file = path.join(root, 'coa-trial-aB3dE9');
    fs.writeFileSync(file, 'x');
    age(file, OLD);
    expect(await sweep()).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('x');
  });

  it('keeps a link with a matching name, and what it leads to', async () => {
    const target = mk('elsewhere');
    const link = path.join(root, 'coa-trial-aB3dE9');
    fs.symlinkSync(target, link, LINK);
    // As seen a week on, so the link itself is old enough too.
    expect(await sweepTempFolders(root, Date.now() + 7 * 24 * HOUR, { log })).toBe(0);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(target, 'work', 'deep', 'note.md'))).toBe(true);
  });

  it('does not follow a link inside a folder it removes', async () => {
    const target = mk('elsewhere');
    const dir = mk('coa-trial-aB3dE9');
    fs.symlinkSync(target, path.join(dir, 'work', 'link'), LINK);
    age(dir, OLD);
    expect(await sweep()).toBe(1);
    expect(fs.existsSync(dir)).toBe(false);
    expect(fs.existsSync(path.join(target, 'work', 'deep', 'note.md'))).toBe(true);
  });

  it('keeps a folder changed within a day, whoever owned it', async () => {
    const kept = [mk('coa-scheduled-aB3dE9', LEFTOVER_AGE_MS - 60_000), mk(`coa-trial-${deadPid()}-aB3dE9`, LEFTOVER_AGE_MS - 60_000), mk(`coa-trial-${deadPid()}-aB3dE8`, 0)];
    expect(await sweep()).toBe(0);
    for (const dir of kept) expect(fs.existsSync(dir)).toBe(true);
  });

  it('keeps the folder of a process that is alive, however old', async () => {
    const dir = mk(`coa-trial-${process.pid}-aB3dE9`, 48 * HOUR);
    expect(await sweep()).toBe(0);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it('keeps the folder of another user', async () => {
    const dir = mk('coa-trial-aB3dE9');
    expect(await sweep({ uid: (process.getuid?.() ?? 0) + 1 })).toBe(0);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it('answers 0 for a missing temp folder', async () => {
    expect(await sweepTempFolders(path.join(root, 'nope'), Date.now(), { log })).toBe(0);
  });

  it('goes on past a locked folder, and logs one line with no path', async () => {
    const stuck = mk('coa-scheduled-aB3dE9');
    const others = [mk('coa-scheduled-aB3dE8'), mk('coa-trial-aB3dE9')];
    const rm = async (dir: string) => {
      if (dir === stuck) throw locked();
      await really(dir);
    };
    expect(await sweep({ rm, waits: [1, 1] })).toBe(2);
    expect(fs.existsSync(stuck)).toBe(true);
    for (const dir of others) expect(fs.existsSync(dir)).toBe(false);
    expect(lines).toEqual(['temporary folder not removed (EBUSY)']);
  });
});

describe('removeTempFolder', () => {
  it('takes a folder that is already gone as removed', async () => {
    await removeTempFolder(path.join(root, 'nope'), { log });
    expect(await startRemoval(path.join(root, 'nope'), { log }).done).toBe(true);
    expect(lines).toEqual([]);
  });

  it('tries again until the folder goes, and says nothing', async () => {
    const dir = mk('coa-trial-aB3dE9');
    const rm = vi.fn(really).mockRejectedValueOnce(locked()).mockRejectedValueOnce(locked());
    expect(await startRemoval(dir, { rm, waits: [1, 1, 1], log }).done).toBe(true);
    expect(rm).toHaveBeenCalledTimes(3);
    expect(fs.existsSync(dir)).toBe(false);
    expect(lines).toEqual([]);
  });

  it('logs the code alone once, after the last attempt', async () => {
    const rm = vi.fn().mockRejectedValue(locked());
    expect(await startRemoval(path.join(root, 'held'), { rm, waits: [1, 1], log }).done).toBe(false);
    expect(rm).toHaveBeenCalledTimes(3);
    expect(lines).toEqual(['temporary folder not removed (EBUSY)']);
  });

  it('answers after the first attempt, while the others still run', async () => {
    const rm = vi.fn().mockRejectedValue(locked());
    const { first, done } = startRemoval(path.join(root, 'held'), { rm, waits: [200], log });
    await first;
    expect(rm).toHaveBeenCalledTimes(1);
    expect(lines).toEqual([]);
    await done;
    expect(rm).toHaveBeenCalledTimes(2);
  });

  it('never rejects, whatever is thrown, also by the log', async () => {
    const rm = () => {
      throw new Error(`no code, ${root}`);
    };
    const broken = (line: string) => {
      log(line);
      throw new Error('no log');
    };
    await expect(removeTempFolder(root, { rm, waits: [], log })).resolves.toBeUndefined();
    await expect(startRemoval(root, { rm, waits: [], log: broken }).done).resolves.toBe(false);
    expect(lines).toEqual(['temporary folder not removed (unknown)', 'temporary folder not removed (unknown)']);
  });
});
