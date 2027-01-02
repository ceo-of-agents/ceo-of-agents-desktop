import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoPusher } from '../../src/main/git/autopush';
import { checkHealth } from '../../src/main/git/health';
import { startHistory } from '../../src/main/git/start-history';
import { run, type Runner } from '../../src/main/system/exec';
import { commit, sh, tmp } from './helpers';

let root: string;
let hq: string;
beforeEach(() => {
  root = tmp();
  hq = path.join(root, 'org');
  fs.mkdirSync(hq);
  vi.stubEnv('HOME', root);
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(root, 'gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  fs.writeFileSync(path.join(root, 'gitconfig'), '');
  write('org.yaml', 'org: {}\n');
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

function write(file: string, text = 'x\n'): void {
  fs.mkdirSync(path.dirname(path.join(hq, file)), { recursive: true });
  fs.writeFileSync(path.join(hq, file), text);
}
const saved = (): string[] => sh(hq, 'ls-tree', '-r', '--name-only', 'HEAD').trim().split('\n').sort();
const health = () => checkHealth(hq, { plugin: 'ok', pluginMinimum: '0', autoPushFailing: false, lastSyncAt: null, fetch: false });
const PRIVATE = ['accounts.local.yaml', '.claude/settings.local.json', 'notes.local.md', '.env', 'sub/.env.prod', '.DS_Store', 'private/tax.md'];

describe('startHistory', () => {
  it('makes a history on main with one save, and private files stay out without touching .gitignore', async () => {
    // A `!` line would beat info/exclude.
    write('.gitignore', '!.env\n');
    for (const p of PRIVATE) write(p);
    write('company/state.md');
    expect((await health()).noHistory).toBe(true);
    expect(await startHistory(hq)).toEqual({ ok: true });
    expect(saved()).toEqual(['.gitignore', 'company/state.md', 'org.yaml']);
    for (const p of PRIVATE) expect(fs.existsSync(path.join(hq, p))).toBe(true);
    expect(fs.readFileSync(path.join(hq, '.gitignore'), 'utf8')).toBe('!.env\n');
    expect(sh(hq, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(sh(hq, 'remote').trim()).toBe('');
    const h = await health();
    expect(h.color).toBe('orange');
    expect(h.noHistory).toBeUndefined();
  });

  it('keeps the button after a first save that failed, and works on the next try', async () => {
    const failing: Runner = (cmd, args, opts) => (args.includes('commit') ? Promise.resolve({ code: 1, stdout: '', stderr: 'disk full', error: null }) : run(cmd, args, opts));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await startHistory(hq, failing)).toEqual({ ok: false, reason: 'failed' });
    expect(fs.readFileSync(path.join(hq, 'org.yaml'), 'utf8')).toBe('org: {}\n');
    expect((await health()).noHistory).toBe(true);
    expect(await startHistory(hq)).toEqual({ ok: true });
    expect(saved()).toEqual(['org.yaml']);
  });

  it('adds nothing to a history that has a save by now', async () => {
    sh(hq, 'init', '-q');
    commit(hq, 'a.md');
    const head = sh(hq, 'rev-parse', 'HEAD');
    write('later.md');
    expect(await startHistory(hq)).toEqual({ ok: true });
    expect(sh(hq, 'rev-parse', 'HEAD')).toBe(head);
    expect(sh(hq, 'status', '--porcelain')).toContain('?? later.md');
  });

  it('refuses a folder inside another history, a home folder and the disk root', async () => {
    sh(root, 'init', '-q');
    expect(await startHistory(hq)).toEqual({ ok: false, reason: 'nested' });
    expect(fs.existsSync(path.join(hq, '.git'))).toBe(false);
    expect(await startHistory(hq, run, hq)).toEqual({ ok: false, reason: 'home' });
    expect(await startHistory(path.parse(hq).root)).toEqual({ ok: false, reason: 'root' });
    expect(fs.existsSync(path.join(hq, '.git'))).toBe(false);
  });

  it('lets the automatic sender watch the new history once it is started again', async () => {
    const pusher = new AutoPusher(hq, { enabled: () => false });
    await pusher.start();
    await startHistory(hq);
    pusher.stop();
    await pusher.start();
    const moved = new Promise((resolve) => pusher.once('head-moved', resolve));
    commit(hq, 'b.md');
    await moved;
    pusher.stop();
  }, 30_000); // Many git processes and a file watcher: slow beside the whole suite.
});
