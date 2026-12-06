import type { LookTarget, ResolvedLook } from '../shared/looks';
import type { OrgChart, WaitingItem } from '../shared/types';

/**
 * Who a waiting item belongs to, only from structured data. A D item: its card's `proposed_by`, else its `needs analysis by`.
 * An A item: the owner marker of its line (`(since 2026-12-01; by engineering)`, `item.owner`).
 * `cos` is the chief of staff; a value equal (any case) to a department id of the org chart is that department. Anything else
 * (an agent name, a persona, free text, an unknown id, no value) and every task item is null: no reliable attribution means no avatar.
 */
export function itemOwner(item: WaitingItem, departments: { id: string }[]): LookTarget | null {
  let raw: string | undefined;
  if (item.kind === 'D') raw = item.card ? item.card.proposedBy?.trim() || item.card.analysisBy?.trim() : undefined;
  else if (item.kind === 'A') raw = item.owner?.trim();
  const value = (raw || '').toLowerCase();
  if (!value) return null;
  if (value === 'cos') return { kind: 'cos' };
  const dep = departments.find((d) => d.id.toLowerCase() === value);
  return dep ? { kind: 'department', id: dep.id } : null;
}

/** What a card or slide needs to draw the owner's avatar: the display name (accessible name) and the resolved look. */
export interface ItemOwnerView {
  name: string;
  look: ResolvedLook | null | undefined;
  target: LookTarget;
}

/** The owner of an item with its name and look from the org chart; null when there is no chart or no reliable owner. */
export function itemOwnerView(item: WaitingItem, chart: Pick<OrgChart, 'departments' | 'looks'> | null | undefined, cosName: string): ItemOwnerView | null {
  if (!chart) return null;
  const target = itemOwner(item, chart.departments);
  if (!target) return null;
  if (target.kind === 'cos') return { name: cosName, look: chart.looks?.cos.resolved, target };
  if (target.kind !== 'department') return null;
  const dep = chart.departments.find((d) => d.id === target.id);
  return dep ? { name: dep.displayName, look: dep.look, target } : null;
}
