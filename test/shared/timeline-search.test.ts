import { describe, expect, it } from 'vitest';
import { buildTimeline, type TimelineTopic } from '../../src/shared/timeline';
import {
  findRanges, normalizeForSearch, pageHits, searchChat, searchEmptyText, searchStatusText, showMoreText, SEARCH_PAGE, type SearchInput,
} from '../../src/shared/timeline-search';
import { uiLocale, type TimelineLocale } from '../../src/shared/strings';
import type { ThreadEntry } from '../../src/shared/types';

const entry = (id: string, kind: 'user' | 'assistant', text: string, author = kind === 'user' ? 'You' : 'Ada'): ThreadEntry => ({
  id, kind, author, text, time: '2026-12-10T10:00:00.000Z',
});

function setup(topicCount: number, perTopic: number, edit: (e: ThreadEntry[], i: number) => void = () => {}, titles: string[] = [], locale: TimelineLocale = uiLocale()): SearchInput {
  const entries: ThreadEntry[] = [];
  const owners = new Map<string, string>();
  const topics: TimelineTopic[] = [];
  for (let t = 0; t < topicCount; t++) {
    const id = `t${t}`;
    const day = `2026-12-${String(1 + (t % 9)).padStart(2, '0')}`;
    topics.push({ id, title: titles[t] ?? `Topic ${t}`, start: day, end: day, startEntryId: `e${t}-0` });
    for (let k = 0; k < perTopic; k++) {
      const e = entry(`e${t}-${k}`, k % 2 ? 'assistant' : 'user', `message ${t} ${k}`);
      entries.push(e);
      owners.set(e.id, id);
    }
  }
  edit(entries, 0);
  return { entries, owners, topics, tree: buildTimeline(topics, '2026-12-15', locale), locale };
}

describe('normalisation and ranges', () => {
  it('matches across accents and case, mapping back to the original', () => {
    const a = 'Dimmi perché no';
    const r = findRanges(a, 'perche');
    expect(r.map(([s, e]) => a.slice(s, e))).toEqual(['perché']);
    const b = 'PERCHÉ sì';
    expect(findRanges(b, 'perche').map(([s, e]) => b.slice(s, e))).toEqual(['PERCHÉ']);
    expect(findRanges('perche', 'PERCHÉ')).toEqual([[0, 6]]);
  });
  it('handles decomposed input', () => {
    const a = 'perché si';
    expect(normalizeForSearch(a).text).toBe('perche si');
    const r = findRanges(a, 'perché');
    expect(r.map(([s, e]) => a.slice(s, e))).toEqual(['perché']);
  });
  it('is non-overlapping and empty for blank queries', () => {
    expect(findRanges('aaaa', 'aa')).toEqual([[0, 2], [2, 4]]);
    expect(findRanges('abc', '   ')).toEqual([]);
  });
  it('survives length-changing lower-casing', () => {
    const a = 'xİx';
    const n = normalizeForSearch(a);
    expect(n.map.length).toBe(n.text.length + 1);
    expect(n.map[n.map.length - 1]).toBe(a.length);
  });
});

