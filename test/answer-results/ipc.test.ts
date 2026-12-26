// The results of answers as the window asks for them, through the IPC handlers, on temp folders. Electron is a stub.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
const shellStub = vi.hoisted(() => ({ openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() }));
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: shellStub,
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../../src/main/ipc';
import { MAX_DOCUMENT_BYTES, MAX_OPEN_TEXT_BYTES } from '../../src/main/answer-results/inspect-result';
import { MAX_DOCUMENT_PICTURES } from '../../src/main/answer-results/document-pictures';
import { resolveAllowed } from '../../src/main/files/allowed-path';
import { PAGE_MAX_BYTES } from '../../src/main/preview/policy';
import { MAX_BITMAP_BYTES } from '../../src/main/pictures/inspect';
import type { ResultContent, ResultView, ThreadEntry } from '../../src/shared/types';
import { fakeDrawer, png, scratchpad, SESSION_ID, svg, type FakeDrawer } from '../pictures/helpers';

// Making a symlink needs a privilege on Windows that CI and users do not have.
const posix = process.platform !== 'win32';
const ID = '00000000-0000-4000-8000-000000000001';
const METHODS = ['readResult', 'openResultOutside', 'revealResult', 'watchResult'] as const;
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.from([4, 0, 2, 0]), Buffer.from('x')]);

let root: string;
let hq: string;
let repo: string;
let out: string;
let entries: ThreadEntry[];
let reads: number;
let drawer: FakeDrawer;

const write = (file: string, data: string | Buffer = 'x') => {
  const full = path.resolve(hq, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
  return full;
};
const answer = (...paths: string[]) => {
  entries = [{ id: ID, kind: 'assistant', author: 'A', time: '', text: paths.map((p, i) => `[r${i + 1}](<coa:result/${p}>)`).join(' ') }];
};
const start = (resultPreview = true) => {
  handlers.clear();
  const orgs = {
    hqPathFor: (id: string) => (id === 'o1' ? hq : null),
    session: (id: string) => {
      if (id !== 'o1') throw new Error('Unknown org.');
      return { thread: (t: string) => (t === 'cos' || t === 'tab:1' ? { entries: () => (reads++, entries) } : null) };
    },
  };
  registerIpc({ win: () => null, orgs: orgs as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never, resultPreview, pictureDrawer: () => drawer });
};
const call = <T>(name: string, ...args: unknown[]) => Promise.resolve(handlers.get(name)!({}, ...args)) as Promise<T>;
const list = () => call<ResultView[]>('getResults', 'o1', 'cos', ID);
const read = (n = 1) => call<ResultContent>('readResult', 'o1', 'cos', ID, n);
const open = (n = 1) => call<boolean>('openResultOutside', 'o1', 'cos', ID, n);
const reveal = (n = 1) => call<boolean>('revealResult', 'o1', 'cos', ID, n);

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-results-')));
  hq = path.join(root, 'hq');
  repo = path.join(root, 'repo');
  out = path.join(root, 'out');
  for (const dir of [hq, repo, out]) fs.mkdirSync(dir);
  write('accounts.local.yaml', `repo_paths:\n  o/r: '${repo}'\n`);
  write(path.join(out, 'secret.md'), '# Secret');
  drawer = fakeDrawer();
  reads = 0;
  shellStub.openPath.mockClear();
  shellStub.showItemInFolder.mockClear();
  start();
  return () => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  };
});

