import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { visibleLogFiles } from '../../src/main/claude/image-cleanup';
import { removeOrgPictures, sweepPictures } from '../../src/main/pictures/picture-cleanup';
import { PictureStore, type PictureItem } from '../../src/main/pictures/picture-store';

let data: string;
let dir: string;
let store: PictureStore;

const item = (blob: string): PictureItem => ({ n: 1, number: null, src: 'a.png', alt: '', title: '', name: 'A', block: true, status: 'ready', width: 1, height: 1, scalable: false, backing: null, fileName: 'a.png', file: path.resolve('a.png'), original: blob, tile: blob, full: null, type: 'image/png' });
const record = (blob: string, threadId = 'cos') => {
  const entryId = randomUUID();
  store.write({ entryId, threadId, final: true, items: [item(blob)] });
  return entryId;
};
const log = (name: string, ...ids: string[]) => {
  const file = path.join(data, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, ids.map((id) => JSON.stringify({ id, kind: 'assistant', text: '', pictures: true })).join('\n') + '\n{broken "pictures"\n');
};
const later = Date.now() + 3_600_000;
const sweep = (closed: string[] = [], now = later, isInUse?: (id: string) => boolean) =>
  sweepPictures(dir, () => visibleLogFiles(data, new Set(closed)), { now, ...(isInUse ? { isInUse } : {}) });

beforeEach(() => {
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-sweep-'));
  dir = path.join(data, 'pictures');
  store = new PictureStore(dir);
});
afterEach(() => fs.rmSync(data, { recursive: true, force: true }));

describe('sweepPictures', () => {
  it('removes the records of entries in no visible log, then the blobs no record names, after the grace period', async () => {
    const kept = store.put(Buffer.from('kept'));
    const gone = store.put(Buffer.from('gone'));
    const a = record(kept);
    const b = record(gone, 'tab:t1');
    const orphan = record(gone);
    log('cos.jsonl', a);
    log('tabs/t1.jsonl', b);
    expect(await sweep([], Date.now())).toBe(0);
    expect(await sweep()).toBe(1);
    expect(store.read(orphan)).toBeNull();
    expect(store.has(gone)).toBe(true);
    // The chat is closed: its record and then its blob go.
    expect(await sweep(['t1'])).toBe(2);
    expect([store.read(a) !== null, store.read(b), store.has(kept), store.has(gone)]).toEqual([true, null, true, false]);
  });

  it('leaves a blob in use', async () => {
    const blob = store.put(Buffer.from('live'));
    expect(await sweep([], later, (id) => id === blob)).toBe(0);
    expect(await sweep()).toBe(1);
  });

  it('removes nothing when a log or a record cannot be read', async () => {
    const blob = store.put(Buffer.from('x'));
    const orphan = record(blob);
    fs.mkdirSync(path.join(data, 'cos.jsonl')); // a log that is there and cannot be read
    await expect(sweep()).rejects.toThrow();
    fs.rmdirSync(path.join(data, 'cos.jsonl'));
    fs.writeFileSync(path.join(dir, 'records', `${randomUUID()}.json`), 'not json');
    await expect(sweep()).rejects.toThrow('cannot be read');
    expect([store.has(blob), store.read(orphan) !== null]).toEqual([true, true]);
  });

  it('refuses a record that names something that is not a blob', () => {
    const id = record('../../secret');
    expect(store.read(id)).toBeNull();
    expect(store.read('../x')).toBeNull();
    expect(store.get('../../secret')).toBeNull();
  });

  it('removes the pictures of an org', async () => {
    fs.mkdirSync(path.join(data, 'orgs', 'o1', 'pictures', 'blobs'), { recursive: true });
    await removeOrgPictures(data, 'o1');
    expect(fs.existsSync(path.join(data, 'orgs', 'o1', 'pictures'))).toBe(false);
    await expect(removeOrgPictures(data, '..')).rejects.toThrow();
  });
});
