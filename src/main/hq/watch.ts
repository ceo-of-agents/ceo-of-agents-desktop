import fs from 'node:fs';
import path from 'node:path';

/** `all`: anything may have changed (the event could not say what, or events were lost), so refresh everything once. */
export type HqChange = 'state' | 'org' | 'agents' | 'look' | 'inbox' | 'settings' | 'icon' | 'skills' | 'threads' | 'streams' | 'scheduled' | 'all';

export function classify(relPath: string): HqChange | null {
  const p = relPath.split('\\').join('/');
  if (p === '.git' || p.startsWith('.git/')) return null;
  if (p === 'company/state.md' || p === 'company/todo.md' || p === 'company/pending-order.md' || p === 'company/decision-queue.md') return 'state';
  if (p === 'company/icon.png') return 'icon';
  if (p === 'org.yaml' || p === 'CLAUDE.md') return 'org';
  if (p === '.claude/agents' || p.startsWith('.claude/agents/')) return 'agents';
  if (/^departments\/[^/]+\/app-look\.yaml$/.test(p)) return 'look';
  if (p === 'company/looks.yaml' || p === 'company/avatars' || p.startsWith('company/avatars/')) return 'look';
  if (p === 'company/skills.yaml' || ['.claude/skills', 'company/skill-drafts', 'company/skill-origins'].some((d) => p === d || p.startsWith(`${d}/`))) return 'skills';
  if (p === 'company/threads' || p.startsWith('company/threads/')) return 'threads';
  if (p === 'streams' || p.startsWith('streams/')) return 'streams';
  if (p === 'company/scheduled' || p.startsWith('company/scheduled/')) return 'scheduled';
  if (p === '.claude/settings.json' || p === '.claude/settings.local.json') return 'settings';
  if (p === 'inbox' || p.startsWith('inbox/')) return 'inbox';
  return null;
}

const RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;
/** A watcher that stayed up this long is healthy again: the backoff starts over. */
const STABLE_MS = 60_000;
const REPEAT_LOG_MS = 10 * 60_000;

/** The error's code or name, never its message: a message can quote file content or a path. */
function errorWord(e: unknown, key: 'code' | 'name'): string | null {
  const v = (e as Partial<Record<'code' | 'name', unknown>> | null)?.[key];
  return typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : null;
}

/** `file:line:column` of the first stack frame, without folders. */
function errorSite(e: unknown): string | null {
  if (!(e instanceof Error) || !e.stack) return null;
  // Only what follows the message: a message of several lines could look like a frame.
  const at = e.stack.indexOf(e.message);
  if (at < 0) return null;
  const frame = e.stack.slice(at + e.message.length).split('\n').find((l) => /^\s+at /.test(l));
  return /([^\\/()\s]+:\d+:\d+)\)?$/.exec(frame ?? '')?.[1] ?? null;
}

/** Logs that `what` failed, with the error's name, code and place only; the same line at most once per 10 minutes. */
export function failureLog(log?: (line: string) => void): (what: string, e: unknown) => void {
  const last = new Map<string, number>();
  return (what, e) => {
    const error = [errorWord(e, 'name'), errorWord(e, 'code')].filter(Boolean).join(' ') || 'unknown error';
    const site = errorSite(e);
    const line = `${what} failed (${error})${site ? ` at ${site}` : ''}`;
    const now = Date.now();
    if (now - (last.get(line) ?? -Infinity) < REPEAT_LOG_MS) return;
    last.set(line, now);
    log?.(line);
  };
}

export type WatchFn = (
  dir: string,
  options: { recursive: true },
  listener: (event: string, filename: string | Buffer | null) => void,
) => { close(): void; on(event: 'error', listener: (e: Error) => void): unknown };

export interface WatchOptions {
  log?: (line: string) => void;
  /** `fs.watch` unless a test says otherwise. */
  watch?: WatchFn;
}

/**
 * Calls `onChange` once per kind of change, after `debounceMs` without further events of that kind. A watcher that fails,
 * or cannot start, is started again with a growing delay until `close()`; once it runs again, `all` is reported.
 */
export function watchHq(
  hqPath: string,
  onChange: (what: HqChange) => void,
  debounceMs = 200,
  { log, watch = (dir, options, listener) => fs.watch(dir, options, listener) }: WatchOptions = {},
): { close(): void } {
  const folder = path.basename(path.resolve(hqPath));
  const timers = new Map<HqChange, NodeJS.Timeout>();
  const listenerFailed = failureLog(log);
  let watcher: ReturnType<WatchFn> | null = null;
  let retry: NodeJS.Timeout | undefined;
  let stable: NodeJS.Timeout | undefined;
  let delay = RETRY_MS;
  // The failures logged since the watcher was last stable: a flapping one writes each only once.
  const logged = new Set<string>();

  const changed = (what: HqChange) => {
    // A pending `all` covers every other kind.
    const kind = timers.has('all') ? 'all' : what;
    if (kind === 'all') {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    } else clearTimeout(timers.get(kind));
    timers.set(
      kind,
      setTimeout(() => {
        timers.delete(kind);
        try {
          onChange(kind);
        } catch (e) {
          // listener errors must not kill the watcher
          listenerFailed(`hq ${kind} refresh`, e);
        }
      }, debounceMs),
    );
  };

  const drop = () => {
    const old = watcher;
    watcher = null;
    try {
      old?.close();
    } catch {
      // already closed
    }
  };

  const failed = (e: unknown) => {
    drop();
    clearTimeout(stable);
    const error = errorWord(e, 'code') ?? errorWord(e, 'name') ?? 'unknown error';
    if (!logged.has(error)) {
      logged.add(error);
      log?.(`file watcher failed (${error}), retrying`);
    }
    retry = setTimeout(() => start(true), delay);
    retry.unref();
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  };

  const start = (again: boolean) => {
    try {
      const mine: ReturnType<WatchFn> = watch(hqPath, { recursive: true }, (event, filename) => {
        if (watcher !== mine) return;
        if (!filename) return changed('all');
        const p = filename.toString();
        // `company/`, or the hq folder itself, replaced: the files inside get no event of their own. Only `rename`:
        // Windows sends `change` for a folder on each write inside it.
        if (event === 'rename' && (p === 'company' || p === folder)) return changed('all');
        const kind = classify(p);
        if (kind) changed(kind);
      });
      watcher = mine;
      mine.on('error', (e) => {
        if (watcher === mine) failed(e);
      });
    } catch (e) {
      failed(e);
      return;
    }
    stable = setTimeout(() => {
      delay = RETRY_MS;
      if (logged.size) log?.('file watcher works again');
      logged.clear();
    }, STABLE_MS);
    stable.unref();
    if (again) changed('all');
  };

  start(false);
  return {
    close() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      clearTimeout(retry);
      clearTimeout(stable);
      drop();
    },
  };
}
