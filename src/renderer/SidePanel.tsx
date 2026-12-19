import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { DepartmentList, DepartmentRow, DepartmentsSection, Skeleton, WaitingCard, WaitingList } from '@ceo-of-agents/design-system';
import type { ResolvedLook } from '../shared/looks';
import type { Department, Dispatch, TabInfo, Tip, WaitingEntry, WaitingItem } from '../shared/types';
import { t } from '../shared/strings';
import { own } from '../shared/own';
import { useDsAvatars, type PersonAvatar } from './ds-avatar';
import { useHeldDepartments } from './side-departments';
import { useSettleOnMount } from './settle-motion';
import type { ItemOwnerView } from './item-owner';
import { DepartmentDispatches, HelpersBlock } from './DispatchIndicator';
import { dispatchesOfDepartment, NO_DISPATCHES } from './dispatch-logic';
import { useLooksContext } from './look-context';
import { stripMarkdown } from './markdown-safety';
import {
  defaultPanelState, isUntagged, isWaitingItem, loadPanelState, savePanelState,
  type PanelSection, type PanelState,
} from './logic';
import { groupWaiting, mergeLeaving, waitingActionSpecs, type LeavingRow, type WaitingGroup } from './panel-logic';
import { asksTheCeo } from '../shared/waiting';
import { pendingStore } from './pending-send';
import { InlineBody } from './Markdown';
import { cardKindOf, waitingLabels, WaitingItemCard } from './WaitingCard';
import { TipCard } from './TipCard';

interface Props {
  orgId: string;
  cosName: string;
  waiting: WaitingEntry[];
  departments: Department[];
  /** org.yaml cannot be read and there is no earlier good read: the list is empty for that reason (the chart shows the error). */
  orgUnreadable?: boolean;
  tabs: TabInfo[];
  /** Ids of the department chats whose turn is running. */
  busyTabIds: string[];
  /** The chief of staff's turn is running. */
  cosBusy: boolean;
  /** When the chief of staff's current turn started (ms), null when idle. */
  cosTurnStartedAt: number | null;
  /** Reply or Answer on a waiting item; `code` is null for a line the app could not parse (the raw line is the target). */
  onAnswer(code: string | null, text?: string): void;
  /** Starts a chat with the department, or focuses its open one. */
  onChat(agent: string): void;
  /** Opens the department's Skills panel. */
  onOpenSkills?(departmentId: string): void;
  /** Opens the Org chart view (in place of the thread). */
  onOpenChart(): void;
  /** The resolved look of each department, by department id (missing: neutral initials). */
  looks: Record<string, ResolvedLook | null>;
  /** The looks are loaded (the org's chart has arrived). Until then the department rows are held back, so they appear once with their looks. Default true. */
  looksReady?: boolean;
  /** The chief of staff's dispatches of this org (running ones and ended ones not yet seen); shown under each department's row. */
  dispatches?: Dispatch[];
  /** Changes when the CEO node of the org chart asks to show "Waiting on you": the section opens and scrolls into view. */
  revealWaiting: number;
  /** A click on a running-work line (a helper or a department task): opens its full view. */
  onOpenDispatch?(d: Dispatch): void;
  /** The icon button of the Waiting header: opens the focus view. */
  onOpenFocus?(): void;
  /** A click on a waiting card (not on one of its buttons or links): opens that item on its own. */
  onOpenItem?(code: string): void;
  /** The org's current contextual tip (null: none; the box is then not rendered). */
  tip?: Tip | null;
  /** The tip text was clicked: the phrase goes to the chief of staff's message box (never sent). */
  onUseTip?(phrase: string): void;
  /** "Got it" on the tip: dismisses it for good and shows the next one. */
  onDismissTip?(id: string): void;
  /** Who a waiting item belongs to (structured attribution only), for its avatar; absent: no avatars. */
  ownerOf?(item: WaitingItem): ItemOwnerView | null;
  /** "Next tip": shows the next applicable tip. Hidden when `tipCount` is 1. */
  onNextTip?(): void;
  /** How many tips apply (the "Next tip" button shows from 2). */
  tipCount?: number;
}

interface PanelCtx {
  orgId: string;
  open: PanelState;
  toggle(section: PanelSection): void;
  onOpenItem?(code: string): void;
  ownerOf?(item: WaitingItem): ItemOwnerView | null;
}

