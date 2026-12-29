import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classify } from '../../src/main/hq/watch';
import { readStream, readStreams } from '../../src/main/hq/streams';
import { sinceParts } from '../../src/main/hq/parse';
import { diary, index, openRow, page, tempHq, type Hq } from './hq';

let h: Hq;
beforeEach(() => {
  h = tempHq();
});
afterEach(() => h.remove());

const stream = (slug: string, title: string, over: Record<string, string> = {}, ...events: string[]) => {
  h.put(`streams/${slug}/stream.md`, page(title, over));
  h.put(`streams/${slug}/events.md`, diary(title, ...events));
};

describe('state', () => {
  it('is hidden without streams/ or its README, unreadable when one is not what it should be', () => {
    expect(readStreams(h.hq)).toMatchObject({ state: 'hidden', open: [], everOpened: false, topicCount: 0 });
    stream('lumen', 'Lumen Bakery');
    expect(readStreams(h.hq)).toMatchObject({ state: 'hidden', open: [], everOpened: false });
    fs.mkdirSync(path.join(h.hq, 'streams', 'README.md'));
    expect(readStreams(h.hq).state).toBe('unreadable');
  });
  it('refuses a linked README or a linked streams folder', () => {
    h.put('outside/README.md', index([]));
    fs.mkdirSync(path.join(h.hq, 'streams'));
    fs.symlinkSync(path.join(h.hq, 'outside', 'README.md'), path.join(h.hq, 'streams', 'README.md'));
    expect(readStreams(h.hq).state).toBe('unreadable');
    fs.rmSync(path.join(h.hq, 'streams'), { recursive: true });
    fs.symlinkSync(path.join(h.hq, 'outside'), path.join(h.hq, 'streams'));
    expect(readStreams(h.hq)).toMatchObject({ state: 'unreadable', open: [] });
  });
});

describe('the list', () => {
  it('orders by the newest event, else the day it opened; counts topics and remembers closed streams', () => {
    h.put('streams/README.md', index([]));
    stream('old-oven', 'Old oven', {}, '- 2026-02-20 done: The oven was sold.');
    stream('supplier-renewal', 'Supplier renewal', {}, '- 2026-03-05 position: You asked for a second quote.', '- not an event', '- 2026-13-01 done: No such day.');
    stream('spring-menu', 'Spring menu', { opened: '2026-03-01' });
    stream('past', 'Past thing', { status: 'closed', closed: '2026-03-01', updated: '2026-03-04' });
    h.put('company/threads/flour.md', '---\ntitle: Flour\n---\n');
    h.put('company/threads/README.md', 'x\n');
    const r = readStreams(h.hq);
    expect(r.state).toBe('ready');
    expect(r.open.map((s) => [s.slug, s.lastEvent])).toEqual([['supplier-renewal', '2026-03-05'], ['spring-menu', '2026-03-01'], ['old-oven', '2026-02-20']]);
    expect(r.open[0]).toEqual({ slug: 'supplier-renewal', title: 'Supplier renewal', line: 'Not yet; you asked for a second quote.', lineAsOf: '2026-03-04', opened: '2026-02-16', lastEvent: '2026-03-05' });
    expect(r).toMatchObject({ everOpened: true, topicCount: 1 });
  });
  it('a broken stream is flagged and hides no other; the index says whether it is closed', () => {
    h.put('streams/README.md', index([], ['- [Gone](gone-oven/stream.md)']));
    h.put('streams/supplier-renewal/stream.md', 'no frontmatter\n');
    h.put('streams/gone-oven/stream.md', page('Gone', { schema: 'stream/9' }));
    h.put('streams/odd-status/stream.md', page('Odd', { status: 'paused' }));
    h.put('streams/no-title/stream.md', '---\nschema: stream/1\nstatus: open\n---\n');
    stream('spring-menu', 'Spring menu');
    fs.mkdirSync(path.join(h.hq, 'streams', 'empty'));
    h.put('streams/.hidden/stream.md', page('Hidden'));
    h.put('streams/Bad Name/stream.md', page('Bad'));
    fs.symlinkSync(path.join(h.hq, 'streams', 'spring-menu'), path.join(h.hq, 'streams', 'linked'));
    fs.mkdirSync(path.join(h.hq, 'streams', 'linked-page'));
    fs.symlinkSync(path.join(h.hq, 'streams', 'spring-menu', 'stream.md'), path.join(h.hq, 'streams', 'linked-page', 'stream.md'));
    const r = readStreams(h.hq);
    const bad = r.open.filter((s) => s.unreadable);
    expect(bad.map((s) => [s.slug, s.title, s.line])).toEqual(expect.arrayContaining([['supplier-renewal', 'Supplier renewal', null], ['linked-page', 'Linked page', null], ['odd-status', 'Odd status', null]]));
    expect(r.open.map((s) => s.slug).sort()).toEqual(['linked-page', 'no-title', 'odd-status', 'spring-menu', 'supplier-renewal']);
    expect(r.open.find((s) => s.slug === 'no-title')).toMatchObject({ title: 'No title', line: null, lineAsOf: null, opened: null, lastEvent: null });
    expect(r.open.find((s) => s.slug === 'no-title')!.unreadable).toBeUndefined();
    expect(Object.keys(r.aliases)).toContain('gone-oven');
    expect(readStream(h.hq, 'supplier-renewal')).toEqual({ ok: false, reason: 'unreadable' });
  });
  it('resolves merged_into, stopping at a loop or an unknown stream', () => {
    h.put('streams/README.md', index([]));
    const closed = { status: 'closed', closed: '2026-03-01' };
    stream('a', 'A', { ...closed, merged_into: 'b' });
    stream('b', 'B', { ...closed, merged_into: 'c' });
    stream('c', 'C');
    stream('x', 'X', { ...closed, merged_into: 'y' });
    stream('y', 'Y', { ...closed, merged_into: 'x' });
    stream('z', 'Z', { ...closed, merged_into: 'nowhere' });
    expect({ ...readStreams(h.hq).aliases }).toEqual({ a: 'c', b: 'c', c: 'c', x: 'y', y: 'x', z: 'z' });
  });
});

