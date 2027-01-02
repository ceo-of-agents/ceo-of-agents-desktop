import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { FocusView, type FocusItem, type FocusLink, type FocusViewLabels, type StreamColorName, type WaitingSequenceAction } from '@ceo-of-agents/design-system';
import type { WaitingItem } from '../shared/types';
import type { StreamSummary } from '../shared/streams';
import { t, tn } from '../shared/strings';
import { api } from './api';
import { useDsAvatars, type PersonAvatar } from './ds-avatar';
import type { ItemOwnerView } from './item-owner';
import { buildDeck, childCountOf, linkChipsOf, newItemCount, newItemsAnnouncement, openingPosition, recommendedKey, rememberCode, rememberedCode, resolveFocus, type FocusPosition } from './focus-logic';
import { useLooksContext } from './look-context';
import { OrgUpdateFix } from './OrgUpdateFix';
import { InlineBody, Markdown } from './Markdown';
import { stripMarkdown } from './markdown-safety';
import { itemTitle as titleOf, waitingKindKey, whenLabel } from './panel-logic';
import { cardKindOf } from './WaitingCard';
import { pendingStore, UNDO_MS } from './pending-send';
import { startWaitingAction } from './waiting-actions';
import { asksTheCeo } from '../shared/waiting';
import { streamName, type StreamColors } from './waiting-streams-logic';

interface Props {
  open: boolean;
  orgId: string;
  /** The org's waiting items (parsed ones only), in any order. */
  items: WaitingItem[];
  onClose(): void;
  /** Start on this item (a card click, a code in the chat). A new `nonce` moves a view that is still on screen to it as well. */
  startAt?: { code: string; nonce: number } | null;
  /** Reply and Answer: the view closes and the chief of staff tab opens with the item as a chip in the composer. */
  onReply(code: string | null, text?: string): void;
  /** Who an item belongs to, for its avatar (absent, or null for an item: the chief of staff, who holds the list). */
  ownerOf?(item: WaitingItem): ItemOwnerView | null;
  /** The open stream an item belongs to: its name is the slide's label. */
  streamOf?(item: WaitingItem): StreamSummary | null;
  /** The color of each stream that waits, by slug. */
  streamColors?: StreamColors;
  /** A click on that label: opens the stream of the item `code`. */
  onOpenStream?(slug: string, code: string): void;
  /** The items the stream filter shows: the view goes through them only. Null or absent: no filter. */
  shown?: ReadonlySet<string> | null;
  /** The chief of staff's name, for "Sent to ..." (absent: the role word). */
  cosName?: string;
  /** What the back button says when something other than the chat is under the view. */
  backLabel?: string;
  /** Where focus goes on close when what opened the view is gone. */
  fallbackFocus?: RefObject<HTMLElement>;
}

/** The focus view of "Waiting on you": one item at a time, large, over the whole window (the design system's `FocusView`). */
export function WaitingFocus(p: Props) {
  return <FocusBody key={p.orgId} {...p} />;
}

const labelsOf = (cosName: string, back = t('view.back')): FocusViewLabels => ({
  title: t('waiting.title'),
  dialogLabel: t('waiting.focus.label'),
  back,
  previous: t('waiting.focus.previous'),
  next: t('waiting.focus.next'),
  approve: t('waiting.approve'),
  decline: t('waiting.decline'),
  done: t('waiting.done'),
  answer: t('waiting.answer'),
  reply: t('waiting.reply'),
  undo: t('waiting.undo'),
  close: t('waiting.focus.close'),
  hint: t('waiting.focus.hint'),
  empty: t('waiting.empty'),
  position: (index, count) => t('waiting.focus.position', { index, count }),
  slideName: (index, count, title) => t('waiting.focus.slide', { index, count, title }),
  announce: (index, count, item) => {
    const parts = [item.kindLabel, item.title, item.urgency && item.urgency !== 'normal' ? item.urgencyLabel : null].filter(Boolean);
    return `${t('waiting.focus.position', { index, count })}. ${parts.join(', ')}.`;
  },
  pending: (action, item) => `${stripEllipsis(pendingWords(action))} ${item.title}…`,
  pendingAnnounce: (action, item) => t('waiting.focus.pendingUndo', { what: stripEllipsis(pendingWords(action)), title: item.title }),
  sent: t('waiting.sent', { cosName }),
});

