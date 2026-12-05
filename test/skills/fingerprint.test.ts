import { describe, expect, it } from 'vitest';
import { fingerprintFiles, isIgnoredFile } from '../../src/main/skills/fingerprint';

const F = (path: string, text: string) => ({ path, bytes: Buffer.from(text) });

describe('fingerprint', () => {
  it('matches the independent test vector (path, NUL, length, NUL, bytes; sorted; .DS_Store ignored)', () => {
    // computed outside this code base with a few lines of Python using the same layout
    const files = [F('b/c.md', 'world\n'), F('a.txt', 'hello'), F('empty.txt', ''), F('.DS_Store', 'junk')];
    expect(fingerprintFiles(files)).toBe('sha256:f8c49ad463a7f6b444a4f6de531a7b33c792c9e14c19a09dee7333cea595e5f5');
  });
  it('an empty folder is the SHA-256 of nothing', () => {
    expect(fingerprintFiles([])).toBe('sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('the order of the input does not matter; Thumbs.db is ignored at any depth', () => {
    const a = [F('x', '1'), F('y/z', '2')];
    expect(fingerprintFiles([...a].reverse())).toBe(fingerprintFiles(a));
    expect(fingerprintFiles([...a, F('y/Thumbs.db', 'zzz')])).toBe(fingerprintFiles(a));
    expect(isIgnoredFile('a/b/.DS_Store')).toBe(true);
    expect(isIgnoredFile('a/b/.DS_Store.txt')).toBe(false);
  });
  it('a change in a path, a byte or the split between files changes it', () => {
    const base = fingerprintFiles([F('a', 'xy')]);
    expect(fingerprintFiles([F('b', 'xy')])).not.toBe(base);
    expect(fingerprintFiles([F('a', 'xz')])).not.toBe(base);
    expect(fingerprintFiles([F('a', 'x'), F('b', 'y')])).not.toBe(base);
  });
});
