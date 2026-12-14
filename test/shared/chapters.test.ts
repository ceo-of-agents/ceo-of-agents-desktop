import { describe, expect, it } from 'vitest';
import {
  CHAPTER_LINK_RE,
  RESUME_PREFIX,
  chapterMarkerOf,
  chaptersFromEntries,
  currentSessionStart,
  groupChaptersForIndex,
  isOldSession,
  liveState,
  parseChapterHref,
  resumeWireText,
  type BackfillChapter,
  type Chapter,
  type ThreadCard,
} from '../../src/shared/chapters';
import type { ThreadEntry } from '../../src/shared/types';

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

const card = (over: Partial<ThreadCard> = {}): ThreadCard => ({ slug: 'beta', title: 'Beta pricing', theme: 'Pricing', state: 'open', opened: '2026-12-01', updated: '2026-12-02', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 10, problems: [], ...over });

describe('liveState', () => {
  it('keeps closed closed', () => {
    expect(liveState(card({ state: 'closed', pending: ['ACME-A1'] }), ['ACME-A1'])).toBe('closed');
  });
  it('is waiting when a pending code is on the live list', () => {
    expect(liveState(card({ pending: ['ACME-A1', 'ACME-D2'] }), new Set(['ACME-D2']))).toBe('waiting');
    expect(liveState(card({ pending: ['ACME-A1'] }), ['ACME-A9'])).toBe('open');
  });
  it('trusts a waiting card only when it has no pending key', () => {
    expect(liveState(card({ state: 'waiting' }), [])).toBe('waiting');
    expect(liveState(card({ state: 'waiting', pending: [] }), [])).toBe('open');
    expect(liveState(card({ state: 'waiting', pending: ['ACME-A1'] }), [])).toBe('open');
  });
});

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
const bf = (slug: string, startEntryId: string, over: Partial<BackfillChapter> = {}): BackfillChapter => ({ slug, title: slug, startEntryId, theme: 'Old', state: 'closed', summary: 's', source: 'backfill', ...over });

