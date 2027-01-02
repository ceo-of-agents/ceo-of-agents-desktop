import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject, type RefObject } from 'react';
import { DepartmentList, DepartmentRow, DepartmentsSection, Skeleton, useCalmRemoval, WaitingCard, WaitingList, type StreamColorName } from '@ceo-of-agents/design-system';
import type { ResolvedLook } from '../shared/looks';
import type { Department, Dispatch, ScheduledTrialRun, TabInfo, Tip, WaitingEntry, WaitingItem } from '../shared/types';
import { t } from '../shared/strings';
import { own } from '../shared/own';
import { useDsAvatars, type PersonAvatar } from './ds-avatar';
import type { DepartmentsShown } from './side-departments';
import type { ItemOwnerView } from './item-owner';
import { DepartmentDispatches, HelpersBlock, keyOfDispatch } from './DispatchIndicator';
import { dispatchesOfDepartment, NO_DISPATCHES } from './dispatch-logic';
import { placeTrials } from './trial-lines';
import { useLooksContext } from './look-context';
import { stripMarkdown } from './markdown-safety';
import {
  defaultPanelState, isUntagged, isWaitingItem, loadPanelState, savePanelState,
  type PanelSection, type PanelState,
} from './logic';
import { groupWaiting, type WaitingGroup } from './panel-logic';
import { filterWaiting, streamName, streamOfItem, type StreamColors } from './waiting-streams-logic';
import { WaitingStreamFilter } from './WaitingStreamFilter';
import { useLeavingRows } from './leaving-rows';
import { useProblemCards } from './ScheduledProblemCards';
import type { ScheduledProblem } from '../shared/scheduled';
import { countAsks, countOnYou } from '../shared/waiting';
import { pendingStore } from './pending-send';
import { InlineBody } from './Markdown';
import { waitingLabels, WaitingItemCard } from './WaitingCard';
import { TipCard } from './TipCard';
import { OrgUpdateFix } from './OrgUpdateFix';
import { StreamsSection, type StreamsSectionProps } from './StreamsSection';

interface Props {
  orgId: string;
  cosName: string;
  waiting: WaitingEntry[];
  /** The problem cards of the org's scheduled tasks, after its own items. */
  scheduledProblems?: ScheduledProblem[];
  /** Who is in charge of a role's task, for the avatar of a problem card. */
  ownerOfRole?(role: string): ItemOwnerView | null;
  /** Opens a task in the Scheduled view. */
  onOpenScheduled?(taskId: string): void;
  /** A task was deleted from a problem card. */
  onScheduledDeleted?(task: { id: string; name: string }): void;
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
  /** The clock of a department row: the Scheduled section filtered by it. Absent while the section is off. */
  onOpenSchedule?(departmentId: string): void;
  /** Opens the department's Skills panel. */
  onOpenSkills?(departmentId: string): void;
  /** Opens the Org chart view (in place of the thread). */
  onOpenChart(): void;
  /** The department rows with their looks and pictures, already held steady across an org switch by `useHeldDepartments` (App owns it, so the header and the rail follow the same org). Null: not loaded yet, placeholders show. */
  held: DepartmentsShown | null;
  /** The chief of staff's dispatches of this org (running ones and ended ones not yet seen); shown under each department's row. */
  dispatches?: Dispatch[];
  /** Scheduled tasks on trial: running ones and ended ones whose summary was not seen yet. */
  trials?: ScheduledTrialRun[];
  /** A click on a trial's line: brings its summary into view. */
  onOpenTrial?(x: ScheduledTrialRun): void;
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
  /** The Streams section between "Waiting on you" and Departments; absent: none. */
  streams?: StreamsSectionProps;
  /** The color of each stream that waits (`useStreamColors`). */
  streamColors?: StreamColors;
  /** The stream chips that are on (`useStreamSelection`); without `onSelectStreams` there is no filter. */
  selectedStreams?: readonly string[];
  onSelectStreams?(next: string[]): void;
}

