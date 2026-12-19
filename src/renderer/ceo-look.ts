// The CEO is one person across orgs, but a look is stored per org (company/looks.yaml and company/avatars/ceo.png of its hq).
// When the open org has no picture for the CEO, the picture the CEO set in another org is used, so the user's messages show it in
// every org; initials stay the last fallback.
import { useEffect, useState } from 'react';
import type { LooksState, ResolvedLook } from '../shared/looks';
import type { OrgId } from '../shared/types';
import { api } from './api';

export interface CeoPicture {
  orgId: OrgId;
  look: ResolvedLook;
}

/** The first org (in the given order) whose CEO look is a usable picture; null when none. */
export function pickCeoPicture(found: { orgId: OrgId; looks: LooksState | null }[]): CeoPicture | null {
  for (const f of found) {
    const look = f.looks?.ceo.resolved;
    if (look && look.kind === 'picture' && look.pictureStamp) return { orgId: f.orgId, look };
  }
  return null;
}

/** The CEO's picture from another org while the open org has none (`own`: the open org's CEO look). Null when the open org has its own or no org has one. */
export function useCeoPictureFallback(orgId: OrgId | null, orgIds: OrgId[], own: ResolvedLook | null | undefined): CeoPicture | null {
  const ownHasPicture = own?.kind === 'picture';
  const key = orgIds.join('|');
  const [found, setFound] = useState<CeoPicture | null>(null);
  useEffect(() => {
    if (!orgId || ownHasPicture) {
      setFound(null);
      return;
    }
    let live = true;
    const others = orgIds.filter((id) => id !== orgId);
    void Promise.all(others.map((id) => api().getLooks(id).then((looks) => ({ orgId: id, looks })).catch(() => ({ orgId: id, looks: null })))).then((all) => {
      if (live) setFound(pickCeoPicture(all));
    });
    return () => {
      live = false;
    };
    // `orgIds` is rebuilt each render; its content is in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, key, ownHasPicture]);
  return ownHasPicture ? null : found;
}
