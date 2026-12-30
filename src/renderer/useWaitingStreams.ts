// The colors of the streams and the stream filters (of "Waiting on you" and of the Timeline), held by the app so the views share them.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ScheduledProblem } from '../shared/scheduled';
import type { StreamsInfo } from '../shared/streams';
import type { OrgId, OrgView } from '../shared/types';
import { assignColors, loadColors, pruneSelection, saveColors, type StreamColors } from './waiting-streams-logic';

const NO_SELECTION: readonly string[] = [];
const NO_PROBLEMS: ScheduledProblem[] = [];

/** True when the list and the streams were both read: only then may a color be freed or a chip leave the selection. */
const readable = (view: OrgView | null | undefined, info: StreamsInfo | null): view is OrgView =>
  !!view && !view.orgUnreadable && !view.waitingUnreadable && info?.state === 'ready';

/** The color of each stream that waits, per org, stored on this computer. `others`: streams visible elsewhere, null until known (`assignColors`). */
export function useStreamColors(orgId: OrgId | null, view: OrgView | null | undefined, info: StreamsInfo | null, others: readonly string[] | null = null): StreamColors {
  const [saved, setSaved] = useState<Readonly<Record<OrgId, StreamColors>>>({});
  const loaded = useMemo(() => loadColors(globalThis.localStorage, orgId ?? ''), [orgId]);
  const prev = (orgId ? saved[orgId] : undefined) ?? loaded;
  const ready = !!orgId && readable(view, info);
  const next = useMemo(() => (ready && view && info ? assignColors(prev, view.waiting, info, others) : prev), [ready, prev, view, info, others]);
  useEffect(() => {
    if (!orgId || !ready || saved[orgId] === next) return;
    saveColors(globalThis.localStorage, orgId, next);
    setSaved((all) => ({ ...all, [orgId]: next }));
  }, [orgId, ready, next, saved]);
  return next;
}

/** The chips that are on, per org, for as long as the app is open. */
export function useOrgSelection(orgId: OrgId | null): [readonly string[], (next: readonly string[]) => void] {
  const [byOrg, setByOrg] = useState<Readonly<Record<OrgId, readonly string[]>>>({});
  const selected = (orgId ? byOrg[orgId] : undefined) ?? NO_SELECTION;
  const set = useCallback(
    (next: readonly string[]) => {
      if (orgId) setByOrg((all) => ({ ...all, [orgId]: next }));
    },
    [orgId],
  );
  return [selected, set];
}

/** The chips of "Waiting on you" that are on; a stream with nothing waiting any more leaves them. */
export function useStreamSelection(orgId: OrgId | null, view: OrgView | null | undefined, info: StreamsInfo | null): [readonly string[], (next: readonly string[]) => void] {
  const [selected, set] = useOrgSelection(orgId);
  useEffect(() => {
    if (!orgId || selected.length === 0 || !info || !readable(view, info)) return;
    const next = pruneSelection(selected, view.waiting, view.scheduledProblems ?? NO_PROBLEMS, info);
    if (next !== selected) set(next);
  }, [orgId, selected, view, info, set]);
  return [selected, set];
}

/**
 * The streams the Timeline last said it draws, per org, for as long as the app is open: null until it has said. The report names
 * its org; one equal to the last keeps the list.
 */
export function useTimelineVisible(orgId: OrgId | null): [readonly string[] | null, (orgId: OrgId, ids: readonly string[]) => void] {
  const [byOrg, setByOrg] = useState<Readonly<Record<OrgId, readonly string[]>>>({});
  const report = useCallback((of: OrgId, ids: readonly string[]) => {
    setByOrg((all) => (all[of]?.length === ids.length && all[of].every((id, i) => id === ids[i]) ? all : { ...all, [of]: ids }));
  }, []);
  return [(orgId ? byOrg[orgId] : undefined) ?? null, report];
}