interface StreamTag { title: string; color?: StreamColorName; onOpen(): void }

interface PanelCtx {
  orgId: string;
  open: PanelState;
  toggle(section: PanelSection): void;
  onOpenItem?(code: string): void;
  ownerOf?(item: WaitingItem): ItemOwnerView | null;
  /** The stream label of an item's card, null when it has none. */
  streamTag(item: WaitingItem): StreamTag | null;
}

// Created in SidePanel: sections read the org id, their open state and the card hooks from here.
const PanelContext = createContext<PanelCtx>({ orgId: '', open: defaultPanelState(), toggle: () => {}, streamTag: () => null });

const keyOfItem = (w: WaitingItem) => w.code;
const keyOfGroup = (g: WaitingGroup) => g.item.code;

/** The child cards of a parent, in the order of the hq file, each with its own actions. */
function WaitingChildren({ kids, gone, orgId, cosName, onAnswer }: { kids: WaitingItem[]; gone: ReadonlySet<string>; orgId: string; cosName: string; onAnswer: Props['onAnswer'] }) {
  const { onOpenItem, ownerOf, streamTag } = useContext(PanelContext);
  const [rows, done] = useLeavingRows(kids, keyOfItem);
  return (
    <>
      {rows.map((r) => (
        <WaitingItemCard key={r.key} item={r.item} gone={gone.has(r.key)} orgId={orgId} cosName={cosName} leaving={r.leaving} onLeft={() => done(r.key)} onAnswer={onAnswer} onOpen={onOpenItem} owner={ownerOf?.(r.item)} stream={streamTag(r.item)} />
      ))}
    </>
  );
}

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

const NO_PROBLEMS: ScheduledProblem[] = [];
const NO_COLORS: StreamColors = new Map();
const NO_SELECTION: readonly string[] = [];

