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

describe('the licence texts shipped with the Windows Python', () => {
  const text = (name: string) => readFileSync(join(__dirname, '..', '..', 'assets', 'licenses', name), 'utf8');
  const additional = text('python-additional-software.txt');
  /** The files the CPython section only points to, and the lines of theirs that must be here. */
  const pointed: Record<string, string[]> = {
    '../Modules/expat/COPYING': [
      'Copyright (c) 1998-2000 Thai Open Source Software Center Ltd and Clark Cooper\nCopyright (c) 2001-2025 Expat maintainers',
      'Permission is hereby granted, free of charge, to any person obtaining\na copy of this software',
      'The above copyright notice and this permission notice shall be included\nin all copies or substantial portions of the Software.',
      'SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
    ],
  };

  it('holds the licences of HACL*, libmpdec and expat', () => {
    for (const line of [
      'Copyright (c) 2016-2022 INRIA, CMU and Microsoft Corporation',
      'Permission is hereby granted, free of charge, to any person obtaining a copy',
      'THIS SOFTWARE IS PROVIDED BY THE AUTHOR AND CONTRIBUTORS ``AS IS\'\' AND',
      ...Object.values(pointed).flat(),
    ])
      expect(additional.replaceAll('\r\n', '\n')).toContain(line);
  });

  it('has the text of every file the published section only points to', () => {
    const targets = [...text('python-incorporated-software.txt').matchAll(/^\.\. (?:literalinclude|include):: (\S+)/gm)].map((m) => m[1]);
    expect(targets).toEqual(Object.keys(pointed));
    for (const target of targets) expect(additional).toContain(target.replace('../', ''));
  });
});
