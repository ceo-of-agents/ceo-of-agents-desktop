import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classify } from '../../src/main/hq/watch';
import { MAX_CARDS, MAX_CARD_BYTES, backfillCardText, parseThreadCard, readThreadCards, threadsFolderReady, writeBackfillCard } from '../../src/main/hq/threads';

let tmp: string;
let hq: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-threads-'));
  hq = path.join(tmp, 'hq');
  fs.mkdirSync(path.join(hq, 'company', 'threads'), { recursive: true });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const threads = () => path.join(hq, 'company', 'threads');
const GOOD = `---
schema: thread/1
title: Beta pricing
theme: Pricing
state: waiting
opened: 2026-12-01
updated: 2026-12-03
pending:
  - ACME-A12
  - ACME-D3
source: chat
---

## Summary

We chose a flat price for the beta.

## Where it stands

The price page is drafted.

## Still open

- Check the legal wording
- Pick the launch date

## Links

- https://example.com/pricing
`;
const put = (name: string, text: string) => fs.writeFileSync(path.join(threads(), name), text);

describe('readThreadCards', () => {
  it('reads a good card', () => {
    put('beta-pricing.md', GOOD);
    const [c] = readThreadCards(hq);
    expect(c).toMatchObject({
      slug: 'beta-pricing',
      title: 'Beta pricing',
      theme: 'Pricing',
      state: 'waiting',
      opened: '2026-12-01',
      updated: '2026-12-03',
      pending: ['ACME-A12', 'ACME-D3'],
      source: 'chat',
      summary: 'We chose a flat price for the beta.',
      whereItStands: 'The price page is drafted.',
      stillOpen: ['Check the legal wording', 'Pick the launch date'],
      links: ['https://example.com/pricing'],
      problems: [],
    });
    expect(c.closed).toBeUndefined();
    expect(c.words).toBeGreaterThan(10);
  });
  it('keeps a closed card closed, with its date, and an absent pending key absent', () => {
    put('done.md', GOOD.replace('state: waiting', 'state: closed').replace('updated: 2026-12-03', 'updated: 2026-12-03\nclosed: 2026-12-03').replace(/pending:\n {2}- ACME-A12\n {2}- ACME-D3\n/, ''));
    const [c] = readThreadCards(hq);
    expect(c).toMatchObject({ state: 'closed', closed: '2026-12-03', problems: [] });
    expect(c.pending).toBeUndefined();
  });
  it('notes an unknown schema, a bad state and too many words, and still returns the card', () => {
    put('a.md', GOOD.replace('thread/1', 'thread/9'));
    put('b.md', GOOD.replace('state: waiting', 'state: paused'));
    put('c.md', `${GOOD}\n${'word '.repeat(450)}\n`);
    const cards = readThreadCards(hq);
    expect(cards.map((c) => [c.slug, c.problems])).toEqual([['a', ['unknownSchema']], ['b', ['badState']], ['c', ['tooManyWords']]]);
    expect(cards[1].state).toBe('open');
  });
  it('does not throw on a broken header or no header', () => {
    put('x.md', '---\ntitle: [unclosed\n---\nbody');
    put('y.md', 'no header at all');
    put('z.md', '');
    const cards = readThreadCards(hq);
    expect(cards.map((c) => c.slug)).toEqual(['x', 'y', 'z']);
    expect(cards[0].problems).toContain('invalidFrontmatter');
    expect(cards[1].problems).toContain('invalidFrontmatter');
    expect(cards[2].problems).toEqual(['unreadable']);
    expect(cards[0].title).toBe('x');
  });
  it('ignores README.md, other files and names that are not slugs', () => {
    put('README.md', GOOD);
    put('notes.txt', GOOD);
    put('Bad Name.md', GOOD);
    put('ok.md', GOOD);
    fs.mkdirSync(path.join(threads(), 'folder.md'));
    expect(readThreadCards(hq).map((c) => c.slug)).toEqual(['ok']);
  });
  it('refuses a symlinked card and a symlinked folder', () => {
    const outside = path.join(tmp, 'outside.md');
    fs.writeFileSync(outside, GOOD);
    put('real.md', GOOD);
    fs.symlinkSync(outside, path.join(threads(), 'linked.md'));
    expect(readThreadCards(hq).map((c) => c.slug)).toEqual(['real']);
    const hq2 = path.join(tmp, 'hq2');
    fs.mkdirSync(path.join(hq2, 'company'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'elsewhere'));
    fs.writeFileSync(path.join(tmp, 'elsewhere', 'x.md'), GOOD);
    fs.symlinkSync(path.join(tmp, 'elsewhere'), path.join(hq2, 'company', 'threads'));
    expect(readThreadCards(hq2)).toEqual([]);
    expect(threadsFolderReady(hq2)).toBe(false);
  });
  it('caps the size of a file and the number of files', () => {
    put('big.md', GOOD + 'x'.repeat(MAX_CARD_BYTES));
    expect(readThreadCards(hq)).toMatchObject([{ slug: 'big', problems: ['tooLarge'] }]);
    fs.rmSync(path.join(threads(), 'big.md'));
    for (let i = 0; i < MAX_CARDS + 20; i++) put(`c${String(i).padStart(4, '0')}.md`, GOOD);
    expect(readThreadCards(hq)).toHaveLength(MAX_CARDS);
  });
  it('returns nothing without the folder or for a missing hq', () => {
    fs.rmSync(threads(), { recursive: true });
    expect(readThreadCards(hq)).toEqual([]);
    expect(readThreadCards(path.join(tmp, 'nope'))).toEqual([]);
    expect(threadsFolderReady(hq)).toBe(false);
  });
});