describe('chaptersFromEntries', () => {
  it('finds live markers and joins a slug seen again as one more segment', () => {
    const cs = chaptersFromEntries(log(), [], [], []);
    expect(cs.map((c) => c.slug)).toEqual(['beta', 'logo']);
    const beta = cs[0];
    expect(beta.segments).toEqual(['a3', 'a5']);
    expect(beta.startEntryId).toBe('a3');
    expect(beta.firstTime).toBe('2026-12-01T09:01:00Z');
    expect(beta.lastTime).toBe('2026-12-03T09:01:00Z');
    expect(beta.source).toBe('chat');
    expect(beta.state).toBe('open');
    expect(cs[1].lastTime).toBe('2026-12-03T09:00:00Z'); // ends with the entry before the next marker
  });
  it('adds backfill chapters before the first live marker, in log order, and drops the ones after it', () => {
    const cs = chaptersFromEntries(log(), [bf('older', 'u2'), bf('oldest', 'u1'), bf('late', 'u4'), bf('ghost', 'nope')], [], []);
    expect(cs.map((c) => c.slug)).toEqual(['oldest', 'older', 'beta', 'logo']);
    expect(cs[0]).toMatchObject({ source: 'backfill', startEntryId: 'u1', theme: 'Old', summary: 's', segments: ['u1'] });
    expect(cs[0].lastTime).toBe('2026-11-01T10:01:00Z');
    expect(cs[1].lastTime).toBe('2026-12-01T09:00:10Z'); // runs up to the first live marker
  });
  it('merges a backfill chapter and a marker of the same slug', () => {
    const cs = chaptersFromEntries(log(), [bf('beta', 'u1')], [], []);
    const beta = cs.find((c) => c.slug === 'beta') as Chapter;
    expect(beta.segments).toEqual(['u1', 'a3', 'a5']);
    expect(beta.source).toBe('chat');
  });
  it('lets a card give title, theme and the live state', () => {
    const cards = [card({ slug: 'beta', title: 'Beta pricing (card)', theme: 'Pricing', pending: ['ACME-A12'] }), card({ slug: 'logo', state: 'closed', closed: '2026-12-05' })];
    const cs = chaptersFromEntries(log(), [], cards, ['ACME-A12']);
    expect(cs[0]).toMatchObject({ title: 'Beta pricing (card)', theme: 'Pricing', state: 'waiting' });
    expect(cs[1].state).toBe('closed');
    expect(chaptersFromEntries(log(), [], cards, [])[0].state).toBe('open');
  });
  it('shows a card whose chapter is not in the log, first', () => {
    const cs = chaptersFromEntries(log(), [], [card({ slug: 'elsewhere', title: 'From another computer', updated: '2026-10-01', opened: '2026-09-30' })], []);
    expect(cs[0]).toMatchObject({ slug: 'elsewhere', startEntryId: null, segments: [], lastTime: '2026-10-01' });
    expect(cs).toHaveLength(3);
  });
  it('ignores a marker in a user entry and a backfill chapter with a bad slug', () => {
    const l = [e('user', marker('X', 'x'), '2026-12-01T00:00:00Z', 'ux'), e('assistant', 'plain', '2026-12-01T00:01:00Z', 'ax')];
    expect(chaptersFromEntries(l, [bf('Bad Slug', 'ux')], [], [])).toEqual([]);
  });
  it('is safe with odd slugs', () => {
    const l = [e('assistant', marker('P', 'constructor'), '2026-12-01T00:00:00Z', 'ap')];
    expect(chaptersFromEntries(l, [], [], []).map((c) => c.slug)).toEqual(['constructor']);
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

const ch = (slug: string, state: Chapter['state'], lastTime: string, over: Partial<Chapter> = {}): Chapter => ({ slug, title: slug, state, startEntryId: slug, segments: [slug], firstTime: lastTime, lastTime, source: 'chat', ...over });

describe('groupChaptersForIndex', () => {
  const now = new Date(2026, 11, 14, 12, 0, 0); // local noon, 14 December 2026
  const at = (m: number, d: number, h = 10) => new Date(2026, m - 1, d, h).toISOString();
  it('puts waiting first, open next, then closed by day for 7 days, then older closed by theme', () => {
    const chapters = [
      ch('w1', 'waiting', at(12, 10)),
      ch('o1', 'open', at(12, 9)),
      ch('o2', 'open', at(12, 13)),
      ch('c-today', 'closed', at(12, 14, 9)),
      ch('c-today2', 'closed', at(12, 14, 11)),
      ch('c-6days', 'closed', at(12, 8)),
      ch('c-7days', 'closed', at(12, 7), { theme: 'Pricing' }),
      ch('c-old-b', 'closed', at(11, 1), { theme: 'Brand' }),
      ch('c-old-p', 'closed', at(11, 2), { theme: 'Pricing' }),
      ch('c-old-none', 'closed', at(10, 1)),
    ];
    const s = groupChaptersForIndex(chapters, now);
    expect(s.map((x) => (x.kind === 'day' ? `day ${x.day}` : x.kind === 'theme' ? `theme ${x.theme}` : x.kind))).toEqual(['waiting', 'open', 'day 2026-12-14', 'day 2026-12-08', 'theme Brand', 'theme Pricing', 'theme null']);
    expect(s[1].chapters.map((c) => c.slug)).toEqual(['o2', 'o1']);
    expect(s[2].chapters.map((c) => c.slug)).toEqual(['c-today2', 'c-today']);
    const pricing = s[5];
    expect(pricing.kind === 'theme' && pricing.chapters.map((c) => c.slug)).toEqual(['c-7days', 'c-old-p']);
  });
  it('uses the card closed date and leaves empty sections out', () => {
    const c = ch('x', 'closed', at(9, 1), { card: card({ state: 'closed', closed: '2026-12-13' }) });
    expect(groupChaptersForIndex([c], now)).toEqual([{ kind: 'day', day: '2026-12-13', chapters: [c] }]);
    expect(groupChaptersForIndex([], now)).toEqual([]);
  });
});

describe('resumeWireText', () => {
  it('builds the message without a quote', () => {
    expect(resumeWireText('beta-pricing', 'Where are we?')).toBe(
      `${RESUME_PREFIX}beta-pricing\nRead only company/threads/beta-pricing.md and its theme line, never the old transcript.\n--- New message ---\nWhere are we?`,
    );
    expect(RESUME_PREFIX).toBe('[ceo-of-agents] Resume chapter: ');
  });
  it('adds the quoted message with its author and date, capped at 600 characters', () => {
    const time = new Date(2026, 10, 20, 12).toISOString();
    const long = 'x'.repeat(900);
    const t = resumeWireText('beta', 'Also this', { author: 'Ada', time, text: long });
    const lines = t.split('\n');
    expect(lines[0]).toBe('[ceo-of-agents] Resume chapter: beta');
    expect(lines[2]).toBe('--- Quoted message (Ada, 2026-11-20) ---');
    expect(lines[3]).toHaveLength(600);
    expect(lines[4]).toBe('--- New message ---');
    expect(lines[5]).toBe('Also this');
    expect(resumeWireText('beta', 'a', { author: 'Ada', time, text: 'short' }).split('\n')[3]).toBe('short');
  });
});
