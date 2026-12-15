import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classify } from '../../src/main/hq/watch';
import { readPeriodSummaries } from '../../src/main/hq/period-summaries';
import { readThreadCards } from '../../src/main/hq/threads';

let tmp: string;
let hq: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-periods-'));
  hq = path.join(tmp, 'hq');
  fs.mkdirSync(path.join(hq, 'company', 'threads'), { recursive: true });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const dir = () => path.join(hq, 'company', 'threads');
const file = () => path.join(dir(), 'period-summaries.json');
const GOOD = JSON.stringify({ schema: 'periods/1', summaries: { '2026-W49': { text: 'Pricing settled.', written: '2026-12-08' }, bad: { text: '', written: '2026-12-08' } } });

describe('readPeriodSummaries', () => {
  it('a missing file (or folder) is normal', () => {
    expect(readPeriodSummaries(hq)).toEqual({ summaries: {}, problems: [] });
    fs.rmSync(path.join(hq, 'company'), { recursive: true });
    expect(readPeriodSummaries(hq).problems).toEqual([]);
  });

  it('reads valid entries and reports a bad one', () => {
    fs.writeFileSync(file(), GOOD);
    const r = readPeriodSummaries(hq);
    expect(Object.keys(r.summaries)).toEqual(['2026-W49']);
    expect(r.problems).toEqual([{ code: 'badPeriodSummary', key: 'bad' }]);
  });

  it('unknown schema, invalid JSON, empty file, over the cap: badPeriodsFile', () => {
    for (const text of [JSON.stringify({ schema: 'periods/9', summaries: {} }), '{nope', '', '[]', ' '.repeat(64 * 1024 + 1)]) {
      fs.writeFileSync(file(), text);
      const r = readPeriodSummaries(hq);
      expect(r.problems).toEqual([{ code: 'badPeriodsFile' }]);
      expect(Object.keys(r.summaries)).toEqual([]);
    }
  });

  it('a folder in place of the file is badPeriodsFile', () => {
    fs.mkdirSync(file());
    expect(readPeriodSummaries(hq).problems).toEqual([{ code: 'badPeriodsFile' }]);
  });

  it('a symlink in place of the file is never followed', () => {
    const target = path.join(tmp, 'outside.json');
    fs.writeFileSync(target, GOOD);
    fs.symlinkSync(target, file());
    const r = readPeriodSummaries(hq);
    expect(r.problems).toEqual([{ code: 'badPeriodsFile' }]);
    expect(Object.keys(r.summaries)).toEqual([]);
  });

  it('a linked threads folder is not followed', () => {
    const outside = path.join(tmp, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'period-summaries.json'), GOOD);
    fs.rmSync(dir(), { recursive: true });
    fs.symlinkSync(outside, dir());
    expect(Object.keys(readPeriodSummaries(hq).summaries)).toEqual([]);
  });

  it('never writes: bytes, mtime and the folder stay as they were', () => {
    fs.writeFileSync(file(), GOOD);
    const old = new Date('2026-12-01T10:00:00Z');
    fs.utimesSync(file(), old, old);
    const before = { bytes: fs.readFileSync(file()), mtime: fs.statSync(file()).mtimeMs, names: fs.readdirSync(dir()) };
    readPeriodSummaries(hq);
    readPeriodSummaries(hq);
    expect(fs.readFileSync(file()).equals(before.bytes)).toBe(true);
    expect(fs.statSync(file()).mtimeMs).toBe(before.mtime);
    expect(fs.readdirSync(dir())).toEqual(before.names);
  });

  it('the watcher maps the file to threads, and the card reader ignores it', () => {
    expect(classify('company/threads/period-summaries.json')).toBe('threads');
    fs.writeFileSync(file(), GOOD);
    expect(readThreadCards(hq)).toEqual([]);
  });
});