function Waiting({ orgId, cosName, cosBusy, cosTurnStartedAt, waiting, scheduledProblems = NO_PROBLEMS, ownerOfRole, onOpenScheduled, onScheduledDeleted, onAnswer, onOpenFocus, sectionRef, streams, streamColors = NO_COLORS, selectedStreams = NO_SELECTION, onSelectStreams }: Pick<Props, 'orgId' | 'cosName' | 'cosBusy' | 'cosTurnStartedAt' | 'waiting' | 'scheduledProblems' | 'ownerOfRole' | 'onOpenScheduled' | 'onScheduledDeleted' | 'onAnswer' | 'onOpenFocus' | 'streams' | 'streamColors' | 'selectedStreams' | 'onSelectStreams'> & { sectionRef: RefObject<HTMLElement> }) {
  const { open, toggle, onOpenItem, ownerOf, streamTag } = useContext(PanelContext);
  const items = useMemo(() => waiting.filter(isWaitingItem), [waiting]);
  // A card that stops waiting by itself stays while the pointer or the focus is on the section, and goes in a group; one the
  // person just answered goes at once. `gone` are the cards still shown that no longer wait: they send nothing.
  const answered = useCallback((w: WaitingItem) => pendingStore.get(orgId, w.code) !== undefined, [orgId]);
  const { items: held, ref: holdRef } = useCalmRemoval(items, keyOfItem, { resetKey: orgId, removedByUser: answered });
  const gone = useMemo(() => {
    const waitingNow = new Set(items.map(keyOfItem));
    return new Set(held.map(keyOfItem).filter((code) => !waitingNow.has(code)));
  }, [items, held]);
  const problems = useProblemCards({ orgId, problems: scheduledProblems, cosName, ownerOfRole, onOpenTask: onOpenScheduled, onDeleted: onScheduledDeleted });
  const holdProblemsRef = problems.ref;
  const setSection = useCallback((el: HTMLElement | null) => {
    (sectionRef as MutableRefObject<HTMLElement | null>).current = el;
    holdRef(el);
    holdProblemsRef(el);
  }, [sectionRef, holdRef, holdProblemsRef]);
  const groups = useMemo(() => groupWaiting(held), [held]);
  const count = countOnYou(waiting, scheduledProblems);
  const unparsed = waiting.filter((w) => !isWaitingItem(w));
  const [merged, done] = useLeavingRows(groups, keyOfGroup);

  // Tell the pending-send store what is on screen, so a sent card leaves or returns to normal.
  const version = useSyncExternalStore(pendingStore.subscribe, pendingStore.version, pendingStore.version);
  useLayoutEffect(() => {
    pendingStore.observe(orgId, cosBusy, new Set(items.map((w) => w.code)), cosTurnStartedAt);
  }, [orgId, cosBusy, cosTurnStartedAt, items, version]);

  // The stream filter. A card that stays for a moment after leaving the list keeps the place it had: shown, or hidden.
  const filter = filterWaiting(waiting, scheduledProblems, streams?.info, streams?.closing, selectedStreams);
  const onList = new Set(items.map(keyOfItem));
  const shownBefore = useRef<ReadonlySet<string>>(new Set());
  const filtering = !!onSelectStreams && filter.selected.length > 0;
  const rows = merged.filter((r) => {
    if (!filtering) return true;
    const family = [r.item.item, ...r.item.children];
    return !r.leaving && family.some((i) => onList.has(i.code)) ? filter.shows(family.filter((i) => onList.has(i.code))) : shownBefore.current.has(r.key);
  });
  useLayoutEffect(() => {
    shownBefore.current = new Set(rows.map((r) => r.key));
    // A hidden card has no exit to run.
    for (const r of merged) if (r.leaving && !shownBefore.current.has(r.key)) done(r.key);
  });
  const showOther = !filtering || filter.showsOther;

  // The older-format hint goes under the cards, and only when an item shown has no kind tag.
  const untagged = rows.some((r) => !r.leaving && (isUntagged(r.item.item) || r.item.children.some(isUntagged)));
  return (
    <>
      {problems.extra}
      <WaitingList
        ref={setSection}
        title={t('waiting.title')}
        count={count}
        countLabel={t('orgchart.waiting', { count })}
        focusViewLabel={t('waiting.focus.open')}
        focusViewShortcut={t('waiting.focus.openShortcut')}
        // The focus view holds the org's own items only.
        onOpenFocusView={countAsks(waiting) > 0 ? onOpenFocus : undefined}
        filters={onSelectStreams && filter.streams.length > 0 ? <WaitingStreamFilter view={filter} colors={streamColors} onSelectedChange={onSelectStreams} /> : undefined}
        // The selection applied to the cards below, so it changes in the same render as they do.
        filterKey={filtering ? filter.selected.join(' ') : ''}
        emptyLabel={t('waiting.empty')}
        oldFormatHint={untagged ? t('waiting.untaggedHint') : undefined}
        // Under the hint: its button.
        unparsed={untagged ? <OrgUpdateFix /> : undefined}
        open={open.waiting}
        onOpenChange={() => toggle('waiting')}
      >
        {[
          ...rows.map((r) => {
            const { item, children: kids } = r.item;
            return (
              <WaitingItemCard
                key={r.key}
                item={item}
                gone={gone.has(r.key)}
                orgId={orgId}
                cosName={cosName}
                leaving={r.leaving}
                onLeft={() => done(r.key)}
                onAnswer={onAnswer}
                onOpen={onOpenItem}
                owner={ownerOf?.(item)}
                stream={streamTag(item)}
                group={kids.length > 0 ? { count: kids.length, children: <WaitingChildren kids={kids} gone={gone} orgId={orgId} cosName={cosName} onAnswer={onAnswer} /> } : undefined}
              />
            );
          }),
          // Lines the app could not read and problem cards belong to no stream.
          ...(showOther ? unparsed.map((w, i) => (isWaitingItem(w) ? null : <UnparsedCard key={`u${i}`} text={w.unparsed} cosName={cosName} onAnswer={onAnswer} />)) : []),
          ...(showOther ? problems.cards : []),
        ]}
      </WaitingList>
    </>
  );
}

