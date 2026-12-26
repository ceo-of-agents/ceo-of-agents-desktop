// The watch on a result. The timing rules run on fake timers with a watcher driven by hand; the real file system is used for the changes
// a watcher has to survive, waiting for what is reported rather than for a time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AnswerResults } from '../../src/main/answer-results/answer-results';
import { watchFile, type WatchFolder } from '../../src/main/answer-results/watch';
import type { ResultState, ThreadEntry } from '../../src/shared/types';

let dir: string;
let file: string;
let stop: (() => void) | null = null;

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-watch-')));
  file = path.join(dir, 'a.md');
  fs.writeFileSync(file, 'one');
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

function byHand() {
  const w = { fire: (_name: string | null = 'a.md') => {}, fail: () => {}, closed: 0 };
  const watch: WatchFolder = (_folder, listener) => {
    w.fire = (name = 'a.md') => listener('change', name);
    return { close: () => void w.closed++, on: ((_e: string, fn: () => void) => void (w.fail = fn)) as never };
  };
  return { w, watch };
}

describe('watchFile, on fake timers', () => {
  it('waits until a half-written file has stayed the same', () => {
    vi.useFakeTimers();
    const { w, watch } = byHand();
    const changed = vi.fn();
    stop = watchFile(file, changed, { watch });
    for (let i = 0; i < 5; i++) {
      fs.appendFileSync(file, 'more');
      w.fire();
      vi.advanceTimersByTime(200);
    }
    expect(changed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(changed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('ignores another file of the folder and reports within a second without any event', () => {
    vi.useFakeTimers();
    const { watch, w } = byHand();
    const changed = vi.fn();
    stop = watchFile(file, changed, { watch });
    fs.appendFileSync(file, 'more');
    w.fire('other.md');
    expect(vi.getTimerCount()).toBe(1); // only the look beside the watcher
    vi.advanceTimersByTime(1500);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('looks at the file itself when there is no watcher or it fails', () => {
    vi.useFakeTimers();
    const failing: WatchFolder = () => {
      throw new Error('no watch');
    };
    const changed = vi.fn();
    stop = watchFile(file, changed, { watch: failing });
    fs.appendFileSync(file, 'more');
    vi.advanceTimersByTime(700);
    expect(changed).toHaveBeenCalledTimes(1);
    stop();

    const { w, watch } = byHand();
    stop = watchFile(file, changed, { watch });
    w.fail();
    expect(w.closed).toBe(1);
    fs.appendFileSync(file, 'again');
    vi.advanceTimersByTime(700);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('leaves no timer and no watcher once stopped', () => {
    vi.useFakeTimers();
    const { w, watch } = byHand();
    const changed = vi.fn();
    stop = watchFile(file, changed, { watch });
    fs.appendFileSync(file, 'more');
    w.fire();
    stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(w.closed).toBe(1);
    w.fire();
    vi.advanceTimersByTime(2000);
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('watching a result', () => {
  const ID = '00000000-0000-4000-8000-000000000001';
  const at = { orgId: 'o1', threadId: 'cos' as const, entryId: ID, n: 1 };
  let events: ResultState[];
  let service: AnswerResults;
  const times = { stableMs: 50, settleMs: 10, backupMs: 200, pollMs: 40 };

  const make = (src: string, watch?: WatchFolder) => {
    const entries: ThreadEntry[] = [{ id: ID, kind: 'assistant', author: 'A', time: '', text: `[a](coa:result/${src}) [b](coa:result/b.md)` }];
    events = [];
    service = new AnswerResults({
      enabled: true,
      hqPath: () => dir,
      entries: () => entries,
      openPath: async () => '',
      showItemInFolder: () => undefined,
      changed: (e) => events.push(e.state),
      watch,
      watchTimes: times,
    });
    stop = () => service.dispose();
  };
  const next = (state: ResultState) => vi.waitFor(() => expect(events.at(-1)).toBe(state), { timeout: 5000, interval: 20 });

  it('reports a change, a replacement by rename, a removal and a new file', async () => {
    make('a.md');
    expect(await service.watchResult(at)).toBe(true);
    fs.appendFileSync(file, ' two');
    await next('ok');

    events.length = 0;
    fs.writeFileSync(path.join(dir, 'a.tmp'), 'replaced');
    fs.renameSync(path.join(dir, 'a.tmp'), file);
    await next('ok');

    fs.rmSync(file);
    await next('missing');

    fs.writeFileSync(file, 'back');
    await next('ok');

    fs.writeFileSync(file, '');
    await next('empty');
  });

  it('sees a file that was not there yet appear', async () => {
    make('later.md');
    expect(await service.watchResult(at)).toBe(true);
    fs.writeFileSync(path.join(dir, 'later.md'), 'now');
    await next('ok');
  });

  it('watches one result at a time and nothing outside', async () => {
    fs.writeFileSync(path.join(dir, 'b.md'), 'b');
    const closed: string[] = [];
    let opened = 0;
    make('a.md', () => {
      const id = `w${++opened}`;
      return { close: () => void closed.push(id), on: (() => undefined) as never };
    });
    await service.watchResult(at);
    await service.watchResult({ ...at, n: 2 });
    expect(closed).toEqual(['w1']);
    service.unwatchResult();
    expect(closed).toEqual(['w1', 'w2']);

    make('../x.md');
    expect(await service.watchResult(at)).toBe(false);
    service.dispose();
    make('a.md');
    service.dispose();
    expect(await service.watchResult(at)).toBe(false);
  });
});
