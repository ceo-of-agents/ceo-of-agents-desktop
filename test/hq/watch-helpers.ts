// A stand-in for `fs.watch`: each call makes a watcher the test drives by hand.
import path from 'node:path';
import type { WatchFn } from '../../src/main/hq/watch';

export interface FakeWatcher {
  dir: string;
  closed: boolean;
  change(event: string, filename: string | null): void;
  error(e: Error): void;
}

export function fakeWatch() {
  const made: FakeWatcher[] = [];
  const state = { calls: 0, fail: null as Error | null };
  const watch: WatchFn = (dir, _options, listener) => {
    state.calls++;
    if (state.fail) throw state.fail;
    let onError: (e: Error) => void = () => undefined;
    const w: FakeWatcher = {
      dir: path.resolve(dir),
      closed: false,
      change: (event, filename) => listener(event, filename),
      error: (e) => onError(e),
    };
    made.push(w);
    return {
      close: () => {
        w.closed = true;
      },
      on: (_event, handler) => {
        onError = handler;
      },
    };
  };
  return { watch, made, state, last: () => made[made.length - 1] };
}

/** An error as libuv gives it: a code, and a message that must not reach the log. */
export const watchError = (code: string): Error => Object.assign(new Error(`${code}: SECRET /somewhere/hq`), { code });
