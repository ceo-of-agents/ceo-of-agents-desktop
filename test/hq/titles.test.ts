import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseDecisionCards } from '../../src/main/hq/decisions';
import { parseTodo, parseWaiting, splitTitle } from '../../src/main/hq/parse';
import { loadHq, parseDecisionRecord, readDecisionRecord } from '../../src/main/hq/read';
import type { WaitingEntry, WaitingItem } from '../../src/shared/types';

const items = (es: WaitingEntry[]): WaitingItem[] => es.filter((e): e is WaitingItem => !('unparsed' in e));

describe('splitTitle', () => {
  it('takes a bold title followed by a colon', () => {
    expect(splitTitle('**Merge the login fix**: approve PR 4')).toEqual({ title: 'Merge the login fix', text: 'approve PR 4' });
    expect(splitTitle('**Only a title**:')).toEqual({ title: 'Only a title', text: '' });
  });
  it('leaves text without the exact form untouched', () => {
    for (const s of ['plain text', '**No colon** text', '**Colon:inside**: x', '**A * star**: x', '****: x', '**   **: x', `**${'x'.repeat(61)}**: x`, 'text **Late**: x', '**Glued**:x', '__Under__: x'])
      expect(splitTitle(s), s).toEqual({ text: s });
  });
  it('accepts a title of 60 characters', () => {
    const t60 = 'y'.repeat(60);
    expect(splitTitle(`**${t60}**: rest`)).toEqual({ title: t60, text: 'rest' });
  });
});

describe('parseWaiting titles', () => {
  const md = [
    '## Waiting on the CEO',
    '- ACME-A2 [high] {ok}: **Merge the login fix**: merge PR 4 (since 2026-01-02)',
    '- ACME-D3 [normal] {decide}: **Price for the beta**: decide the plan, see decision queue (since 2026-01-03)',
    '  - ACME-A4 [low] {do}: **Send the invoice**: to the client (since 2026-01-04)',
    '- ACME-A5 [normal] {ok}: an old line with no title (since 2026-01-05)',
    '- ACME-A6 [normal] {ok}: **Broken title text (since 2026-01-05)',
    '',
    '## Next',
  ].join('\n');
  const [a2, d3, a4, a5, a6] = items(parseWaiting(md));
  it('reads the title and leaves the rest as the text', () => {
    expect(a2).toMatchObject({ code: 'ACME-A2', title: 'Merge the login fix', text: 'merge PR 4', since: '2026-01-02' });
    expect(d3).toMatchObject({ code: 'ACME-D3', title: 'Price for the beta', text: 'decide the plan, see decision queue' });
  });
  it('reads it on a child too', () => {
    expect(a4).toMatchObject({ code: 'ACME-A4', parent: 'ACME-D3', title: 'Send the invoice', text: 'to the client' });
  });
  it('parses old lines exactly as before (no title key)', () => {
    expect(a5).toEqual({ code: 'ACME-A5', kind: 'A', urgency: 'normal', text: 'an old line with no title', since: '2026-01-05', escalate: false, action: 'ok' });
    expect('title' in a5).toBe(false);
    expect(a6.title).toBeUndefined();
    expect(a6.text).toBe('**Broken title text');
  });
  it('keeps a title when the escalate tag follows it', () => {
    const [x] = items(parseWaiting('## Waiting on the CEO\n- ACME-D9 [high] {decide}: **Sell the unit**: [escalate: holding] decide (since 2026-02-01)\n'));
    expect(x).toMatchObject({ title: 'Sell the unit', escalate: true });
  });
});

describe('parseTodo titles', () => {
  const [t3, t4] = items(parseTodo('## Open\n- ACME-T3 [normal]: **Call the bank**: ask about the card. Status: waiting (since 2026-03-01)\n- ACME-T4 [low]: plain todo\n\n## Done\n'));
  it('reads the title, then the status as before', () => {
    expect(t3).toMatchObject({ code: 'ACME-T3', title: 'Call the bank', text: 'ask about the card', status: 'waiting', since: '2026-03-01' });
  });
  it('leaves a line without a title unchanged', () => {
    expect(t4).toEqual({ code: 'ACME-T4', kind: 'T', urgency: 'low', text: 'plain todo', status: null, since: null, escalate: false, action: 'do' });
  });
});

describe('decision card title', () => {
  const md = '# Queue\n\n## ACME-D3: Which price?\n- title: Price for the beta\n- status: open\n- proposed_by: business\n\n### Context\nx\n\n## ACME-D4: No title here?\n- status: open\n\n### Context\n- title: not a field, it is context\n';
  it('exposes title, absent when the card has none', () => {
    const cards = parseDecisionCards(md);
    expect(cards.get('ACME-D3')?.title).toBe('Price for the beta');
    expect(cards.get('ACME-D3')?.proposedBy).toBe('business');
    expect(cards.get('ACME-D4')?.title).toBeUndefined();
    expect('title' in cards.get('ACME-D4')!).toBe(false);
  });
});

