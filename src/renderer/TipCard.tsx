import { useCallback, useEffect, useState } from 'react';
import { TipBox } from '@ceo-of-agents/design-system';
import type { Tip } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { chooseNext, dismiss, NO_ORG_TIPS, receiveTips, tipCount, type OrgTips } from './tip-logic';

/**
 * The org's contextual tips: the one in the box, "Got it" (dismisses it for good and shows the one after it), "Next tip" (the next one,
 * wrapping) and how many the box goes through (0 and null: no box).
 *
 * The tip is chosen at the first successful read after the org is opened (or tips are turned on again) and stays until the user
 * moves on; see `receiveTips`. A failed read (null, or an error) changes nothing. A tip is never worth an error toast.
 */
export function useTip(orgId: string, enabled: boolean): [Tip | null, (id: string) => void, () => void, number] {
  const [orgs, setOrgs] = useState<Record<string, OrgTips<Tip>>>({});
  const update = useCallback((id: string, change: (s: OrgTips<Tip>) => OrgTips<Tip>) => setOrgs((all) => ({ ...all, [id]: change(all[id] ?? NO_ORG_TIPS) })), []);
  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    let opening = true;
    const load = () => {
      api()
        .getTips(orgId)
        .then((read) => {
          if (stale || !read) return;
          const first = opening;
          opening = read.off;
          update(orgId, (s) => receiveTips(s, read, first));
        })
        .catch(() => undefined);
    };
    load();
    const off = api().onEvent((e) => {
      if ((e.type === 'org-view' || e.type === 'settings') && e.orgId === orgId) load();
    });
    return () => {
      stale = true;
      off();
    };
  }, [orgId, enabled, update]);
  const next = () => update(orgId, chooseNext);
  const gotIt = (id: string) => {
    update(orgId, (s) => dismiss(s, id));
    void api()
      .dismissTip(orgId, id)
      .catch(() => undefined);
  };
  const state = (enabled && orgs[orgId]) || NO_ORG_TIPS;
  return state.off ? [null, gotIt, next, 0] : [state.shown, gotIt, next, tipCount(state)];
}

/**
 * The tip box of the org side panel, directly under Departments (the design system's `TipBox`). The panel renders it only when there is
 * a tip, so it takes no room otherwise. Click the text to put the phrase in the chief of staff's box (it never sends; the app switches to
 * that chat first); "Got it" hides this tip for good in this org and shows the next one; "Next tip" (only when several apply) shows the next one without dismissing.
 */
export function TipCard({ tip, onUse, onDismiss, onNext, many = false }: { tip: Tip; onUse(phrase: string): void; onDismiss(id: string): void; onNext?(): void; many?: boolean }) {
  return (
    <TipBox
      heading={t('tips.title')}
      text={tip.text}
      tooltip={t('tips.use', { phrase: tip.phrase })}
      onUse={() => onUse(tip.phrase)}
      gotItLabel={t('tips.dismiss')}
      onGotIt={() => onDismiss(tip.id)}
      nextLabel={many ? t('tips.next') : undefined}
      onNext={() => onNext?.()}
    />
  );
}