/** What the department rows are drawn from. Everything here is a value or a stable callback: the rows re-render only when one of them changes. */
interface DepartmentRowsProps {
  departments: Department[];
  avatars: Record<string, PersonAvatar>;
  /** Ids of the departments whose chat has a turn running. */
  working: string[];
  dispatches: Dispatch[];
  /** The departments' trials. */
  trials: ScheduledTrialRun[];
  cosName: string;
  canOpenSkills: boolean;
  canOpenLook: boolean;
  canOpenSchedule: boolean;
  onChat(agent: string): void;
  onOpenSchedule(departmentId: string): void;
  onOpenSkills(departmentId: string): void;
  onOpenLook(departmentId: string): void;
  onOpenDispatch?(d: Dispatch): void;
  onOpenTrial(x: ScheduledTrialRun): void;
  /** The head of the section: takes the focus when a line that had it goes and no other is left. */
  sectionHead: RefObject<HTMLElement | null>;
}

/** The ids of the departments that have a chat with a turn running (a list of values, so it compares by content). */
export const workingDepartments = (departments: readonly Department[], tabs: readonly TabInfo[], busyTabIds: readonly string[]): string[] =>
  departments.filter((d) => tabs.some((x) => x.agent === d.agent && busyTabIds.includes(x.tabId))).map((d) => d.id);

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The department rows. The package measures its rows on every render to move them, so a render that changes nothing (a fold
 * that opens or closes, a state change elsewhere in the app) must not reach them: memoised on what they draw. Keys are the
 * position, not the department, and the list is keyed by org: an org switch replaces the whole list in one render (the package
 * shows rows present at mount without an entrance, so none enters, leaves or glides one by one); within an org, a longer or
 * shorter list adds or removes rows at the end.
 */
const DepartmentRows = memo(function DepartmentRows({ departments, avatars, working, dispatches, trials, cosName, canOpenSkills, canOpenLook, canOpenSchedule, onChat, onOpenSchedule, onOpenSkills, onOpenLook, onOpenDispatch, onOpenTrial, sectionHead }: DepartmentRowsProps) {
  return (
    <DepartmentList label={t('departments.title')}>
      {departments.flatMap((d, i) => {
        const persona = stripMarkdown(d.persona);
        const lines = dispatchesOfDepartment(dispatches, d.id);
        const onTrial = trials.filter((x) => x.owner === d.id);
        const row = (
          <DepartmentRow
            key={`row-${i}`}
            name={persona}
            role={stripMarkdown(d.role)}
            avatar={avatars[d.id]}
            working={working.includes(d.id)}
            workingLabel={t('departments.running')}
            scheduleLabel={canOpenSchedule ? t('departments.scheduled', { name: persona }) : undefined}
            onSchedule={canOpenSchedule ? () => onOpenSchedule(d.id) : undefined}
            skillsLabel={canOpenSkills ? t('skills.panel.sidePanel', { name: persona }) : undefined}
            onLookClick={canOpenLook ? () => onOpenLook(d.id) : undefined}
            lookLabel={t('thread.avatar.openLook', { name: persona })}
            onSkills={canOpenSkills ? () => onOpenSkills(d.id) : undefined}
            chatLabel={t('departments.chatWith', { name: persona })}
            onChat={() => onChat(d.agent)}
          />
        );
        return lines.length === 0 && onTrial.length === 0
          ? [row]
          : [row, <li className="dept-dispatches" key={`row-${i}-dispatches`}><DepartmentDispatches dispatches={lines} trials={onTrial} name={persona} cosName={cosName} onOpen={onOpenDispatch} onOpenTrial={onOpenTrial} fallbackFocus={sectionHead} /></li>];
      })}
    </DepartmentList>
  );
}, (a, b) => a.departments === b.departments && a.avatars === b.avatars && sameList(a.working, b.working) && a.dispatches === b.dispatches && sameList(a.trials, b.trials) && a.cosName === b.cosName && a.canOpenSkills === b.canOpenSkills && a.canOpenLook === b.canOpenLook && a.canOpenSchedule === b.canOpenSchedule && a.onOpenDispatch === b.onOpenDispatch);

