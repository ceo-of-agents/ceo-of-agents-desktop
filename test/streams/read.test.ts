import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classify } from '../../src/main/hq/watch';
import { DIARY_CAP, readStream, readStreams } from '../../src/main/hq/streams';
import { sinceParts } from '../../src/main/hq/parse';
import { pageProblems, parseToTag } from '../../src/main/hq/stream-format';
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
    expect(r.open.map((s) => [s.slug, s.lastEvent])).toEqual([['supplier-renewal', '2026-03-05'], ['spring-menu', null], ['old-oven', '2026-02-20']]);
    expect(r.open[1].opened).toBe('2026-03-01');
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

describe('a diary that cannot be read', () => {
  const DIARY = 'streams/spring-menu/events.md';
  it('flags the stream when it is over the cap or no plain file, and not when it is missing', () => {
    h.put('streams/README.md', index([openRow('Spring menu', 'spring-menu')]));
    h.put('streams/spring-menu/stream.md', page('Spring menu'));
    const summary = () => readStreams(h.hq).open[0];
    expect(summary().unreadable).toBeUndefined();
    expect(readStream(h.hq, 'spring-menu')).toMatchObject({ ok: true, stream: { events: [] } });
    for (const break_ of [() => h.put(DIARY, 'x'.repeat(DIARY_CAP + 1)), () => fs.mkdirSync(path.join(h.hq, DIARY))]) {
      break_();
      expect(summary()).toMatchObject({ unreadable: true, title: 'Spring menu', opened: '2026-02-16', lineAsOf: '2026-03-04' });
      expect(readStream(h.hq, 'spring-menu')).toEqual({ ok: false, reason: 'unreadable' });
      fs.rmSync(path.join(h.hq, DIARY), { recursive: true });
    }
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
    expect(readStreams(h.hq).open[0]).toMatchObject({ lastEvent: null, opened: '2026-02-16' });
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

describe('to tag', () => {
  const tags = (slug: string, title: string, section: string, over: Record<string, string> = {}) => {
    h.put(`streams/${slug}/stream.md`, `${page(title, over)}\n## To tag\n${section}`);
    h.put(`streams/${slug}/events.md`, diary(title));
  };
  it('parses tolerantly: bad lines ignored, duplicates once, blank lines fine, ends at the next section', () => {
    const text = `${page('Lumen')}\n## To tag\n\n- topic:flour\n\n- topic:flour\n- item:LUM-A1\nnonsense\n- item:\n- topic:No Good\n- item:LUM-D2  \n## Notes\n- item:LUM-A9\n`;
    expect(parseToTag(text)).toEqual({ topics: ['flour'], items: ['LUM-A1', 'LUM-D2'] });
    expect(parseToTag(text.replace(/\n/g, '\r\n'))).toEqual({ topics: ['flour'], items: ['LUM-A1', 'LUM-D2'] });
    expect(pageProblems(text.split('## Notes')[0])).toEqual([]);
  });
  it('is accepted after Links and Refused only, and is no Refused line', () => {
    const links = '\n## Links\n- [Other](../other/stream.md)\n';
    const refused = '\n## Refused\n- 2026-03-01 split: no\n';
    const tag = '\n## To tag\n\n- topic:flour\n';
    expect(pageProblems(page('Lumen') + links + refused + tag)).toEqual([]);
    expect(pageProblems(page('Lumen') + tag + refused)).toContain('the To tag section is not last');
    expect(pageProblems(page('Lumen') + tag + links)).toContain('the To tag section is not last');
    expect(pageProblems(page('Lumen') + tag + '\n## Notes\n')).toContain('the To tag section is not last');
  });
  it('gives each open stream what it and the streams merged into it list, an item to one only', () => {
    h.put('streams/README.md', index([]));
    tags('bread', 'Bread', '\n- item:LUM-A1\n- topic:flour\n- topic:missing\n- topic:oven\n');
    tags('cakes', 'Cakes', '\n- item:LUM-A1\n- item:LUM-A2\n');
    tags('old', 'Old', '\n- item:LUM-A3\n- topic:yeast\n', { status: 'closed', closed: '2026-03-04', merged_into: 'cakes' });
    tags('shut', 'Shut', '\n- item:LUM-A4\n', { status: 'closed', closed: '2026-03-04' });
    h.put('company/threads/flour.md', '---\ntitle: Flour\nstreams: [bread]\n---\n');
    h.put('company/threads/oven.md', '---\ntitle: Oven\n---\n');
    h.put('company/threads/yeast.md', '---\ntitle: Yeast\n---\n');
    const open = Object.fromEntries(readStreams(h.hq).open.map((s) => [s.slug, s.items]));
    expect(open).toEqual({ bread: ['LUM-A1'], cakes: ['LUM-A2', 'LUM-A3'] });
    expect(readStream(h.hq, 'bread')).toMatchObject({ ok: true, stream: { items: ['LUM-A1'], topics: ['flour', 'oven'] } });
    expect(readStream(h.hq, 'old')).toMatchObject({ ok: true, stream: { slug: 'cakes', items: ['LUM-A2', 'LUM-A3'], topics: ['yeast'] } });
  });
});

describe('the topics of each stream', () => {
  const closed = { status: 'closed', closed: '2026-03-04' };
  const tagged = (slug: string, title: string, section: string, over: Record<string, string> = {}) => {
    h.put(`streams/${slug}/stream.md`, `${page(title, over)}\n## To tag\n${section}`);
    h.put(`streams/${slug}/events.md`, diary(title));
  };
  const card = (slug: string, streams: string) => h.put(`company/threads/${slug}.md`, `---\ntitle: ${slug}\nstreams: ${streams}\n---\n`);

  it('covers open, closed and merged streams, tags and To tag, existing cards and known streams only', () => {
    h.put('streams/README.md', index([]));
    tagged('bread', 'Bread', '\n- topic:flour\n- topic:missing\n- topic:oven\n- item:LUM-A1\n');
    tagged('cakes', 'Cakes', '\n- item:LUM-A2\n');
    tagged('old', 'Old', '\n- topic:yeast\n', { ...closed, merged_into: 'cakes' });
    tagged('shut', 'Shut', '\n- topic:salt\n- item:LUM-A1\n- item:LUM-A2\n- item:LUM-A4\n', closed);
    stream('quiet', 'Quiet');
    card('flour', '[bread, cakes, nowhere, constructor]');
    card('icing', 'old');
    card('oven', '[]');
    card('salt', '[]');
    card('sugar', '[shut]');
    card('yeast', '[cakes]');
    const r = readStreams(h.hq);
    expect(r.topicStreams).toEqual([
      { slug: 'bread', title: 'Bread', topics: ['flour', 'oven'] },
      { slug: 'cakes', title: 'Cakes', topics: ['flour', 'icing', 'yeast'] },
      { slug: 'shut', title: 'Shut', closed: true, topics: ['salt', 'sugar'] },
    ]);
    expect(r.topicCount).toBe(6);
    // A closed stream takes no waiting item from an open one.
    expect(Object.fromEntries(r.open.map((s) => [s.slug, s.items]))).toEqual({ bread: ['LUM-A1'], cakes: ['LUM-A2'], quiet: undefined });
  });
  it('is empty without a topic cards folder, or without streams', () => {
    expect(readStreams(h.hq).topicStreams).toEqual([]);
    h.put('streams/README.md', index([]));
    tagged('bread', 'Bread', '\n- topic:flour\n');
    expect(readStreams(h.hq).topicStreams).toEqual([]);
  });
  it('is null when the topic cards or the streams cannot be read', () => {
    h.put('streams/README.md', index([]));
    stream('bread', 'Bread');
    h.put('company/threads', 'not a folder\n');
    expect(readStreams(h.hq)).toMatchObject({ state: 'ready', topicStreams: null, topicCount: 0 });
    fs.rmSync(path.join(h.hq, 'company', 'threads'));
    fs.mkdirSync(path.join(h.hq, 'elsewhere'));
    fs.symlinkSync(path.join(h.hq, 'elsewhere'), path.join(h.hq, 'company', 'threads'));
    expect(readStreams(h.hq).topicStreams).toBeNull();
    fs.rmSync(path.join(h.hq, 'company', 'threads'));
    fs.rmSync(path.join(h.hq, 'streams', 'README.md'));
    fs.mkdirSync(path.join(h.hq, 'streams', 'README.md'));
    expect(readStreams(h.hq)).toMatchObject({ state: 'unreadable', topicStreams: null });
  });
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is null when the folder, or its parent, may not be opened', () => {
    h.put('streams/README.md', index([]));
    card('flour', '[bread]');
    for (const rel of ['company/threads', 'company']) {
      const dir = path.join(h.hq, rel);
      fs.chmodSync(dir, 0o000);
      try {
        expect(readStreams(h.hq).topicStreams).toBeNull();
      } finally {
        fs.chmodSync(dir, 0o755);
      }
    }
  });
});
