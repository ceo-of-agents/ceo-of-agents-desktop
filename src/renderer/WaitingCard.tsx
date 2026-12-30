import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { WaitingCard, type StreamColorName, type WaitingCardLabels, type WaitingKind, type WaitingSequenceAction } from '@ceo-of-agents/design-system';
import type { WaitingItem } from '../shared/types';
import { t, tn } from '../shared/strings';
import { useDsAvatars } from './ds-avatar';
import type { ItemOwnerView } from './item-owner';
import { useLooksContext } from './look-context';
import { ageText } from './logic';
import { InlineBody } from './Markdown';
import { stripMarkdown } from './markdown-safety';
import { dueDisplay, hasLongOption, sinceLabel, waitingKindKey } from './panel-logic';
import { pendingStore, UNDO_MS } from './pending-send';
import { startWaitingAction } from './waiting-actions';

/** The kind of card an item is: a `{wait}` heading with items under it is a group, an item with no kind tag is neutral. */
export function cardKindOf(item: WaitingItem, hasChildren: boolean): WaitingKind {
  if (item.action === 'wait') return hasChildren ? 'group' : 'neutral';
  if (item.action === 'ok') return 'approve';
  if (item.action === 'do') return 'task';
  if (item.action === 'decide') return 'decide';
  return 'neutral';
}

/** Words of the card, from the app's strings. */
export function waitingLabels(cosName: string): WaitingCardLabels {
  return {
    approve: t('waiting.approve'),
    decline: t('waiting.decline'),
    done: t('waiting.done'),
    answer: t('waiting.answer'),
    reply: t('waiting.reply'),
    undo: t('waiting.undo'),
    showMore: t('panel.showMore'),
    showLess: t('panel.showLess'),
    moreOptions: t('waiting.moreOptions'),
    fewerOptions: t('waiting.lessOptions'),
    approving: t('waiting.pending.approve'),
    declining: t('waiting.pending.decline'),
    markingDone: t('waiting.pending.done'),
    sendingOption: (key) => t('waiting.pending.option', { key }),
    sentTo: t('waiting.sent', { cosName }),
    optionButton: (key) => t('waiting.option.pick', { key }),
    itemsBelow: (count) => tn('waiting.group', count),
    itemsUnder: (title) => t('waiting.group.label', { title }),
  };
}

const sequenceOf = (a: WaitingSequenceAction): { kind: 'approve' | 'decline' | 'done' | 'option'; key?: string } =>
  a.type === 'option' ? { kind: 'option', key: a.key } : { kind: a.type };

interface Props {
  item: WaitingItem;
  orgId: string;
  cosName: string;
  /** The item left the list: the card collapses out, then `onLeft`. */
  leaving: boolean;
  onLeft?(): void;
  onAnswer(code: string | null, text?: string): void;
  /** Still shown (held under the pointer) but no longer waiting: nothing is sent, and any action says so. */
  gone?: boolean;
  /** Opens the item on its own (a click on the card outside its buttons, or its title). */
  onOpen?(code: string): void;
  /** Who the item belongs to (structured attribution only, see `itemOwner`); absent: the chief of staff, who holds the list. */
  owner?: ItemOwnerView | null;
  /** The open stream the item belongs to: its name is the card's label, and a click on it opens the stream. */
  stream?: { title: string; color?: StreamColorName; onOpen(): void } | null;
  /** The items under this one (as cards), nested in the card. */
  group?: { count: number; children: ReactNode };
}

/**
 * One waiting item as the design system's card. The 4 s undo window and the send belong to the app's pending store, so they
 * outlive the card (another org selected, the panel hidden): the card's own window only draws it.
 */
export function WaitingItemCard({ item, orgId, cosName, leaving, gone, onLeft, onAnswer, onOpen, owner, stream, group }: Props) {
  const live = useSyncExternalStore(pendingStore.subscribe, () => pendingStore.get(orgId, item.code), () => undefined);
  // The card shows "Sent to ..." until its item leaves; when the store gives up on it (the chief of staff's turn ended and the item is still there), the card starts over.
  const [epoch, setEpoch] = useState(0);
  const lastStage = useRef<string | undefined>(undefined);
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  useEffect(() => {
    const was = lastStage.current;
    lastStage.current = live?.stage;
    if (live || was !== 'sent') return;
    const id = setTimeout(() => {
      if (!leavingRef.current) setEpoch((n) => n + 1);
    }, 0);
    return () => clearTimeout(id);
  }, [live]);

  const { orgId: looksOrg } = useLooksContext();
  const target = owner?.target ?? { kind: 'cos' as const };
  const avatar = useDsAvatars(looksOrg, [{ id: 'owner', target, look: owner?.look, name: owner?.name ?? cosName }]).owner;

  const kind = cardKindOf(item, (group?.count ?? 0) > 0);
  const age = ageText(item.since);
  const since = sinceLabel(item.since);
  const due = dueDisplay(item.due);
  const tip = due?.overdue ? t('waiting.due.tooltip', { due: due.label, date: since }) : since ? t('waiting.since', { date: since }) : '';
  const kindKey = waitingKindKey(item);
  const title = stripMarkdown(item.title ?? item.text);
  const body = item.title ? stripMarkdown(item.text) : undefined;

  return (
    <WaitingCard
      key={epoch}
      kind={kind}
      compact
      title={title}
      titleContent={<InlineBody text={item.title ?? item.text} />}
      body={body}
      bodyContent={item.title && item.text ? <InlineBody text={item.text} /> : undefined}
      status={item.status ? t('waiting.status', { status: item.status }) : undefined}
      avatar={avatar}
      kindLabel={kindKey ? t(kindKey) : undefined}
      tagLabel={stream?.title}
      tagColor={stream?.color}
      tagActionLabel={stream ? t('waiting.openStream', { title: stream.title }) : undefined}
      onTagClick={stream?.onOpen}
      urgency={item.urgency ?? 'normal'}
      urgencyLabel={item.urgency === 'high' ? t('waiting.urgency.high') : item.urgency === 'low' ? t('waiting.urgency.low') : undefined}
      ageLabel={due ? due.text : age || undefined}
      ageTooltip={(due?.overdue && !since ? due.label : tip) || undefined}
      overdue={due?.overdue}
      options={(item.options ?? []).map((o) => ({ key: o.key, label: stripMarkdown(o.label) }))}
      longOptions={hasLongOption(item)}
      labels={waitingLabels(cosName)}
      onOpen={onOpen ? () => onOpen(item.code) : undefined}
      // A held card that stopped waiting: opening it is how the app says so, and the card runs no undo window of its own.
      pending={gone ? null : undefined}
      onAnswer={() => (gone ? onOpen?.(item.code) : onAnswer(item.code))}
      onReply={() => (gone ? onOpen?.(item.code) : onAnswer(item.code, item.text || item.title))}
      onAction={(a) => {
        if (gone) return onOpen?.(item.code);
        const s = sequenceOf(a);
        startWaitingAction(orgId, item.code, s.kind, s.key);
      }}
      onUndo={() => pendingStore.undo(orgId, item.code)}
      undoWindowMs={UNDO_MS}
      leaving={leaving}
      onLeft={onLeft}
      groupCount={group?.count}
      groupItems={group?.children}
    />
  );
}
