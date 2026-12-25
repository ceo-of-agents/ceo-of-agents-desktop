// What the org manager gives the renderer about problem cards: the list in the view and one count, open org or not.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgManager } from '../../src/main/org/org-manager';
import { fingerprint, scheduledFile, STORE_SCHEMA, writeStore } from '../../src/main/scheduled/store';
import type { AppEvent } from '../../src/shared/types';

const section = vi.hoisted(() => ({ on: true }));
vi.mock('../../src/main/config', async (original) => ({
  ...(await original<typeof import('../../src/main/config')>()),
  get SCHEDULED_SECTION() {
    return section.on;
  },
}));

let root: string;
let events: AppEvent[];
let manager: OrgManager;
let id: string;

beforeEach(() => {
  section.on = true;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-problems-')));
  const hq = path.join(root, 'hq');
  fs.mkdirSync(path.join(hq, 'company', 'scheduled'), { recursive: true });
  fs.writeFileSync(path.join(hq, 'CLAUDE.md'), '# t\n');
  fs.writeFileSync(path.join(hq, 'org.yaml'), 'org: {id: X, name: X}\ndepartments: []\n');
  fs.writeFileSync(path.join(hq, 'company', 'state.md'), '---\nnext_action: 2\n---\n## Waiting on the CEO\n- X-A1 [normal] {ok}: **One**: merge it (since 2027-03-01)\n');
  fs.writeFileSync(path.join(hq, 'company', 'scheduled', 'numbers.md'), '---\nschema: scheduled/1\ntitle: Numbers\ntask_id: trig_a\nowner: cos\nstatus: "on"\n---\n\n## Instructions\n\nCount.\n');
  events = [];
  manager = new OrgManager({ dataDir: path.join(root, 'data'), settings: {} as never, broker: {} as never, serverScript: 's', nodePath: 'node', emit: (e) => events.push(e) });
  id = manager.addFromFolder(hq)!.id;
  const row = { id: 'trig_a', readAt: '2027-03-02T10:00:00Z', enabled: true, textHash: fingerprint('Count.'), lastRun: { startedAt: '2027-03-02T07:00:00Z', status: 'failed' } };
  writeStore(scheduledFile(path.join(root, 'data'), id), { schema: STORE_SCHEMA, account: fingerprint('ada@example.com'), tasks: [row] }, new Set(['trig_a']));
});
afterEach(async () => {
  await manager.shutdown();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('the problem cards of an org', () => {
  it('are in the view and in the count of an org that is not open, and leave both when dismissed', () => {
    const [problem] = manager.view(id)!.scheduledProblems;
    expect(problem).toMatchObject({ taskId: 'trig_a', kind: 'failed', name: 'Numbers', owner: 'cos' });
    expect(manager.view(id)!.waiting).toHaveLength(1);
    expect(manager.summaries()[0].waitingCount).toBe(2);
    events.length = 0;
    expect(manager.dismissScheduledProblem(id, problem)).toBe(true);
    expect(events.map((e) => e.type)).toEqual(['orgs', 'org-view']);
    expect(manager.view(id)!.scheduledProblems).toEqual([]);
    expect(manager.summaries()[0].waitingCount).toBe(1);
  });

  it('are none with the section off', () => {
    section.on = false;
    expect(manager.view(id)!.scheduledProblems).toEqual([]);
    expect(manager.summaries()[0].waitingCount).toBe(1);
  });
});