// Created in SidePanel: sections read the org id, their open state and the card hooks from here.
const PanelContext = createContext<PanelCtx>({ orgId: '', open: defaultPanelState(), toggle: () => {} });

const keyOfItem = (w: WaitingItem) => w.code;
const keyOfGroup = (g: WaitingGroup) => g.item.code;

/** The longest a card that left stays if it never reports that its slot closed (the card normally says so itself). */
const LEAVE_FALLBACK_MS = 1000;

/** Rows of a list whose removed items stay while their card collapses out (marked `leaving`); `done(key)` drops one once its slot has closed. */
function useLeavingRows<T>(items: T[], keyOf: (x: T) => string): [LeavingRow<T>[], (key: string) => void] {
  const [rows, setRows] = useState<LeavingRow<T>[]>(() => mergeLeaving([], items, keyOf));
  const merged = useMemo(() => mergeLeaving(rows, items, keyOf), [rows, items, keyOf]);
  useLayoutEffect(() => {
    if (merged.length !== rows.length || merged.some((r, i) => r.key !== rows[i].key || r.leaving !== rows[i].leaving || r.item !== rows[i].item)) setRows(merged);
    if (!merged.some((r) => r.leaving)) return;
    const id = setTimeout(() => setRows((cur) => cur.filter((r) => !r.leaving)), LEAVE_FALLBACK_MS);
    return () => clearTimeout(id);
  }, [merged, rows]);
  const done = useCallback((key: string) => setRows((cur) => cur.filter((r) => r.key !== key || !r.leaving)), []);
  return [merged, done];
}

/** The child cards of a parent, in the order of the hq file, each with its own actions. */
function WaitingChildren({ kids, orgId, cosName, onAnswer }: { kids: WaitingItem[]; orgId: string; cosName: string; onAnswer: Props['onAnswer'] }) {
  const { onOpenItem, ownerOf } = useContext(PanelContext);
  const [rows, done] = useLeavingRows(kids, keyOfItem);
  return (
    <>
      {rows.map((r) => (
        <WaitingItemCard key={r.key} item={r.item} orgId={orgId} cosName={cosName} leaving={r.leaving} onLeft={() => done(r.key)} onAnswer={onAnswer} onOpen={onOpenItem} owner={ownerOf?.(r.item)} />
      ))}
    </>
  );
}

/** True when the card of an item carries the affirmative action (the one filled button of the list goes to the first such card). */
const hasAffirmative = (item: WaitingItem, hasKids: boolean): boolean => {
  const kind = cardKindOf(item, hasKids);
  return kind === 'approve' || kind === 'task' || (kind === 'decide' && !waitingActionSpecs(item).visible.some((s) => s.id === 'option'));
};

/** The card of a line the app could not parse: its text and Reply. */
function UnparsedCard({ text, cosName, onAnswer }: { text: string; cosName: string; onAnswer: Props['onAnswer'] }) {
  return (
    <WaitingCard
      data-unparsed=""
      kind="neutral"
      compact
      title={stripMarkdown(text)}
      titleContent={<InlineBody text={text} />}
      avatar={{ name: cosName, kind: 'cos' }}
      labels={waitingLabels(cosName)}
      onReply={() => onAnswer(null, text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))}
    />
  );
}

