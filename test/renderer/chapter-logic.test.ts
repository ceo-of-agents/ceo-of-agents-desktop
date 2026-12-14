import { describe, expect, it } from 'vitest';
import type { BackfillProgress, Chapter, ChaptersInfo } from '../../src/shared/chapters';
import { EMPTY_BACKFILL } from '../../src/shared/chapters';
import type { ThreadEntry } from '../../src/shared/types';
import { backfillNotice, currentChapterSlug, dayHeading, entryOwners, hasEarlierChat, oldEntryIds, placeTip, quoteLine, segmentStarts, withoutMarker } from '../../src/renderer/chapter-logic';

const at = (i: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, i)).toISOString();
const e = (id: string, kind: ThreadEntry['kind'], text: string, i: number): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time: at(i) });
const chapter = (slug: string, segments: string[], extra: Partial<Chapter> = {}): Chapter => ({
  slug, title: slug, startEntryId: segments[0] ?? null, segments, firstTime: at(0), lastTime: at(9), source: 'chat', ...extra,
});

describe('withoutMarker', () => {
  it('drops the marker paragraph and keeps the rest', () => {
    expect(withoutMarker('[Topic](coa:chapter/topic)\n\nFirst.\n\nSecond.')).toBe('First.\n\nSecond.');
    expect(withoutMarker('  [Topic](coa:chapter/topic)\r\n\r\nBody')).toBe('Body');
  });
  it('leaves nothing when the marker is the whole message', () => {
    expect(withoutMarker('[Topic](coa:chapter/topic)')).toBe('');
  });
});

describe('entryOwners, segmentStarts, currentChapterSlug', () => {
  const entries = [e('a', 'user', 'x', 1), e('b', 'assistant', 'm1', 2), e('c', 'user', 'y', 3), e('d', 'assistant', 'm2', 4), e('f', 'user', 'z', 5), e('g', 'assistant', 'm1 again', 6)];
  const chapters = [chapter('one', ['b', 'g']), chapter('two', ['d'])];
  it('gives each entry the chapter of the latest segment start, and none before the first', () => {
    const o = entryOwners(entries, chapters);
    expect(o.has('a')).toBe(false);
    expect([o.get('b'), o.get('c'), o.get('d'), o.get('f'), o.get('g')]).toEqual(['one', 'one', 'two', 'two', 'one']);
  });
  it('lists every segment start and the current chapter', () => {
    expect([...segmentStarts(chapters).keys()].sort()).toEqual(['b', 'd', 'g']);
    expect(currentChapterSlug(entries, entryOwners(entries, chapters))).toBe('one');
    expect(currentChapterSlug([], new Map())).toBeNull();
  });
});

describe('dayHeading', () => {
  it('says today, yesterday, or a short date', () => {
    const now = new Date(2026, 0, 15, 12);
    expect(dayHeading('2026-01-15', now).kind).toBe('today');
    expect(dayHeading('2026-01-14', now).kind).toBe('yesterday');
    expect(dayHeading('2026-01-10', now).kind).toBe('date');
  });
});

describe('backfillNotice', () => {
  const info = (over: Partial<ChaptersInfo> = {}, backfill: Partial<BackfillProgress> = {}): ChaptersInfo => ({ cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL, ...backfill }, dismissed: false, periods: { summaries: {}, problems: [] }, chatLanguage: null, ...over });
  const early = [e('a', 'user', 'old', 1), e('b', 'assistant', '[T](coa:chapter/t)\n\nhi', 2)];
  const marked = [e('b', 'assistant', '[T](coa:chapter/t)\n\nhi', 2)];
  it('offers only with earlier chat, not dismissed, status none', () => {
    expect(backfillNotice(info(), early, false)).toBe('offer');
    expect(backfillNotice(info(), marked, false)).toBeNull();
    expect(backfillNotice(info({ dismissed: true }), early, false)).toBeNull();
    expect(backfillNotice(null, early, false)).toBeNull();
    expect(hasEarlierChat([e('a', 'user', 'x', 1)])).toBe(true);
    expect(hasEarlierChat([{ ...e('s', 'session', '', 1) }])).toBe(false);
  });
  it('asks for the update first when the org is not ready, and never offers Start then', () => {
    expect(backfillNotice(info({ notReady: 'updateOrg' }), early, false)).toBe('updateOrg');
    expect(backfillNotice(info({ notReady: 'updateOrg' }), marked, false)).toBeNull();
  });
  it('shows progress, paused and failed runs, and done once', () => {
    expect(backfillNotice(info({}, { status: 'running' }), early, false)).toBe('running');
    expect(backfillNotice(info({}, { status: 'paused' }), early, false)).toBe('paused');
    expect(backfillNotice(info({}, { status: 'failed', error: 'timeout' }), early, false)).toBe('failed');
    expect(backfillNotice(info({ dismissed: true }, { status: 'paused' }), early, false)).toBeNull();
    expect(backfillNotice(info({}, { status: 'done' }), early, true)).toBe('done');
    expect(backfillNotice(info({}, { status: 'done' }), early, false)).toBeNull();
  });
});

describe('old messages and quotes', () => {
  it('lists the entries before the last session divider', () => {
    const entries = [e('a', 'user', 'x', 1), { ...e('s', 'session', '', 2) }, e('b', 'user', 'y', 3), { ...e('t', 'session', '', 4) }, e('c', 'user', 'z', 5)];
    expect([...oldEntryIds(entries)]).toEqual(['a', 's', 'b']);
    expect(oldEntryIds([e('a', 'user', 'x', 1)]).size).toBe(0);
  });
  it('quotes the first non-empty line, cut', () => {
    expect(quoteLine('\n\n  first line  \nsecond')).toBe('first line');
    expect(quoteLine('x'.repeat(200), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});

describe('placeTip', () => {
  const bounds = { left: 100, top: 50, right: 700, bottom: 600 };
  const size = { width: 200, height: 24 };
  it('goes above the label when there is room, centred', () => {
    const t = placeTip({ left: 350, top: 300, right: 450, bottom: 316 }, bounds, size);
    expect(t.below).toBe(false);
    expect(t.top).toBe(300 - 6 - 24);
    expect(t.left).toBe(300);
  });
  it('flips below when there is no room above', () => {
    const t = placeTip({ left: 350, top: 60, right: 450, bottom: 76 }, bounds, size);
    expect(t.below).toBe(true);
    expect(t.top).toBe(82);
  });
  it('stays inside the column sideways', () => {
    expect(placeTip({ left: 100, top: 300, right: 140, bottom: 316 }, bounds, size).left).toBe(108);
    expect(placeTip({ left: 660, top: 300, right: 700, bottom: 316 }, bounds, size).left).toBe(700 - 8 - 200);
  });
});
