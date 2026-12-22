import { useCallback, useEffect, useState } from 'react';
import type { ModelListState } from '../shared/model-list';
import type { CoaApi, OrgId } from '../shared/types';
import { api } from './api';

const UNREAD: ModelListState = { models: null, loading: true, reason: null };
// The last state per org, so that a picker that mounts again does not pass through "loading".
const seen = new WeakMap<CoaApi, Map<OrgId, ModelListState>>();

function lastOf(orgId: OrgId): ModelListState {
  try {
    return seen.get(api())?.get(orgId) ?? UNREAD;
  } catch {
    return UNREAD;
  }
}

/** The models Claude Code reports for an org: `getModels`, kept fresh by the `models` event. `refresh` asks again (the main process reads only when a reading is due). */
export function useModels(orgId: OrgId): { list: ModelListState; refresh(): void; retry(): void } {
  const [held, setHeld] = useState(() => ({ orgId, list: lastOf(orgId) }));
  const take = useCallback(
    (list: ModelListState) => {
      const bridge = api();
      const byOrg = seen.get(bridge) ?? new Map<OrgId, ModelListState>();
      seen.set(bridge, byOrg.set(orgId, list));
      setHeld({ orgId, list });
    },
    [orgId],
  );
  const ask = useCallback(
    (again: boolean) => {
      try {
        void (again ? api().retryModels(orgId) : api().getModels(orgId)).then(take).catch(() => undefined);
      } catch {
        /* no bridge (a test or a window without the API): no list */
      }
    },
    [orgId, take],
  );
  useEffect(() => {
    let off: (() => void) | undefined;
    try {
      off = api().onEvent((e) => {
        if (e.type === 'models' && e.orgId === orgId) take(e.models);
      });
    } catch {
      /* no event bridge */
    }
    ask(false);
    return () => off?.();
  }, [orgId, take, ask]);
  const refresh = useCallback(() => ask(false), [ask]);
  const retry = useCallback(() => ask(true), [ask]);
  return { list: held.orgId === orgId ? held.list : lastOf(orgId), refresh, retry };
}
