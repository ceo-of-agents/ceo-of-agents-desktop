import { describe, expect, it, vi } from 'vitest';
import { applyBadgeCount, sanitizeBadgeCount } from '../src/main/badge';

describe('app badge', () => {
  it('keeps whole numbers from 0 to 99 and turns anything else into 0', () => {
    expect([2, 0, -1, 1.5, 250, '3', NaN, undefined].map(sanitizeBadgeCount)).toEqual([2, 0, 0, 0, 99, 0, 0, 0]);
  });
  it('sets the badge on the app', () => {
    const app = { setBadgeCount: vi.fn(() => true) };
    applyBadgeCount(app, 3);
    applyBadgeCount(app, 'x');
    expect(app.setBadgeCount.mock.calls).toEqual([[3], [0]]);
  });
});
