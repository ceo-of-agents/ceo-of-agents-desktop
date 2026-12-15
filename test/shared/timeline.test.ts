import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BackfillChapter, Chapter, ThreadCard } from '../../src/shared/chapters';
import type { PeriodSummaries } from '../../src/shared/periods';
import { uiLocale, type TimelineLocale } from '../../src/shared/strings';
import {
  buildTimeline, compareTopics, moreTopicsText, isLineStale, isoWeekKey, maxListLength, topicIdsInTree, topicsFromChapters, weekMonday,
  type TimelineNode, type TimelineTopic,
} from '../../src/shared/timeline';
import type { ThreadEntry } from '../../src/shared/types';

const fixture = JSON.parse(readFileSync('test/fixtures/timeline/sample-topics.json', 'utf8')) as { today: string; topics: Array<Pick<TimelineTopic, 'id' | 'title' | 'start' | 'end'>> };
const topicOf = (id: string, start: string, end = start, title = id): TimelineTopic => ({ id, title, start, end, startEntryId: null });
const sample: TimelineTopic[] = fixture.topics.map((t) => ({ ...t, startEntryId: null }));

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (n: number): string => new Date(n * 86400000).toISOString().slice(0, 10);
const num = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 86400000;

function checkInvariants(topics: TimelineTopic[], today: string, locale: TimelineLocale, periods?: PeriodSummaries): TimelineNode[] {
  const a = buildTimeline(topics, today, locale, periods);
  expect(a.length).toBeLessThanOrEqual(6);
  expect(maxListLength(a)).toBeLessThanOrEqual(7);
  expect(topicIdsInTree(a).sort()).toEqual(topics.map((t) => t.id).sort());
  expect(buildTimeline(topics, today, locale, periods)).toEqual(a);
  return a;
}

describe('T1 sample chat', () => {
  it('has 33 topics', () => expect(sample.length).toBe(33));
  it('builds the expected top level', () => {
    const nodes = checkInvariants(sample, fixture.today, uiLocale());
    expect(nodes.map((n) => n.name)).toEqual(['This week', 'Last week', 'November', 'October', 'September']);
    const nov = nodes[2];
    expect(nov.topicCount).toBe(14);
    expect(nov.children.type).toBe('periods');
    if (nov.children.type !== 'periods') throw new Error('x');
    expect(nov.children.nodes.every((n) => n.kind === 'week')).toBe(true);
    expect(nov.children.nodes[0].openByDefault).toBe(true);
    expect(nov.children.nodes.slice(1).every((n) => !n.openByDefault)).toBe(true);
    const wk = nov.children.nodes.find((n) => n.name === '9-15 Nov');
    expect(wk?.topicCount).toBe(9);
    if (wk?.children.type !== 'topics') throw new Error('x');
    expect(wk.children.topics.length).toBe(6);
    expect(wk.children.hiddenCount).toBe(3);
    expect(wk.children.hiddenTopics.length).toBe(3);
    expect(moreTopicsText(wk.children.hiddenCount)).toBe('and 3 more topics');
    expect(nodes.filter((n) => n.openByDefault).length).toBe(1);
  });
});

describe('T2 long chats', () => {
  const synth = (months: number, today: string): TimelineTopic[] => {
    const out: TimelineTopic[] = [];
    const t0 = num(today);
    for (let m = 0; m < months; m++) {
      for (let k = 0; k < 3; k++) {
        const d = iso(t0 - m * 30 - k * 7 - 1);
        out.push(topicOf(`t${m}-${k}`, d, d));
      }
    }
    return out;
  };
  it('14 months, 3 years', () => {
    for (const months of [14, 36]) checkInvariants(synth(months, '2026-12-10'), '2026-12-10', uiLocale());
  });
  it('5 years ends with an up-to row', () => {
    const topics = synth(60, '2026-12-10');
    const en = checkInvariants(topics, '2026-12-10', uiLocale());
    const last = en[en.length - 1];
    expect(last.kind).toBe('upTo');
    expect(last.name).toMatch(/^Up to \d{4}$/);
    expect(last.summary).toMatch(/^You followed \d+ topics from \d{4} to \d{4}\.$/);
  });
});