describe('getResults', () => {
  it('lists documents of the hq and of a registered repo, with no full path', async () => {
    write('notes/plan.md', '---\nstatus: draft\n---\n# The plan\n\nShip **it** on [Friday](x). Then rest.');
    write(path.join(repo, 'page.html'), '<p>x</p>');
    entries = [{ id: ID, kind: 'assistant', author: 'A', time: '', text: `<coa:result/notes/plan.md> [Page](<coa:result/${path.join(repo, 'page.html')}>)` }];
    const views = await list();
    expect(views).toMatchObject([
      { n: 1, title: 'The plan', fileName: 'plan.md', kind: 'document', state: 'ok', opens: 'panel', excerpt: 'Ship it on Friday.' },
      { n: 2, title: 'Page', fileName: 'page.html', kind: 'page', state: 'ok', opens: 'panel', size: 8 },
    ]);
    expect(views[0].changedAt).toMatch(/^\d{4}-/);
    expect(JSON.stringify(views)).not.toContain(root);
  });

  it('reads only an assistant entry', async () => {
    write('a.md');
    answer('a.md');
    entries[0].kind = 'user';
    expect(await list()).toEqual([]);
  });

  it('refuses outside paths, .., another worktree and the temp folder, saying nothing about them', async () => {
    const worktree = write(path.join(root, 'repo-wt', 'a.md'));
    const temp = write(path.join(root, 'tmp-file.md'));
    answer(path.join(out, 'secret.md'), '../out/none.md', worktree, temp, '%2e%2e/out/secret.md');
    for (const view of await list()) expect(view).toMatchObject({ state: 'outside', size: null, changedAt: null, opens: 'none' });
    for (const n of [1, 2, 3, 4, 5]) {
      expect(await read(n)).toEqual({ kind: 'none', state: 'outside' });
      expect([await open(n), await reveal(n)]).toEqual([false, false]);
    }
    expect(shellStub.openPath).not.toHaveBeenCalled();
    expect(shellStub.showItemInFolder).not.toHaveBeenCalled();
  });

  it('refuses a file in the session’s temporary folder, which pictures may show', async () => {
    const folder = scratchpad(path.join(root, 'tmp'));
    const file = write(path.join(folder, 'a.md'), '# Draft');
    const sessionFolder = { path: folder, sessionId: SESSION_ID };
    expect(resolveAllowed(file, { hqPath: hq, repoPaths: [repo], sessionFolder })).toEqual({ ok: true, file });
    answer(file);
    expect(await list()).toMatchObject([{ state: 'outside', size: null }]);
    expect(await read()).toEqual({ kind: 'none', state: 'outside' });
  });

  it.runIf(posix)('refuses a symlink that leads out', async () => {
    fs.symlinkSync(path.join(out, 'secret.md'), path.join(hq, 'link.md'));
    fs.symlinkSync(out, path.join(hq, 'dir'), 'dir');
    answer('link.md', 'dir/secret.md');
    expect((await list()).map((v) => v.state)).toEqual(['outside', 'outside']);
    expect([await read(), await open(), await reveal()]).toEqual([{ kind: 'none', state: 'outside' }, false, false]);
  });

  it.runIf(posix)('refuses a file swapped for a link between the check and the open', async () => {
    const file = write('a.md', '# mine');
    answer('a.md');
    const real = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementation((p, ...rest) => {
      if (p === file) {
        fs.rmSync(file);
        fs.symlinkSync(path.join(out, 'secret.md'), file);
      }
      return real(p, ...(rest as [number]));
    });
    expect(await read()).toEqual({ kind: 'none', state: 'outside' });
  });

  it('tells the states, at the limits', async () => {
    write('max.md', Buffer.alloc(MAX_DOCUMENT_BYTES, 'a'));
    write('big.md', Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 'a'));
    write('max.html', Buffer.alloc(PAGE_MAX_BYTES, 'a'));
    write('big.html', Buffer.alloc(PAGE_MAX_BYTES + 1, 'a'));
    write('empty.md', '');
    write('nul.md', 'a\0b');
    write('max.png', png('', 5000, 5000));
    write('wide.png', png('', 5001, 5000));
    write('heavy.png', Buffer.concat([png(), Buffer.alloc(MAX_BITMAP_BYTES)]));
    write('wide.gif', Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0x89, 0x13, 0x88, 0x13])]));
    answer('max.md', 'big.md', 'max.html', 'big.html', 'empty.md', 'nul.md', 'max.png', 'wide.png', 'heavy.png', 'wide.gif', 'gone.md');
    const views = await list();
    expect(views.map((v) => v.state)).toEqual(['ok', 'tooLarge', 'ok', 'tooLarge', 'empty', 'unreadable', 'ok', 'tooLarge', 'tooLarge', 'tooLarge', 'missing']);
    expect(views.map((v) => v.opens)).toEqual(['panel', 'app', 'panel', 'folder', 'app', 'folder', 'panel', 'app', 'app', 'app', 'none']);
    expect(await read(2)).toEqual({ kind: 'none', state: 'tooLarge' });
    expect(await read(11)).toEqual({ kind: 'none', state: 'missing' });
  });
});

