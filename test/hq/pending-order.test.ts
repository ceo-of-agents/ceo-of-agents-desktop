import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePendingOrder } from '../../src/main/hq/pending-order';
import { loadHq } from '../../src/main/hq/read';
import { classify, watchHq } from '../../src/main/hq/watch';
import { sortWaiting } from '../../src/renderer/panel-logic';
import { buildDeck } from '../../src/renderer/focus-logic';
import type { WaitingEntry, WaitingItem } from '../../src/shared/types';

const file = (body: string, schema = 'pending-order/1') => `---\nschema: ${schema}\nlast_updated: 2026-01-15\n---\n\n# Order of the pending list\n\n${body}`;

describe('parsePendingOrder', () => {
  it('reads the codes in file order, with or without a by marker', () => {
    expect(parsePendingOrder(file('- ACME-T3 (by ceo)\n- ACME-A7 (by cos)  \n- ACME-D5\n'))).toEqual(['ACME-T3', 'ACME-A7', 'ACME-D5']);
  });
  it('keeps the first place of a repeated code', () => {
    expect(parsePendingOrder(file('- ACME-A2\n- ACME-A1\n- ACME-A2 (by ceo)\n'))).toEqual(['ACME-A2', 'ACME-A1']);
  });
  it('ignores any other line', () => {
    const junk = ['text', '- ACME-A1: the title', '- ACME-A1 (by max)', '  - ACME-A1', '- acme-A1', '- ACME-X1', '- A-A1', '* ACME-A1', '- ACME-A1(by ceo)'];
    expect(parsePendingOrder(file(`${junk.join('\n')}\n- ACME-A9\n`))).toEqual(['ACME-A9']);
  });
  it('tolerates a BOM, CRLF and a missing last_updated', () => {
    expect(parsePendingOrder('\uFEFF---\r\nschema: pending-order/1\r\n---\r\n- ACME-A1\r\n')).toEqual(['ACME-A1']);
  });
  it.each([
    ['empty', ''],
    ['no frontmatter', '- ACME-A1\n'],
    ['unterminated frontmatter', '---\nschema: pending-order/1\n- ACME-A1\n'],
    ['bad YAML', '---\nschema: [unclosed\n---\n- ACME-A1\n'],
    ['not a mapping', '---\npending-order/1\n---\n- ACME-A1\n'],
    ['empty frontmatter', '---\n---\n- ACME-A1\n'],
    ['wrong schema', file('- ACME-A1\n', 'pending-order/2')],
    ['another schema', file('- ACME-A1\n', 'todo/1')],
  ])('gives no order: %s', (_name, md) => {
    expect(parsePendingOrder(md)).toEqual([]);
  });
});

const STATE = `## Waiting on the CEO
- ACME-A1 [high] {ok}: urgent (since 2026-01-01)
- ACME-A2 [low] {do}: late (due 2026-01-10) (since 2026-01-05)
- ACME-A3 [normal] {wait}: parent (since 2026-01-03)
  - ACME-A4 [high] {ok}: child one (since 2026-01-03)
  - ACME-A5 [normal] {ok}: child two (since 2026-01-03)
- ACME-D1 [low] {decide}: quiet one (since 2026-01-08)
- something unreadable
`;
const TODO = '## Open\n- ACME-T1 [normal]: a task. (since 2026-01-02)\n\n## Done\n- ACME-T2 [normal]: done. (since 2026-01-02)\n';

