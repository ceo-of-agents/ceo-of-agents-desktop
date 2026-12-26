import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as shared from '../../src/shared/pictures';
import type { ThreadEntry } from '../../src/shared/types';
import { fileIdOf } from '../../src/main/files/allowed-path';
import { AnswerPictures, type AnswerPicturesDeps } from '../../src/main/pictures/answer-pictures';
import { sweepPictures } from '../../src/main/pictures/picture-cleanup';
import { PictureStore } from '../../src/main/pictures/picture-store';
import { fakeDrawer, png, scratchpad, SESSION_ID, sha, svg, type FakeDrawer } from './helpers';

const posix = process.platform !== 'win32';

let root: string;
let hq: string;
let out: string;
let dir: string;
let drawer: FakeDrawer;
let changed: string[];
let repos: string[];

const write = (rel: string, data: string | Uint8Array = png(rel)) => {
  const file = path.join(hq, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};

const make = (extra: Partial<AnswerPicturesDeps> = {}) =>
  new AnswerPictures({ hqPath: hq, repoPaths: () => repos, store: new PictureStore(dir), drawer: () => drawer, changed: (t, e) => changed.push(`${t} ${e}`), ...extra });

/** One answer: the entry appended, its files read, the turn ended. */
async function answer(pictures: AnswerPictures, text: string, id: string = randomUUID()) {
  const chat = pictures.forThread('cos');
  const has = chat.take(id, text);
  chat.turnEnded();
  await pictures.idle();
  return { id, has, views: pictures.views('cos', id) };
}

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-ans-')));
  hq = path.join(root, 'hq');
  out = path.join(root, 'out');
  dir = path.join(root, 'data', 'pictures');
  fs.mkdirSync(hq);
  fs.mkdirSync(out);
  drawer = fakeDrawer();
  changed = [];
  repos = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('refusals', () => {
  it.runIf(posix)('give the same result whether or not the outside file exists, and name no real path', async () => {
    const secret = path.join(out, 'secret.png');
    fs.symlinkSync(secret, path.join(hq, 'filelink.png'));
    fs.symlinkSync(out, path.join(hq, 'dirlink'), 'dir');
    fs.symlinkSync(path.join(out, 'never.png'), path.join(hq, 'dangling.png'));
    const srcs = [secret, '../out/secret.png', 'filelink.png', 'dirlink/secret.png', 'dangling.png'];
    const text = srcs.map((s, i) => `![p${i}](${s})`).join('\n');
    const run = async () => {
      const pictures = make();
      const { id, views } = await answer(pictures, text);
      for (const v of views) {
        expect(pictures.data('cos', id, v.n, 'tile')).toBeNull();
        expect(pictures.saveSource('cos', id, v.n)).toBeNull();
        expect(pictures.revealTarget('cos', id, v.n)).toBeNull();
      }
      return views;
    };
    const without = await run();
    fs.writeFileSync(secret, png('secret'));
    const withIt = await run();
    expect(withIt).toEqual(without);
    expect(without.map((v) => [v.status, v.problem, v.hasFile])).toEqual(srcs.map(() => ['problem', 'outside', false]));
    expect(drawer.inputs).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'blobs'))).toBe(false);
  });
});