describe('one stream', () => {
  it('gives events newest first as plain text, and the topics that name it or an alias of it', () => {
    h.put('streams/README.md', index([]));
    stream('supplier-renewal', 'Supplier renewal', {}, '- 2026-03-01 done: The **first** quote [came](https://example.com/q).', '- 2026-03-05 decision: You chose a second quote. (see decisions/0002-quote.md)', '- 2026-03-05 fact: Prices went up. (see https://example.com/p)');
    stream('old-quote', 'Old quote', { status: 'closed', closed: '2026-03-01', merged_into: 'supplier-renewal' });
    h.put('company/threads/flour.md', '---\ntitle: Flour\nstreams: [old-quote]\n---\n');
    h.put('company/threads/oven.md', '---\ntitle: Oven\nstreams: supplier-renewal\n---\n');
    h.put('company/threads/other.md', '---\ntitle: Other\n---\n');
    const r = readStream(h.hq, 'old-quote');
    if (!r.ok) throw new Error('not read');
    expect(r.stream.slug).toBe('supplier-renewal');
    expect(r.stream.events).toEqual([
      { date: '2026-03-05', kind: 'decision', text: 'You chose a second quote.' },
      { date: '2026-03-05', kind: 'fact', text: 'Prices went up.' },
      { date: '2026-03-01', kind: 'done', text: 'The first quote came.' },
    ]);
    expect(r.stream.topics).toEqual(['flour', 'oven']);
    expect(readStream(h.hq, 'nope')).toEqual({ ok: false, reason: 'gone' });
  });
  it('shows the page when the diary is missing or a link; closed is gone', () => {
    h.put('streams/README.md', index([]));
    h.put('streams/menu/stream.md', page('Menu'));
    const r = readStream(h.hq, 'menu');
    expect(r.ok && r.stream.events).toEqual([]);
    h.put('elsewhere.md', diary('Menu', '- 2026-03-05 done: Linked.'));
    fs.symlinkSync(path.join(h.hq, 'elsewhere.md'), path.join(h.hq, 'streams', 'menu', 'events.md'));
    expect(readStreams(h.hq).open[0].lastEvent).toBe('2026-02-16');
    stream('done-one', 'Done one', { status: 'closed', closed: '2026-03-01' });
    expect(readStream(h.hq, 'done-one')).toEqual({ ok: false, reason: 'gone' });
  });
});

describe('around the files', () => {
  it('the watcher reports streams/', () => {
    expect(classify('streams')).toBe('streams');
    expect(classify('streams\\menu\\events.md')).toBe('streams');
    expect(classify('streamsx/a')).toBeNull();
  });
  it('"stream none" names no stream', () => {
    expect(sinceParts('; stream none').stream).toBeNull();
    expect(openRow('A', 'a')).toContain('(a/stream.md)');
  });
});
