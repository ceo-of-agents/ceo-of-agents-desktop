import { describe, expect, it } from 'vitest';
import {
  CHAPTER_LINK_RE,
  RESUME_PREFIX,
  chapterMarkerOf, firstLiveMarkerIndex, liveMarkersOf,
  chaptersFromEntries,
  currentSessionStart,
  isOldSession,
  parseChapterHref,
  resumeWireText,
  type BackfillChapter,
  type Chapter,
  type ThreadCard,
} from '../../src/shared/chapters';
import type { ThreadEntry } from '../../src/shared/types';
import { entryOwners, segmentStarts } from '../../src/renderer/chapter-logic';

const marker = (title: string, slug: string, rest = 'Hello.') => `[${title}](coa:chapter/${slug})\n\n${rest}`;

describe('chapterMarkerOf', () => {
  it('reads a link that is the whole first paragraph', () => {
    expect(chapterMarkerOf(marker('Pricing for the beta', 'beta-pricing'))).toEqual({ slug: 'beta-pricing', title: 'Pricing for the beta' });
    expect(chapterMarkerOf('  \n[Title](coa:chapter/a)  \n\nText')).toEqual({ slug: 'a', title: 'Title' });
    expect(chapterMarkerOf('[Only](coa:chapter/x1)')).toEqual({ slug: 'x1', title: 'Only' });
    expect(chapterMarkerOf('[Win](coa:chapter/x1)\r\n\r\nText')).toEqual({ slug: 'x1', title: 'Win' });
  });
  it('refuses invalid slugs', () => {
    for (const slug of ['-a', 'a-', 'A', 'a_b', 'a b', 'a'.repeat(61), '', 'é']) expect(chapterMarkerOf(`[T](coa:chapter/${slug})`), slug).toBeNull();
    expect(chapterMarkerOf(`[T](coa:chapter/${'a'.repeat(60)})`)).not.toBeNull();
    expect(chapterMarkerOf(`[T](coa:chapter/${'a'.repeat(59)}-)`)).toBeNull();
  });
  it('refuses invalid titles and other forms', () => {
    expect(chapterMarkerOf('[](coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf('[ ](coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf(`[${'t'.repeat(81)}](coa:chapter/a)`)).toBeNull();
    expect(chapterMarkerOf(`[${'t'.repeat(80)}](coa:chapter/a)`)).not.toBeNull();
    expect(chapterMarkerOf('[a [b]](coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf('[a\nb](coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf('[T](coa:chapter/a/b)')).toBeNull();
    expect(chapterMarkerOf('[T](coa:chapter/a?x=1)')).toBeNull();
    expect(chapterMarkerOf('[T](coa:chapters/a)')).toBeNull();
    expect(chapterMarkerOf('[T](coa:item/ACME-A1)')).toBeNull();
    expect(chapterMarkerOf('[T](https://example.com/coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf(undefined)).toBeNull();
    expect(chapterMarkerOf(5)).toBeNull();
  });
  it('is not a marker when the link is not alone in the first paragraph, or not in the first paragraph', () => {
    expect(chapterMarkerOf('Sure. [T](coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf('[T](coa:chapter/a) and more text')).toBeNull();
    expect(chapterMarkerOf('[T](coa:chapter/a)\nsecond line of the same paragraph')).toBeNull();
    expect(chapterMarkerOf('Intro\n\n[T](coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf('- [T](coa:chapter/a)')).toBeNull();
    expect(chapterMarkerOf('**[T](coa:chapter/a)**')).toBeNull();
  });
  it('ignores a link inside a code fence', () => {
    expect(chapterMarkerOf('```\n[T](coa:chapter/a)\n```')).toBeNull();
    expect(chapterMarkerOf('~~~\n[T](coa:chapter/a)\n\n[U](coa:chapter/b)\n~~~')).toBeNull();
    expect(chapterMarkerOf('Text\n\n```\n[T](coa:chapter/a)\n```')).toBeNull();
  });
  it('takes only the first marker of a message', () => {
    expect(chapterMarkerOf('[One](coa:chapter/one)\n\n[Two](coa:chapter/two)')).toEqual({ slug: 'one', title: 'One' });
  });
  it('exposes the link pattern and the href parser', () => {
    expect(CHAPTER_LINK_RE.test('[T](coa:chapter/a)')).toBe(true);
    expect(parseChapterHref('coa:chapter/beta-pricing')).toBe('beta-pricing');
    for (const h of ['coa:chapter/', 'coa:chapter/A', 'coa:chapter/a/b', 'coa:item/X-A1', 'https://x', 'coa:chapter/a ', undefined, 3]) expect(parseChapterHref(h), String(h)).toBeNull();
  });
});

const card = (over: Partial<ThreadCard> = {}): ThreadCard => ({ slug: 'beta', title: 'Beta pricing', schema: 'thread/1', theme: 'Pricing', state: 'open', opened: '2026-12-01', updated: '2026-12-02', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 10, problems: [], ...over });

let n = 0;
const e = (kind: ThreadEntry['kind'], text: string, time: string, id = `e${++n}`): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time });
const log = (): ThreadEntry[] => [
  e('user', 'old question', '2026-11-01T10:00:00Z', 'u1'),
  e('assistant', 'old answer', '2026-11-01T10:01:00Z', 'a1'),
  e('user', 'second old question', '2026-11-02T10:00:00Z', 'u2'),
  e('assistant', 'second old answer', '2026-11-02T10:01:00Z', 'a2'),
  e('session', '', '2026-12-01T09:00:00Z', 's1'),
  e('user', 'hi', '2026-12-01T09:00:10Z', 'u3'),
  e('assistant', marker('Beta pricing', 'beta'), '2026-12-01T09:01:00Z', 'a3'),
  e('user', 'ok', '2026-12-01T09:02:00Z', 'u4'),
  e('assistant', marker('Logo review', 'logo', 'Looks good.'), '2026-12-02T09:01:00Z', 'a4'),
  e('user', 'back to pricing', '2026-12-03T09:00:00Z', 'u5'),
  e('assistant', marker('Beta pricing', 'beta', 'Again.'), '2026-12-03T09:01:00Z', 'a5'),
];
const bf = (slug: string, startEntryId: string, over: Partial<BackfillChapter> = {}): BackfillChapter => ({ slug, title: slug, startEntryId, source: 'backfill', ...over });

describe('chaptersFromEntries', () => {
  it('finds live markers and joins a slug seen again as one more segment', () => {
    const cs = chaptersFromEntries(log(), [], []);
    expect(cs.map((c) => c.slug)).toEqual(['beta', 'logo']);
    const beta = cs[0];
    expect(beta.segments).toEqual(['a3', 'a5']);
    expect(beta.startEntryId).toBe('a3');
    expect(beta.firstTime).toBe('2026-12-01T09:01:00Z');
    expect(beta.lastTime).toBe('2026-12-03T09:01:00Z');
    expect(beta.source).toBe('chat');
    expect(cs[1].lastTime).toBe('2026-12-03T09:00:00Z'); // ends with the entry before the next marker
  });
  it('adds backfill chapters before the first live marker, in log order, and drops the ones after it', () => {
    const cs = chaptersFromEntries(log(), [bf('older', 'u2'), bf('oldest', 'u1'), bf('late', 'u4'), bf('ghost', 'nope')], []);
    expect(cs.map((c) => c.slug)).toEqual(['oldest', 'older', 'beta', 'logo']);
    expect(cs[0]).toMatchObject({ source: 'backfill', startEntryId: 'u1', segments: ['u1'] });
    expect(cs[0].lastTime).toBe('2026-11-01T10:01:00Z');
    expect(cs[1].lastTime).toBe('2026-12-01T09:00:10Z'); // runs up to the first live marker
  });
  it('merges a backfill chapter and a marker of the same slug', () => {
    const cs = chaptersFromEntries(log(), [bf('beta', 'u1')], []);
    const beta = cs.find((c) => c.slug === 'beta') as Chapter;
    expect(beta.segments).toEqual(['u1', 'a3', 'a5']);
    expect(beta.source).toBe('chat');
  });
  it('lets a card give the title, and ignores its state, pending and theme', () => {
    const cards = [card({ slug: 'beta', title: 'Beta pricing (card)', theme: 'Pricing', pending: ['ACME-A12'] }), card({ slug: 'logo', state: 'closed', closed: '2026-12-05' })];
    const cs = chaptersFromEntries(log(), [], cards);
    expect(cs[0].title).toBe('Beta pricing (card)');
    expect(cs[0].card).toBe(cards[0]);
    expect(cs[1].card).toBe(cards[1]);
    expect(Object.keys(cs[0])).not.toEqual(expect.arrayContaining(['state']));
  });
  it('shows a card whose chapter is not in the log, first', () => {
    const cs = chaptersFromEntries(log(), [], [card({ slug: 'elsewhere', title: 'From another computer', updated: '2026-10-01', opened: '2026-09-30' })]);
    expect(cs[0]).toMatchObject({ slug: 'elsewhere', startEntryId: null, segments: [], lastTime: '2026-10-01' });
    expect(cs).toHaveLength(3);
  });
  it('ignores a marker in a user entry and a backfill chapter with a bad slug', () => {
    const l = [e('user', marker('X', 'x'), '2026-12-01T00:00:00Z', 'ux'), e('assistant', 'plain', '2026-12-01T00:01:00Z', 'ax')];
    expect(chaptersFromEntries(l, [bf('Bad Slug', 'ux')], [])).toEqual([]);
  });
  it('is safe with odd slugs', () => {
    const l = [e('assistant', marker('P', 'constructor'), '2026-12-01T00:00:00Z', 'ap')];
    expect(chaptersFromEntries(l, [], []).map((c) => c.slug)).toEqual(['constructor']);
  });
});

describe('the current session', () => {
  it('starts after the last divider', () => {
    const l = log();
    expect(currentSessionStart(l)).toBe(5);
    expect(isOldSession(l[1], l)).toBe(true);
    expect(isOldSession(l[5], l)).toBe(false);
    expect(isOldSession(l[4], l)).toBe(false);
    expect(isOldSession({ id: 'unknown' }, l)).toBe(false);
    expect(currentSessionStart([l[0]])).toBe(0);
    expect(isOldSession(l[0], [l[0]])).toBe(false);
  });
});

describe('resumeWireText', () => {
  it('builds the message without a quote', () => {
    expect(resumeWireText('beta-pricing', 'Where are we?')).toBe(
      `${RESUME_PREFIX}beta-pricing\nRead only company/threads/beta-pricing.md and its theme line, never the old transcript.\n--- New message ---\nWhere are we?`,
    );
    expect(RESUME_PREFIX).toBe('[ceo-of-agents] Resume chapter: ');
  });
  it('adds the quoted message with its author and date, capped at 2,000 characters', () => {
    const time = new Date(2026, 10, 20, 12).toISOString();
    const long = 'x'.repeat(2900);
    const t = resumeWireText('beta', 'Also this', { author: 'Ada', time, text: long });
    const lines = t.split('\n');
    expect(lines[0]).toBe('[ceo-of-agents] Resume chapter: beta');
    expect(lines[2]).toBe('--- Quoted message (Ada, 2026-11-20) ---');
    expect(lines[3]).toHaveLength(2000);
    expect(lines[4]).toBe('--- New message ---');
    expect(lines[5]).toBe('Also this');
    expect(resumeWireText('beta', 'a', { author: 'Ada', time, text: 'short' }).split('\n')[3]).toBe('short');
  });
});

describe('markers that open a later text block', () => {
  const M = '[Price](coa:chapter/price)';
  const DAY = '2026-12-10T12:00:00';
  const reply = (blocks: string[] | string, over: Partial<ThreadEntry> = {}): ThreadEntry => {
    if (typeof blocks === 'string') return { ...e('assistant', blocks, DAY, 'r1'), ...over };
    const blockStarts = blocks.map((_, i) => blocks.slice(0, i).map((b) => `${b}\n\n`).join('').length);
    return { ...e('assistant', blocks.join('\n\n'), DAY, 'r1'), blockStarts, ...over };
  };
  const slugs = (entry: ThreadEntry) => liveMarkersOf(entry).map((m) => m.slug);
  const price = card({ slug: 'price', title: 'Price', opened: '2026-12-10' });
  const startOf = (entries: ThreadEntry[], cards: ThreadCard[] = [price]) => chaptersFromEntries(entries, [], cards).find((c) => c.slug === 'price')?.startEntryId;

  it('counts the first paragraph of a block, also with leading blank lines and CRLF', () => {
    expect(liveMarkersOf(reply(['Look.', `${M}\n\nFlat.`]))).toEqual([{ slug: 'price', title: 'Price', at: 7, end: 7 + M.length }]);
    expect(slugs(reply(['Look.', `\n\n${M}`]))).toEqual(['price']);
    expect(slugs(reply(['Look.', `${M}\r\n\r\nFlat.`]))).toEqual(['price']);
    expect(slugs(reply(['```\ncode\n```', M]))).toEqual(['price']);
    expect(slugs(reply(['- ```\n  code\n  ```', M]))).toEqual(['price']);
  });

  it.each([
    ['quoted in a sentence', ['Look.', `As in ${M}, flat.`]],
    ['not alone in its paragraph', ['Look.', `${M}\nand more`]],
    ['a second paragraph of the block', ['Look.', `So:\n\n${M}`]],
    ['inside a fence', ['Look.', `\`\`\`\n${M}\n\`\`\``]],
    ['inside a fence left open', ['```\ncode', M]],
    ['inside a longer fence not closed by a shorter one', ['````\n```', M]],
    ['in a blockquote', ['Look.', `> ${M}`]],
    ['in a list', ['Look.', `- ${M}`]],
    ['indented under a list item', ['- item', `  ${M}`]],
    ['in inline code', ['Look.', `\`${M}\``]],
  ])('does not count one %s', (_name, blocks) => {
    expect(slugs(reply(blocks))).toEqual([]);
    expect(startOf([reply(blocks)], [])).toBeUndefined();
  });

  it('gives both topics of one entry that entry, in text order, and one segment for a slug twice', () => {
    const entry = reply(['[Logo](coa:chapter/logo)', M, M]);
    const later = e('user', 'ok', DAY, 'u9');
    const cs = chaptersFromEntries([entry, later], [], []);
    expect(cs.map((c) => [c.slug, c.segments])).toEqual([['logo', ['r1']], ['price', ['r1']]]);
    expect(entryOwners([entry, later], cs).get('u9')).toBe('price');
    expect(segmentStarts(cs).get('r1')?.slug).toBe('logo');
    // The order of the text decides, not which topic is older.
    const older = e('assistant', M, DAY, 'a0');
    const again = chaptersFromEntries([older, entry, later], [], []);
    expect(entryOwners([older, entry, later], again).get('u9')).toBe('price');
  });

  it('does not recover a mid-answer paragraph of an entry that has blockStarts', () => {
    expect(startOf([reply([`So:\n\n${M}\n\nDone.`])])).toBeNull();
  });

  it('recovers an old entry only on the card day, unfenced, unquoted and alone, taking the first one', () => {
    const old = reply(`Let me look.\n\n${M}\n\nFlat.`);
    expect(startOf([old, { ...old, id: 'r2' }])).toBe('r1');
    expect(startOf([{ ...old, time: '2026-12-11T12:00:00' }])).toBeNull();
    expect(startOf([old], [])).toBeUndefined();
    for (const text of [`a\n\n\`\`\`\n\n${M}\n\n\`\`\``, `a\n\n> ${M}`, `- a\n\n  ${M}`, `a\n\n${M}\nb`, `a ${M}`]) expect(startOf([reply(text)]), text).toBeNull();
    expect(firstLiveMarkerIndex([old])).toBe(-1);
  });

  it('leaves a topic that already has a start, and a backfill chapter on the same entry', () => {
    const old = reply(`Let me look.\n\n${M}`);
    const marked = e('assistant', M, DAY, 'a9');
    expect(chaptersFromEntries([old, marked], [], [price])[0].segments).toEqual(['a9']);
    expect(startOf([e('user', 'q', DAY, 'u1'), old])).toBe('r1');
    expect(chaptersFromEntries([old, { ...old, id: 'r2' }], [bf('price', 'r2')], [price])[0].segments).toEqual(['r2']);
    const both = chaptersFromEntries([old], [bf('before', 'r1')], [price]);
    expect(both.map((c) => [c.slug, c.startEntryId])).toEqual([['before', 'r1'], ['price', 'r1']]);
    expect(entryOwners([old], both).get('r1')).toBe('price');
  });
});
