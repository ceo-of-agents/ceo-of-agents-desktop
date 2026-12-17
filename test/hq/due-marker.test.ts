import { describe, expect, it } from 'vitest';
import { parseTodo, parseWaiting } from '../../src/main/hq/parse';
import type { WaitingItem } from '../../src/shared/types';

const state = `## Waiting on the CEO
- ACME-A1 [normal] {ok}: **Fix the login bug**: approve the fix (due 2026-01-20) (since 2026-01-14; by engineering)
- ACME-A2 [normal] {ok}: **Month**: pick a plan (due 2026-02) (since 2026-01-15)
- ACME-A3 [low] {do}: **Quarter**: send the form (due 2026-Q2) (since 2026-01-16)
- ACME-A4 [low] {do}: **Year**: renew the domain (due 2027) (since 2026-01-17)
- ACME-A5 [low] {do}: **Plain**: no marker here (since 2026-01-18)
- ACME-A6 [low] {do}: **Bad quarter**: odd (due 2026-Q5) (since 2026-01-19)
- ACME-A7 [low] {do}: **Bad month**: odd (due 2026-13) (since 2026-01-20)

## Next
`;

describe('parseWaiting due marker', () => {
  const items = parseWaiting(state).filter((i): i is WaitingItem => !('unparsed' in i));
  const by = (code: string) => items.find((i) => i.code === code)!;
  it('reads a day, with the owner marker, and keeps text and title clean', () => {
    expect(by('ACME-A1')).toMatchObject({ due: '2026-01-20', owner: 'engineering', title: 'Fix the login bug', text: 'approve the fix', since: '2026-01-14' });
  });
  it('reads a month, a quarter and a year', () => {
    expect(by('ACME-A2')).toMatchObject({ due: '2026-02', text: 'pick a plan', since: '2026-01-15' });
    expect(by('ACME-A3')).toMatchObject({ due: '2026-Q2', text: 'send the form' });
    expect(by('ACME-A4')).toMatchObject({ due: '2027', text: 'renew the domain' });
  });
  it('has no due key without a marker', () => {
    expect('due' in by('ACME-A5')).toBe(false);
    expect(by('ACME-A5').text).toBe('no marker here');
  });
  it('leaves a malformed marker in the text and sets no due', () => {
    expect('due' in by('ACME-A6')).toBe(false);
    expect(by('ACME-A6').text).toBe('odd (due 2026-Q5)');
    expect('due' in by('ACME-A7')).toBe(false);
    expect(by('ACME-A7').text).toBe('odd (due 2026-13)');
  });
});

const todo = `## Open
- ACME-T1 [high]: **Review the vendor contract**: Review the vendor contract #admin. Status: waiting on Legal (due 2026-01-20) (since 2026-01-10)
- ACME-T2 [normal]: **Call back**: Call the supplier (due 2026-Q1) (since 2026-01-11)
- ACME-T3 [normal]: **Plain**: Water the plants. Status: done soon (since 2026-01-12)

## Done
`;

describe('parseTodo due marker', () => {
  const items = parseTodo(todo).filter((i): i is WaitingItem => !('unparsed' in i));
  const by = (code: string) => items.find((i) => i.code === code)!;
  it('strips the marker before the Status step', () => {
    expect(by('ACME-T1')).toMatchObject({ due: '2026-01-20', status: 'waiting on Legal', text: 'Review the vendor contract #admin', since: '2026-01-10' });
  });
  it('reads a marker with no status', () => {
    expect(by('ACME-T2')).toMatchObject({ due: '2026-Q1', status: null, text: 'Call the supplier' });
  });
  it('has no due key without a marker', () => {
    expect('due' in by('ACME-T3')).toBe(false);
    expect(by('ACME-T3').status).toBe('done soon');
  });
});