describe('readResult', () => {
  it('gives a document as UTF-8 without BOM, with a version that follows the content', async () => {
    write('a.md', Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0xff]));
    answer('a.md');
    const first = await read();
    expect(first).toMatchObject({ kind: 'document', text: 'h\ufffd', pictures: [] });
    write('a.md', 'other');
    expect((await read() as { version: string }).version).not.toBe((first as { version: string }).version);
  });

  it('gives the pictures of a document from its own folder, through the same checks', async () => {
    write('docs/img/a.png', png('a'));
    write('shared.gif', GIF);
    write('docs/d.svg', svg('secret-svg-text'));
    write('docs/fake.png', 'not a picture');
    write(path.join(out, 'x.png'), png('out'));
    const srcs = ['img/a.png', '../shared.gif', 'd.svg', 'fake.png', path.join(out, 'x.png').replace(/\\/g, '/'), '../../out/x.png', '%2e%2e/%2e%2e/out/x.png', 'https://example.com/a.png', '//host/a.png', 'none.png'];
    write('docs/a.md', srcs.map((s) => `![p](<${s}>)`).join('\n') + '\n\n![r][ref]\n\n[ref]: img/a.png');
    answer('docs/a.md');
    const content = (await read()) as Extract<ResultContent, { kind: 'document' }>;
    expect(content.pictures.map((p) => p.src)).toEqual(srcs);
    const urls = content.pictures.map((p) => p.dataUrl);
    expect(urls[0]).toBe(`data:image/png;base64,${png('a').toString('base64')}`);
    expect(urls[1]).toBe(`data:image/gif;base64,${GIF.toString('base64')}`);
    expect(urls[2]).toMatch(/^data:image\/png;base64,/);
    expect(urls.slice(3)).toEqual(srcs.slice(3).map(() => null));
    expect(drawer.inputs).toHaveLength(1);
  });

  it(`reads at most ${MAX_DOCUMENT_PICTURES} pictures of a document`, async () => {
    write('a.png', png());
    write('a.md', Array.from({ length: MAX_DOCUMENT_PICTURES + 2 }, (_, i) => `![p](a.png?${i})`).join('\n'));
    answer('a.md');
    expect(((await read()) as { pictures: unknown[] }).pictures).toHaveLength(MAX_DOCUMENT_PICTURES);
  });

  it('gives a picture as a data URL, an SVG only drawn', async () => {
    write('a.png', png('', 40, 20));
    write('b.svg', svg('raw'));
    answer('a.png', 'b.svg');
    expect(await read(1)).toMatchObject({ kind: 'picture', width: 40, height: 20, dataUrl: expect.stringMatching(/^data:image\/png;base64,/) });
    const drawn = (await read(2)) as Extract<ResultContent, { kind: 'picture' }>;
    expect(drawn.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(Buffer.from(drawn.dataUrl.split(',')[1], 'base64').toString()).not.toContain('<svg');
  });

  it('gives only what is known of a page, and nothing of other kinds', async () => {
    write('a.html', '<script>x</script>');
    write('a.pdf', '%PDF-1.7');
    answer('a.html', 'a.pdf');
    const page = await read(1);
    expect(page).toMatchObject({ kind: 'page', fileName: 'a.html', size: 18 });
    expect(JSON.stringify(page)).not.toContain('script');
    expect(await read(2)).toEqual({ kind: 'none', state: 'ok' });
  });
});

