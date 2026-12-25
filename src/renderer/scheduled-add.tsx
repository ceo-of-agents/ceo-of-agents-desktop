// Adding a task of the account to the org: the card drawn at the end of a chat, and its state, one per org. The card is the
// app's own and lives in memory only: nothing of the task goes into the transcript, the composer, a prompt or a log.
import { useEffect, useRef, useState } from 'react';
import { Banner, LinkButton, SchedulePlanCard, SystemLine } from '@ceo-of-agents/design-system';
import type { AddError, ScheduledAddCard } from '../shared/scheduled';
import { COS_ROLE } from '../shared/skills';
import { t } from '../shared/strings';
import type { OrgChart, OrgId, ThreadId } from '../shared/types';
import { api } from './api';
import { ScheduledChooseOrg } from './ScheduledConnectDialog';
import { useDsAvatars, type AvatarSubject } from './ds-avatar';
import { ownerRulesNote, whatGroups } from './scheduled-detail-logic';
import { nameOf } from './scheduled-logic';

/** Why a task was not added. */
export const addErrorText = (error: AddError): string => t(error === 'orgRepo' ? 'scheduled.add.orgRepo' : error === 'orgNotChosen' ? 'scheduled.org.notChosen' : `scheduled.add.error.${error}`);

/** Who is in charge as an avatar: a department of the chart, else the chief of staff. */
export function ownerSubject(id: string, chart: OrgChart, cosName: string): AvatarSubject {
  const dep = chart.departments.find((d) => d.id === id);
  return dep
    ? { id, target: { kind: 'department', id: dep.id }, look: dep.look, name: dep.displayName }
    : { id, target: { kind: 'cos' }, look: chart.looks?.cos.resolved, name: cosName };
}

export interface AddEntry {
  /** New for every card shown: it is read again from the top. */
  key: number;
  thread: ThreadId;
  card: ScheduledAddCard | null;
  owner: string;
  busy: boolean;
  /** Focus has to go to the card. */
  focus: boolean;
  /** Why it was not added. */
  error: AddError | 'changedUnread' | null;
  /** The card replaces one that no longer held. */
  changed: boolean;
  added?: { id: string; name: string };
}

/** The card of each org. A late answer for a card that was replaced or discarded is dropped. */
export function useScheduledAdd() {
  const [entries, setEntries] = useState<Record<OrgId, AddEntry>>({});
  const keys = useRef(0);
  /** The newest card of each org. */
  const current = useRef<Record<OrgId, number>>({});
  const sending = useRef(new Set<number>());

  const patch = (orgId: OrgId, key: number, change: Partial<AddEntry>) =>
    setEntries((all) => (all[orgId]?.key === key ? { ...all, [orgId]: { ...all[orgId], ...change } } : all));

  const put = (orgId: OrgId, entry: Omit<AddEntry, 'key' | 'busy' | 'focus' | 'error'> & Partial<Pick<AddEntry, 'error'>>) => {
    const key = ++keys.current;
    current.current[orgId] = key;
    setEntries((all) => ({ ...all, [orgId]: { error: null, ...entry, key, busy: false, focus: true } }));
  };

  const show = (orgId: OrgId, thread: ThreadId, card: ScheduledAddCard) => put(orgId, { thread, card, owner: COS_ROLE, changed: false });

  const discard = (orgId: OrgId) => {
    delete current.current[orgId];
    setEntries(({ [orgId]: _gone, ...rest }) => rest);
  };

  const confirm = async (orgId: OrgId) => {
    const entry = entries[orgId];
    if (!entry?.card || sending.current.has(entry.key)) return;
    const { key, card, owner, thread } = entry;
    const { id } = card.task;
    sending.current.add(key);
    patch(orgId, key, { busy: true, error: null });
    const result = await api()
      .addScheduledTask(orgId, { id, token: card.token, owner })
      .catch(() => ({ ok: false as const, error: 'writeFailed' as const }));
    if (current.current[orgId] === key) {
      if (result.ok) patch(orgId, key, { busy: false, card: null, added: { id, name: nameOf(card.task) } });
      // The choice no longer holds: the card says so and offers to make it.
      else if (result.error === 'orgNotChosen') patch(orgId, key, { busy: false, error: result.error, card: { ...card, orgChosen: false } });
      else if (result.error !== 'changed') patch(orgId, key, { busy: false, error: result.error });
      else {
        // What was on screen no longer holds: read it again, for a new click.
        const read = await api()
          .readScheduledForAdd(orgId, { id })
          .catch(() => null);
        if (current.current[orgId] === key) {
          if (read?.kind === 'card') put(orgId, { thread, card: read.card, owner, changed: true });
          else patch(orgId, key, { busy: false, error: read?.kind === 'refused' ? read.error : read?.kind === 'own' ? 'exists' : 'changedUnread' });
        }
      }
    }
    sending.current.delete(key);
  };

  return {
    entryFor: (orgId: OrgId, thread: ThreadId): AddEntry | undefined => (entries[orgId]?.thread === thread ? entries[orgId] : undefined),
    show,
    discard,
    confirm: (orgId: OrgId) => void confirm(orgId),
    setOwner: (orgId: OrgId, owner: string) => setEntries((all) => (all[orgId] && !all[orgId].busy ? { ...all, [orgId]: { ...all[orgId], owner } } : all)),
    focused: (orgId: OrgId, key: number) => patch(orgId, key, { focus: false }),
    /** Giving the whole org was chosen from the card. */
    chosen: (orgId: OrgId, key: number) =>
      setEntries((all) => {
        const entry = all[orgId];
        return entry?.key === key && entry.card ? { ...all, [orgId]: { ...entry, error: null, card: { ...entry.card, orgChosen: true } } } : all;
      }),
  };
}