describe('T3 property', () => {
  it('300 random sets keep the invariants', () => {
    const rnd = mulberry32(1234);
    for (let i = 0; i < 300; i++) {
      const today = iso(num('2024-01-01') + Math.floor(rnd() * 1500));
      const years = Math.floor(rnd() * 11);
      const count = years === 0 && rnd() < 0.5 ? 0 : Math.floor(rnd() * 120);
      const topics: TimelineTopic[] = [];
      for (let k = 0; k < count; k++) {
        const start = iso(num(today) - Math.floor(rnd() * (years * 365 + 20)));
        const end = iso(Math.min(num(today), num(start) + Math.floor(rnd() * 20)));
        topics.push(topicOf(`p${i}-${k}`, start, end < start ? start : end, `Topic ${k}`));
      }
      checkInvariants(topics, today, uiLocale());
    }
  }, 30_000);
});

describe('T4 weeks', () => {
  it('start on Monday; a Sunday belongs to the previous week', () => {
    expect(weekMonday('2026-12-13')).toBe('2026-12-07');
    expect(weekMonday('2026-12-14')).toBe('2026-12-14');
    const nodes = buildTimeline([topicOf('a', '2026-12-13'), topicOf('b', '2026-12-14')], '2026-12-16', 'en');
    expect(nodes.map((n) => n.name)).toEqual(['This week', 'Last week']);
    expect((nodes[1].children as { topics: TimelineTopic[] }).topics[0].id).toBe('a');
  });
  it('an empty this-week is not shown', () => {
    const nodes = buildTimeline([topicOf('a', '2026-12-08')], '2026-12-16', 'en');
    expect(nodes.map((n) => n.name)).toEqual(['Last week']);
    expect(nodes[0].openByDefault).toBe(true);
    expect(nodes[0].id).toBe('week:2026-W50');
    expect(nodes[0].meta).toBe('7-13 Dec, 1 topic');
  });
  it('ISO week keys across a year boundary', () => {
    expect(isoWeekKey('2026-12-31')).toBe('2026-W53');
    expect(isoWeekKey('2027-01-01')).toBe('2026-W53');
    expect(isoWeekKey('2025-12-29')).toBe('2026-W01');
  });
});

