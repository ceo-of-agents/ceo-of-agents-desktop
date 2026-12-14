import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/shared/timeline';
import { autoOpenChild, chainFor, chatWidth, defaultOpenIds, inertProps, timelineMode } from '../../src/renderer/timeline-logic';
import { isMac } from '../../src/renderer/platform';

describe('timelineMode', () => {
  it('docks from 992 with the side panel closed and from 1292 with it open', () => {
    expect(timelineMode(991, false)).toBe('overlay');
    expect(timelineMode(992, false)).toBe('docked');
    expect(timelineMode(1291, true)).toBe('overlay');
    expect(timelineMode(1292, true)).toBe('docked');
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
    expect(chatWidth(1440, false, false, 'docked')).toBe(1312);
    expect(chatWidth(1440, false, true, 'docked')).toBe(1008);
    expect(chatWidth(1280, false, false, 'docked')).toBe(1152);
    expect(chatWidth(1280, false, true, 'docked')).toBe(848);
  });
  it('narrows by 304 px when the panel opens, and not at all when it floats', () => {
    expect(chatWidth(1440, false, false, 'docked') - chatWidth(1440, false, true, 'docked')).toBe(304);
    expect(chatWidth(960, false, true, 'overlay')).toBe(chatWidth(960, false, false, 'overlay'));
  });
  it('keeps at least 560 px beside a docked panel', () => {
    for (const w of [992, 1100, 1292, 1440]) for (const side of [false, true]) if (timelineMode(w, side) === 'docked') expect(chatWidth(w, side, true, 'docked')).toBeGreaterThanOrEqual(560);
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