const stripEllipsis = (s: string): string => s.replace(/…$/, '');
const pendingWords = (a: WaitingSequenceAction): string => t(`waiting.pending.${a.type}`, { key: a.type === 'option' ? a.key : '' });

/** One item as a slide: its meta row, text, links and, for a decision, its card. */
function slideOf(item: WaitingItem, all: WaitingItem[], avatar: PersonAvatar, stream: StreamSummary | null, color: StreamColorName | undefined, onAsked: () => void): FocusItem {
  const kindKey = waitingKindKey(item);
  const card = item.card;
  const cardOptions = (card?.options ?? []).map((o) => ({ key: o.key, label: stripMarkdown(o.label) }));
  const itemOptions = (item.options ?? []).map((o) => ({ key: o.key, label: stripMarkdown(o.label) }));
  const parent = item.parent ? all.find((x) => x.code === item.parent) : undefined;
  const children = childCountOf(all, item.code);
  const noCard = item.action === 'decide' && !card;
  return {
    id: item.code,
    kind: cardKindOf(item, false),
    title: titleOf(item),
    titleContent: <InlineBody text={item.title ?? item.text} />,
    kindLabel: kindKey ? t(kindKey) : undefined,
    tagLabel: stream ? streamName(stream) : undefined,
    tagColor: stream ? color : undefined,
    tagActionLabel: stream ? t('waiting.openStream', { title: streamName(stream) }) : undefined,
    urgency: item.urgency ?? 'normal',
    urgencyLabel: item.urgency === 'high' ? t('waiting.urgency.high') : item.urgency === 'low' ? t('waiting.urgency.low') : undefined,
    avatar,
    slotLabel: whenLabel(item),
    parentLabel: parent ? t('waiting.focus.partOf', { title: titleOf(parent) }) : undefined,
    // An item with no kind tag has no buttons until the org is updated: the update's button goes with its text.
    text: item.action === null ? (
      <>
        {item.title && item.text ? <InlineBody text={item.text} /> : null}
        <OrgUpdateFix onAsked={onAsked} />
      </>
    ) : item.title && item.text ? <InlineBody text={item.text} /> : undefined,
    childrenNote: children > 0 ? tn('waiting.focus.children', children) : undefined,
    status: item.status ? t('waiting.status', { status: item.status }) : undefined,
    oldFormatHint: item.action === null ? t('waiting.untaggedHint') : noCard ? t('waiting.focus.noCard', { title: titleOf(item) }) : undefined,
    links: linkChipsOf(item).map((c): FocusLink => ({ url: c.url, label: c.label, kind: c.kind === 'host' ? 'link' : c.kind, tooltip: c.url })),
    options: itemOptions.length >= 2 ? itemOptions : cardOptions,
    recommendedKey: card ? (recommendedKey(card.recommendation, card.options) ?? undefined) : undefined,
    optionsLabel: t('waiting.focus.options.label', { title: titleOf(item) }),
    recommendedLabel: t('waiting.focus.recommended'),
    decision: card
      ? {
          contextHeading: t('waiting.focus.context'),
          context: card.context ? <div className="md"><Markdown text={card.context} /></div> : null,
          optionsHeading: t('waiting.focus.options'),
          recommendationHeading: t('waiting.focus.recommendation'),
          recommendation: card.recommendation ? <div className="md"><Markdown text={card.recommendation} /></div> : null,
          proposedBy: card.proposedBy ? t('waiting.focus.proposedBy', { who: card.proposedBy }) : '',
          escalatedLabel: card.escalate ? t('waiting.focus.holding') : undefined,
        }
      : undefined,
  };
}

