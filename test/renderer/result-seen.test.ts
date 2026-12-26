// The versions of results last shown beside the chat: per org, capped, and a file written two ways is one.
import { describe, expect, it } from 'vitest';
import { CLOSED_KEPT, closedResults, fileVersion, markResultClosed, markResultSeen, markShown, SEEN_KEPT, seenResult, SHOWN_KEPT, SHOWN_VERSIONS, shownRecord } from '../../src/renderer/result-seen';

const store = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
};

describe('seen results', () => {
  it('keeps the latest version per org and file', () => {
    const s = store();
    markResultSeen('a', 'docs/my%20plan.md', '1', s);
    markResultSeen('a', './docs/my plan.md', '2', s);
    expect(seenResult('a', 'docs/my plan.md', s)).toBe('2');
    expect(seenResult('b', 'docs/my plan.md', s)).toBeNull();
  });

  it('drops the oldest beyond the cap, and reads a broken value as nothing', () => {
    const s = store();
    for (let i = 0; i <= SEEN_KEPT; i++) markResultSeen('a', `f${i}.md`, 'v', s);
    expect(seenResult('a', 'f0.md', s)).toBeNull();
    expect(seenResult('a', 'f1.md', s)).toBe('v');
    s.setItem('coa.resultSeen.a', '{nope');
    expect(seenResult('a', 'f1.md', s)).toBeNull();
  });
});

describe('shown and closed results', () => {
  const v = (version: string, fileId = 'f') => ({ fileId, version });

  it('keeps the first answer of each version, per org', () => {
    const s = store();
    expect(markShown('a', v('1'), 'first', s)).toBe(true);
    expect(markShown('a', v('1'), 'second', s)).toBe(true);
    markShown('a', v('2'), 'second', s);
    expect(Object.fromEntries(shownRecord('a', s)!.get('f')!)).toEqual({ 1: 'first', 2: 'second' });
    expect(shownRecord('b', s)!.size).toBe(0);
  });

  it('knows a version only with the file, its time and its size', () => {
    expect(fileVersion({ fileId: 'f', changedAt: 't', size: 0 })).toEqual(v('t 0'));
    for (const view of [{ changedAt: 't', size: 1 }, { fileId: 'f', changedAt: null, size: 1 }, { fileId: 'f', changedAt: 't', size: null }]) expect(fileVersion(view)).toBeNull();
  });

  it('caps files, versions and closed files', () => {
    const s = store();
    for (let i = 0; i <= SHOWN_VERSIONS; i++) markShown('a', v(String(i)), 'e', s);
    expect(shownRecord('a', s)!.get('f')!.has('0')).toBe(false);
    for (let i = 0; i < SHOWN_KEPT; i++) markShown('a', v('1', `f${i}`), 'e', s);
    expect(shownRecord('a', s)!.has('f')).toBe(false);
    for (let i = 0; i <= CLOSED_KEPT; i++) markResultClosed('a', `f${i}`, s);
    expect(closedResults('a', s)!.has('f0')).toBe(false);
    expect(closedResults('a', s)!.has(`f${CLOSED_KEPT}`)).toBe(true);
  });

  it('says when it cannot be read or written, and leaves the old record of seen versions as it was', () => {
    const s = store();
    s.setItem('coa.resultSeen.a', JSON.stringify([['plan.md', '1']]));
    markShown('a', v('1'), 'e', s);
    expect(seenResult('a', 'plan.md', s)).toBe('1');
    s.setItem('coa.resultShown.a', '{nope');
    expect(shownRecord('a', s)).toBeNull();
    expect(markShown('a', v('1'), 'e', s)).toBe(false);
    expect(shownRecord('a', s)!.get('f')!.get('1')).toBe('e');
    const full = { getItem: () => null, setItem: () => { throw new Error('full'); } };
    expect(markShown('a', v('1'), 'e', full)).toBe(false);
    expect(closedResults('a', { ...full, getItem: () => { throw new Error('blocked'); } })).toBeNull();
  });
});