interface Props {
  orgId: OrgId;
  orgName: string;
  cosName: string;
  chart: OrgChart | null;
  entry: AddEntry;
  /** The card is the last thing to approve in the chat. */
  last: boolean;
  onConfirm(): void;
  onDismiss(): void;
  onOwner(owner: string): void;
  onFocused(): void;
  onOrgChosen(): void;
  onOpen(id: string): void;
  onOpenClaude(): void;
}

export function ScheduledAddView(p: Props) {
  const { entry } = p;
  const said = entry.added ? t('scheduled.add.added', { name: entry.added.name }) : entry.error ? errorText(entry.error) : entry.changed ? t('scheduled.add.changed') : '';
  // Said after the region exists, or it is not announced.
  const [status, setStatus] = useState('');
  useEffect(() => setStatus(said), [said]);
  return (
    <div className="scheduled-add">
      {entry.added ? <AddedLine {...p} text={said} id={entry.added.id} /> : entry.card ? <Card key={entry.key} {...p} card={entry.card} /> : null}
      <span role="status" className="ds-visually-hidden">
        {status}
      </span>
    </div>
  );
}

const errorText = (error: AddError | 'changedUnread'): string => (error === 'changedUnread' ? t('scheduled.add.changedUnread') : addErrorText(error));

function AddedLine({ id, text, onOpen }: Props & { id: string; text: string }) {
  const box = useRef<HTMLDivElement>(null);
  // The button that was pressed is gone with the card.
  useEffect(() => {
    if (document.activeElement === document.body) box.current?.querySelector('button')?.focus();
  }, []);
  return (
    <div ref={box}>
      <SystemLine>
        {text} <LinkButton onClick={() => onOpen(id)}>{t('scheduled.openInSection', { section: t('scheduled.title') })}</LinkButton>
      </SystemLine>
    </div>
  );
}

function Card({ orgId, orgName, cosName, chart, entry, card, last, onConfirm, onDismiss, onOwner, onFocused, onOrgChosen, onOpenClaude }: Props & { card: ScheduledAddCard }) {
  const ref = useRef<HTMLElement>(null);
  const [choosing, setChoosing] = useState(false);
  // After the chat's own focus handling on mount; the card, never a button, so it is read before it is approved.
  useEffect(() => {
    if (!entry.focus) return;
    const timer = setTimeout(() => {
      ref.current?.focus({ preventScroll: true });
      ref.current?.scrollIntoView({ block: 'start' });
      onFocused();
    }, 0);
    return () => clearTimeout(timer);
    // Once per card: it is mounted per key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const owners = [COS_ROLE, ...(chart?.departments.map((d) => d.id) ?? [])];
  const owner = owners.includes(entry.owner) ? entry.owner : COS_ROLE;
  const nameFor = (id: string) => chart?.departments.find((d) => d.id === id)?.displayName ?? cosName;
  const avatars = useDsAvatars(orgId, chart ? [ownerSubject(owner, chart, cosName)] : []);
  // The same rows as an opened task, from what was just read. Nothing the read did not give is filled in.
  const groups = whatGroups(
    { task: { ...card.task, owner, readAt: new Date().toISOString() }, runs: [], approvedAccount: 'same', stated: {}, matches: true, canChange: false, ...(card.orgChosen === undefined ? {} : { orgRepo: true }) },
    card.account,
    new Date(),
  );
  // `orgChosen` is there only when the task can be added with the org.
  const notChosen = card.orgChosen === false && card.account !== null;
  const blocked =
    card.orgRepo && card.orgChosen === undefined ? t('scheduled.add.orgRepo') : card.account === null ? t('scheduled.add.unknownAccount') : notChosen ? t('scheduled.org.notChosen') : undefined;
  return (
    <>
      <SchedulePlanCard
        ref={ref}
        title={nameOf(card.task)}
        owner={{
          label: t('scheduled.plan.owner'),
          name: nameFor(owner),
          avatar: avatars[owner],
          // What was read is added as it is: no rules are put into it.
          note: owner === COS_ROLE ? undefined : ownerRulesNote('asIs', nameFor(owner)),
          select: { value: owner, options: owners.map((id) => ({ value: id, label: nameFor(id) })), onChange: onOwner },
        }}
        groups={groups}
        instructions={{ label: t('scheduled.plan.full'), text: card.instructions }}
        banner={
          // Said beside the button, with the way to choose.
          entry.error && entry.error !== 'orgNotChosen' ? (
            <Banner tone="danger">{errorText(entry.error)}</Banner>
          ) : entry.changed ? (
            <Banner tone="neutral">{t('scheduled.add.changed')}</Banner>
          ) : undefined
        }
        primary={{
          label: t('scheduled.add.confirm', { org: orgName }),
          onClick: onConfirm,
          busy: entry.busy,
          busyLabel: t('scheduled.add.adding'),
          blockedReason: blocked,
          ...(notChosen ? { reasonAction: { label: t('scheduled.org.choose'), onClick: () => setChoosing(true) } } : {}),
        }}
        // The connectors are only listed: they are changed on Claude.
        change={
          card.task.connectors?.length
            ? { label: t('scheduled.openOnClaude'), accessibleName: `${t('scheduled.openOnClaude')}, ${t('scheduled.opensBrowser')}`, onClick: onOpenClaude }
            : undefined
        }
        dismiss={{ label: t('scheduled.notNow'), onClick: onDismiss }}
        last={last}
      />
      {choosing && (
        <ScheduledChooseOrg
          orgId={orgId}
          onClose={() => setChoosing(false)}
          onChosen={() => {
            setChoosing(false);
            onOrgChosen();
            // The link that opened it is gone.
            setTimeout(() => ref.current?.focus());
          }}
        />
      )}
    </>
  );
}
