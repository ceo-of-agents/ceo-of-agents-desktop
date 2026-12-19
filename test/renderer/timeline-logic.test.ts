import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/shared/timeline';
import { autoOpenChild, chainFor, chatWidth, defaultOpenIds, inertProps, jumpTop, planJump, railPress, READING_OFFSET, timelineMode, topicInView } from '../../src/renderer/timeline-logic';
import { isMac } from '../../src/renderer/platform';

describe('timelineMode', () => {
  it('docks from 1064 with the side panel closed and from 1364 with it open', () => {
    expect(timelineMode(1063, false)).toBe('overlay');
    expect(timelineMode(1064, false)).toBe('docked');
    expect(timelineMode(1363, true)).toBe('overlay');
    expect(timelineMode(1364, true)).toBe('docked');
  });
  it('matches the reference windows', () => {
    expect(timelineMode(1440, false)).toBe('docked');
    expect(timelineMode(1280, true)).toBe('overlay');
    expect(timelineMode(1100, false)).toBe('docked');
    expect(timelineMode(960, false)).toBe('overlay');
  });
});

describe('chatWidth', () => {
  it('gives the reference widths with the side panel closed', () => {
    expect(chatWidth(1440, false, false, 'docked')).toBe(1296);
    expect(chatWidth(1440, false, true, 'docked')).toBe(936);
    expect(chatWidth(1280, false, false, 'docked')).toBe(1136);
    expect(chatWidth(1280, false, true, 'docked')).toBe(776);
  });
  it('narrows by 360 px when the panel opens, and not at all when it floats', () => {
    expect(chatWidth(1440, false, false, 'docked') - chatWidth(1440, false, true, 'docked')).toBe(360);
    expect(chatWidth(960, false, true, 'overlay')).toBe(chatWidth(960, false, false, 'overlay'));
  });
  it('keeps at least 560 px beside a docked panel', () => {
    for (const w of [1048, 1100, 1348, 1440]) for (const side of [false, true]) if (timelineMode(w, side) === 'docked') expect(chatWidth(w, side, true, 'docked')).toBeGreaterThanOrEqual(560);
  });
});

describe('open chain and defaults', () => {
  const topics = [
    { id: 'a', title: 'A', start: '2026-12-08', end: '2026-12-09', startEntryId: null },
    { id: 'b', title: 'B', start: '2026-11-03', end: '2026-11-04', startEntryId: null },
  ];
  const nodes = buildTimeline(topics, '2026-12-10', 'en');
  it('finds the rows that hold a topic', () => {
    expect(chainFor(nodes, 'a').ids).toHaveLength(1);
    expect(chainFor(nodes, 'a').hidden).toBe(false);
    expect(chainFor(nodes, 'zzz').ids).toEqual([]);
    expect(chainFor(nodes, null).ids).toEqual([]);
  });
  it('opens the row with the newest topic by default', () => {
    expect(defaultOpenIds(nodes)).toEqual([nodes[0].id]);
    expect(autoOpenChild(nodes[0])).toBeNull();
  });
  it('writes inert as an empty attribute only when on', () => {
    expect(inertProps(true)).toEqual({ inert: '' });
    expect(inertProps(false)).toEqual({});
  });
  it('knows macOS from the platform string', () => {
    expect(isMac({ platform: 'MacIntel' })).toBe(true);
    expect(isMac({ platform: 'Win32' })).toBe(false);
  });
});

describe('topicInView', () => {
  const owners = new Map([['a', 'one'], ['b', 'one'], ['c', 'two'], ['d', 'two']]);
  const of = (id: string) => owners.get(id);
  const rows = [{ id: 'a', bottom: 100 }, { id: 'b', bottom: 300 }, { id: 'c', bottom: 500 }, { id: 'd', bottom: 700 }];
  it('reads 61 px under the top of the box: the line, the gap and one pixel', () => {
    expect(READING_OFFSET).toBe(61);
  });
  it('takes the owner of the first message whose bottom passes the reading line', () => {
    expect(topicInView(rows, 61, of)).toBe('one');
    expect(topicInView(rows, 299, of)).toBe('one');
    expect(topicInView(rows, 300, of)).toBe('two'); // a bottom edge exactly on the line has not passed it
    expect(topicInView(rows, 450, of)).toBe('two');
  });
  it('counts the last row when every row ends above the line', () => {
    expect(topicInView(rows, 5000, of)).toBe('two');
  });
  it('gives an unowned message the nearest earlier owner, else the nearest later one', () => {
    const sparse = new Map([['b', 'one'], ['d', 'two']]);
    const o = (id: string) => sparse.get(id);
    expect(topicInView(rows, 61, o)).toBe('one'); // a has none and nothing is before it: the next owner
    expect(topicInView(rows, 450, o)).toBe('one'); // c has none: b before it
    expect(topicInView(rows, 650, o)).toBe('two');
  });
  it('returns null for no rows or no owner at all', () => {
    expect(topicInView([], 61, of)).toBeNull();
    expect(topicInView(rows, 61, () => undefined)).toBeNull();
  });
});

describe('jump maths', () => {
  it('puts the message 24 px under the 36 px line, and never above the top', () => {
    expect(jumpTop(1000, true)).toBe(940);
    expect(jumpTop(1000, false)).toBe(976);
    expect(jumpTop(40, true)).toBe(0);
    expect(jumpTop(0, false)).toBe(0);
  });
  it('glides a short distance', () => {
    expect(planJump({ current: 0, targetOffset: 1000, lineShown: true, reducedMotion: false })).toEqual({ first: null, top: 940, behavior: 'smooth' });
    expect(planJump({ current: 940 - 1500, targetOffset: 1000, lineShown: true, reducedMotion: false }).first).toBeNull(); // exactly 1500 away
  });
  it('first jumps to 700 px from the target when it is over 1500 px away, from either side', () => {
    expect(planJump({ current: 0, targetOffset: 5000, lineShown: true, reducedMotion: false })).toEqual({ first: 4240, top: 4940, behavior: 'smooth' });
    expect(planJump({ current: 20000, targetOffset: 5000, lineShown: true, reducedMotion: false })).toEqual({ first: 5640, top: 4940, behavior: 'smooth' });
  });
  it('moves once and instantly under reduced motion', () => {
    expect(planJump({ current: 0, targetOffset: 5000, lineShown: true, reducedMotion: true })).toEqual({ first: null, top: 4940, behavior: 'auto' });
    expect(planJump({ current: 0, targetOffset: 1000, lineShown: false, reducedMotion: true })).toEqual({ first: null, top: 976, behavior: 'auto' });
  });
});

describe('railPress', () => {
  it('does nothing for a press on the empty column, open or closed', () => {
    expect(railPress(undefined, false)).toEqual({ kind: 'none' });
    expect(railPress(undefined, true)).toEqual({ kind: 'none' });
  });
  it('a date opens the closed panel at that period, and takes the open panel there', () => {
    expect(railPress('w-2026-01-05', false)).toEqual({ kind: 'open', periodId: 'w-2026-01-05' });
    expect(railPress('w-2026-01-05', true)).toEqual({ kind: 'goto', periodId: 'w-2026-01-05' });
  });
});
