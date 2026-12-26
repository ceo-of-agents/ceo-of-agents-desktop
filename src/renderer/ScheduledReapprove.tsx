// The summary of a new approval of a withdrawn task, in place of its detail: the card of a new task, filled from the task as it
// is now and as recorded. Only its button approves; main then reads the task again and sends nothing when it differs.
import { useEffect, useRef, useState } from 'react';
import { Banner, SchedulePlanCard, Skeleton, SkeletonGroup } from '@ceo-of-agents/design-system';
import type { ScheduledActionResult, ScheduledOwnTask, ScheduledReapproval, ScheduledReapprovalCard } from '../shared/scheduled';
import { readsOthers, writesShared } from '../shared/scheduled-plan';
import { t } from '../shared/strings';
import type { OrgId } from '../shared/types';
import { api } from './api';
import type { PersonAvatar } from './ds-avatar';
import { actionErrorText } from './scheduled-actions';
import { ownerRulesNote, planGroups } from './scheduled-detail-logic';
import { nameOf } from './scheduled-logic';
import { useEscapeBack } from './use-escape-back';

/** The rows of the card of a new task, for one that is there. What a read did not give is "Not known". */
function groupsOf(card: ScheduledReapprovalCard, time: ScheduledOwnTask['time'], now: Date) {
  const unknown = t('scheduled.connector.unknown');
  const names = card.task.connectors ?? [];
  const places = { reads: card.reads, updates: card.updates, onlyMe: card.onlyMe, connectors: names };
  const groups = planGroups(
    {
      input: { owner: card.owner, what: card.what, reads: card.reads, updates: card.updates },
      scope: { knows: card.knows, shared: writesShared(places), readsOthers: readsOthers(places), trial: 'notNeeded', connectors: names.map((name, i) => ({ id: String(i), name: name || unknown, state: 'unknown' })) },
      stated: { never: card.never ?? unknown, ifUnsure: card.ifUnsure ?? unknown },
      account: card.account,
      task: { ...card.task, ...(time ? { time } : {}) },
    },
    now,
  );
  return groups.map((group) => ({
    ...group,
    items: group.items.map((row) => {
      if (row.id === 'text') return { ...row, value: <div className="scheduled-text">{row.value}</div> };
      // Not said by the read is not "none".
      if (row.id === 'uses' && card.task.connectors === undefined) return { id: row.id, label: row.label, value: unknown, warning: t('scheduled.plan.unsaid') };
      // The task exists already: "it starts without the org" does not fit.
      if (row.id === 'knows' && card.knows !== 'org' && row.detail) return { ...row, detail: t('scheduled.edit.knowsShared') };
      return row;
    }),
  }));
}

interface Props {
  orgId: OrgId;
  task: ScheduledOwnTask;
  owner: string;
  avatar?: PersonAvatar;
  busy: boolean;
  onApprove(card: ScheduledReapprovalCard): Promise<ScheduledActionResult | null>;
  onClose(): void;
  onOpenClaude(): void;
}

/** Mounted per task. */
export function ScheduledReapprove({ orgId, task, owner, avatar, busy, onApprove, onClose, onOpenClaude }: Props) {
  const [answer, setAnswer] = useState<ScheduledReapproval | null>(null);
  /** The press sent nothing: the task had changed. */
  const [changed, setChanged] = useState(false);
  const alive = useRef(true);
  const cardRef = useRef<HTMLElement>(null);
  const load = async () => {
    setAnswer(null);
    const next = await api()
      .getScheduledReapproval(orgId, { id: task.id })
      .catch((): ScheduledReapproval => ({ ok: false, reason: 'readFailed' }));
    if (alive.current) setAnswer(next);
  };
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The card, never its button, so it is read before it is approved.
  const token = answer?.ok ? answer.card.token : null;
  useEffect(() => {
    if (token === null) return;
    const timer = setTimeout(() => cardRef.current?.focus({ preventScroll: true }));
    return () => clearTimeout(timer);
  }, [token]);
  useEscapeBack(onClose);

  if (!answer)
    return (
      <div className="scheduled-plan">
        <SkeletonGroup label={t('scheduled.add.reading')}>
          <Skeleton variant="title" width="40%" />
          <Skeleton variant="line" width="70%" />
        </SkeletonGroup>
      </div>
    );
  if (!answer.ok)
    return (
      <div className="scheduled-plan">
        <Banner tone="neutral" role="status" heading={nameOf(task)} actionLabel={t('scheduled.tryAgain')} onAction={() => void load()} secondaryLabel={t('scheduled.openOnClaude')} onSecondary={onOpenClaude}>
          {actionErrorText(answer.reason)}
        </Banner>
      </div>
    );

  const { card } = answer;
  const press = async () => {
    setChanged(false);
    const result = await onApprove(card);
    if (!alive.current || result?.reason !== 'changedSince') return;
    setChanged(true);
    await load();
  };
  const name = nameOf(task);
  return (
    <div className="scheduled-plan">
      <SchedulePlanCard
        ref={cardRef}
        tabIndex={-1}
        title={name}
        owner={{ label: t('scheduled.plan.owner'), name: owner, avatar, note: ownerRulesNote(card.ownerRules, owner) }}
        groups={groupsOf(card, task.time, new Date())}
        instructions={{ label: t('scheduled.plan.full'), text: card.instructions }}
        banner={
          changed ? (
            <Banner tone="neutral" role="alert">
              {actionErrorText('changedSince')}
            </Banner>
          ) : undefined
        }
        primary={{ label: t(`scheduled.reapprove.${card.mode}`), onClick: () => void press(), busy, busyLabel: t('scheduled.reapprove.busy') }}
        dismiss={{ label: t('scheduled.notNow'), onClick: onClose }}
        last
        announcement={t('scheduled.reapprove.ready', { name })}
      />
    </div>
  );
}