describe('T22 period summaries', () => {
  const sum = (m: Record<string, string>): PeriodSummaries => ({ summaries: Object.fromEntries(Object.entries(m).map(([k, text]) => [k, { text, written: '2026-12-10' }])), problems: [] });
  const today = '2026-12-10';
  it('written text for closed periods, composed otherwise, current ones ignored', () => {
    const periods = sum({
      '2026-W50': 'WRITTEN this week', '2026-W49': 'WRITTEN last week', '2026-11': 'WRITTEN nov', '2026-10': 'WRITTEN oct', '2026-12': 'WRITTEN dec', '2026-Q4': 'WRITTEN q4', '2026': 'WRITTEN year',
    });
    const nodes = checkInvariants(sample, today, uiLocale(), periods);
    const by = (n: string): TimelineNode => nodes.find((x) => x.name === n) as TimelineNode;
    expect(by('This week').summary).not.toContain('WRITTEN');
    expect(by('Last week').summary).toBe('WRITTEN last week');
    expect(by('November').summary).toBe('WRITTEN nov');
    expect(by('October').summary).toBe('WRITTEN oct');
    expect(by('September').summary).not.toContain('WRITTEN');
  });
  it('current month, quarter and year never use their entry', () => {
    const topics = [topicOf('a', '2026-12-01'), topicOf('b', '2026-11-02'), topicOf('c', '2026-10-05'), topicOf('d', '2026-02-03')];
    const periods = sum({ '2026-12': 'X', '2026-Q4': 'X', '2026': 'X', '2026-11': 'WRITTEN nov' });
    const nodes = buildTimeline(topics, today, 'en', periods);
    expect(nodes.map((n) => n.summary).filter((s) => s === 'X')).toEqual([]);
    expect(nodes.find((n) => n.id === 'month:2026-11')?.summary).toBe('WRITTEN nov');
    const many = [topicOf('p', '2026-01-05'), topicOf('q', '2026-02-05'), topicOf('r', '2026-03-05'), topicOf('s', '2025-05-05')];
    const all = buildTimeline(many, today, 'en', sum({ '2026': 'X', '2026-Q1': 'WRITTEN q1', '2025': 'WRITTEN 2025' }));
    expect(all.map((n) => n.summary)).not.toContain('X');
    expect(all.find((n) => n.id === 'quarter:2026-Q1')?.summary).toBe('WRITTEN q1');
    const y = buildTimeline(many, '2027-03-01', 'en', sum({ '2026': 'WRITTEN 2026' }));
    expect(y.find((n) => n.id === 'year:2026')?.summary).toBe('WRITTEN 2026');
  });
  it('the up-to row is always composed; a clamped week falls back; a one-month quarter uses the month key', () => {
    const topics: TimelineTopic[] = [];
    for (let y = 2018; y <= 2026; y++) topics.push(topicOf(`y${y}`, `${y}-05-05`), topicOf(`z${y}`, `${y}-02-05`));
    const periods = sum({ '2020': 'X', '2021': 'X', '2022': 'X', '2023': 'X', '2018': 'X', '2019': 'X', '2024': 'X' });
    const nodes = buildTimeline(topics, '2026-12-10', 'en', periods);
    const up = nodes[nodes.length - 1];
    expect(up.kind).toBe('upTo');
    expect(up.summary).not.toBe('X');
    // clamped week: 28 Sep (Mon) - 4 Oct (Sun) split by the month boundary
    const monthTopics: TimelineTopic[] = [];
    for (let i = 0; i < 8; i++) monthTopics.push(topicOf(`m${i}`, i < 4 ? '2026-10-01' : `2026-10-${String(5 + i).padStart(2, '0')}`));
    const m = buildTimeline(monthTopics, '2026-12-10', 'en', sum({ '2026-W40': 'WRITTEN w40', '2026-W41': 'WRITTEN w41', '2026-10': 'WRITTEN oct' }));
    expect(m[0].summary).toBe('WRITTEN oct');
    const weeks = (m[0].children as { nodes: TimelineNode[] }).nodes;
    const clamped = weeks.find((w) => w.from === '2026-10-01') as TimelineNode;
    expect(clamped.name).toBe('1-4 Oct');
    expect(clamped.summary).not.toContain('WRITTEN');
    const whole = weeks.find((w) => w.from === '2026-10-05') as TimelineNode;
    expect(whole.name).toBe('5-11 Oct');
    expect(whole.summary).toBe('WRITTEN w41');
    // a quarter bucket with a single month is shown as that month with the month key
    const q = buildTimeline([topicOf('a', '2026-12-09'), topicOf('b', '2026-08-04'), topicOf('c', '2026-01-04')], '2026-12-10', 'en', sum({ '2026-08': 'WRITTEN aug', '2026-Q3': 'WRONG' }));
    expect(q.find((n) => n.id === 'month:2026-08')?.summary).toBe('WRITTEN aug');
  });
  it('Last week uses its ISO week key', () => {
    const nodes = buildTimeline([topicOf('a', '2026-12-02')], today, 'en', sum({ '2026-W49': 'WRITTEN w49' }));
    expect(nodes[0].summary).toBe('WRITTEN w49');
  });
});

