import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_STREAM_FIND, type StreamsInfo } from '../shared/streams';
import type { OrgId } from '../shared/types';
import { api } from './api';

const blank = (state: StreamsInfo['state']): StreamsInfo => ({ state, open: [], everOpened: false, aliases: {}, topicCount: 0, topicStreams: null, readOnly: false, find: EMPTY_STREAM_FIND, dismissed: false });

export interface Streams {
  /** The last good read of each org asked so far. */
  byOrg: Readonly<Record<OrgId, StreamsInfo>>;
  /** Grows at each `streams` event of an org: a view of one stream reads it again. */
  versions: Readonly<Record<OrgId, number>>;
  /** Reads an org again. A late answer is dropped, and a failed re-read keeps what was there. */
  refresh(orgId: OrgId): Promise<void>;
}

/** The streams of the orgs (`getStreams`), read again on every `streams` event of an org already read. */
export function useStreams(): Streams {
  const [byOrg, setByOrg] = useState<Record<OrgId, StreamsInfo>>({});
  const [versions, setVersions] = useState<Record<OrgId, number>>({});
  const seq = useRef(new Map<OrgId, number>());
  const refresh = useCallback(async (orgId: OrgId) => {
    const mine = (seq.current.get(orgId) ?? 0) + 1;
    seq.current.set(orgId, mine);
    const apply = (next: (old: StreamsInfo | undefined) => StreamsInfo) => {
      if (seq.current.get(orgId) === mine) setByOrg((s) => ({ ...s, [orgId]: next(s[orgId]) }));
    };
    let read: Promise<StreamsInfo>;
    try {
      read = api().getStreams(orgId);
    } catch {
      // No bridge for streams (an older main process, a test window): no section.
      apply((old) => old ?? blank('hidden'));
      return;
    }
    try {
      const info = await read;
      apply(() => info);
    } catch {
      apply((old) => old ?? blank('unreadable'));
    }
  }, []);
  useEffect(() => {
    try {
      return api().onEvent((e) => {
        if (e.type !== 'streams' || !seq.current.has(e.orgId)) return;
        setVersions((v) => ({ ...v, [e.orgId]: (v[e.orgId] ?? 0) + 1 }));
        void refresh(e.orgId);
      });
    } catch {
      return undefined; // no event bridge
    }
  }, [refresh]);
  return { byOrg, versions, refresh };
}