function Waiting({ orgId, cosName, cosBusy, cosTurnStartedAt, waiting, onAnswer, onOpenFocus, sectionRef }: Pick<Props, 'orgId' | 'cosName' | 'cosBusy' | 'cosTurnStartedAt' | 'waiting' | 'onAnswer' | 'onOpenFocus'> & { sectionRef: RefObject<HTMLElement> }) {
  const { open, toggle, onOpenItem, ownerOf } = useContext(PanelContext);
  const items = useMemo(() => waiting.filter(isWaitingItem), [waiting]);
  const groups = useMemo(() => groupWaiting(items), [items]);
  const asking = useMemo(() => items.filter(asksTheCeo).length, [items]);
  const unparsed = waiting.filter((w) => !isWaitingItem(w));
  const [merged, done] = useLeavingRows(groups, keyOfGroup);
  // The section is rebuilt on every org switch: its cards appear at once with it, not one by one a moment later (see settle-motion.ts).
  useSettleOnMount(sectionRef);

  // Tell the pending-send store what is on screen, so a sent card leaves or returns to normal.
  const version = useSyncExternalStore(pendingStore.subscribe, pendingStore.version, pendingStore.version);
  useLayoutEffect(() => {
    pendingStore.observe(orgId, cosBusy, new Set(items.map((w) => w.code)), cosTurnStartedAt);
  }, [orgId, cosBusy, cosTurnStartedAt, items, version]);

  // The older-format hint goes under the cards, and only when an item has no kind tag.
  const untagged = merged.some((r) => !r.leaving && (isUntagged(r.item.item) || r.item.children.some(isUntagged)));
  const firstPrimary = merged.find((r) => !r.leaving && hasAffirmative(r.item.item, r.item.children.length > 0))?.key;
  return (
    <WaitingList
      ref={sectionRef}
      title={t('waiting.title')}
      count={asking}
      countLabel={t('orgchart.waiting', { count: asking })}
      focusViewLabel={t('waiting.focus.open')}
      focusViewShortcut={t('waiting.focus.openShortcut')}
      onOpenFocusView={onOpenFocus}
      emptyLabel={t('waiting.empty')}
      oldFormatHint={untagged ? t('waiting.untaggedHint') : undefined}
      open={open.waiting}
      onOpenChange={() => toggle('waiting')}
    >
      {[
        ...merged.map((r) => {
          const { item, children: kids } = r.item;
          return (
            <WaitingItemCard
              key={r.key}
              item={item}
              orgId={orgId}
              cosName={cosName}
              leaving={r.leaving}
              onLeft={() => done(r.key)}
              onAnswer={onAnswer}
              onOpen={onOpenItem}
              owner={ownerOf?.(item)}
              primary={r.key === firstPrimary}
              group={kids.length > 0 ? { count: kids.length, children: <WaitingChildren kids={kids} orgId={orgId} cosName={cosName} onAnswer={onAnswer} /> } : undefined}
            />
          );
        }),
        ...unparsed.map((w, i) => (isWaitingItem(w) ? null : <UnparsedCard key={`u${i}`} text={w.unparsed} cosName={cosName} onAnswer={onAnswer} />)),
      ]}
    </WaitingList>
  );
}

/** What the department rows are drawn from. Everything here is a value or a stable callback: the rows re-render only when one of them changes. */
interface DepartmentRowsProps {
  departments: Department[];
  avatars: Record<string, PersonAvatar>;
  /** Ids of the departments whose chat has a turn running. */
  working: string[];
  dispatches: Dispatch[];
  cosName: string;
  canOpenSkills: boolean;
  canOpenLook: boolean;
  onChat(agent: string): void;
  onOpenSkills(departmentId: string): void;
  onOpenLook(departmentId: string): void;
  onOpenDispatch?(d: Dispatch): void;
}

/** The ids of the departments that have a chat with a turn running (a list of values, so it compares by content). */
export const workingDepartments = (departments: readonly Department[], tabs: readonly TabInfo[], busyTabIds: readonly string[]): string[] =>
  departments.filter((d) => tabs.some((x) => x.agent === d.agent && busyTabIds.includes(x.tabId))).map((d) => d.id);

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The department rows. The package measures its rows on every render to move them, so a render that changes nothing (a fold
 * that opens or closes, a state change elsewhere in the app) must not reach them: memoised on what they draw. Keys are the
 * position, not the department: an org switch updates the rows in place (no row leaves, none enters, no height moves); only a
 * longer or shorter list adds or removes rows at the end.
 */