describe('searchChat', () => {
  it('searches the whole log, not a window', () => {
    const input = setup(10, 20, (es) => {
      es[4].text = 'la parola zebra qui';
      es[es.length - 1].text = 'ancora zebra alla fine';
    });
    const r = searchChat(input, 'ZEBRA');
    expect(r?.total).toBe(2);
    const ids = r?.hits.map((h) => h.targetEntryId);
    expect(ids).toContain('e0-4');
    expect(ids).toContain('e9-19');
  });
  it('returns null for a blank query', () => {
    expect(searchChat(setup(2, 2), '   ')).toBeNull();
  });
  it('builds the snippet window and flags', () => {
    const long = `${'a '.repeat(60)}needle ${'b '.repeat(80)}`;
    const input = setup(1, 2, (es) => { es[0].text = long; });
    const h = searchChat(input, 'needle')?.hits[0];
    expect(h?.snippet?.kind).toBe('message');
    if (h?.snippet?.kind !== 'message') return;
    expect(h.snippet.text.length).toBe(120);
    expect(h.snippet.cutStart).toBe(true);
    expect(h.snippet.cutEnd).toBe(true);
    expect(h.snippet.text.indexOf('needle')).toBe(36);
    expect(h.snippet.ranges).toEqual([[36, 42]]);
    expect(h.snippet.author).toBe('You:');
    expect(h.snippet.who).toBe('you');
    expect(h.where).toContain('1 message');
    expect(h.where).toContain(searchChat(input, 'needle') ? input.tree[0].name : '');
  });
  it('uses the English "You:" and the assistant author', () => {
    const input = setup(1, 2, (es) => { es[1].text = 'findme'; es[1].author = 'Ada'; }, []);
    const h = searchChat(input, 'findme')?.hits[0];
    expect(h?.snippet && h.snippet.kind === 'message' && h.snippet.author).toBe('Ada');
    const input2 = setup(1, 2, (es) => { es[0].text = 'findme'; }, []);
    const s = searchChat(input2, 'findme')?.hits[0].snippet;
    expect(s && s.kind === 'message' && s.author).toBe('You:');
  });
  it('targets the start entry when only the title matches, with the line as snippet', () => {
    const input = setup(1, 2, () => {}, ['Prezzo del piano']);
    input.topics[0].line = 'Si decide a gennaio';
    const h = searchChat(input, 'prezzo')?.hits[0];
    expect(h?.targetEntryId).toBe('e0-0');
    expect(h?.matchCount).toBe(0);
    expect(h?.titleRanges).toEqual([[0, 6]]);
    expect(h?.snippet).toEqual({ kind: 'line', text: 'Si decide a gennaio', ranges: [] });
    expect(h?.where).not.toContain('messagg');
  });
  it('does not search a chapter marker paragraph', () => {
    const input = setup(1, 2, (es) => { es[1].text = '[Prezzo del piano](coa:chapter/prezzo)\n\nRisposta normale'; });
    expect(searchChat(input, 'prezzo')).toEqual({ hits: [], total: 0 });
    const r = searchChat(input, 'risposta');
    expect(r?.total).toBe(1);
  });
  it('does not show a marker paragraph that opened a topic later in the reply', () => {
    const text = 'Risposta.\n\n[Prezzo](coa:chapter/t0)\n\nAncora risposta';
    const snippet = (edit: (e: ThreadEntry) => void, start = 'e0-1') => {
      const input = setup(1, 2, (es) => { es[1].text = text; edit(es[1]); });
      input.topics[0].startEntryId = start;
      const s = searchChat(input, 'risposta')?.hits[0].snippet;
      return s?.kind === 'message' ? s.text : '';
    };
    expect(snippet((e) => { e.blockStarts = [0, 11]; })).toBe('Risposta. Ancora risposta');
    // An entry saved without block starts: only when the topic starts there.
    expect(snippet(() => {})).toBe('Risposta. Ancora risposta');
    expect(snippet(() => {}, 'e0-0')).toContain('coa:chapter');
    expect(snippet((e) => { e.blockStarts = [0]; })).toContain('coa:chapter');
  });
});

describe('paging and copy', () => {
  it('pages ten hits as 7 + 3', () => {
    const input = setup(10, 2, undefined, Array.from({ length: 10 }, (_, i) => `alfa ${i}`));
    const r = searchChat(input, 'alfa');
    expect(r?.total).toBe(10);
    const p = pageHits(r as NonNullable<typeof r>, false);
    expect(p.shown.length).toBe(SEARCH_PAGE);
    expect(p.more).toBe(3);
    expect(pageHits(r as NonNullable<typeof r>, true)).toMatchObject({ more: 0 });
    expect(showMoreText(3)).toBe('Show 3 more topics');
  });
  it('has exact empty and status copy', () => {
    expect(searchEmptyText(' xyz ')).toBe('No topic mentions “xyz”. Try another word.');
    expect(searchStatusText(4)).toBe('4 topics found');
    expect(searchStatusText(1)).toBe('1 topic found');
  });
});
