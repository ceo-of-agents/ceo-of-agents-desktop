// The versions of results last shown beside the chat: per org, capped, and a file written two ways is one.
import { describe, expect, it } from 'vitest';
import { markResultSeen, SEEN_KEPT, seenResult } from '../../src/renderer/result-seen';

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