const DepartmentRows = memo(function DepartmentRows({ departments, avatars, working, dispatches, cosName, canOpenSkills, canOpenLook, onChat, onOpenSkills, onOpenLook, onOpenDispatch }: DepartmentRowsProps) {
  // The rows are measured once they have settled, so the first change after they appear does not slide them (see settle-motion.ts).
  const list = useRef<HTMLUListElement>(null);
  useSettleOnMount(list);
  return (
    <DepartmentList ref={list} label={t('departments.title')}>
      {departments.flatMap((d, i) => {
        const persona = stripMarkdown(d.persona);
        const lines = dispatchesOfDepartment(dispatches, d.id);
        const row = (
          <DepartmentRow
            key={`row-${i}`}
            name={persona}
            role={stripMarkdown(d.role)}
            avatar={avatars[d.id]}
            working={working.includes(d.id)}
            workingLabel={t('departments.running')}
            skillsLabel={canOpenSkills ? t('skills.panel.sidePanel', { name: persona }) : undefined}
            onLookClick={canOpenLook ? () => onOpenLook(d.id) : undefined}
            lookLabel={t('thread.avatar.openLook', { name: persona })}
            onSkills={canOpenSkills ? () => onOpenSkills(d.id) : undefined}
            chatLabel={t('departments.chat')}
            onChat={() => onChat(d.agent)}
            actionsAlwaysVisible
          />
        );
        return lines.length === 0
          ? [row]
          : [row, <li className="dept-dispatches" key={`row-${i}-dispatches`}><DepartmentDispatches dispatches={lines} name={persona} cosName={cosName} onOpen={onOpenDispatch} /></li>];
      })}
    </DepartmentList>
  );
}, (a, b) => a.departments === b.departments && a.avatars === b.avatars && sameList(a.working, b.working) && a.dispatches === b.dispatches && a.cosName === b.cosName && a.canOpenSkills === b.canOpenSkills && a.canOpenLook === b.canOpenLook && a.onOpenDispatch === b.onOpenDispatch);

function Departments({ orgId, departments: current, orgUnreadable, tabs, busyTabIds, looks: currentLooks, looksReady = true, dispatches = NO_DISPATCHES, cosName, onChat, onOpenSkills, onOpenChart, onOpenDispatch }: Pick<Props, 'orgId' | 'departments' | 'orgUnreadable' | 'tabs' | 'busyTabIds' | 'looks' | 'looksReady' | 'dispatches' | 'cosName' | 'onChat' | 'onOpenSkills' | 'onOpenChart' | 'onOpenDispatch'>) {
  const { open, toggle } = useContext(PanelContext);
  const { openLook } = useLooksContext();
  // One swap per org switch: the previous org's rows stay until the next org's rows and looks are all resolved (see side-departments.ts).
  const shown = useHeldDepartments(orgId, current, currentLooks, looksReady);
  const departments = shown?.departments ?? NO_DEPARTMENTS;
  const looks = shown?.looks ?? NO_LOOKS;
  // The one shared avatar helper. `useHeldDepartments` has already fetched the pictures into the cache, so they are read on this very render.
  const avatarsNow = useDsAvatars(shown?.orgId, departments.map((d) => ({ id: d.id, target: { kind: 'department' as const, id: d.id }, look: own(looks, d.id), name: d.persona })));
  // The avatar props keep their identity while their content does not (the helper builds a new object on every render).
  const kept = useRef(avatarsNow);
  if (!sameAvatars(kept.current, avatarsNow)) kept.current = avatarsNow;
  const avatars = kept.current;
  // Callbacks that never change identity, so the memoised rows are not rebuilt by them.
  const latest = useRef({ onChat, onOpenSkills, openLook, onOpenDispatch });
  latest.current = { onChat, onOpenSkills, openLook, onOpenDispatch };
  const stable = useRef({
    chat: (agent: string) => latest.current.onChat(agent),
    skills: (id: string) => latest.current.onOpenSkills?.(id),
    look: (id: string) => latest.current.openLook?.({ kind: 'department', id }),
    dispatch: (d: Dispatch) => latest.current.onOpenDispatch?.(d),
  }).current;
  const working = workingDepartments(departments, tabs, busyTabIds);
  const keptWorking = useRef(working);
  if (!sameList(keptWorking.current, working)) keptWorking.current = working;
  // One child only: the package shows its empty text when it has none.
  const body = !shown ? (
    // One placeholder per department the org has (at least one), as tall as a row, so the rows take their place without moving what is below.
    <div className="dept-placeholder" aria-hidden="true">
      {Array.from({ length: Math.min(Math.max(current.length, 1), 8) }, (_, i) => <div className="dept-placeholder__row" key={i}><Skeleton variant="line" /></div>)}
    </div>
  ) : departments.length > 0 ? (
    <DepartmentRows
      departments={departments}
      avatars={avatars}
      working={keptWorking.current}
      dispatches={dispatches}
      cosName={cosName}
      canOpenSkills={!!onOpenSkills}
      canOpenLook={!!openLook}
      onChat={stable.chat}
      onOpenSkills={stable.skills}
      onOpenLook={stable.look}
      onOpenDispatch={stable.dispatch}
    />
  ) : undefined;
  return (
    <DepartmentsSection
      title={t('departments.title')}
      count={shown ? departments.length : current.length}
      orgChartLabel={t('orgchart.open')}
      onOpenOrgChart={onOpenChart}
      emptyText={t(orgUnreadable ? 'departments.unreadable' : 'departments.empty')}
      open={open.departments}
      onOpenChange={() => toggle('departments')}
    >
      {body}
    </DepartmentsSection>
  );
}