function Departments({ held: shown, departments: current, orgUnreadable, tabs, busyTabIds, dispatches = NO_DISPATCHES, cosName, onChat, onOpenSchedule, onOpenSkills, onOpenChart, onOpenDispatch, trials, onOpenTrial }: Pick<Props, 'held' | 'departments' | 'orgUnreadable' | 'tabs' | 'busyTabIds' | 'dispatches' | 'cosName' | 'onChat' | 'onOpenSchedule' | 'onOpenSkills' | 'onOpenChart' | 'onOpenDispatch' | 'onOpenTrial'> & { trials: ScheduledTrialRun[] }) {
  const { open, toggle } = useContext(PanelContext);
  const { openLook } = useLooksContext();
  // `shown` is held by App across an org switch (see side-departments.ts): the previous org's rows stay until the next org's are all resolved.
  const departments = shown?.departments ?? NO_DEPARTMENTS;
  const looks = shown?.looks ?? NO_LOOKS;
  // The one shared avatar helper. `useHeldDepartments` has already fetched the pictures into the cache, so they are read on this very render.
  const avatarsNow = useDsAvatars(shown?.orgId, departments.map((d) => ({ id: d.id, target: { kind: 'department' as const, id: d.id }, look: own(looks, d.id), name: d.persona })));
  // The avatar props keep their identity while their content does not (the helper builds a new object on every render).
  const kept = useRef(avatarsNow);
  if (!sameAvatars(kept.current, avatarsNow)) kept.current = avatarsNow;
  const avatars = kept.current;
  // Callbacks that never change identity, so the memoised rows are not rebuilt by them.
  const latest = useRef({ onChat, onOpenSchedule, onOpenSkills, openLook, onOpenDispatch, onOpenTrial });
  latest.current = { onChat, onOpenSchedule, onOpenSkills, openLook, onOpenDispatch, onOpenTrial };
  const stable = useRef({
    chat: (agent: string) => latest.current.onChat(agent),
    schedule: (id: string) => latest.current.onOpenSchedule?.(id),
    skills: (id: string) => latest.current.onOpenSkills?.(id),
    look: (id: string) => latest.current.openLook?.({ kind: 'department', id }),
    dispatch: (d: Dispatch) => latest.current.onOpenDispatch?.(d),
    trial: (x: ScheduledTrialRun) => latest.current.onOpenTrial?.(x),
  }).current;
  const host = useRef<HTMLDivElement | null>(null);
  const [sectionHead] = useState(() => headOfSection(() => host.current));
  const working = workingDepartments(departments, tabs, busyTabIds);
  const keptWorking = useRef(working);
  if (!sameList(keptWorking.current, working)) keptWorking.current = working;
  // Ended lines wait while the pointer or the focus is on the rows, and go in groups. Only the departments' own lines: the
  // chief of staff's helpers have their block and must not take a turn here.
  const tasks = useMemo(() => dispatches.filter((d) => (d.by ? d.by.departmentId : d.departmentId) !== null), [dispatches]);
  const calm = useCalmRemoval(tasks, keyOfDispatch, { resetKey: shown?.orgId });
  // One child only: the package shows its empty text when it has none.
  const body = !shown ? (
    // One placeholder per department the org has (at least one), as tall as a row, so the rows take their place without moving what is below.
    <div className="dept-placeholder" aria-hidden="true">
      {Array.from({ length: Math.min(Math.max(current.length, 1), 8) }, (_, i) => <div className="dept-placeholder__row" key={i}><Skeleton variant="line" /></div>)}
    </div>
  ) : departments.length > 0 ? (
    <div ref={(el) => { host.current = el; calm.ref(el); }}>
      <DepartmentRows
        key={shown.orgId}
        departments={departments}
        avatars={avatars}
        working={keptWorking.current}
        dispatches={calm.items}
        trials={trials}
        cosName={cosName}
        canOpenSkills={!!onOpenSkills}
        canOpenLook={!!openLook}
        canOpenSchedule={!!onOpenSchedule}
        onChat={stable.chat}
        onOpenSchedule={stable.schedule}
        onOpenSkills={stable.skills}
        onOpenLook={stable.look}
        onOpenDispatch={stable.dispatch}
        onOpenTrial={stable.trial}
        sectionHead={sectionHead}
      />
    </div>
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

/** A ref to the first button of the section that holds `inside`, its head. Looked up when asked: the section draws it. */
function headOfSection(inside: () => HTMLElement | null): RefObject<HTMLElement | null> {
  let last: HTMLElement | null = null;
  return {
    get current() {
      // Remembered: the line's own list may already be out of the page when the focus moves.
      last = inside()?.closest('section')?.querySelector('button') ?? last;
      return last?.isConnected ? last : null;
    },
  };
}

const NO_DEPARTMENTS: Department[] = [];
const NO_TRIALS: ScheduledTrialRun[] = [];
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
  const [waitingHead] = useState(() => headOfSection(() => waitingRef.current?.firstElementChild as HTMLElement | null));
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
  const placed = placeTrials(p.trials ?? NO_TRIALS, p.departments);
  const { streams } = p;
  const ctx: PanelCtx = {
    orgId: p.orgId,
    open,
    toggle,
    onOpenItem: p.onOpenItem,
    ownerOf: p.ownerOf,
    streamTag: (item) => {
      const stream = streamOfItem(item, streams?.info, streams?.closing);
      return streams && stream ? { title: streamName(stream), color: p.streamColors?.get(stream.slug) ?? undefined, onOpen: () => streams.onOpen(stream.slug) } : null;
    },
  };
  return (
    <PanelContext.Provider value={ctx}>
      <div className="side-panel" role="region" aria-label={t('panel.label')}>
        <HelpersBlock key={`h-${p.orgId}`} dispatches={p.dispatches ?? NO_DISPATCHES} trials={placed.cos} unknownTrials={placed.unknown} cosName={p.cosName} onOpen={p.onOpenDispatch} onOpenTrial={p.onOpenTrial} fallbackFocus={waitingHead} />
        <Waiting key={`w-${p.orgId}`} sectionRef={waitingRef} orgId={p.orgId} cosName={p.cosName} cosBusy={p.cosBusy} cosTurnStartedAt={p.cosTurnStartedAt} waiting={p.waiting} scheduledProblems={p.scheduledProblems} ownerOfRole={p.ownerOfRole} onOpenScheduled={p.onOpenScheduled} onScheduledDeleted={p.onScheduledDeleted} onAnswer={p.onAnswer} onOpenFocus={p.onOpenFocus} streams={p.streams} streamColors={p.streamColors} selectedStreams={p.selectedStreams} onSelectStreams={p.onSelectStreams} />
        {p.streams && <StreamsSection key={`s-${p.streams.orgId}`} {...p.streams} open={open.streams} onToggle={() => toggle('streams')} />}
        <Departments
          held={p.held}
          departments={p.departments}
          orgUnreadable={p.orgUnreadable}
          tabs={p.tabs}
          busyTabIds={p.busyTabIds}
          dispatches={p.dispatches}
          cosName={p.cosName}
          onChat={p.onChat}
          onOpenSchedule={p.onOpenSchedule}
          onOpenSkills={p.onOpenSkills}
          onOpenChart={p.onOpenChart}
          onOpenDispatch={p.onOpenDispatch}
          trials={placed.departments}
          onOpenTrial={p.onOpenTrial}
        />
        {p.tip && <TipCard key={`t-${p.orgId}`} tip={p.tip} onUse={(phrase) => p.onUseTip?.(phrase)} onDismiss={(id) => p.onDismissTip?.(id)} onNext={() => p.onNextTip?.()} many={(p.tipCount ?? 1) > 1} />}
      </div>
    </PanelContext.Provider>
  );
}
