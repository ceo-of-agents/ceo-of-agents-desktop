// Every translation in src/shared/strings: the same keys as en.json, the same {placeholders}, its own name.
// The folder is read here, so a new language file is checked with no change to this test.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localesModuleSource } from '../scripts/locales-plugin.mjs';

const dir = 'src/shared/strings';
const read = (file: string): Record<string, string> => JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, string>;
const placeholders = (s: string): string => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join(',');
// A language with more plural forms than en may add `<base>.<category>` when en has `<base>.many`.
const PLURAL = /^(.+)\.(zero|one|two|few|many|other)$/;
const pluralBase = (key: string, source: Record<string, string>): string | null => {
  const m = PLURAL.exec(key);
  return m && `${m[1]}.many` in source ? `${m[1]}.many` : null;
};
export const extraKeys = (table: Record<string, string>, source: Record<string, string>): string[] =>
  Object.keys(table).filter((k) => !(k in source) && pluralBase(k, source) === null);
export const badPlaceholders = (table: Record<string, string>, source: Record<string, string>): string[] =>
  Object.keys(table).filter((k) => {
    const ref = k in source ? k : pluralBase(k, source);
    return ref !== null && typeof table[k] === 'string' && placeholders(table[k]) !== placeholders(source[ref]);
  });
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
const en = read('en.json');

describe('locale files', () => {
  it('has the English source, named by a BCP 47 code', () => {
    expect(files).toContain('en.json');
    for (const f of files) expect(f, 'file name is a language code like it or pt-BR').toMatch(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*\.json$/);
    expect(en['language.name']).toBe('English');
  });
  for (const f of files.filter((x) => x !== 'en.json')) {
    describe(f, () => {
      const table = read(f);
      it('has its own name', () => {
        expect(typeof table['language.name'] === 'string' && table['language.name'].trim() !== '').toBe(true);
      });
      it('has exactly the keys of en.json (no missing, no extra)', () => {
        expect(Object.keys(en).filter((k) => !(k in table)), 'missing').toEqual([]);
        expect(extraKeys(table, en), 'extra').toEqual([]);
      });
      it('uses the same {placeholders} as en.json for every key', () => {
        expect(badPlaceholders(table, en)).toEqual([]);
      });
      it('has no empty text where English has some', () => {
        expect(Object.keys(table).filter((k) => table[k].trim() === '' && (en[k] ?? '').trim() !== '')).toEqual([]);
      });
    });
  }
});

describe('extra plural forms', () => {
  const source = { 'n.one': '{count} item', 'n.many': '{count} items', 'x.one': 'a' };
  it('allows <base>.few when en has <base>.many', () => {
    expect(extraKeys({ 'n.one': 'a', 'n.few': 'b', 'n.many': 'c' }, source)).toEqual([]);
  });
  it('rejects <base>.few without <base>.many in en', () => {
    expect(extraKeys({ 'x.few': 'b' }, source)).toEqual(['x.few']);
  });
  it('rejects an unrelated extra key', () => {
    expect(extraKeys({ 'other.key': 'b' }, source)).toEqual(['other.key']);
  });
  it('compares an extra plural key with <base>.many placeholders', () => {
    expect(badPlaceholders({ 'n.few': '{count} elementy' }, source)).toEqual([]);
    expect(badPlaceholders({ 'n.few': '{num} elementy' }, source)).toEqual(['n.few']);
  });
});

describe('finding the locale files for the bundlers', () => {
  it('lists every file except English in the virtual module', () => {
    const mod = localesModuleSource();
    const m = /^export default (.*);$/s.exec(mod);
    const tables = JSON.parse(m?.[1] ?? '{}') as Record<string, unknown>;
    expect(Object.keys(tables).sort()).toEqual(files.filter((f) => f !== 'en.json').map((f) => f.replace(/\.json$/, '')).sort());
  });
});