function FocusBody({ open, orgId, items, startAt, onClose, onReply, ownerOf, streamOf, streamColors, onOpenStream, shown, cosName: cos, backLabel, fallbackFocus }: Props) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const { orgId: looksOrg } = useLooksContext();

  const version = useSyncExternalStore(pendingStore.subscribe, pendingStore.version, pendingStore.version);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the store's change signal
  const pending = useMemo(() => pendingStore.list(orgId), [orgId, version]);
  // An item leaves the deck once its message is sent; during the undo window it stays, with the sheet's own strip.
  const sent = useMemo(() => new Set(pending.filter((x) => x.stage === 'sent').map((x) => x.code)), [pending]);
  const full = useMemo(() => buildDeck(items, sent), [items, sent]);
  // While a filter is on the view goes through the items it shows. An opening on an item it hides, or one that finds them all
  // gone, goes through the whole list instead, and stays so until the view is opened again.
  const whole = useRef(false);
  const opening = useRef<string | null>(null);
  const openingNow = open ? String(startAt?.nonce ?? '') : null;
  if (openingNow !== null && openingNow !== opening.current) whole.current = !!startAt && !!shown && !shown.has(startAt.code);
  opening.current = openingNow;
  const filtered = shown ? full.filter((i) => shown.has(i.code)) : full;
  if (open && filtered.length === 0 && full.length > 0) whole.current = true;
  const deck = whole.current ? full : filtered;

  // Where the view stands: kept by the item's code, so a re-read of the hq never moves it.
  const nav = useRef<FocusPosition | null>(null);
  const appliedStart = useRef<number | null>(null);
  if (nav.current === null) {
    nav.current = openingPosition(deck, startAt?.code ?? rememberedCode(orgId));
    appliedStart.current = startAt?.nonce ?? null;
  } else if (startAt && startAt.nonce !== appliedStart.current) {
    nav.current = openingPosition(deck, startAt.code);
    appliedStart.current = startAt.nonce;
  }
  const pos = resolveFocus(deck, nav.current);
  // A view never opened has no place to keep: it opens on the first item, whatever the filter or the hq moved meanwhile.
  const seen = useRef(false);
  if (open) seen.current = true;
  nav.current = seen.current ? pos : null;
  const curCode = deck.length > 0 ? deck[pos.index].code : null;
  useEffect(() => {
    if (open) rememberCode(orgId, curCode);
  }, [open, orgId, curCode]);

  // "New items" announcement (polite): the sheet announces moves and actions itself.
  const [eventLive, setEventLive] = useState('');
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    // A `{wait}` group heading asks nothing: it is neither a slide nor a new item.
    const asks = items.filter(asksTheCeo);
    if (known.current) {
      const fresh = newItemCount(known.current, asks);
      if (fresh > 0) setEventLive(newItemsAnnouncement(fresh));
    }
    known.current = new Set([...(known.current ?? []), ...asks.map((i) => i.code)]);
  }, [items]);

  const owners = deck.map((i) => ({ item: i, owner: ownerOf?.(i) }));
  const cosName = cos ?? t('orgchart.cos.role');
  const avatars = useDsAvatars(looksOrg, owners.map(({ item, owner }) => ({ id: item.code, target: owner?.target ?? { kind: 'cos' as const }, look: owner?.look, name: owner?.name ?? cosName })));
  const slides = owners.map(({ item }) => {
    const stream = streamOf?.(item) ?? null;
    return slideOf(item, items, avatars[item.code], stream, (stream && streamColors?.get(stream.slug)) || undefined, onClose);
  });
  const byCode = (code: string) => deck.find((i) => i.code === code);

  return (
    <>
      <FocusView
        open={open}
        items={slides}
        index={pos.index}
        onIndexChange={(index) => {
          if (index < 0 || index >= deck.length) return;
          nav.current = { code: deck[index].code, index };
          rerender();
        }}
        labels={labelsOf(cosName, backLabel)}
        fallbackFocus={fallbackFocus}
        onClose={onClose}
        undoWindowMs={UNDO_MS}
        onAction={(slide, action) => {
          startWaitingAction(orgId, slide.id, action.type, action.type === 'option' ? action.key : undefined);
        }}
        onUndo={(slide) => {
          // The item comes back to its sorted place and the view goes back to it.
          nav.current = { code: slide.id, index: nav.current?.index ?? 0 };
          pendingStore.undo(orgId, slide.id);
          rerender();
        }}
        onReply={(slide) => {
          const item = byCode(slide.id);
          if (!item) return;
          // The sheet has one Reply callback for "Answer" and "Reply": an item that is answered (a decision without options) carries no text.
          if (item.action === 'decide' && (item.options?.length ?? 0) < 2) onReply(item.code);
          else onReply(item.code, item.text || item.title);
        }}
        onTagClick={(slide) => {
          const item = byCode(slide.id);
          const stream = item && streamOf?.(item);
          if (stream) onOpenStream?.(stream.slug, slide.id);
        }}
        onOpenLink={(link) => void api().openExternal(link.url)}
      />
      <div className="sr-only" role="status" aria-live="polite">{eventLive}</div>
    </>
  );
}
