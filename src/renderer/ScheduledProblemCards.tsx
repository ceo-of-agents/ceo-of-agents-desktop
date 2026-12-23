// The problem cards of the org's scheduled tasks in "Waiting on you". The app makes them from its last reading: they are not items
// of the hq, so they have no code, no reply and no answer, and nothing is ever sent to the chief of staff.
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useCalmRemoval, WaitingProblemCard, type WaitingProblemAction } from '@ceo-of-agents/design-system';
import type { ScheduledProblem, ScheduledProblemKind } from '../shared/scheduled';
import { t } from '../shared/strings';
import { api } from './api';
import { useDsAvatars } from './ds-avatar';
import type { ItemOwnerView } from './item-owner';
import { useLeavingRows } from './leaving-rows';
import { useLooksContext } from './look-context';

const keyOfProblem = (p: ScheduledProblem) => p.taskId;
const idOfProblem = (p: ScheduledProblem) => `${p.taskId}\n${p.kind}\n${p.key}`;

const TITLES: Record<ScheduledProblemKind, (name: string) => string> = {
  changed: (name) => t('scheduled.wait.changed', { name }),
  paused: (name) => t('scheduled.wait.paused', { name }),
  failed: (name) => t('scheduled.wait.failed', { name }),
};

/**
 * Focus was inside a card that is leaving: it goes to the next card, else the one before, else the heading of the section.
 * To the card itself, never to one of its buttons, so a second press does nothing.
 */
function moveFocus(from: HTMLElement) {
  const section = from.closest('.ds-waiting-list');
  if (!section) return;
  const cards = [...section.querySelectorAll<HTMLElement>('.ds-waiting-list__items > li > .ds-waiting-card')];
  const at = cards.indexOf(from);
  const stays = (c: HTMLElement) => !c.classList.contains('is-leaving');
  const to = cards.slice(at + 1).find(stays) ?? cards.slice(0, at).reverse().find(stays);
  if (!to) return section.querySelector<HTMLElement>('.ds-section-head__toggle')?.focus();
  if (!to.hasAttribute('tabindex')) to.tabIndex = -1;
  to.focus();
}

interface Props {
  orgId: string;
  problems: ScheduledProblem[];
  cosName: string;
  /** Who is in charge, by the role's id; absent or null: no avatar. */
  ownerOfRole?(role: string): ItemOwnerView | null;
  /** Opens the task in the Scheduled view. */
  onOpenTask?(taskId: string): void;
}

/** The cards, to put after the org's own in the list, and the ref for the element whose pointer or focus holds them. */
export function useProblemCards({ orgId, problems, cosName, ownerOfRole, onOpenTask }: Props): { cards: ReactNode[]; ref: (el: HTMLElement | null) => void } {
  // A card the person dismissed goes at once; one that goes by itself waits while the pointer or the focus is on the section.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const removedByUser = useCallback((p: ScheduledProblem) => dismissed.has(idOfProblem(p)), [dismissed]);
  const { items: held, ref } = useCalmRemoval(problems, keyOfProblem, { resetKey: orgId, removedByUser });
  const [rows, done] = useLeavingRows(held, keyOfProblem);

  const owners = new Map(rows.map((r) => [r.key, ownerOfRole?.(r.item.owner) ?? null]));
  const { orgId: looksOrg } = useLooksContext();
  const avatars = useDsAvatars(
    looksOrg,
    rows.flatMap((r) => {
      const owner = owners.get(r.key);
      return owner ? [{ id: r.key, target: owner.target, look: owner.look, name: owner.name || cosName }] : [];
    }),
  );

  const nodes = useRef(new Map<string, HTMLElement>());
  const shown = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    const next = new Map(rows.map((r) => [r.key, r.leaving ? 'leaving' : `${r.item.kind} ${r.item.runUrl ? 'run' : 'open'}`]));
    for (const [key, now] of next) {
      const was = shown.current.get(key);
      const card = nodes.current.get(key);
      if (was === undefined || was === now || !card?.contains(document.activeElement)) continue;
      if (now === 'leaving') moveFocus(card);
      // The same card now tells of something else: focus leaves its buttons.
      else card.focus();
    }
    shown.current = next;
  }, [rows]);

  const actionOf = (p: ScheduledProblem): WaitingProblemAction =>
    p.runUrl
      ? { id: 'run', label: t('scheduled.runs.full'), externalHint: t('scheduled.opensBrowser'), onClick: () => void api().openExternal(p.runUrl!) }
      : { id: 'open', label: t('scheduled.wait.open'), onClick: () => onOpenTask?.(p.taskId) };

  const cards = rows.map(({ key, item: p, leaving }) => (
    <WaitingProblemCard
      key={`p:${key}`}
      ref={(el: HTMLElement | null) => {
        if (el) nodes.current.set(key, el);
        else nodes.current.delete(key);
      }}
      tabIndex={-1}
      compact
      title={TITLES[p.kind](p.name ?? t('scheduled.noName'))}
      avatar={avatars[key]}
      chipLabel={t('scheduled.title')}
      actions={[actionOf(p)]}
      dismiss={{
        label: t('scheduled.wait.dismiss'),
        onClick: () => {
          setDismissed((d) => new Set(d).add(idOfProblem(p)));
          void api()
            .dismissScheduledProblem(orgId, { taskId: p.taskId, kind: p.kind, key: p.key })
            .catch(() => undefined);
        },
      }}
      leaving={leaving}
      onLeft={() => done(key)}
    />
  ));
  return { cards, ref };
}