describe('the copy', () => {
  it('returns no real path, and an SVG only as its drawing', async () => {
    write('pictures/a.svg', svg('a'));
    write('pictures/b.png');
    const pictures = make();
    const { id, views } = await answer(pictures, '![a](pictures/a.svg)\n![b](pictures/b.png)');
    expect(views).toMatchObject([
      { n: 1, number: 1, status: 'ready', width: 40, height: 20, scalable: true, backing: null, hasFile: true },
      { n: 2, number: 2, status: 'ready', scalable: false, hasFile: true },
    ]);
    const urls = [1, 2].flatMap((n) => [pictures.data('cos', id, n, 'tile'), pictures.data('cos', id, n, 'full')]) as string[];
    expect(urls.every((u) => u.startsWith('data:image/png;base64,'))).toBe(true);
    expect(Buffer.from(urls[1].split(',')[1], 'base64').toString()).toContain('full ');
    expect(Buffer.from(urls[3].split(',')[1], 'base64')).toEqual(png('pictures/b.png'));
    const all = JSON.stringify([views, urls, changed]);
    expect(all).not.toContain(hq);
    expect(all).not.toContain(Buffer.from('<svg').toString('base64'));
  });

  it('stays the same when the file changes or goes, also after reopening from disk, and saves the original bytes', async () => {
    const file = write('pictures/a.svg', svg('first'));
    const pictures = make();
    const { id } = await answer(pictures, '![a](pictures/a.svg)');
    const tile = pictures.data('cos', id, 1, 'tile');
    fs.writeFileSync(file, svg('second'));
    expect(pictures.data('cos', id, 1, 'tile')).toBe(tile);
    fs.rmSync(file);
    const again = make();
    expect(again.views('cos', id)).toMatchObject([{ status: 'ready', hasFile: false }]);
    expect(again.data('cos', id, 1, 'tile')).toBe(tile);
    expect(again.saveSource('cos', id, 1)).toEqual({ name: 'a.svg', bytes: Buffer.from(svg('first')) });
    expect(again.revealTarget('cos', id, 1)).toBeNull();
    // Another chat does not reach it.
    expect(again.views('tab:x', id)).toEqual([]);
    expect(again.data('tab:x', id, 1, 'tile')).toBeNull();
  });

  it('saves under a name that ends as the content does', async () => {
    write('evil.command', svg('x'));
    const pictures = make();
    const { id } = await answer(pictures, '![a](evil.command)');
    expect(pictures.saveSource('cos', id, 1)?.name).toBe('evil.command.svg');
  });

  it('says copyGone when a blob was removed', async () => {
    write('a.png');
    const pictures = make();
    const { id } = await answer(pictures, '![a](a.png)');
    fs.rmSync(path.join(dir, 'blobs'), { recursive: true });
    expect(pictures.views('cos', id)).toMatchObject([{ status: 'problem', problem: 'copyGone', hasFile: true }]);
    expect(pictures.data('cos', id, 1, 'tile')).toBeNull();
  });

  it('draws the same content once and shows the other problems at once', async () => {
    write('a.png', png('same'));
    write('b.png', png('same'));
    write('c.gif', 'GIF89a......');
    write('d.png', png('', 100_000, 100_000));
    const pictures = make();
    const chat = pictures.forThread('cos');
    const id = randomUUID();
    chat.take(id, '![a](a.png) ![b](b.png) ![c](c.gif) ![d](d.png)');
    await pictures.idle();
    expect(pictures.views('cos', id).map((v) => v.problem ?? v.status)).toEqual(['ready', 'ready', 'type', 'tooBig']);
    expect(drawer.inputs).toHaveLength(1);
    chat.turnEnded();
    await pictures.idle();
    expect(drawer.inputs).toHaveLength(1);
  });

  it('keeps at most 12 pictures, and reads a registered repo at the time of use', async () => {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'r.png'), png('r'));
    const pictures = make();
    expect((await answer(pictures, `![r](${path.join(repo, 'r.png')})`)).views).toMatchObject([{ problem: 'outside' }]);
    repos = [repo];
    expect((await answer(pictures, `![r](${path.join(repo, 'r.png')})`)).views).toMatchObject([{ status: 'ready' }]);
    const many = Array.from({ length: 20 }, (_, i) => `![p](p${i}.png)`).join(' ');
    expect((await answer(pictures, many)).views).toHaveLength(12);
  });
});

