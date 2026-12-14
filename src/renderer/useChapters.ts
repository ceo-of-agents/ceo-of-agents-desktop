import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChaptersInfo } from '../shared/chapters';
import type { OrgId } from '../shared/types';
import { api } from './api';

/**
 * The thread cards, the backfill chapters and the backfill progress of an org (`getChapters`), kept fresh by the `chapters` and `chapter-backfill`
 * events. `finishedNow` is true when a backfill ended in front of the user (it was running while this was mounted and is done now): the "chapters added"
 * line shows once, then `ackDone` puts it away. Off (`enabled` false) it asks for nothing.
 */
export function useChaptersInfo(orgId: OrgId, enabled: boolean): { info: ChaptersInfo | null; finishedNow: boolean; ackDone(): void } {
  const [info, setInfo] = useState<ChaptersInfo | null>(null);
  const [finishedNow, setFinished] = useState(false);
  const sawRunning = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const load = useCallback(() => {
    try {
      void api()
        .getChapters(orgId)
        .then((next) => alive.current && setInfo(next))
        .catch(() => undefined);
    } catch {
      /* no bridge (a test or a window without the API): no chapters */
    }
  }, [orgId]);
  useEffect(() => {
    setInfo(null);
    setFinished(false);
    sawRunning.current = false;
    if (!enabled) return;
    load();
    let off: (() => void) | undefined;
    try {
      off = api().onEvent((e) => {
        if (e.type === 'chapters' && e.orgId === orgId) load();
        if (e.type === 'chapter-backfill' && e.orgId === orgId) {
          if (e.status.status === 'running') sawRunning.current = true;
          if (e.status.status === 'done' && sawRunning.current) setFinished(true);
          setInfo((cur) => (cur ? { ...cur, backfill: e.status } : cur));
          load();
        }
      });
    } catch {
      /* no event bridge */
    }
    return () => off?.();
  }, [orgId, enabled, load]);
  const ackDone = useCallback(() => setFinished(false), []);
  return { info, finishedNow, ackDone };
}