describe('loadHq: a D item takes its line title, else its card title', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-titles-'));
    fs.mkdirSync(path.join(dir, 'company'));
    fs.writeFileSync(
      path.join(dir, 'company', 'state.md'),
      '## Waiting on the CEO\n- ACME-D3 [normal] {decide}: **Line title**: decide (since 2026-01-10)\n- ACME-D4 [low] {decide}: decide the name (since 2026-01-11)\n- ACME-D5 [low] {decide}: no card at all (since 2026-01-11)\n\n## Next\n',
    );
    fs.writeFileSync(
      path.join(dir, 'company', 'decision-queue.md'),
      '## ACME-D3: q3\n- title: Card title 3\n\n### Options\n- (a) one\n- (b) two\n\n## ACME-D4: q4\n- title: Card title 4\n\n### Context\nc\n',
    );
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  it('prefers the line title, falls back to the card title, else none', () => {
    const by = Object.fromEntries(items(loadHq(dir).waiting).map((i) => [i.code, i]));
    expect(by['ACME-D3'].title).toBe('Line title');
    expect(by['ACME-D3'].card?.title).toBe('Card title 3');
    expect(by['ACME-D4'].title).toBe('Card title 4');
    expect(by['ACME-D4'].text).toBe('decide the name');
    expect(by['ACME-D5'].title).toBeUndefined();
  });
});

describe('parseDecisionRecord', () => {
  it('reads the heading title, the Summary line and the body', () => {
    const r = parseDecisionRecord('0002', '# 0002. Flat price for the beta\n\n- Date: 2026-01-05\n- Summary: One flat price for the beta.\n- Status: accepted\n\n## Context\nBecause.\n');
    expect(r.title).toBe('Flat price for the beta');
    expect(r.summary).toBe('One flat price for the beta.');
    expect(r.body).toBe('- Date: 2026-01-05\n- Status: accepted\n\n## Context\nBecause.');
  });
  it('has a null summary in an old record', () => {
    const r = parseDecisionRecord('0001', '---\nx: 1\n---\n# 0001. Old one\n\n- Date: 2025-12-01\n');
    expect(r).toMatchObject({ title: 'Old one', summary: null });
  });
});

describe('readDecisionRecord', () => {
  let tmp: string;
  let hq: string;
  const rec = (name: string, text = '# 0002. Flat price\n\n- Date: 2026-01-05\n- Summary: One price.\n\nBody.\n') => fs.writeFileSync(path.join(hq, 'decisions', name), text);
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-dec-'));
    hq = path.join(tmp, 'hq');
    fs.mkdirSync(path.join(hq, 'decisions'), { recursive: true });
    rec('0002-flat-price.md');
    fs.writeFileSync(path.join(tmp, 'secret.md'), '# 0009. Outside\n');
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('reads a valid record, by 1 to 6 digits padded to 4', () => {
    for (const n of ['2', '02', '0002', '000002']) expect(readDecisionRecord(hq, n), n).toMatchObject({ number: '0002', title: 'Flat price', summary: 'One price.' });
  });
  it('reads it when the hq folder itself is a link', () => {
    const link = path.join(tmp, 'hq-link');
    fs.symlinkSync(hq, link);
    expect(readDecisionRecord(link, '2')?.title).toBe('Flat price');
  });
  it('is null for a bad number', () => {
    for (const n of ['', 'a', '1a', '-1', '1234567', '1.5', '../x', '0002-flat-price', ' 2', '2\n'])
      expect(readDecisionRecord(hq, n), JSON.stringify(n)).toBeNull();
    for (const n of [undefined, 2, null, {}]) expect(readDecisionRecord(hq, n as unknown as string)).toBeNull();
  });
  it('is null for a missing record, a missing decisions folder or a missing hq', () => {
    expect(readDecisionRecord(hq, '3')).toBeNull();
    expect(readDecisionRecord(path.join(tmp, 'nohq'), '2')).toBeNull();
    fs.mkdirSync(path.join(tmp, 'bare'));
    expect(readDecisionRecord(path.join(tmp, 'bare'), '2')).toBeNull();
  });
  it('is null when the record is a link (to a file inside or outside)', () => {
    fs.symlinkSync(path.join(tmp, 'secret.md'), path.join(hq, 'decisions', '0009-out.md'));
    expect(readDecisionRecord(hq, '9')).toBeNull();
    fs.symlinkSync(path.join(hq, 'decisions', '0002-flat-price.md'), path.join(hq, 'decisions', '0005-inside.md'));
    expect(readDecisionRecord(hq, '5')).toBeNull();
  });
  it('is null when decisions/ is a link to a folder outside', () => {
    const hq2 = path.join(tmp, 'hq2');
    fs.mkdirSync(hq2);
    fs.mkdirSync(path.join(tmp, 'elsewhere'));
    fs.writeFileSync(path.join(tmp, 'elsewhere', '0002-x.md'), '# 0002. X\n');
    fs.symlinkSync(path.join(tmp, 'elsewhere'), path.join(hq2, 'decisions'));
    expect(readDecisionRecord(hq2, '2')).toBeNull();
  });
  it('is null for a directory with the right name and for a file that is not Markdown', () => {
    fs.mkdirSync(path.join(hq, 'decisions', '0007-dir.md'));
    expect(readDecisionRecord(hq, '7')).toBeNull();
    fs.writeFileSync(path.join(hq, 'decisions', '0008-note.txt'), '# 0008. T\n');
    expect(readDecisionRecord(hq, '8')).toBeNull();
  });
  it('is null over 256 KB and reads exactly 256 KB', () => {
    fs.writeFileSync(path.join(hq, 'decisions', '0003-big.md'), 'x'.repeat(256 * 1024 + 1));
    expect(readDecisionRecord(hq, '3')).toBeNull();
    fs.writeFileSync(path.join(hq, 'decisions', '0004-edge.md'), 'x'.repeat(256 * 1024));
    expect(readDecisionRecord(hq, '4')?.body).toHaveLength(256 * 1024);
  });
});