describe('a turn', () => {
  it('moves what was read while streaming to the entry, without drawing again', async () => {
    write('a.png');
    const pictures = make();
    const chat = pictures.forThread('cos');
    chat.streamed('Here ![a](a.png)');
    await pictures.idle();
    expect(pictures.views('cos', 'live')).toMatchObject([{ status: 'ready' }]);
    expect(pictures.data('cos', 'live', 1, 'tile')).not.toBeNull();
    expect(changed).toContain('cos live');
    const id = randomUUID();
    expect(chat.take(id, 'Here ![a](a.png)')).toBe(true);
    expect(pictures.views('cos', id)).toMatchObject([{ status: 'ready' }]);
    expect(pictures.views('cos', 'live')).toEqual([]);
    chat.turnEnded();
    await pictures.idle();
    expect(drawer.inputs).toHaveLength(1);
    expect(new PictureStore(dir).read(id)?.final).toBe(true);
  });

  it('has nothing for a text with no picture', async () => {
    const pictures = make();
    for (const text of ['plain', '![a](https://example.com/a.png)', '`![a](a.png)`', '[![a](a.png)](b)']) {
      expect((await answer(pictures, text)).has, text).toBe(false);
    }
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('keeps "making" until the turn ends, then takes what is there and says missing for the rest', async () => {
    const pictures = make();
    const chat = pictures.forThread('cos');
    const id = randomUUID();
    chat.take(id, '![a](a.png)\n![b](b.png)\n![c](c.png)');
    write('c.png', 'half');
    await pictures.idle();
    expect(pictures.views('cos', id).map((v) => [v.status, v.hasFile])).toEqual([['making', false], ['making', false], ['making', false]]);
    write('a.png');
    write('c.png', png('c'));
    chat.turnEnded(); // the same for a stopped or failed turn
    await pictures.idle();
    expect(pictures.views('cos', id).map((v) => v.problem ?? v.status)).toEqual(['ready', 'missing', 'ready']);
    write('b.png');
    chat.turnEnded();
    await pictures.idle();
    expect(pictures.views('cos', id)[1]).toMatchObject({ problem: 'missing', hasFile: true });
  });

  it('replaces a copy with the changed file at the end, never with a failure, and then never again', async () => {
    write('a.png', png('1'));
    write('b.png', png('1b'));
    const pictures = make();
    const chat = pictures.forThread('cos');
    const id = randomUUID();
    chat.take(id, '![a](a.png)\n![b](b.png)');
    await pictures.idle();
    write('a.png', png('2'));
    write('b.png', 'broken');
    chat.turnEnded();
    await pictures.idle();
    expect(pictures.saveSource('cos', id, 1)?.bytes).toEqual(png('2'));
    expect(pictures.saveSource('cos', id, 2)?.bytes).toEqual(png('1b'));
    write('a.png', png('3'));
    chat.turnEnded();
    pictures.settle('cos', [{ id, pictures: true } as ThreadEntry]);
    await pictures.idle();
    expect(pictures.saveSource('cos', id, 1)?.bytes).toEqual(png('2'));
  });

  it('is settled once after a restart mid-turn', async () => {
    write('a.png', png('1'));
    const first = make();
    const id = randomUUID();
    first.forThread('cos').take(id, '![a](a.png)\n![b](b.png)\n![c](c.png)');
    write('c.png', png('c'));
    await first.idle();
    first.dispose(); // the app closes: the turn's end is never read
    first.forThread('cos').turnEnded();
    await first.idle();
    expect(new PictureStore(dir).read(id)).toMatchObject({ final: false });
    fs.rmSync(path.join(hq, 'c.png'));
    const next = make();
    next.settle('tab:other', [{ id, pictures: true } as ThreadEntry]);
    next.settle('cos', [{ id } as ThreadEntry]); // no flag, never looked at
    await next.idle();
    expect(new PictureStore(dir).read(id)).toMatchObject({ final: false });
    write('b.png');
    next.settle('cos', [{ id, pictures: true } as ThreadEntry]);
    await next.idle();
    expect(next.views('cos', id).map((v) => v.problem ?? v.status)).toEqual(['ready', 'ready', 'ready']);
    expect(new PictureStore(dir).read(id)).toMatchObject({ final: true });
  });

  it('cancels the pending work of a closed chat', async () => {
    write('a.png');
    const pictures = make();
    const chat = pictures.forThread('cos');
    const id = randomUUID();
    chat.take(id, '![a](a.png)');
    pictures.closeThread('cos');
    chat.turnEnded();
    await pictures.idle();
    expect(drawer.inputs).toEqual([]);
    expect(pictures.views('cos', id)).toEqual([]);
  });

  it('never throws, whatever fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    write('a.png');
    const pictures = make({ drawer: () => { throw new Error('no window'); }, changed: () => { throw new Error('gone'); } });
    const chat = pictures.forThread('cos');
    expect(() => chat.streamed('![a](a.png)')).not.toThrow();
    const id = randomUUID();
    expect(chat.take(id, '![a](a.png)')).toBe(true);
    expect(() => chat.turnEnded()).not.toThrow();
    await expect(pictures.idle()).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });

  it('parses a long streamed answer only a few times', async () => {
    const parse = vi.spyOn(shared, 'pictureRefs');
    let now = 0;
    const timers: Array<() => void> = [];
    const pictures = make({ now: () => now, setTimer: (fn) => timers.push(fn), clearTimer: () => undefined });
    const chat = pictures.forThread('cos');
    let text = '';
    const feed = (piece: string) => chat.streamed((text += piece));
    for (let i = 0; i < 2000; i++) feed('word (aside) ');
    expect(parse).not.toHaveBeenCalled();
    feed('![a](a.png)');
    expect(parse).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3000; i++) feed(i % 2 ? 'see [x](y) ' : 'more (here) ');
    expect(parse).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(1); // one trailing parse
    now = 1000;
    timers[0]();
    expect(parse).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 3000; i++) feed('plain ');
    expect(parse).toHaveBeenCalledTimes(2);
    now = 2000;
    feed('![b](shots/b(1).png');
    feed(')');
    expect(parse).toHaveBeenCalledTimes(3);
    expect(pictures.views('cos', 'live')).toHaveLength(2);
    parse.mockRestore();
  });

  it('keeps the blobs of an answer not final as in use', async () => {
    write('a.png', png('1'));
    const pictures = make();
    pictures.forThread('cos').streamed('![a](a.png)');
    await pictures.idle();
    expect(pictures.inUse(sha(png('1')))).toBe(true);
  });
});