describe('openResultOutside and revealResult', () => {
  it('opens only the listed types, told by name and content; the rest is shown in its folder', async () => {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const webp = Buffer.from('RIFF0000WEBPVP8 ');
    const yes: Array<[string, string | Buffer]> = [['a.md', '# a'], ['a.markdown', 'a'], ['a.TXT', 'a'], ['a.pdf', '%PDF-1.7'], ['a.png', png()], ['a.jpg', jpg], ['a.jpeg', jpg], ['a.gif', GIF], ['a.webp', webp]];
    for (const [name, data] of yes) {
      write(name, data);
      answer(name);
      expect(await open(), name).toBe(true);
      expect(shellStub.openPath, name).toHaveBeenLastCalledWith(path.join(hq, name));
    }
    shellStub.openPath.mockClear();
    const no: Array<[string, string | Buffer]> = [
      ['x.pdf', '<html>'], ['x.md', 'a\0'], ['late.txt', Buffer.concat([Buffer.alloc(200_000, 'a'), Buffer.from([0])])], ['huge.txt', Buffer.alloc(MAX_OPEN_TEXT_BYTES + 1, 'a')],
      ['x.png', '<svg/>'], ['x.jpg', png()], ['a.html', '<p>'], ['a.svg', svg()], ['a.sh', '#!/bin/sh'], ['a.command', 'x'], ['a.exe', 'MZ'], ['a.lnk', 'x'], ['a.url', 'x'],
      ['a.webloc', 'x'], ['a.desktop', 'x'], ['a.zip', 'PK'], ['a.docx', 'PK'], ['a.xlsm', 'PK'], ['noext', 'x'],
    ];
    for (const [name, data] of no) {
      write(name, data);
      answer(name);
      expect(await open(), name).toBe(false);
      expect((await list())[0].opens, name).not.toBe('app');
      expect(await reveal(), name).toBe(true);
    }
    expect(shellStub.openPath).not.toHaveBeenCalled();
  });

  it.runIf(posix)('checks the name of the real file behind a link, and a bundle is no file', async () => {
    write('run.command', 'echo');
    fs.symlinkSync(path.join(hq, 'run.command'), path.join(hq, 'notes.md'));
    write('A.app/Contents/x');
    answer('notes.md', 'A.app');
    expect([await open(1), await open(2), await reveal(2)]).toEqual([false, false, false]);
  });

  it('checks again at the press', async () => {
    write('a.pdf', '%PDF-1.7');
    answer('a.pdf');
    expect((await list())[0].opens).toBe('app');
    write('a.pdf', '<html>');
    expect(await open()).toBe(false);
    fs.rmSync(path.join(hq, 'a.pdf'));
    expect(await reveal()).toBe(false);
  });
});

describe('who may ask', () => {
  it('refuses wrong ids, numbers and a path', async () => {
    write('a.md');
    answer('a.md');
    const bad: unknown[][] = [
      ['o2', 'cos', ID, 1], ['o1', 'tab:9', ID, 1], ['o1', 'other', ID, 1], ['o1', 'cos', 'live', 1], ['o1', 'cos', '../a.md', 1], ['o1', 'cos', ID, 'a.md'],
      ['o1', 'cos', ID, path.join(hq, 'a.md')], ['o1', 'cos', ID, 0], ['o1', 'cos', ID, 2], ['o1', 'cos', ID, 1.5], [null, 'cos', ID, 1], ['o1', {}, ID, 1],
    ];
    for (const args of bad) {
      expect(await call('readResult', ...args), JSON.stringify(args)).toEqual({ kind: 'none', state: 'missing' });
      for (const name of METHODS.slice(1)) expect(await call(name, ...args), `${name} ${JSON.stringify(args)}`).toBe(false);
      if (args[3] === 1) expect(await call('getResults', ...args.slice(0, 3))).toEqual([]);
    }
    expect(shellStub.openPath).not.toHaveBeenCalled();
  });

  it('answers nothing and reads nothing while the preview is off', async () => {
    write('a.md');
    answer('a.md');
    start(false);
    expect(await list()).toEqual([]);
    expect(await read()).toEqual({ kind: 'none', state: 'missing' });
    expect([await open(), await reveal(), await call('watchResult', 'o1', 'cos', ID, 1)]).toEqual([false, false, false]);
    expect(reads).toBe(0);
  });
});

describe('what the card needs', () => {
  it('gives a picture a small thumbnail, drawn once for the same content', async () => {
    write('a.png', png('chart', 400, 300));
    answer('a.png');
    const [view] = await list();
    expect(view.thumbnail).toMatch(/^data:image\/png;base64,/);
    expect(drawer.inputs.map((i) => i.box)).toEqual([{ width: 112, height: 112 }]);
    await list();
    expect(drawer.inputs).toHaveLength(1);
  });

  it('says whether the default app would take the file, never a page', async () => {
    write('a.md', '# A');
    write('b.html', '<p>x</p>');
    write('c.zip', 'PK');
    answer('a.md', 'b.html', 'c.zip');
    expect((await list()).map((v) => v.canOpen)).toEqual([true, undefined, undefined]);
  });
});