describe('loadHq with company/pending-order.md', () => {
  let tmp: string;
  let order: string;
  const items = (w: WaitingEntry[]) => w.filter((x): x is WaitingItem => !('unparsed' in x));
  const now = new Date(2026, 0, 20);
  const shown = () => sortWaiting(items(loadHq(tmp).waiting).filter((i) => !i.parent), now).map((i) => i.code);
  const DEFAULT = ['ACME-A2', 'ACME-A1', 'ACME-T1', 'ACME-A3', 'ACME-D1'];

  beforeEach(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-order-')));
    fs.mkdirSync(path.join(tmp, 'company'));
    fs.writeFileSync(path.join(tmp, 'org.yaml'), 'org:\n  id: ACME\n');
    fs.writeFileSync(path.join(tmp, 'CLAUDE.md'), '# t\n');
    fs.writeFileSync(path.join(tmp, 'company', 'state.md'), STATE);
    fs.writeFileSync(path.join(tmp, 'company', 'todo.md'), TODO);
    order = path.join(tmp, 'company', 'pending-order.md');
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const noRank = () => loadHq(tmp).waiting.every((w) => !('rank' in w));

  it('sets no rank without the file', () => {
    expect(noRank()).toBe(true);
    expect(shown()).toEqual(DEFAULT);
  });

  it('puts the named items first, T items with A and D items, and never writes the file', () => {
    const text = file('- ACME-D1 (by ceo)\n- ACME-A99\n- ACME-T2\n- ACME-T1\n');
    fs.writeFileSync(order, text);
    expect(shown()).toEqual(['ACME-D1', 'ACME-T1', 'ACME-A2', 'ACME-A1', 'ACME-A3']);
    expect(fs.readFileSync(order, 'utf8')).toBe(text);
  });

  it('keeps children under a ranked parent; a child code in the file has no effect', () => {
    fs.writeFileSync(order, file('- ACME-A5\n- ACME-A3\n'));
    const all = items(loadHq(tmp).waiting);
    expect(all.filter((i) => i.rank !== undefined).map((i) => i.code)).toEqual(['ACME-A3']);
    // The {wait} heading has no slide; its children keep the file order.
    expect(buildDeck(all, new Set()).slice(0, 2).map((i) => i.code)).toEqual(['ACME-A4', 'ACME-A5']);
  });

  it('gives the focus deck the same order', () => {
    fs.writeFileSync(order, file('- ACME-D1\n- ACME-T1\n'));
    expect(buildDeck(items(loadHq(tmp).waiting), new Set()).map((i) => i.code).slice(0, 2)).toEqual(['ACME-D1', 'ACME-T1']);
  });

  it('uses the default order for a file it cannot use', () => {
    for (const text of ['- ACME-D1\n', file('- ACME-D1\n', 'other/1'), file(`- ACME-D1\n${'x'.repeat(300 * 1024)}`)]) {
      fs.writeFileSync(order, text);
      expect(noRank()).toBe(true);
    }
    fs.rmSync(order);
    fs.mkdirSync(order);
    expect(noRank()).toBe(true);
    expect(shown()).toEqual(DEFAULT);
  });

  it('is a state change', () => {
    expect(classify('company/pending-order.md')).toBe('state');
    expect(classify('company\\pending-order.md')).toBe('state');
    expect(classify('company/pending-order.md.bak')).toBeNull();
  });

  it('create, change and delete each fire "state" on the real watcher, and loadHq then gives the new order', async () => {
    let fired = 0;
    const w = watchHq(tmp, (k) => {
      if (k === 'state') fired++;
    }, 100);
    const waitFor = async (cond: () => boolean, ms: number) => {
      const end = Date.now() + ms;
      while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    };
    // macOS starts a recursive watch asynchronously and can miss the first writes: act again until the event arrives.
    const actUntilFired = async (act: () => void) => {
      // Let a late event of the step before pass, so it does not count for this one.
      await new Promise((r) => setTimeout(r, 600));
      const before = fired;
      for (let i = 0; i < 12 && fired === before; i++) {
        act();
        await waitFor(() => fired > before, 750);
      }
      expect(fired).toBeGreaterThan(before);
    };
    try {
      await actUntilFired(() => fs.writeFileSync(order, file('- ACME-D1\n')));
      expect(shown()[0]).toBe('ACME-D1');
      await actUntilFired(() => fs.writeFileSync(order, file('- ACME-T1\n- ACME-D1\n')));
      expect(shown().slice(0, 2)).toEqual(['ACME-T1', 'ACME-D1']);
      // A repeat of the delete writes the file again first.
      await actUntilFired(() => {
        if (!fs.existsSync(order)) fs.writeFileSync(order, file('- ACME-D1\n'));
        fs.rmSync(order);
      });
      expect(shown()).toEqual(DEFAULT);
    } finally {
      w.close();
    }
  }, 60000);
});