describe('the session’s temporary folder', () => {
  const OTHER = 'ffffffff-1111-2222-3333-444455556666';
  let tmp: string;
  let folder: string;

  const put = (dir: string, name: string, data: string | Uint8Array = png(name)) => {
    fs.writeFileSync(path.join(dir, name), data);
    return path.join(dir, name);
  };
  const inSession = (pictures: AnswerPictures, dir = folder, sessionId = SESSION_ID) => {
    pictures.forThread('cos').sessionFolder({ path: dir, sessionId });
    return pictures;
  };

  beforeEach(() => {
    tmp = path.join(root, 'tmp');
    folder = scratchpad(tmp);
  });

  it('keeps the copy shown after the folder is gone and the chat is reopened', async () => {
    const good = put(folder, 'a.png', png('a'));
    const text = put(folder, 'b.png', 'not a picture');
    const big = put(folder, 'c.png', png('', 100_000, 100_000));
    const pictures = inSession(make());
    const { id, views } = await answer(pictures, `![a](${good})\n![b](${text})\n![c](${big})`);
    expect(views.map((v) => v.problem ?? v.status)).toEqual(['ready', 'unreadable', 'tooBig']);
    expect(views[0].hasFile).toBe(true);
    expect(pictures.revealTarget('cos', id, 1)).toBe(good);

    fs.rmSync(tmp, { recursive: true });
    const again = make();
    again.settle('cos', [{ id, pictures: true } as ThreadEntry]);
    await again.idle();
    expect(again.views('cos', id)[0]).toMatchObject({ status: 'ready', hasFile: false });
    expect(again.data('cos', id, 1, 'tile')).not.toBeNull();
    expect(again.revealTarget('cos', id, 1)).toBeNull();
  });

  it('keeps the blobs and the record while the log has the entry', async () => {
    const pictures = inSession(make());
    const { id } = await answer(pictures, `![a](${put(folder, 'a.png')})`);
    fs.rmSync(tmp, { recursive: true });
    const log = path.join(root, 'data', 'cos.jsonl');
    fs.writeFileSync(log, JSON.stringify({ id, kind: 'assistant', text: '', pictures: true }) + '\n');
    expect(await sweepPictures(dir, () => Promise.resolve([log]), { now: Date.now() + 3_600_000, graceMs: 0 })).toBe(0);
    expect(make().data('cos', id, 1, 'tile')).not.toBeNull();
  });

  it('reads an ended turn from its own session’s folder, never a new turn from the old one', async () => {
    const old = put(folder, 'a.png');
    const next = scratchpad(tmp, OTHER);
    const pictures = inSession(make());
    const chat = pictures.forThread('cos');
    const id = randomUUID();
    chat.take(id, `![a](${old})`);
    chat.turnEnded();
    inSession(pictures, next, OTHER); // before the queued reads ran
    const later = randomUUID();
    chat.take(later, `![a](${old})`);
    chat.turnEnded();
    await pictures.idle();
    expect(pictures.views('cos', id)).toMatchObject([{ status: 'ready' }]);
    expect(pictures.views('cos', later)).toMatchObject([{ status: 'problem', problem: 'outside', hasFile: false }]);
  });

  it('stays for the next turn until told there is none', async () => {
    const file = put(folder, 'a.png');
    const pictures = inSession(make());
    for (let i = 0; i < 2; i++) expect((await answer(pictures, `![a](${file})`)).views).toMatchObject([{ status: 'ready' }]);
    pictures.forThread('cos').sessionFolder(null);
    expect((await answer(pictures, `![a](${file})`)).views).toMatchObject([{ problem: 'outside' }]);
  });
});

describe('with the preview of results on', () => {
  const stamp = (file: string) => ({ changedAt: fs.statSync(file).mtime.toISOString(), size: fs.statSync(file).size });

  it('says which file it is, and its change time and size when it was copied, also after reopening from disk', async () => {
    const file = write('a.png');
    const before = stamp(file);
    const { id, views } = await answer(make({ stamp: true }), '![a](a.png)');
    expect(views[0]).toMatchObject({ ...before, fileId: fileIdOf(file) });
    fs.writeFileSync(file, png('changed after the copy'));
    expect(make({ stamp: true }).views('cos', id)[0]).toMatchObject(before);
  });

  it('keeps and says nothing of it with the preview off', async () => {
    write('a.png');
    const { id, views } = await answer(make(), '![a](a.png)');
    for (const key of ['fileId', 'changedAt', 'size']) expect(views[0]).not.toHaveProperty(key);
    expect(new PictureStore(dir).read(id)!.items[0]).not.toHaveProperty('changedAt');
  });
});
