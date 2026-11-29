import { describe, expect, it } from 'vitest';
import { isWindows } from '../../src/renderer/platform';

describe('isWindows', () => {
  it('reads the platform or the user agent', () => {
    expect(isWindows({ platform: 'Win32', userAgent: '' })).toBe(true);
    expect(isWindows({ platform: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).toBe(true);
    expect(isWindows({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)' })).toBe(false);
  });
});
