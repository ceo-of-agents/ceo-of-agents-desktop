import type { OrgId, PermissionRequest } from '../shared/types';
import { t, tn } from '../shared/strings';

/**
 * Live asks that block an org right now, per org: its open permission cards and AskUserQuestion cards (both arrive as
 * `PermissionRequest`s in `state.permissions`). The standing pending list (`OrgSummary.waitingCount`) is deliberately not
 * counted: it is almost never empty and has its own number badge. Derived from state on every render, so it drops as soon
 * as a card is answered.
 */
export function needsInputByOrg(orgIds: readonly OrgId[], permissions: readonly PermissionRequest[]): Record<OrgId, number> {
  const out: Record<OrgId, number> = {};
  for (const id of orgIds) out[id] = permissions.filter((p) => p.orgId === id).length;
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

/** The tooltip line and screen-reader label of the badge: "Needs your input: 2 items" (open prompts). */
export function needsInputLabel(count: number): string {
  return tn('sidebar.needsInput', count);
}