const NO_DEPARTMENTS: Department[] = [];
const NO_LOOKS: Record<string, ResolvedLook | null> = {};

/** True when two avatar maps hold the same props (the picture by value, the icon node by identity: it is rebuilt each time, so by its name). */
export function sameAvatars(a: Record<string, PersonAvatar>, b: Record<string, PersonAvatar>): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => {
    const x = a[k] as unknown as Record<string, unknown> | undefined;
    const y = b[k] as unknown as Record<string, unknown> | undefined;
    if (!x || !y) return x === y;
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    return [...keys].every((f) => (f === 'iconNode' ? sameIconNode(x[f], y[f]) : x[f] === y[f]));
  });
}

const sameIconNode = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  const pa = (a as { props?: { name?: string } } | null)?.props;
  const pb = (b as { props?: { name?: string } } | null)?.props;
  return !!pa && !!pb && pa.name === pb.name;
};

export function SidePanel(p: Props) {
  const [panel, setPanel] = useState(() => ({ orgId: p.orgId, open: loadPanelState(localStorage, p.orgId) }));
  const waitingRef = useRef<HTMLElement>(null);
  let open = panel.open;
  if (panel.orgId !== p.orgId) {
    // another org selected: load its remembered state
    open = loadPanelState(localStorage, p.orgId);
    setPanel({ orgId: p.orgId, open });
  }
  // The CEO node of the org chart: open "Waiting on you" and bring it into view once the panel has room.
  const lastReveal = useRef(p.revealWaiting);
  useEffect(() => {
    if (p.revealWaiting === lastReveal.current) return;
    lastReveal.current = p.revealWaiting;
    if (!open.waiting) {
      const next = { ...open, waiting: true };
      savePanelState(localStorage, p.orgId, next);
      setPanel({ orgId: p.orgId, open: next });
    }
    const id = setTimeout(() => waitingRef.current?.scrollIntoView({ block: 'start' }), 260);
    return () => clearTimeout(id);
  }, [p.revealWaiting, p.orgId, open]);
  const toggle = useCallback(
    (section: PanelSection) => {
      const next = { ...open, [section]: !open[section] };
      savePanelState(localStorage, p.orgId, next);
      setPanel({ orgId: p.orgId, open: next });
    },
    [open, p.orgId],
  );
  const ctx: PanelCtx = {
    orgId: p.orgId,
    open,
    toggle,
    onOpenItem: p.onOpenItem,
    ownerOf: p.ownerOf,
  };
  return (
    <PanelContext.Provider value={ctx}>
      <div className="side-panel" role="region" aria-label={t('panel.label')}>
        <HelpersBlock key={`h-${p.orgId}`} dispatches={p.dispatches ?? NO_DISPATCHES} cosName={p.cosName} onOpen={p.onOpenDispatch} />
        <Waiting key={`w-${p.orgId}`} sectionRef={waitingRef} orgId={p.orgId} cosName={p.cosName} cosBusy={p.cosBusy} cosTurnStartedAt={p.cosTurnStartedAt} waiting={p.waiting} onAnswer={p.onAnswer} onOpenFocus={p.onOpenFocus} />
        <Departments
          orgId={p.orgId}
          departments={p.departments}
          orgUnreadable={p.orgUnreadable}
          tabs={p.tabs}
          busyTabIds={p.busyTabIds}
          looks={p.looks}
          looksReady={p.looksReady}
          dispatches={p.dispatches}
          cosName={p.cosName}
          onChat={p.onChat}
          onOpenSkills={p.onOpenSkills}
          onOpenChart={p.onOpenChart}
          onOpenDispatch={p.onOpenDispatch}
        />
        {p.tip && <TipCard key={`t-${p.orgId}`} tip={p.tip} onUse={(phrase) => p.onUseTip?.(phrase)} onDismiss={(id) => p.onDismissTip?.(id)} onNext={() => p.onNextTip?.()} many={(p.tipCount ?? 1) > 1} />}
      </div>
    </PanelContext.Provider>
  );
}
