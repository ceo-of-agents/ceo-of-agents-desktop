import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { missingOf, seemsMissing } from '../../src/main/scheduled/missing';
import { observe, type Reading } from '../../src/main/scheduled/readings';
import { readStore, STORE_SCHEMA, writeStore, type StoredTask } from '../../src/main/scheduled/store';
import type { Zone } from '../../src/shared/scheduled-form';

/** A time of March 2027, UTC. */
const at = (day: number, h = 0, m = 0, s = 0) => new Date(Date.UTC(2027, 2, day, h, m, s)).toISOString();
const DAILY = '0 7 * * *';
/** On since 1 March, read on 3 March at `h:m`, its list of runs just after. */
const row = (more: Partial<StoredTask> = {}, readAt = at(3, 8, 1)): StoredTask => ({ id: 'a', cron: DAILY, enabled: true, readAt, runsReadAt: readAt, onSince: { at: at(3, 0), cron: more.cron ?? DAILY }, ...more });
const run = (startedAt: string, status = 'succeeded') => ({ startedAt, status });
const found = (more: Partial<StoredTask> = {}, readAt?: string, zone: Zone | null = 'utc') => missingOf(row(more, readAt), zone);

afterEach(() => vi.unstubAllEnvs());

describe('a run not found', () => {
  it('a daily task: passed by more than 60 minutes before the reading, not by 59', () => {
    expect(found({}, at(3, 7, 59))).toBeNull();
    expect(found({}, at(3, 8, 0))).toBeNull();
    expect(found({}, at(3, 8, 1))).toEqual({ first: at(3, 7), count: 1 });
  });

  it('several times a day needs two planned times in a row', () => {
    const cron = '0 7,9 * * *';
    expect(found({ cron }, at(3, 8, 30))).toBeNull();
    expect(found({ cron }, at(3, 10, 1))).toEqual({ first: at(3, 7), count: 2 });
  });

  it('counts from the last known run, which it names', () => {
    const onSince = { at: at(1, 0), cron: DAILY };
    expect(found({ onSince, lastRun: run(at(1, 7, 3)) })).toEqual({ first: at(2, 7), count: 2, after: at(1, 7, 3) });
  });

  it('none without the list of runs read late enough', () => {
    for (const runsReadAt of [undefined, at(3, 7, 30), at(3, 8, 0)]) expect(found({ runsReadAt }), String(runsReadAt)).toBeNull();
    expect(seemsMissing(row({ runsReadAt: undefined }), 'utc')).toMatchObject({ first: at(3, 7) });
  });

  it('a run from the planned time on, or up to 2 minutes before it, is found: by the task, by the list, running or not', () => {
    for (const more of [{ lastRun: run(at(3, 7, 4)) }, { runs: [run(at(3, 6, 58))] }, { runs: [run(at(3, 7), 'running')] }, { lastRun: { status: 'failed' } }]) expect(found(more), JSON.stringify(more)).toBeNull();
    expect(found({ runs: [run(at(3, 6, 57, 59))] })).toMatchObject({ first: at(3, 7) });
  });

  it('none before the task was on with that time, nor while it is off, gone or never seen on', () => {
    for (const more of [
      { onSince: { at: at(3, 7), cron: DAILY } },
      { onSince: { at: at(3, 7, 30), cron: DAILY } },
      { onSince: { at: at(1, 0), cron: '0 6 * * *' } },
      { onSince: undefined },
      { enabled: false },
      { gone: true as const },
    ]) expect(found(more), JSON.stringify(more)).toBeNull();
  });

  it('with no zone known, the time has passed in UTC and in local time', () => {
    vi.stubEnv('TZ', 'Europe/Rome');
    // 07:00 is 06:00Z in local time there: at 07:30Z only one of the two readings has passed.
    expect(found({}, at(3, 7, 30), 'local')).toMatchObject({ first: at(3, 6) });
    expect(found({}, at(3, 7, 30), null)).toBeNull();
    expect(found({}, at(3, 8, 1), null)).toMatchObject({ first: at(3, 7) });
  });

  it('a one-time task still on whose time passed; none once Claude ended it, it ran, or it is off', () => {
    const once = { cron: undefined, once: at(3, 7), onSince: { at: at(2, 0), once: at(3, 7) } };
    expect(found(once)).toEqual({ first: at(3, 7), count: 1 });
    expect(found(once, at(3, 7, 59))).toBeNull();
    for (const more of [{ endedReason: 'run_once_fired' }, { lastRun: run(at(3, 7)) }, { runs: [run(at(2, 7))] }, { enabled: false }]) expect(found({ ...once, ...more }), JSON.stringify(more)).toBeNull();
  });
});

describe('since when a task is on with its time', () => {
  const context = { whole: true, refs: new Map(), approvals: new Map(), actions: new Map(), keep: () => true };
  const read = (old: StoredTask | undefined, more: Partial<StoredTask>, commit = true) => {
    const r: Reading = { dataDir: '', orgId: 'ACME', hq: null, mark: undefined, now: new Date(at(9)), context, commit };
    return observe(r, old, { id: 'a', readAt: at(9), cron: DAILY, enabled: true, ...more }).row;
  };
  const old = row({ onSince: { at: at(1), cron: DAILY }, runsReadAt: at(2) });

  it('is set when first seen on, on again or moved; kept while the same; removed while off', () => {
    expect(read(undefined, {}).onSince).toEqual({ at: at(9), cron: DAILY });
    expect(read({ ...old, onSince: undefined }, {}).onSince?.at).toBe(at(9));
    expect(read(old, {}).onSince?.at).toBe(at(1));
    expect(read(old, {}).runsReadAt).toBe(at(2));
    expect(read(old, { cron: '0 8 * * *' }).onSince).toEqual({ at: at(9), cron: '0 8 * * *' });
    expect(read(old, { cron: undefined, once: at(20) }).onSince).toEqual({ at: at(9), once: at(20) });
    expect(read(old, { enabled: false })).not.toHaveProperty('onSince');
    expect(read(read(old, { enabled: false }), {}).onSince?.at).toBe(at(9));
  });

  it('a view from memory writes nothing', () => {
    expect(read(undefined, {}, false)).not.toHaveProperty('onSince');
    expect(read(old, { cron: '0 8 * * *' }, false).onSince).toEqual(old.onSince);
  });

  it('is kept on disk, and a file without the new fields is read', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-missing-'));
    const file = path.join(dir, 'scheduled.json');
    const ids = new Set(['a', 'b']);
    const tasks: StoredTask[] = [old, { id: 'b', readAt: at(2) }];
    writeStore(file, { schema: STORE_SCHEMA, tasks }, ids);
    expect(readStore(file, ids)!.tasks).toEqual(tasks);
    fs.writeFileSync(file, JSON.stringify({ schema: STORE_SCHEMA, tasks: [{ id: 'a', readAt: at(2), onSince: { at: 'soon' }, runsReadAt: 5 }] }));
    expect(readStore(file, ids)!.tasks).toEqual([{ id: 'a', readAt: at(2) }]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