describe('topicsFromChapters', () => {
  const entry = (id: string, time: string): ThreadEntry => ({ id, kind: 'assistant', author: 'x', text: '', time });
  const card = (over: Partial<ThreadCard>): ThreadCard => ({
    slug: 'a', title: 'A', schema: 'thread/2', theme: '', opened: '2026-11-01', updated: '2026-11-05', source: 'chat', summary: 'SUMMARY', whereItStands: 'WHERE', stillOpen: [], branches: '', links: [], words: 0, problems: [], ...over,
  });
  const chapter = (slug: string, segs: string[], c?: ThreadCard): Chapter => ({
    slug, title: slug.toUpperCase(), startEntryId: segs[0] ?? null, segments: segs, firstTime: '', lastTime: '', source: 'chat', ...(c ? { card: c } : {}),
  });
  const bf = (slug: string, over: Partial<BackfillChapter> = {}): BackfillChapter => ({ slug, title: slug, startEntryId: 'e1', source: 'backfill', ...over });

  it('dates, lines, resume links', () => {
    const entries = [entry('e1', '2026-11-03T10:00:00'), entry('e2', '2026-11-04T10:00:00'), entry('e3', '2026-11-09T10:00:00'), entry('e4', '2026-11-12T10:00:00')];
    const owners = new Map([['e1', 'a'], ['e2', 'a'], ['e3', 'b'], ['e4', 'a']]);
    const chapters = [
      chapter('a', ['e1', 'e4'], card({ slug: 'a', line: 'card line', lineAsOf: '2026-11-05', resumedFrom: 'gone', summary: 'SUMMARY' })),
      chapter('b', ['e3'], card({ slug: 'b', resumedFrom: 'a' })),
      chapter('c', [], card({ slug: 'c', opened: '2026-10-01', updated: '2026-10-03' })),
      chapter('d', [], card({ slug: 'd', opened: '', updated: '' })),
    ];
    const topics = topicsFromChapters(chapters, entries, owners, [bf('a', { line: 'backfill line', lineAsOf: '2026-11-01' }), bf('b', { line: 'bf b', lineAsOf: '2026-11-10' })]);
    expect(topics.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    const [a, b, c] = topics;
    expect([a.start, a.end]).toEqual(['2026-11-03', '2026-11-12']);
    expect(a.line).toBe('card line');
    expect(a.lineAsOf).toBe('2026-11-05');
    expect(a.resumedFrom).toBeUndefined();
    expect(b.line).toBe('bf b');
    expect(b.resumedFrom).toBe('a');
    expect([c.start, c.end, c.startEntryId]).toEqual(['2026-10-01', '2026-10-03', null]);
    expect(JSON.stringify(topics)).not.toMatch(/SUMMARY|WHERE/);
    expect(isLineStale(a)).toBe(true);
    expect(isLineStale(b)).toBe(false);
    expect(isLineStale(c)).toBe(false);
  });
  it('isLineStale exactly when end is after lineAsOf', () => {
    const t = (end: string, lineAsOf?: string, line = 'l') => ({ end, line, lineAsOf });
    expect(isLineStale(t('2026-11-10', '2026-11-10'))).toBe(false);
    expect(isLineStale(t('2026-11-11', '2026-11-10'))).toBe(true);
    expect(isLineStale(t('2026-11-11'))).toBe(false);
    expect(isLineStale({ end: '2026-11-11', lineAsOf: '2026-11-10' })).toBe(false);
  });
  it('orders topics', () => {
    const l = [topicOf('a', '2026-01-01', '2026-01-02', 'B'), topicOf('b', '2026-01-01', '2026-01-02', 'A'), topicOf('c', '2026-01-02', '2026-01-02', 'Z')].sort(compareTopics);
    expect(l.map((t) => t.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('labels with Italian content', () => {
  const ti = (id: string, title: string, start: string, end = start): TimelineTopic => ({ id, title, start, end, startEntryId: null });
  const topics = [
    ti('a', 'Prezzo della beta', '2026-12-09'),
    ti('b', 'Piano del rilascio', '2026-12-02'),
    ti('c', 'Nomi dei reparti', '2026-11-10'),
    ti('d', 'Regole della voce', '2026-11-11'),
    ti('e', 'Revisione del logo', '2026-11-12'),
    ti('f', 'Colori del marchio', '2026-10-05'),
  ];
  const written: PeriodSummaries = { summaries: { '2026-11': { text: 'Hai deciso i nomi e la voce.', written: '2026-12-01' } }, problems: [] };

  it('names, counts and fallback summaries are English; titles and written summaries stay as written', () => {
    const nodes = buildTimeline(topics, '2026-12-10', uiLocale(), written);
    expect(nodes.map((n) => n.name)).toEqual(['This week', 'Last week', 'November', 'October']);
    const nov = nodes[2];
    expect(nov.meta).toBe('3 topics');
    expect(nov.summary).toBe('Hai deciso i nomi e la voce.');
    expect(nodes[0].summary).toBe('You followed “Prezzo della beta”.');
    expect(nodes[1].summary).toBe('You followed “Piano del rilascio”.');
    expect(nodes[3].summary).toBe('You followed “Colori del marchio”.');
    const titles = (nov.children as { topics: TimelineTopic[] }).topics.map((x) => x.title);
    expect(titles).toEqual(['Revisione del logo', 'Regole della voce', 'Nomi dei reparti']);
  });
  it('the hidden-topics line is English', () => {
    expect(moreTopicsText(3)).toBe('and 3 more topics');
  });
});

describe('placement of a resumed topic', () => {
  const entry = (id: string, time: string): ThreadEntry => ({ id, kind: 'assistant', author: 'x', text: '', time });
  const card = (over: Partial<ThreadCard>): ThreadCard => ({
    slug: 'pricing', title: 'Pricing', schema: 'thread/2', theme: '', opened: '2026-11-10', updated: '2026-11-10', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 0, problems: [], ...over,
  });
  const chapter = (segs: string[], c: ThreadCard): Chapter => ({ slug: c.slug, title: c.title, startEntryId: segs[0] ?? null, segments: segs, firstTime: '', lastTime: '', source: 'chat', card: c });
  const today = '2026-12-16';
  const names = (topics: TimelineTopic[]): string[] => buildTimeline(topics, today, uiLocale()).map((n) => n.name);

  it('opened last month, updated today: placed this week, once', () => {
    const topics = topicsFromChapters([chapter([], card({ updated: '2026-12-16' }))], [], new Map(), []);
    expect(topics[0].start).toBe('2026-11-10');
    expect(topics[0].end).toBe('2026-12-16');
    const tree = buildTimeline(topics, today, uiLocale());
    expect(tree.map((n) => n.name)).toEqual(['This week']);
    expect(topicIdsInTree(tree)).toEqual(['pricing']);
  });
  it('opened last month, stale card, but a message today: placed this week', () => {
    const entries = [entry('e1', '2026-11-10T09:00:00'), entry('e2', '2026-12-16T09:00:00')];
    const owners = new Map([['e1', 'pricing'], ['e2', 'pricing']]);
    const topics = topicsFromChapters([chapter(['e1', 'e2'], card({}))], entries, owners, []);
    expect(names(topics)).toEqual(['This week']);
  });
  it('an untouched old topic stays in its old period', () => {
    const topics = topicsFromChapters([chapter([], card({ opened: '2026-10-02', updated: '2026-10-20' }))], [], new Map(), []);
    expect(names(topics)).toEqual(['October']);
  });
  it('a missing or invalid updated falls back to opened', () => {
    for (const updated of ['', 'not a date', '2026-13-45']) {
      const topics = topicsFromChapters([chapter([], card({ opened: '2026-11-10', updated }))], [], new Map(), []);
      expect([topics[0].start, topics[0].end]).toEqual(['2026-11-10', '2026-11-10']);
      expect(names(topics)).toEqual(['November']);
    }
  });
});
