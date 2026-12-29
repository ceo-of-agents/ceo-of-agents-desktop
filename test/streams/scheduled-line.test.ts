// The app's own line of a scheduled task is still its own when its since marker carries other parts (a `stream` part another writer added).
import { describe, expect, it } from 'vitest';
import { openScheduledItem, putScheduledItem, type ScheduledItem } from '../../src/main/hq/pending-write';

const item: ScheduledItem = { orgId: 'ACME', slug: 'weekly-report', title: 'Weekly report', unnamed: 'A task', lead: { ask: 'it asks', bare: 'it waits for you' }, ask: null, kind: 'do', today: '2026-03-10' };
const state = (marker: string): string =>
  `---\nschema: state/1\norg_id: ACME\nnext_action: 3\n---\n\n## Waiting on the CEO\n\n- ACME-A2 [normal] {do}: **Weekly report**: it waits for you, see company/scheduled/weekly-report.md (due 2026-03-20) (since 2026-03-02; ${marker})\n`;

describe("the scheduled task's line", () => {
  it('is recognised with `by cos` anywhere, rewritten once, without its stream part', () => {
    for (const marker of ['by cos', 'stream supplier-renewal; by cos', 'by cos; stream x', 'note; by cos; stream x']) {
      expect(openScheduledItem(state(marker), 'ACME', 'weekly-report')).toMatchObject({ code: 2, since: '2026-03-02' });
      const next = putScheduledItem(state(marker), item)!;
      expect(next.match(/see company\/scheduled\/weekly-report\.md/g)).toHaveLength(1);
      expect(next).toContain(`(since 2026-03-02; ${marker.startsWith('note') ? 'note; ' : ''}by cos)`);
      expect(next).toContain('next_action: 3');
    }
  });
  it('is not ours with another owner', () => {
    for (const marker of ['by engineering', 'by engineering; stream x', 'by cos; by engineering', 'stream x']) {
      expect(openScheduledItem(state(marker), 'ACME', 'weekly-report')).toBeNull();
    }
  });
});