describe('the isolated page of a result', () => {
  const METHODS_OF_PAGE = ['openPage', 'updatePage', 'placePage', 'focusPage', 'closePage'] as const;
  const seen: unknown[][] = [];
  const mainFrame = {};
  const webContents = { mainFrame };
  const note = (name: string) => (...args: unknown[]) => {
    seen.push([name, ...args]);
    return Promise.resolve({ state: 'stopped' as const });
  };
  const startPages = () => {
    handlers.clear();
    seen.length = 0;
    const pages = { open: note('open'), update: note('update'), place: note('place'), focus: note('focus'), close: note('close') };
    registerIpc({ win: () => ({ isDestroyed: () => false, webContents }) as never, orgs: {} as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never, resultPreview: true, pages: pages as never });
  };
  const from = (event: unknown, name: string, ...args: unknown[]) => Promise.resolve(handlers.get(name)!(event, ...args));

  it('takes calls only from the main frame of the app window', async () => {
    startPages();
    for (const name of METHODS_OF_PAGE) {
      for (const event of [{ sender: {}, senderFrame: mainFrame }, { sender: webContents, senderFrame: {} }, { sender: webContents, senderFrame: null }]) await from(event, name, 'o1', 'cos', ID, 1);
    }
    expect(seen).toEqual([]);
    await from({ sender: webContents, senderFrame: mainFrame }, 'openPage', 'o1', 'cos', ID, 1);
    expect(seen).toEqual([['open', { orgId: 'o1', threadId: 'cos', entryId: ID, n: 1 }]]);
  });

  it('takes an address, never a path', async () => {
    startPages();
    const event = { sender: webContents, senderFrame: mainFrame };
    for (const name of METHODS_OF_PAGE) {
      await from(event, name, '/etc/passwd');
      await from(event, name, 'o1', '../x', ID, 1);
      await from(event, name, 'o1', 'cos', '/hq/page.html', 1);
      await from(event, name, 'o1', 'cos', ID, 0);
    }
    expect(seen).toEqual([]);
  });

  it('gives the file of a page result only, inside the allowed folders, and only with the preview on', () => {
    write('page.html', '<img src="https://example.com/a.png">');
    write('note.md', '# A');
    write(path.join(out, 'far.html'), '<p>x</p>');
    answer('page.html', 'note.md', path.join(out, 'far.html'));
    const orgs = { hqPathFor: () => hq, session: () => ({ thread: () => ({ entries: () => entries }) }) };
    const of = (resultPreview: boolean, n: number) => {
      handlers.clear();
      const results = registerIpc({ win: () => null, orgs: orgs as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never, resultPreview });
      return results.pageFile({ orgId: 'o1', threadId: 'cos', entryId: ID, n });
    };
    expect(of(true, 1)).toMatchObject({ state: 'ok', file: path.join(hq, 'page.html'), blocked: true });
    expect(of(true, 2)).toEqual({ state: 'missing' });
    expect(of(true, 3)).toEqual({ state: 'outside' });
    expect(of(false, 1)).toEqual({ state: 'missing' });
  });
});

describe('the id of a file', () => {
  it.runIf(posix)('is one however the file is named, with no path in it, and another for another file', async () => {
    const file = write('notes/plan.md', 'Plan.');
    write('notes/other.md', 'Other.');
    fs.symlinkSync(file, path.join(hq, 'link.md'));
    answer('notes/plan.md', file, 'link.md', './notes/plan.md', 'notes/other.md');
    const ids = (await list()).map((v) => v.fileId);
    expect(new Set(ids.slice(0, 4)).size).toBe(1);
    expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(ids[4]).not.toBe(ids[0]);
  });

  it('is absent for a file that is missing or outside', async () => {
    answer('nope.md', path.join(out, 'secret.md'));
    expect((await list()).map((v) => v.fileId)).toEqual([undefined, undefined]);
  });
});
