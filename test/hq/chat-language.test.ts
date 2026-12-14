import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readChatLanguage } from '../../src/main/hq/read';

let hq: string;
beforeEach(() => {
  hq = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-lang-'));
});
afterEach(() => fs.rmSync(hq, { recursive: true, force: true }));

describe('readChatLanguage', () => {
  it('reads language.chat from org.yaml', () => {
    fs.writeFileSync(path.join(hq, 'org.yaml'), 'id: x\nlanguage:\n  chat: it\n  files: en\n');
    expect(readChatLanguage(hq)).toBe('it');
  });
  it('is null when the file, the key or the value is missing', () => {
    expect(readChatLanguage(hq)).toBeNull();
    fs.writeFileSync(path.join(hq, 'org.yaml'), 'id: x\n');
    expect(readChatLanguage(hq)).toBeNull();
    fs.writeFileSync(path.join(hq, 'org.yaml'), 'id: x\nlanguage:\n  chat: ""\n');
    expect(readChatLanguage(hq)).toBeNull();
  });
});
