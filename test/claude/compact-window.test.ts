import { describe, expect, it } from 'vitest';
import { COMPACT_WINDOW_ENV, compactWindowEnv } from '../../src/main/claude/compact-window';

describe('compactWindowEnv', () => {
  it('is empty when the renewal limit is 0 (never) or not a positive number', () => {
    expect(compactWindowEnv(0, {})).toEqual({});
    expect(compactWindowEnv(-1, {})).toEqual({});
    expect(compactWindowEnv(Number.NaN, {})).toEqual({});
  });

  it('is the limit plus 33000, never under 100000', () => {
    expect(compactWindowEnv(50_000, {})).toEqual({ [COMPACT_WINDOW_ENV]: '100000' });
    expect(compactWindowEnv(100_000, {})).toEqual({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '133000' });
    expect(compactWindowEnv(150_000, {})).toEqual({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '183000' });
    expect(compactWindowEnv(400_000, {})).toEqual({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '433000' });
  });

  it('leaves the user their own choice: any of the three variables in the app env gives nothing', () => {
    for (const k of ['CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT']) {
      expect(compactWindowEnv(100_000, { [k]: '1' })).toEqual({});
      expect(compactWindowEnv(100_000, { [k]: '' })).toEqual({});
    }
    expect(compactWindowEnv(100_000, { SOMETHING_ELSE: '1' })).toEqual({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '133000' });
  });
});
