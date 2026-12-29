import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PendingStreamClose, StreamsInfo } from '../shared/streams';
import type { OrgId } from '../shared/types';
import { t, tn } from '../shared/strings';
import { api } from './api';
import type { Action } from './logic';

type Stage = 'pending' | 'written';
const keyOf = (orgId: OrgId, slug: string): string => `${orgId}\n${slug}`;

interface Deps {
  byOrg: Readonly<Record<OrgId, StreamsInfo>>;
  refresh(orgId: OrgId): Promise<void>;
  dispatch(action: Action): void;
  /** How long the Undo stays; the stream is written closed when it ends. */
  undoMs: number;
}

/**
 * Closing a stream with an undo. Until the undo time ends the stream is only hidden. The main process is told which closes
 * wait, so a quit carries them out; a reload, a crash or a kill leaves those streams open. Otherwise the
 * write runs once, when the toast goes without its Undo (`onExpire`). After it the row stays hidden until a read no longer has
 * the stream, so it never flickers back and shows again if it is reopened later.
 */
export function useStreamClosing({ byOrg, refresh, dispatch, undoMs }: Deps) {
  const [hidden, setHidden] = useState<ReadonlyMap<string, Stage>>(new Map());
  const set = useCallback((key: string, stage: Stage | null) => {
    setHidden((m) => {
      const next = new Map(m);
      if (stage) next.set(key, stage);
      else next.delete(key);
      return next;
    });
  }, []);

  const pending = useRef(new Map<string, PendingStreamClose>());
  const tell = useCallback(() => {
    void api()
      .setPendingStreamCloses([...pending.current.values()])
      .catch(() => undefined);
  }, []);
  // A new page has none: what an earlier one said is forgotten.
  useEffect(() => tell(), [tell]);

  useEffect(() => {
    const gone = [...hidden].filter(([key, stage]) => {
      const [orgId, slug] = key.split('\n');
      return stage === 'written' && !!byOrg[orgId] && !byOrg[orgId].open.some((s) => s.slug === slug);
    });
    for (const [key] of gone) set(key, null);
  }, [byOrg, hidden, set]);

  const write = useCallback(
    function write(orgId: OrgId, slug: string): void {
      const key = keyOf(orgId, slug);
      set(key, 'pending');
      const failed = () => {
        set(key, null);
        dispatch({ type: 'notice-run', tone: 'error', text: t('streams.closeFailed'), label: t('streams.tryAgain'), run: () => write(orgId, slug), durationMs: undoMs });
      };
      void (async () => {
        try {
          const asked = api().closeStream(orgId, slug);
          // Said after the write is asked for, so a quit in between cannot miss it.
          if (pending.current.delete(key)) tell();
          const res = await asked;
          if (!res.ok && res.reason === 'tooLarge') {
            set(key, null);
            dispatch({ type: 'notice-run', tone: 'error', text: t('streams.closeTooLarge'), durationMs: undoMs });
            return;
          }
          if (!res.ok && res.reason !== 'gone') return failed();
        } catch {
          return failed();
        }
        set(key, 'written');
        await refresh(orgId);
      })();
    },
    [set, dispatch, refresh, undoMs, tell],
  );

  /** Hides the stream and shows the toast. `waiting` is how many of its items still wait; `onUndo` brings the view back. */
  const close = useCallback(
    (orgId: OrgId, slug: string, waiting: number, onUndo: () => void) => {
      const key = keyOf(orgId, slug);
      set(key, 'pending');
      pending.current.set(key, { orgId, slug });
      tell();
      let settled = false;
      dispatch({
        type: 'notice-run',
        text: `${waiting > 0 ? tn('streams.closed.items', waiting) : t('streams.closed')} ${t('streams.closed.reopen')}`,
        label: t('waiting.undo'),
        durationMs: undoMs,
        run: () => {
          if (settled) return;
          settled = true;
          pending.current.delete(key);
          tell();
          set(key, null);
          onUndo();
        },
        onExpire: () => {
          if (settled) return;
          settled = true;
          write(orgId, slug);
        },
      });
    },
    [set, dispatch, undoMs, write, tell],
  );

  const slugs = useMemo(() => {
    const byId = new Map<OrgId, Set<string>>();
    for (const key of hidden.keys()) {
      const [orgId, slug] = key.split('\n');
      byId.set(orgId, (byId.get(orgId) ?? new Set()).add(slug));
    }
    return byId;
  }, [hidden]);
  const hiddenOf = useCallback((orgId: OrgId): ReadonlySet<string> => slugs.get(orgId) ?? NONE, [slugs]);
  return { close, hiddenOf };
}

const NONE: ReadonlySet<string> = new Set();
