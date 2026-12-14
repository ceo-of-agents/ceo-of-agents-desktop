import type { OrgId, OrgSummary, PermissionRequest } from '../shared/types';
import { t, tn } from '../shared/strings';

/**
 * Items that wait on the user, per org: the pending list (the same count as the number badge on the org icon) plus the live
 * permission and question cards. Derived from state on every render, so it drops as soon as a card is answered or an item is resolved.
 */
export function needsInputByOrg(orgs: readonly OrgSummary[], permissions: readonly PermissionRequest[]): Record<OrgId, number> {
  const out: Record<OrgId, number> = {};
  for (const o of orgs) out[o.id] = o.waitingCount + permissions.filter((p) => p.orgId === o.id).length;
  return out;
}

/** How many orgs need input, leaving out the org the user is looking at (`inFocusOrgId`, null when the window is not focused). */
export function orgsNeedingInput(byOrg: Record<OrgId, number>, inFocusOrgId: OrgId | null): number {
  return Object.entries(byOrg).filter(([id, n]) => n > 0 && id !== inFocusOrgId).length;
}

/** The window title: the app name, with a note when another org needs the user. */
export function windowTitle(orgCount: number): string {
  return orgCount > 0 ? tn('app.titleNeedsInput', orgCount, { app: t('app.title') }) : t('app.title');
}

/** The tooltip line and screen-reader label of the badge: "Needs your input: 2 items". */
export function needsInputLabel(count: number): string {
  return tn('sidebar.needsInput', count);
}
