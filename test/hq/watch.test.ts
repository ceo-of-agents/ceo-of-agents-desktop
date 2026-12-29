import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { affectsChart } from '../../src/main/hq/org-chart';
import { classify, watchHq, type HqChange } from '../../src/main/hq/watch';
import { refreshOnReturn } from '../../src/main/refresh-on-return';
import { fakeWatch, watchError } from './watch-helpers';

const HQ = path.join(os.tmpdir(), 'coa-watch', 'my-hq');
let fake: ReturnType<typeof fakeWatch>;
let seen: HqChange[];
let lines: string[];
let watcher: { close(): void };

const start = (onChange: (k: HqChange) => void = (k) => seen.push(k)) => {
  watcher = watchHq(HQ, onChange, 200, { log: (l) => lines.push(l), watch: fake.watch });
};
const tick = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  fake = fakeWatch();
  vi.spyOn(fs, 'watch').mockImplementation(fake.watch as never);
  seen = [];
  lines = [];
});
afterEach(() => {
  watcher?.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('which changes count', () => {
  it('reads the decision queue as the state of the org', () => {
    expect(classify('company/decision-queue.md')).toBe('state');
    expect(classify('company\\decision-queue.md')).toBe('state');
  });

  it('reports all for an event with no filename, absorbing what was pending', () => {
    start();
    fake.last().change('change', 'company/state.md');
    fake.last().change('rename', null);
    fake.last().change('change', 'inbox/a.md');
    tick(1000);
    expect(seen).toEqual(['all']);
  });

  it('reports all when company/ or the hq folder is replaced', () => {
    start();
    for (const name of ['company', 'my-hq']) {
      seen.length = 0;
      // A pending change of one kind is absorbed.
      fake.last().change('change', 'company/state.md');
      fake.last().change('rename', name);
      tick(200);
      expect(seen).toEqual(['all']);
    }
  });

  it('ignores a change event on company, as Windows sends on each write inside it', () => {
    start();
    fake.last().change('change', 'company');
    fake.last().change('change', 'my-hq');
    tick(1000);
    expect(seen).toEqual([]);
  });

  it('counts all as a chart change', () => {
    expect(affectsChart('all')).toBe(true);
  });
});

describe('a watcher that fails', () => {
  it('is started again, reports all, and delivers later changes', () => {
    start();
    tick(5000);
    expect(seen).toEqual([]);
    fake.last().error(watchError('EMFILE'));
    expect(fake.made[0].closed).toBe(true);
    tick(999);
    expect(fake.made).toHaveLength(1);
    tick(1);
    expect(fake.made).toHaveLength(2);
    tick(200);
    expect(seen).toEqual(['all']);
    fake.last().change('change', 'company/state.md');
    tick(200);
    expect(seen).toEqual(['all', 'state']);
  });

  it('retries a failed start, with a backoff that grows to 60 s, until closed', () => {
    fake.state.fail = watchError('ENOENT');
    start();
    let calls = 1;
    for (const wait of [1, 2, 4, 8, 16, 32, 60, 60]) {
      tick(wait * 1000 - 1);
      expect(fake.state.calls).toBe(calls);
      tick(1);
      expect(fake.state.calls).toBe(++calls);
    }
    expect(seen).toEqual([]);
    fake.state.fail = null;
    tick(60_200);
    expect(seen).toEqual(['all']);

    fake.last().error(watchError('EPERM'));
    watcher.close();
    const after = fake.state.calls;
    tick(600_000);
    expect(fake.state.calls).toBe(after);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts the backoff over only after 60 s up', () => {
    start();
    fake.last().error(watchError('EMFILE'));
    tick(1000);
    tick(59_000);
    fake.last().error(watchError('EMFILE'));
    tick(1999);
    expect(fake.made).toHaveLength(2);
    tick(1);
    expect(fake.made).toHaveLength(3);
    tick(60_000);
    fake.last().error(watchError('EMFILE'));
    tick(1000);
    expect(fake.made).toHaveLength(4);
  });

  it('ignores the events and errors of the watcher it replaced', () => {
    start();
    const old = fake.last();
    old.error(watchError('EMFILE'));
    tick(1200);
    seen.length = 0;
    old.change('change', 'company/state.md');
    old.error(watchError('EMFILE'));
    tick(120_000);
    expect(seen).toEqual([]);
    expect(fake.made).toHaveLength(2);
    expect(fake.last().closed).toBe(false);
  });

  it('logs the failure once and the recovery once, with the code only, while it flaps', () => {
    start();
    for (let i = 0; i < 6; i++) {
      fake.last().error(watchError('EMFILE'));
      tick(60_000 - 1);
    }
    expect(lines).toEqual(['file watcher failed (EMFILE), retrying']);
    tick(60_000);
    expect(lines).toEqual(['file watcher failed (EMFILE), retrying', 'file watcher works again']);
    fake.last().error(watchError('EMFILE'));
    expect(lines).toHaveLength(3);
  });
});

describe('a listener that throws', () => {
  it('is logged without the message or the folder, once per 10 minutes, and the watcher goes on', () => {
    let calls = 0;
    start(() => {
      calls++;
      throw new TypeError(`SECRET file content\n    at ${HQ}/company/state.md:1:1`);
    });
    const change = () => {
      fake.last().change('change', 'company/state.md');
      tick(200);
    };
    change();
    change();
    expect(calls).toBe(2);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^hq state refresh failed \(TypeError\) at watch\.test\.ts:\d+:\d+$/);
    tick(10 * 60_000);
    change();
    expect(lines).toHaveLength(2);
  });
});

describe('coming back to the app', () => {
  it('re-reads on window focus and on wake-up', () => {
    const win = new EventEmitter();
    const power = new EventEmitter();
    const orgs = { refreshStalePlugin: vi.fn(), refreshActiveView: vi.fn() };
    refreshOnReturn(win, power, orgs);
    win.emit('focus');
    expect(orgs.refreshStalePlugin).toHaveBeenCalledTimes(1);
    expect(orgs.refreshActiveView).toHaveBeenCalledTimes(1);
    power.emit('resume');
    expect(orgs.refreshStalePlugin).toHaveBeenCalledTimes(1);
    expect(orgs.refreshActiveView).toHaveBeenCalledTimes(2);
  });
});
