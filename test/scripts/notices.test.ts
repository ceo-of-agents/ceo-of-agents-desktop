import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyNotices } from '../../scripts/notices.mjs';

describe('copyNotices', () => {
  let root: string;
  let target: string;
  const read = (name: string) => readFileSync(join(target, name), 'utf8');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'coa-notices-root-'));
    target = mkdtempSync(join(tmpdir(), 'coa-notices-app-'));
    writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'notices');
    writeFileSync(join(root, 'LICENSE'), 'own licence');
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  });

  it('copies the notices and the licence under its own name', () => {
    writeFileSync(join(target, 'LICENSE'), 'electron licence');
    copyNotices(target, root);
    expect(read('THIRD_PARTY_NOTICES.md')).toBe('notices');
    expect(read('LICENSE-CEO-of-Agents.txt')).toBe('own licence');
    expect(read('LICENSE')).toBe('electron licence');
  });

  it.each(['THIRD_PARTY_NOTICES.md', 'LICENSE'])('throws when %s is missing', (name) => {
    rmSync(join(root, name));
    expect(() => copyNotices(target, root)).toThrow(`${name} is missing`);
  });

  it.each(['THIRD_PARTY_NOTICES.md', 'LICENSE-CEO-of-Agents.txt'])('does not overwrite an existing %s', (name) => {
    writeFileSync(join(target, name), 'already there');
    expect(() => copyNotices(target, root)).toThrow('is not overwritten');
    expect(read(name)).toBe('already there');
  });

  it('finds the files of this repository by default', () => {
    copyNotices(target);
    expect(readdirSync(target).sort()).toEqual(['LICENSE-CEO-of-Agents.txt', 'THIRD_PARTY_NOTICES.md']);
  });
});
