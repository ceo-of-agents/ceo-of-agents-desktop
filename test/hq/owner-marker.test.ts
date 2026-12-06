import { describe, expect, it } from 'vitest';
import { parseWaiting } from '../../src/main/hq/parse';
import type { WaitingItem } from '../../src/shared/types';

const state = `## Waiting on the CEO
- ACME-A1 [normal] {ok}: **Merge the login fix**: merge the pull request (since 2026-12-01; by engineering)
- ACME-A2 [normal] {ok}: **Ship it**: publish the build (since 2026-12-02 ;  BY   CoS )
- ACME-A3 [normal] {ok}: **Plain**: no marker here (since 2026-12-03)
- ACME-A4 [low] {do}: **Odd**: unknown owner kept raw (since 2026-12-04; by The Legal Team)
- ACME-A5 [low] {do}: **Empty**: nothing after by (since 2026-12-05; by )
- ACME-A6 [low] {do}: no title, says by engineering in free text (since 2026-12-06)

## Next
`;

describe('parseWaiting owner marker', () => {
  const items = parseWaiting(state).filter((i): i is WaitingItem => !('unparsed' in i));
  const by = (code: string) => items.find((i) => i.code === code)!;
  it('reads a lowercase marker and keeps title, text and since clean', () => {
    expect(by('ACME-A1')).toMatchObject({ owner: 'engineering', title: 'Merge the login fix', text: 'merge the pull request', since: '2026-12-01' });
  });
  it('tolerates extra spaces and any case, keeping the raw value', () => {
    expect(by('ACME-A2')).toMatchObject({ owner: 'CoS', text: 'publish the build', since: '2026-12-02' });
  });
  it('parses a line without a marker as before, with no owner field', () => {
    expect(by('ACME-A3')).toMatchObject({ text: 'no marker here', since: '2026-12-03' });
    expect('owner' in by('ACME-A3')).toBe(false);
  });
  it('keeps an unknown value raw and ignores an empty one', () => {
    expect(by('ACME-A4').owner).toBe('The Legal Team');
    expect('owner' in by('ACME-A5')).toBe(false);
    expect(by('ACME-A5')).toMatchObject({ text: 'nothing after by', since: '2026-12-05' });
  });
  it('never reads an owner from free text', () => {
    expect('owner' in by('ACME-A6')).toBe(false);
  });
});