describe('parseThreadCard', () => {
  it('reads sections in any case and bullets with * or -', () => {
    const c = parseThreadCard('s', '---\nschema: thread/1\ntitle: T\ntheme: X\nstate: open\nopened: 2026-01-01\nupdated: 2026-01-02\nsource: backfill\n---\n## SUMMARY\nA\n## still open\n* one\n- two\n## Branches\nB\n');
    expect(c).toMatchObject({ summary: 'A', stillOpen: ['one', 'two'], branches: 'B', source: 'backfill', problems: [] });
  });
});

describe('writeBackfillCard', () => {
  const input = { slug: 'old-topic', title: 'Old topic', theme: 'Work', state: 'closed' as const, summary: 'It was about something.', whereItStands: 'Finished.', stillOpen: ['Nothing'], date: '2026-11-02' };
  it('writes a card the reader accepts, with source backfill and the entry date', () => {
    expect(writeBackfillCard(hq, input)).toBe('written');
    const [c] = readThreadCards(hq);
    expect(c).toMatchObject({ slug: 'old-topic', title: 'Old topic', theme: 'Work', state: 'closed', opened: '2026-11-02', updated: '2026-11-02', closed: '2026-11-02', source: 'backfill', summary: 'It was about something.', problems: [] });
    expect(c.pending).toBeUndefined();
    expect(fs.readdirSync(threads())).toEqual(['old-topic.md']); // no temporary file left
  });
  it('never overwrites an existing file', () => {
    put('old-topic.md', 'mine\n');
    expect(writeBackfillCard(hq, input)).toBe('exists');
    expect(fs.readFileSync(path.join(threads(), 'old-topic.md'), 'utf8')).toBe('mine\n');
  });
  it('writes nothing when the folder is missing, a link, or the slug is bad', () => {
    expect(writeBackfillCard(hq, { ...input, slug: '../x' })).toBe('failed');
    expect(fs.existsSync(path.join(hq, 'x.md'))).toBe(false);
    fs.rmSync(threads(), { recursive: true });
    expect(writeBackfillCard(hq, input)).toBe('noFolder');
    expect(fs.existsSync(threads())).toBe(false);
    fs.mkdirSync(path.join(tmp, 'elsewhere'));
    fs.symlinkSync(path.join(tmp, 'elsewhere'), threads());
    expect(writeBackfillCard(hq, input)).toBe('noFolder');
    expect(fs.readdirSync(path.join(tmp, 'elsewhere'))).toEqual([]);
  });
  it('refuses a link at the file name', () => {
    fs.writeFileSync(path.join(tmp, 'target.md'), 'x');
    fs.symlinkSync(path.join(tmp, 'target.md'), path.join(threads(), 'old-topic.md'));
    expect(writeBackfillCard(hq, input)).not.toBe('written');
    expect(fs.readFileSync(path.join(tmp, 'target.md'), 'utf8')).toBe('x');
  });
  it('keeps the body under 400 words and an open state without a closed date', () => {
    const text = backfillCardText({ ...input, state: 'open', summary: 'word '.repeat(900), whereItStands: 'w '.repeat(900), stillOpen: Array.from({ length: 20 }, () => 'item '.repeat(100)) });
    const c = parseThreadCard('old-topic', text);
    expect(c.words).toBeLessThanOrEqual(400);
    expect(c.problems).toEqual([]);
    expect(c.closed).toBeUndefined();
    expect(c.stillOpen.length).toBeLessThanOrEqual(6);
  });
});

describe('the watcher', () => {
  it('classifies company/threads as threads', () => {
    expect(classify('company/threads')).toBe('threads');
    expect(classify('company/threads/beta.md')).toBe('threads');
    expect(classify('company\\threads\\beta.md')).toBe('threads');
    expect(classify('company/threadsx/beta.md')).toBeNull();
  });
});
