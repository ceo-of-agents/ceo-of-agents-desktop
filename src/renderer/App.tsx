import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import type { Dispatch, DecisionRecord, OrgId, OrgSummary, SettingsPatch, TabInfo, ThreadId, WaitingItem, ScheduledTrialRun } from '../shared/types';
import type { ScheduledAddCard } from '../shared/scheduled';
import type { ScheduledPlanCard } from '../shared/scheduled-plan';
import { t } from '../shared/strings';
import { layerInDocument, leaveOpenLightbox } from './open-lightbox';
import { useUiLanguage } from './ui-language';
import { requestTimelineToggle } from './timeline-shortcut';
import { byId } from '../shared/own';
import { countAsks, countOnYou } from '../shared/waiting';
import { needsInputByOrg, orgsNeedingInput, windowTitle } from './attention';
import { api } from './api';
import { affectsSessions, ASK_FIX_GRACE_MS, askFixNext, ipcReason, settingsTarget, chatWorking, closeDecision, closeTargetFor, runCloseChoice, type CloseChoice, claimAskFix, fixGithubMessage, fixHqMessage, initialState, isBlocking, isWaitingItem, permissionsFor, reducer, tabActivity, threadKey, visibleTabsOf, type AskFixPending, type Notice } from './logic';
import { NO_DISPATCHES, resolveDispatches, runningCount, tabHasRunningDispatches } from './dispatch-logic';
import { draftFiles } from './composer-files';
import { draftImages } from './composer-images';
import { draftText } from './draft-text';
import { draftContext } from './draft-context';
import { CreateOrgView } from './CreateOrgView';
import { AppShell, ConfirmBar, TabStrip, type TabStripItem } from '@ceo-of-agents/design-system';
import { Loading, LoadingSide } from './Loading';
import { OrgChartView } from './OrgChartView';
import { cosClick, departmentClick, type ChartAction } from './org-chart-logic';
import { buildOrgChartLive } from '../shared/org-chart-live';
import { stripMarkdown } from './markdown-safety';
import { isPanelShortcut, loadPanelHidden, savePanelHidden } from './panel-logic';
import { Prereqs } from './Prereqs';
import { PrereqBanner } from './PrereqBanner';
import { BlockedContext, type Blocked } from './blocked-context';
import { useClaudeUpdateRun } from './claude-update-run';
import { IDLE_FIXES } from './prereq-fix-view';
import { loadPrereqPassed, savePrereqPassed, showGetReady, showPrereqBanner, showPythonBanner } from './prereq-passed';
import { ABOUT_SECTION, SettingsView } from './SettingsView';
import { DecisionView } from './DecisionView';
import { SidePanel } from './SidePanel';
import { usePreviewResize, useSideResize } from './side-width';
import { ResultPanelContext } from './result-panel';
import { ResultSide } from './ResultSide';
import { whenFullViewGone } from './result-full';
import { useResultSide } from './result-side-state';
import { shownOrgId, useHeldDepartments } from './side-departments';
import { useTip } from './TipCard';
import { phraseInsertion } from './tip-logic';
import { Sidebar, Welcome } from './Sidebar';
import { railNoticeText, removeOrgIconNotice, setOrgIcon } from './org-icon-actions';
import type { OrgIconNotice } from './settings-logic';
import { DispatchFocus } from './DispatchFocus';
import { WaitingFocus } from './WaitingFocus';
import { ItemCodeContext } from './Markdown';
import { ThreadView, type ChatAvatars } from './ThreadView';
import { itemOwnerView, roleOwnerView } from './item-owner';
import { LooksContext } from './look-context';
import { lookIconNames, preloadIcons } from './look-icon';
import { LookModal } from './looks/LookModal';
import { own } from '../shared/own';
import type { LookTarget } from '../shared/looks';
import type { Department } from '../shared/types';
import { TOAST_MS, Toasts } from './Toasts';
import { SkillsView } from './skills/SkillsView';
import { RoleSkillsPanel } from './skills/RoleSkillsPanel';
import type { SkillsTarget } from './skills/role-panel-logic';
import type { Notify } from './skills/skills-logic';
import { useSkillsData } from './skills/useSkillsData';
import { LoadingTopBar, TopBar, UsageSlot } from './TopBar';
import { closeStreamViews, closeView, currentChat, showView, toggleView, viewFor, type MainViews } from './view-logic';
import { CLAUDE_AI_SCHEDULED_URL, ScheduledView } from './ScheduledView';
import { ScheduledAddView, useScheduledAdd } from './scheduled-add';
import { ScheduledPlans, useScheduledCreate } from './scheduled-create';
import { useChatLines } from './chat-lines';
import { useTrialRemoval } from './useTrialRemoval';
import { ScheduledForm } from './ScheduledForm';
import { useDispatchAck } from './useDispatchAck';
import { useFocusView } from './useFocusOrg';
import { useOpenItem } from './useOpenItem';
import { GroupDetail } from './GroupDetail';
import { pendingStore } from './pending-send';
import { startCodeFor } from './focus-logic';
import { CloseChatDialog } from './CloseChatDialog';
import type { ReplyTarget } from './thread-logic';
import { StreamView } from './StreamView';
import { streamRow } from './StreamsSection';
import { streamWaiting } from './streams-logic';
import { filterWaiting, shownCodes, streamOfItem } from './waiting-streams-logic';
import { useOrgSelection, useStreamColors, useStreamSelection, useTimelineVisible } from './useWaitingStreams';
import { useStreamReturn } from './useStreamReturn';
import { useStreams } from './useStreams';
import { useStreamClosing } from './useStreamClosing';

/** The Undo toast of the Skills view stays 8 seconds. */
const UNDO_TOAST_MS = 8000;
const tabThread = (tabId: string): ThreadId => `tab:${tabId}`;
/** An ISO time as ms, null when missing or unreadable. */
const timeOf = (iso: string | undefined): number | null => {
  const n = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(n) ? n : null;
};

const NO_DEPARTMENTS: Department[] = [];

const NO_NOTICES: Notice[] = [];
/** The main column's first place for the focus: where a detail leaves it when what opened it is gone. */
const mainFocus = {
  get current(): HTMLElement | null {
    const main = document.querySelector('main');
    return main?.querySelector<HTMLElement>('textarea') ?? main?.querySelector<HTMLElement>('h2[tabindex]') ?? main?.querySelector<HTMLElement>('button') ?? null;
  },
};

export function App() {
  // The whole tree re-renders in place when the interface language changes (no remount: drafts and scroll positions stay).
  const uiLang = useUiLanguage();
  const [state, dispatch] = useReducer(reducer, initialState);
  // Before the event listener below, so both hear the main process.
  const streams = useStreams();
  const streamClosing = useStreamClosing({ byOrg: streams.byOrg, refresh: streams.refresh, dispatch, undoMs: UNDO_TOAST_MS });
  // The stream the view shows, per org; its heading takes the focus.
  const [streamSlugs, setStreamSlugs] = useState<Record<OrgId, string>>({});
  const streamHeading = useRef<HTMLHeadingElement>(null);
  // A topic picked in the stream view: the chat goes to it when it is back.
  const [jumpTopic, setJumpTopic] = useState<{ nonce: number; slug: string } | null>(null);
  const jumpNonce = useRef(0);
  // The menu asked for the notes set aside: the chief of staff chat opens their dialog.
  const [showHeld, setShowHeld] = useState<{ nonce: number } | null>(null);
  // The last chat shown, per org (the tab strip holds chats only). The Org chart and Scheduled are views over it: mainViews, per org.
  const [selected, setSelected] = useState<Record<OrgId, string>>({});
  const [mainViews, setMainViews] = useState<MainViews>({});
  // Whether the app has the Scheduled section: until it says so, nothing of the section exists.
  const [scheduledOn, setScheduledOn] = useState(false);
  // Whether a task can be created from the app (only with the section): until it says so, nothing of it exists.
  const [createOn, setCreateOn] = useState(false);
  // What the scheduled cards leave in a chat, placed after its last entry of that moment.
  const threadsNow = useRef(state.threads);
  threadsNow.current = state.threads;
  const chatLines = useChatLines(
    (id, thread) => threadsNow.current[threadKey(id, thread)]?.entries.at(-1)?.id ?? null,
    () => setFocusNonce((n) => n + 1),
  );
  const scheduledPlans = useScheduledCreate(chatLines);
  // What had focus when the Scheduled view was opened.
  const scheduledOpener = useRef<HTMLElement | null>(null);
  // What the Scheduled view opens with (from the org chart or an added task), and the card of a task being added.
  const [scheduledStart, setScheduledStart] = useState<Record<OrgId, { owner?: string; task?: string; at?: number }>>({});
  // Grows at each jump into Scheduled: the view starts again on what was asked for, also when it is already open.
  const scheduledJump = useRef(0);
  const scheduledAdd = useScheduledAdd(chatLines);
  // A task deleted from a problem card, per org, until its banner is closed. Memory only.
  const [scheduledDeleted, setScheduledDeleted] = useState<Record<OrgId, { id: string; name: string }>>({});
  const [focusNonce, setFocusNonce] = useState(0);
  // The element at the left edge of the org body where the chief of staff chat draws its timeline.
  const [timelineSlot, setTimelineSlot] = useState<HTMLElement | null>(null);
  // The side panel's chosen width, and whether the timeline takes its own room beside the chat now.
  const sideResize = useSideResize();
  const previewResize = usePreviewResize();
  // The title of what is open beside the chat, for the status sentence.
  const [resultTitle, setResultTitle] = useState('');
  const [timelineDocked, setTimelineDocked] = useState(false);
  // The end of the tab strip row: the department chat's Hand over button is drawn here (ThreadView portals into it).
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);
  // A clicked tip: the selection to apply in the chief of staff's box once it is shown (ThreadView focuses it and clears the request).
  const [insertRequest, setInsertRequest] = useState<{ nonce: number; selStart: number; selEnd: number } | null>(null);
  // The waiting item the user is replying to, per org: shown as a chip in the chief of staff composer.
  const [replyTargets, setReplyTargets] = useState<Record<OrgId, ReplyTarget | null>>({});
  // "Ask the chief of staff to fix it" sent and not handled yet, per org: the button stays disabled meanwhile.
  const [askFix, setAskFix] = useState<Record<OrgId, AskFixPending | null>>({});
  const [askFixTick, setAskFixTick] = useState(0);
  // Set at once on a click, before the state above has updated: two fast clicks cannot both send.
  const askFixClaimed = useRef(new Set<OrgId>());
  // The Settings view shows one org's settings (its own org switcher; the main window's org stays). settingsFor stays set while
  // the view animates out; settingsOpen is what the user sees.
  const [settingsFor, setSettingsFor] = useState<OrgId | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The "Create a new org" view.
  const [createOpen, setCreateOpen] = useState(false);
  // The Skills view (a full-window view like Settings), and what the sidebar's dot and the view both read.
  const [skillsOpen, setSkillsOpen] = useState(false);
  const skillsData = useSkillsData(state.orgs, state.loaded);
  // Where the Skills view opens when the chart or the role panel sends it (a skill, or the list of an org), and the role Skills panel.
  const [skillsTarget, setSkillsTarget] = useState<SkillsTarget | null>(null);
  const skillsNonce = useRef(0);
  const [rolePanel, setRolePanel] = useState<{ orgId: OrgId; roleId: string } | null>(null);
  const openSkillsAt = (target: Omit<SkillsTarget, 'nonce'>) => {
    setRolePanel(null);
    setSkillsTarget({ ...target, nonce: ++skillsNonce.current });
    setSkillsOpen(true);
  };
  useEffect(() => {
    if (!skillsOpen) setSkillsTarget(null);
  }, [skillsOpen]);
  // The section the view opens on (the identity corner of the rail opens About); a new opening sets it again.
  const [settingsSection, setSettingsSection] = useState<string | undefined>(undefined);
  const stripRef = useRef<HTMLDivElement>(null);
  const [applying, setApplying] = useState(false);
  const requested = useRef(new Set<string>());
  const [confirmClose, setConfirmClose] = useState<string | null>(null);
  // The department chat the user is closing without a handover yet: the dialog (hand over, close, cancel) is open for it.
  const [closeAsk, setCloseAsk] = useState<{ orgId: OrgId; tabId: string } | null>(null);
  // Orgs whose view could not be loaded: they show the normal layout instead of the loading placeholders.
  const [viewFailed, setViewFailed] = useState<Record<OrgId, boolean>>({});
  // The CEO node asks the side panel to open "Waiting on you" and scroll to it.
  const [revealWaiting, setRevealWaiting] = useState(0);
  // The look modal's subject: set by `openLook` (a click on any avatar, or "Change look" in a node menu); null when it is closed.
  const [lookTarget, setLookTarget] = useState<{ orgId: OrgId; target: LookTarget } | null>(null);
  const [panelHiddenState, setPanelHiddenState] = useState<Record<OrgId, boolean>>({});

  const loadThread = useCallback((orgId: OrgId, threadId: ThreadId) => {
    api().getThread(orgId, threadId).then((info) => info && dispatch({ type: 'thread-loaded', info })).catch(() => undefined);
  }, []);

  const refreshPrereqs = useCallback((orgId: OrgId | null, force = false) => {
    api().checkPrereqs(orgId, force).then((status) => dispatch({ type: 'prereq', orgId, status })).catch(() => undefined);
  }, []);

  const loadOrg = useCallback(
    async (orgId: OrgId) => {
      const c = api();
      dispatch({ type: 'set-active', orgId });
      const view = await c.activateOrg(orgId).catch(() => null);
      if (view) dispatch({ type: 'org-view', orgId, view });
      else setViewFailed((f) => ({ ...f, [orgId]: true }));
      requested.current.add(threadKey(orgId, 'cos'));
      loadThread(orgId, 'cos');
      c.getOrgChart(orgId).then(({ chart }) => dispatch({ type: 'org-chart', orgId, chart })).catch(() => undefined);
      c.listTabs(orgId).then((tabs) => dispatch({ type: 'tabs', orgId, tabs })).catch(() => undefined);
      c.getDispatches(orgId).then((dispatches) => dispatch({ type: 'dispatches', orgId, dispatches })).catch(() => undefined);
      refreshPrereqs(orgId);
      c.getHealth(orgId).then((status) => dispatch({ type: 'health', orgId, status })).catch(() => undefined);
    },
    [loadThread, refreshPrereqs],
  );

  useEffect(() => {
    const off = api().onEvent((e) => dispatch(e));
    void (async () => {
      void api()
        .getUsage()
        .then((usage) => usage && dispatch({ type: 'usage', usage }))
        .catch(() => undefined);
      void api()
        .getAppUpdate()
        .then((status) => dispatch({ type: 'app-update', status }))
        .catch(() => undefined);
      void api()
        .getClaudeUpdate()
        .then((status) => dispatch({ type: 'claude-update', status }))
        .catch(() => undefined);
      // A reload keeps showing an install that is running.
      void api()
        .getPrereqFixes()
        .then((states) => dispatch({ type: 'prereq-fix', states }))
        .catch(() => undefined);
      const { orgs, activeOrgId } = await api().listOrgs();
      dispatch({ type: 'orgs', orgs, activeOrgId });
      if (activeOrgId) await loadOrg(activeOrgId);
    })();
    return off;
  }, [loadOrg]);

  // Loads one org's settings by its registry path: the org need not be active.
  const loadSettings = useCallback((id: OrgId) => {
    api().getSettings(id).then((settings) => dispatch({ type: 'settings', orgId: id, settings })).catch(() => undefined);
  }, []);

  // Opens on the org given (the main window's org); switching in the view only changes settingsFor.
  const openSettings = useCallback((id: OrgId, section?: string) => {
    setSettingsSection(section);
    setSettingsFor(id);
    setSettingsOpen(true);
    loadSettings(id);
  }, [loadSettings]);

  // One path for every settings write (Settings modal and the composer footer): a failure, for example an hq
  // settings.local.json that is not valid JSON, shows a toast naming the file and the reason; nothing else changes.
  // Resolves to whether the write happened.
  const changeSettings = (id: OrgId, patch: SettingsPatch): Promise<boolean> =>
    api()
      .setSettings(id, patch)
      .then((settings) => {
        dispatch({ type: 'settings', orgId: id, settings });
        if (affectsSessions(patch)) dispatch({ type: 'settings-pending', orgId: id, pending: true });
        return true;
      })
      .catch((e: unknown) => {
        const org = state.orgs.find((o) => o.id === id)?.name ?? id;
        dispatch({ type: 'notice', orgId: id, text: t('notice.settingsFailed', { org, file: settingsTarget(patch), reason: ipcReason(e) }) });
        return false;
      });

  // A toast of the Skills view or the role panel: with an Undo it stays 8 seconds.
  const notifySkills: Notify = (text, undo) => dispatch(undo ? { type: 'notice-run', text, label: undo.label, run: undo.run, durationMs: UNDO_TOAST_MS } : { type: 'notice', orgId: null, text });

  const applySettings = (id: OrgId) => {
    setApplying(true);
    api()
      .applySettings(id)
      .then(() => {
        dispatch({ type: 'settings-pending', orgId: id, pending: false });
        // The header shows the model and effort the chats now run on.
        for (const key of Object.keys(state.threads)) {
          const th = state.threads[key];
          if (th.orgId === id) loadThread(id, th.threadId);
        }
      })
      .catch(() => undefined)
      .finally(() => setApplying(false));
  };

  // One source of truth for the org on screen: the org the user picked (`activeOrgId`) is shown only once its departments, looks and pictures
  // are all in (`useHeldDepartments`, held up to DEPARTMENTS_HOLD_MAX_MS). Until then the previous org stays whole, so the header, the rail's
  // selected tile, the thread and every panel swap in the same frame.
  const activeOrgId = state.activeOrgId;
  const activeData = activeOrgId ? state.orgData[activeOrgId] : undefined;
  const activeDepartments = activeData?.view?.departments ?? NO_DEPARTMENTS;
  const activeLooks = useMemo(() => byId((activeData?.chart?.departments ?? []).map((d) => [d.id, d.look])), [activeData?.chart]);
  const heldDepartments = useHeldDepartments(activeOrgId ?? '', activeDepartments, activeLooks, !!activeData?.view && !!activeData.chart);
  const orgId = shownOrgId(activeOrgId, heldDepartments, state.orgs.map((o) => o.id));
  // One "Update for me" run, for the banner and the notice above the composer.
  const claudeUpdateRun = useClaudeUpdateRun(() => refreshPrereqs(orgId, true));
  const data = orgId ? state.orgData[orgId] : undefined;
  // Clears a pending "Ask to fix" when the chief of staff turn that handles it ends (or it never starts: grace time).
  useEffect(() => {
    let changed = false;
    const next: Record<OrgId, AskFixPending | null> = {};
    for (const [id, p] of Object.entries(askFix)) {
      const cos = state.threads[threadKey(id, 'cos')];
      const n = askFixNext(p, !!cos?.busy, timeOf(cos?.activity?.startedAt), Date.now());
      if (n !== p) changed = true;
      if (!n) askFixClaimed.current.delete(id);
      next[id] = n;
    }
    if (changed) setAskFix(next);
    if (!Object.values(next).some((p) => p && !p.sawTurn)) return;
    const id = setTimeout(() => setAskFixTick((n) => n + 1), ASK_FIX_GRACE_MS);
    return () => clearTimeout(id);
  }, [askFix, state.threads, askFixTick]);

  const orgSummary = state.orgs.find((o) => o.id === orgId);
  const { refresh: refreshStreams } = streams;
  useEffect(() => {
    setMainViews(closeStreamViews);
    setJumpTopic(null);
    if (orgId) void refreshStreams(orgId);
  }, [orgId, refreshStreams]);
  // The form is of the org on screen: another org closes it (what was typed for a new task is kept).
  useEffect(() => {
    if (scheduledPlans.form && scheduledPlans.form.orgId !== orgId) scheduledPlans.closeForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);
  const cosName = data?.view?.org.cosName ?? orgSummary?.cosName ?? t('cos.role');
  const tabs = useMemo(() => data?.tabs ?? [], [data?.tabs]);
  // The org's parsed waiting items: the focus view's deck, and what enables its button and menu item.
  const waitingItems = useMemo(() => (data?.view?.waiting ?? []).filter(isWaitingItem), [data?.view?.waiting]);
  // The focus view of "Waiting on you": the org it is open for, null when closed (closed on any org change); the one way in is `openFocus`.
  const onMissing = useCallback(
    (_code: string, title?: string) => orgId && dispatch({ type: 'notice', orgId, text: title ? t('waiting.item.missingTitle', { title }) : t('waiting.item.missing') }),
    [orgId],
  );
  const { focusOrg, focusStart, openFocus, closeFocus } = useFocusView(orgId, waitingItems, onMissing);
  const { openItem, groupCode, openChild, closeGroup } = useOpenItem({ orgId, items: waitingItems, openFocus });
  const codePrefix = data?.view?.codePrefix ?? '';
  // A decision record opened from a title link in chat: read first, so an unreadable one shows a notice instead of an empty dialog. Closed on any org change.
  const [decisionView, setDecisionView] = useState<{ orgId: string; record: DecisionRecord; open: boolean } | null>(null);
  const openDecision = useCallback(
    (number: string, title: string) => {
      if (!orgId) return;
      const unreadable = () => dispatch({ type: 'notice', orgId, text: t('decision.unreadable', { title }) });
      api()
        .readDecision(orgId, number)
        .then((record) => (record ? setDecisionView({ orgId, record, open: true }) : unreadable()), unreadable);
    },
    [orgId],
  );
  // The codes still on the pending list: an item link or code in a message that is not in it shows as done. Unknown (no view yet, or a line the app could not read) is null: every link stays live.
  const pendingCodes = useMemo(() => {
    const w = data?.view?.waiting;
    if (!w || w.some((e) => !isWaitingItem(e))) return null;
    return new Set(waitingItems.map((i) => i.code));
  }, [data?.view?.waiting, waitingItems]);
  const itemTitles = useMemo(() => new Map(waitingItems.map((i) => [i.code, stripMarkdown(i.title ?? i.text)])), [waitingItems]);
  const itemCodes = useMemo(
    () => ({ prefix: codePrefix, onOpen: openItem, onOpenDecision: openDecision, pending: pendingCodes, titles: itemTitles }),
    [codePrefix, openItem, openDecision, pendingCodes, itemTitles],
  );
  const askCount = useMemo(() => countAsks(data?.view?.waiting ?? []), [data?.view?.waiting]);
  // The badges count the problem cards too; the focus view holds only the items above.
  const waitingCount = useMemo(() => countOnYou(data?.view?.waiting ?? [], data?.view?.scheduledProblems), [data?.view?.waiting, data?.view?.scheduledProblems]);
  const needsInput = useMemo(() => needsInputByOrg(state.orgs.map((o) => o.id), state.permissions), [state.orgs, state.permissions]);
  const [windowFocused, setWindowFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = (): void => setWindowFocused(true);
    const off = (): void => setWindowFocused(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('focus', on);
      window.removeEventListener('blur', off);
    };
  }, []);
  // Dock badge and window title: the orgs with an open permission or question prompt, not counting the one in view while the window has focus.
  const orgsNeedingYou = orgsNeedingInput(needsInput, windowFocused ? orgId : null);
  useEffect(() => {
    document.title = windowTitle(orgsNeedingYou);
    void api().setNeedsInputCount(orgsNeedingYou).catch(() => undefined);
  }, [orgsNeedingYou]);
  const focusAvailable = !!orgId && askCount > 0;
  useEffect(() => {
    void api().setWaitingFocusAvailable(focusAvailable).catch(() => undefined);
  }, [focusAvailable]);
  const heldAvailable = !!orgId && !createOpen && !!state.threads[threadKey(orgId, 'cos')]?.inboxHeld?.length;
  useEffect(() => {
    void api().setHeldNotesAvailable(heldAvailable).catch(() => undefined);
  }, [heldAvailable]);
  // A result open beside the chat has its own "hidden": the panel's saved choice comes back when it is closed.
  const resultSide = useResultSide(orgId || null);
  const storedHidden = orgId ? panelHiddenState[orgId] ?? loadPanelHidden(localStorage, orgId) : false;
  const panelHidden = resultSide.open ? resultSide.open.hidden : storedHidden;

  // Visible tabs: the open chats and the ones handing over.
  const visibleTabs: TabInfo[] = useMemo(() => visibleTabsOf(tabs), [tabs]);

  const current = currentChat(orgId ? selected[orgId] : undefined, visibleTabs);
  const stored = orgId ? viewFor(mainViews, orgId) : 'chat';
  const streamSlug = orgId ? (streamSlugs[orgId] ?? null) : null;
  const mainView = (stored === 'scheduled' && !scheduledOn) || (stored === 'stream' && !streamSlug) ? 'chat' : stored;
  const streamsInfo = orgId ? (streams.byOrg[orgId] ?? null) : null;
  const [timelineVisible, reportTimelineVisible] = useTimelineVisible(orgId || null);
  const streamColors = useStreamColors(orgId || null, data?.view, streamsInfo, timelineVisible);
  const [selectedStreams, selectStreams] = useStreamSelection(orgId || null, data?.view, streamsInfo);
  // The Timeline's own choice of streams, apart from the one over the cards.
  const [timelineSelected, selectTimelineStreams] = useOrgSelection(orgId || null);
  const timelineStreams = useMemo(
    () => ({ info: streamsInfo, colors: streamColors, selected: timelineSelected, onSelect: selectTimelineStreams, onVisible: reportTimelineVisible }),
    [streamsInfo, streamColors, timelineSelected, selectTimelineStreams, reportTimelineVisible],
  );
  const streamReturn = useStreamReturn(orgId || null, mainView, streamSlug, settingsOpen || skillsOpen || createOpen);
  // The preview of results, read with the same call; app-wide.
  const [results, setResults] = useState<{ pages: boolean } | null>(null);
  useEffect(() => {
    if (!orgId || scheduledOn) return;
    api()
      .getAbout(orgId)
      .then((about) => {
        if (about?.resultPreview) setResults({ pages: !!about.resultPages });
        if (!about?.scheduledSection) return;
        setScheduledOn(true);
        setCreateOn(!!about.scheduledCreate);
      })
      .catch(() => undefined);
  }, [orgId, scheduledOn]);
  // Back to the chat from a view. Leaving Scheduled returns focus to what opened it, or to the composer if that is gone.
  const leaveView = (id: OrgId) => {
    setMainViews((v) => closeView(v, id));
    if (mainView === 'stream' && streamSlug) {
      // Back to the row that shows it, or to the composer when the row is gone.
      requestAnimationFrame(() => {
        const row = streamRow(streamSlug);
        if (row) row.focus();
        else setFocusNonce((n) => n + 1);
      });
      return;
    }
    if (mainView !== 'scheduled') return;
    const opener = scheduledOpener.current;
    requestAnimationFrame(() => {
      if (opener?.isConnected && opener !== document.body) opener.focus();
      else setFocusNonce((n) => n + 1);
    });
  };
  // A view's button or menu item: opens it, or closes it when it is the one shown.
  const switchView = (id: OrgId, view: 'chart' | 'scheduled') => {
    if (mainView === view) return leaveView(id);
    if (view === 'scheduled') {
      scheduledOpener.current = document.activeElement as HTMLElement | null;
      setScheduledStart(({ [id]: _old, ...rest }) => rest);
    }
    setMainViews((v) => toggleView(v, id, view));
  };
  const openScheduled = (id: OrgId, start: { owner?: string; task?: string }) => {
    scheduledOpener.current = null;
    scheduledPlans.leaveSection(id);
    const at = ++scheduledJump.current;
    setScheduledStart((s) => ({ ...s, [id]: { ...start, at } }));
    setMainViews((v) => showView(v, id, 'scheduled'));
  };
  const openStream = (id: OrgId, slug: string) => {
    streamReturn.forget();
    setStreamSlugs((s) => ({ ...s, [id]: slug }));
    setMainViews((v) => showView(v, id, 'stream'));
  };
  // The way back to the detail the stream was opened from, while its item still waits.
  const returnCode = streamReturn.back && startCodeFor(waitingItems, new Set(pendingStore.list(streamReturn.back.orgId).map((x) => x.code)), streamReturn.back.code);
  const backFromStream = () => {
    const to = streamReturn.back;
    if (!to || !returnCode) return leaveView(to?.orgId ?? orgId ?? '');
    streamReturn.forget();
    if (to.viewSlug) setStreamSlugs((s) => ({ ...s, [to.orgId]: to.viewSlug! }));
    setMainViews((v) => showView(v, to.orgId, to.view));
    // Once the view under it is back, so that the detail returns the focus to something of that view.
    setTimeout(() => openRef.current(returnCode), 0);
  };
  const openRef = useRef(openItem);
  openRef.current = openItem;
  // What an Undo pressed later finds on screen.
  const onScreenNow = useRef({ orgId, chat: false });
  onScreenNow.current = { orgId, chat: mainView === 'chat' && !settingsOpen && !skillsOpen && !createOpen };
  const closeStream = (id: OrgId, slug: string) => {
    const open = streamWaiting(waitingItems, streamsInfo?.aliases ?? {}, slug, streamsInfo?.open.find((s) => s.slug === slug)?.items).length;
    streamClosing.close(id, slug, open, () => {
      if (onScreenNow.current.orgId === id && onScreenNow.current.chat) openStream(id, slug);
    });
    setMainViews((v) => closeView(v, id));
    setFocusNonce((n) => n + 1);
  };
  const [tip, dismissTip, nextTip, tipCount] = useTip(orgId ?? '', !!orgId);
  // The chart's "Show skills" switch and the timeline panel's open state are remembered in the org's settings: read them as soon as the org is active,
  // so the timeline can come back open at launch.
  const settingsLoaded = !!orgId && !!state.orgData[orgId]?.settings;
  useEffect(() => {
    if (orgId && !settingsLoaded) loadSettings(orgId);
  }, [orgId, settingsLoaded, loadSettings]);

  // Load the thread of any visible tab we have not asked for yet.
  useEffect(() => {
    if (!orgId) return;
    for (const tab of visibleTabs) {
      const key = threadKey(orgId, tabThread(tab.tabId));
      if (!requested.current.has(key)) {
        requested.current.add(key);
        loadThread(orgId, tabThread(tab.tabId));
      }
    }
  }, [visibleTabs, orgId, loadThread]);

  // The images kept in a composer are freed when its chat ends (closed or handed over) or its org leaves the list.
  const knownOrgs = useRef(new Set<OrgId>());
  useEffect(() => {
    const ids = new Set(state.orgs.map((o) => o.id));
    for (const id of knownOrgs.current) if (!ids.has(id)) {
        draftImages.deleteOrg(id);
        draftFiles.deleteOrg(id);
        draftText.deleteOrg(id);
        draftContext.deleteOrg(id);
      }
    knownOrgs.current = ids;
  }, [state.orgs]);
  useEffect(() => {
    for (const [id, data] of Object.entries(state.orgData)) {
      for (const tab of data?.tabs ?? []) if (tab.status === 'closed') {
          draftImages.delete(threadKey(id, tabThread(tab.tabId)));
          draftFiles.delete(threadKey(id, tabThread(tab.tabId)));
          draftText.delete(threadKey(id, tabThread(tab.tabId)));
          draftContext.delete(threadKey(id, tabThread(tab.tabId)));
        }
    }
  }, [state.orgData]);

  const select = (id: OrgId, threadId: string) => {
    setSelected((s) => ({ ...s, [id]: threadId }));
    setMainViews((v) => closeView(v, id));
  };

  // An ended trial's line waits for its summary to be seen (useTrialRemoval.ts).
  useTrialRemoval({
    trials: Object.entries(state.orgData).flatMap(([id, x]) => (x?.trials ?? []).map((trial) => ({ orgId: id, trial }))),
    cards: scheduledPlans,
    covered: settingsOpen || skillsOpen || createOpen,
    remove: (id, trialId) => dispatch({ type: 'trial-gone', orgId: id, id: trialId }),
  });

  // Ended dispatches leave the list once the user has seen the chief of staff's report (see dispatch-logic.ts).
  // A row saved by the last run shows only when its department is one of this org's now (named as it is now).
  const dispatches = useMemo(() => resolveDispatches(data?.dispatches ?? NO_DISPATCHES, data?.view?.departments ?? []), [data?.dispatches, data?.view?.departments]);
  // The full view of one running-work line: the dispatch's id and the last copy seen (an ended helper leaves the list while the view is open). Closed on any org change.
  const [dispatchView, setDispatchView] = useState<{ orgId: string; dispatch: Dispatch } | null>(null);
  useEffect(() => setDispatchView(null), [orgId]);
  const liveDispatch = dispatchView ? dispatches.find((x) => x.id === dispatchView.dispatch.id) : undefined;
  // The last copy of a line that has left the list keeps no helpers: finished ones are never shown.
  const shownDispatch = liveDispatch ?? (dispatchView ? { ...dispatchView.dispatch, helpers: undefined } : null);
  const prereqBlocking = !!data?.prereq && isBlocking(data.prereq);
  // The Get ready screen is only for an org whose checks never passed. An org that passed before (remembered in localStorage, or already used:
  // its chief of staff chat has messages) keeps its normal view and shows a banner while a check fails.
  const cosHistory = !!orgId && (state.threads[threadKey(orgId, 'cos')]?.entries?.length ?? 0) > 0;
  const prereqPassed = !!orgId && (loadPrereqPassed(localStorage, orgId) || cosHistory);
  const getReady = showGetReady(prereqBlocking, prereqPassed);
  const prereqBanner = showPrereqBanner(prereqBlocking, prereqPassed) || showPythonBanner(!!data?.prereq?.python, getReady);
  useEffect(() => {
    if (orgId && data?.prereq && !isBlocking(data.prereq)) savePrereqPassed(localStorage, orgId);
  }, [orgId, data?.prereq]);
  // Back to the window while a check fails: look again once (the person may have fixed it in Terminal). One check at a time.
  const focusCheck = useRef(false);
  useEffect(() => {
    if (!orgId || !prereqBlocking) return;
    const id = orgId;
    const on = (): void => {
      if (focusCheck.current) return;
      focusCheck.current = true;
      api()
        .checkPrereqs(id, true)
        .then((status) => dispatch({ type: 'prereq', orgId: id, status }))
        .catch(() => undefined)
        .finally(() => {
          focusCheck.current = false;
        });
    };
    window.addEventListener('focus', on);
    return () => window.removeEventListener('focus', on);
  }, [orgId, prereqBlocking]);
  const mainShowsThread = !!data && !getReady && (!!data.view || !!(orgId && viewFailed[orgId]));
  // A finished dispatch waits for the report on it too (a turn Claude Code starts by itself, shown as an aside), at most
  // REPORT_WAIT_MS: a report that never comes does not block the ack. It counts as seen in the thread that made it, when that thread is shown (the org chart and Scheduled views show none).
  const shownThread = orgId && mainView === 'chat' && mainShowsThread ? state.threads[threadKey(orgId, current)] : undefined;
  useDispatchAck(orgId, dispatches, mainView === 'chat' && mainShowsThread ? current : null, !!shownThread?.busy, !!shownThread?.reportPending);

  // Live status of the chart's nodes comes from the thread states and tabs the renderer already holds.
  const chart = data?.chart ?? null;
  const chartLive = useMemo(
    () => (orgId && chart ? buildOrgChartLive(chart.departments, tabs, (id) => state.threads[threadKey(orgId, id)]) : null),
    [orgId, chart, tabs, state.threads],
  );

  // Looks: the icons of the chart's looks are loaded before they are drawn, so a tile never shows initials first.
  const chartLooks = chart?.looks;
  useEffect(() => {
    if (chartLooks) void preloadIcons(lookIconNames(chartLooks));
  }, [chartLooks]);
  const openLook = useCallback(
    (target: LookTarget) => {
      if (orgId) setLookTarget({ orgId, target });
    },
    [orgId],
  );
  // The modal's subject read from the current chart (so a chart refresh hands it the fresh slot; the modal keeps its draft).
  const lookModal = useMemo(() => {
    if (!lookTarget || lookTarget.orgId !== orgId || !chart?.looks) return null;
    const { target } = lookTarget;
    const slot = target.kind === 'department' ? own(chart.looks.departments, target.id) : chart.looks[target.kind];
    if (!slot) return null;
    const displayName =
      target.kind === 'ceo' ? chart.ceo.displayName || t('orgchart.ceo.name') : target.kind === 'cos' ? cosName : chart.departments.find((d) => d.id === target.id)?.displayName ?? target.id;
    return { ...lookTarget, displayName, slot };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- uiLang: the CEO's fallback name is interface text
  }, [lookTarget, orgId, chart, cosName, uiLang]);
  const looksCtx = useMemo(() => ({ orgId, openLook }), [orgId, openLook]);
  // The avatars beside the chat's messages: the CEO's (user messages) and the one of whoever answers here.
  const chatTab = current === 'cos' ? null : visibleTabs.find((x) => tabThread(x.tabId) === current) ?? null;
  // Avatar of a waiting item: only from structured attribution on its decision card; no chart or no owner: none.
  const ownerOf = useCallback((item: WaitingItem) => itemOwnerView(item, chart, cosName), [chart, cosName]);
  const ownerOfRole = useCallback((role: string) => roleOwnerView(role, chart, cosName), [chart, cosName]);
  const chatAvatars: ChatAvatars | undefined = useMemo(() => {
    if (!chart) return undefined;
    const dept = chatTab ? chart.departments.find((d) => d.agent === chatTab.agent) : undefined;
    return {
      you: { name: chart.ceo.displayName || t('orgchart.ceo.name'), look: chart.looks?.ceo.resolved, target: { kind: 'ceo' } },
      departments: chart.departments.map((d) => ({ id: d.id, agent: d.agent, name: d.displayName, look: d.look })),
      self: chatTab
        ? { name: chatTab.persona, look: dept?.look, target: dept ? { kind: 'department', id: dept.id } : undefined }
        : { name: cosName, look: chart.looks?.cos.resolved, target: { kind: 'cos' } },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- uiLang: the CEO's fallback name is interface text
  }, [chart, chatTab, cosName, uiLang]);

  // Arrow keys, Home and End move between tabs: the strip does it and reports the new tab through `onValueChange`.
  const focusStrip = () => requestAnimationFrame(() => stripRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());

  // Closing asks first when the chat has not handed over (closeDecision). `force` is the user's choice in a dialog: close now.
  const closeTab = (tabId: string, force = false) => {
    if (!orgId) return;
    const threadId = tabThread(tabId);
    const tab = visibleTabs.find((x) => x.tabId === tabId);
    if (!tab || tab.status !== 'open') return;
    const decision = force ? 'close' : closeDecision(tab, chatWorking(state.threads[threadKey(orgId, threadId)]) || tabHasRunningDispatches(dispatches, tabId));
    setConfirmClose(null);
    if (decision === 'ask-handover') {
      setCloseAsk({ orgId, tabId });
      return;
    }
    if (decision === 'confirm-busy') {
      setConfirmClose(tabId);
      return;
    }
    // Gone at once; the main process kills the chat's process and confirms with a tabs event.
    dispatch({ type: 'tab-upsert', tab: { ...tab, status: 'closed' } });
    if (current === threadId) select(orgId, 'cos');
    // If the close is refused, ask the main process what the tabs really are (the chat may have ended meanwhile).
    api()
      .closeTab(orgId, tabId)
      .catch(() => api().listTabs(orgId).then((list) => dispatch({ type: 'tabs', orgId, tabs: list })).catch(() => undefined));
  };

  const chooseClose = (choice: CloseChoice) => {
    const ask = closeAsk;
    setCloseAsk(null);
    focusStrip();
    if (!ask) return;
    // A hand-over shows in the tab (spinner) and the tab goes when it is done; the selection then goes back to the chief of staff.
    if (choice === 'close') closeTab(ask.tabId, true);
    else runCloseChoice(choice, api(), ask.orgId, ask.tabId)?.catch(() => undefined);
  };

  // Hide or show the whole side panel (top bar button and Cmd+Option+S); the choice is remembered per org.
  const { toggleHidden } = resultSide;
  const resultOpen = !!resultSide.open;
  // A result in full screen: nothing opens over it but "Waiting on you". What does closes it first.
  const fullOpen = !!resultSide.open?.full;
  const togglePanel = useCallback(() => {
    if (!orgId || fullOpen) return;
    if (resultOpen) return toggleHidden();
    const next = !(panelHiddenState[orgId] ?? loadPanelHidden(localStorage, orgId));
    savePanelHidden(localStorage, orgId, next);
    setPanelHiddenState((h) => ({ ...h, [orgId]: next }));
  }, [orgId, panelHiddenState, resultOpen, fullOpen, toggleHidden]);
  const panelShortcut = useRef(togglePanel);
  panelShortcut.current = togglePanel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPanelShortcut(e)) return;
      e.preventDefault();
      panelShortcut.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Cmd+W comes from the application menu; the handler always sees the latest state.
  const menuClose = useRef<() => void>(() => undefined);
  menuClose.current = () => {
    // An enlarged picture is left first, not the chat tab behind it.
    if (leaveOpenLightbox()) return;
    // Full screen closes, not the chat tab behind it. With "Waiting on you" over it, nothing does.
    if (fullOpen) {
      if (focusOrg === null) resultSide.setFull(false);
      return;
    }
    // What was just left still fades out: one press undoes one level.
    if (layerInDocument()) return;
    // With Settings open, Cmd+W closes it (like a preferences window) and leaves the tabs alone.
    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }
    if (skillsOpen) {
      setSkillsOpen(false);
      return;
    }
    if (createOpen) return;
    // With the Org chart or Scheduled open, Cmd+W closes it and shows the last chat again.
    if (mainView !== 'chat' && orgId) {
      leaveView(orgId);
      return;
    }
    const tabId = closeTargetFor(current, visibleTabs);
    if (tabId) closeTab(tabId);
  };
  const menuView = useRef<(view: 'chart' | 'scheduled') => void>(() => undefined);
  menuView.current = (view) => {
    if (view === 'scheduled' && !scheduledOn) return;
    // From Settings it opens the view (it does not close it); otherwise it toggles.
    if (orgId) {
      if (!settingsOpen && !skillsOpen) switchView(orgId, view);
      else {
        if (view === 'scheduled') openScheduled(orgId, {});
        else setMainViews((v) => showView(v, orgId, view));
      }
    }
    setSettingsOpen(false);
    setSkillsOpen(false);
  };
  // Escape closes the Org chart or Scheduled. A menu or dialog that handles Escape stops it at the document, so it never reaches this
  // window listener; Settings has its own Escape.
  const escapeView = useRef<(e: KeyboardEvent) => void>(() => undefined);
  escapeView.current = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || settingsOpen || skillsOpen || mainView === 'chat' || !orgId) return;
    if (streamReturn.back) backFromStream();
    else leaveView(orgId);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => escapeView.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const menuSettings = useRef<() => void>(() => undefined);
  menuSettings.current = () => {
    if (!orgId || settingsOpen) return;
    setSkillsOpen(false);
    openSettings(orgId);
  };
  const menuFocusWaiting = useRef<() => void>(() => undefined);
  menuFocusWaiting.current = () => {
    if (orgId && askCount > 0 && !settingsOpen && !skillsOpen) openFocus();
  };
  const menuNewSession = useRef<() => void>(() => undefined);
  menuNewSession.current = () => {
    if (orgId) void api().newSession(orgId);
  };
  const menuHeldNotes = useRef<() => void>(() => undefined);
  menuHeldNotes.current = () => {
    if (!orgId || createOpen) return;
    setSettingsOpen(false);
    setSkillsOpen(false);
    select(orgId, 'cos');
    setShowHeld((r) => ({ nonce: (r?.nonce ?? 0) + 1 }));
  };
  // Runs once full screen is gone; "Waiting on you" over it goes first.
  const leaveFull = useRef<(run: () => void) => void>((run) => run());
  leaveFull.current = (run) => {
    if (!fullOpen) return whenFullViewGone(run);
    const close = () => {
      resultSide.setFull(false);
      whenFullViewGone(run);
    };
    if (focusOrg === null) return close();
    closeFocus();
    setTimeout(close, 0);
  };
  useEffect(
    () =>
      api().onEvent((e) => {
        if (e.type !== 'menu') return;
        // Read when it runs: after full screen has gone, the state is another.
        if (e.command === 'close-tab') menuClose.current();
        else if (e.command === 'org-chart') leaveFull.current(() => menuView.current('chart'));
        else if (e.command === 'scheduled') leaveFull.current(() => menuView.current('scheduled'));
        else if (e.command === 'settings') leaveFull.current(() => menuSettings.current());
        else if (e.command === 'new-session') leaveFull.current(() => menuNewSession.current());
        else if (e.command === 'focus-waiting') menuFocusWaiting.current();
        else if (e.command === 'toggle-timeline') leaveFull.current(() => requestTimelineToggle('menu'));
        else if (e.command === 'held-notes') leaveFull.current(() => menuHeldNotes.current());
      }),
    [],
  );

  const chat = async (agent: string) => {
    if (!orgId) return;
    const tab = await api().startTab(orgId, agent);
    dispatch({ type: 'tab-upsert', tab });
    select(orgId, tabThread(tab.tabId));
  };

  // The card of a task read to be added goes to the chat of the department picked in the list, else the chief of staff's.
  const showAddCard = async (id: OrgId, card: ScheduledAddCard, inCharge: string) => {
    const department = chart?.departments.find((d) => d.id === inCharge);
    let thread: ThreadId = 'cos';
    if (department) {
      try {
        const tab = await api().startTab(id, department.agent);
        dispatch({ type: 'tab-upsert', tab });
        thread = tabThread(tab.tabId);
      } catch (e) {
        dispatch({ type: 'notice', orgId: id, text: t('orgChart.chatFailed', { name: department.displayName, reason: ipcReason(e) }) });
      }
    }
    scheduledAdd.show(id, thread, card);
    select(id, thread);
  };

  const runChartAction = (a: ChartAction, name: string) => {
    if (!orgId) return;
    if (a.kind === 'cos') {
      // The chief of staff node: the chat, with the cursor in the composer.
      select(orgId, 'cos');
      setFocusNonce((n) => n + 1);
    } else if (a.kind === 'focus') select(orgId, tabThread(a.tabId));
    else {
      chat(a.agent).catch((e: unknown) => {
        dispatch({ type: 'notice', orgId, text: t('orgChart.chatFailed', { name, reason: ipcReason(e) }) });
      });
    }
  };

  // "Ask {cosName} to fix it": one request at a time per org, sent to the chief of staff tab (the health popover and the org chart share it).
  const sendAskFix = (message: string, id: OrgId | null = orgId ?? null) => {
    const summary = state.orgs.find((o) => o.id === id);
    if (!id || !summary || !claimAskFix(askFixClaimed.current, id, !!askFix[id])) return;
    select(id, 'cos');
    setAskFix((a) => ({ ...a, [id]: { sentAt: Date.now(), sawTurn: false } }));
    api()
      .send(id, 'cos', message)
      .catch((e: unknown) => {
        askFixClaimed.current.delete(id);
        setAskFix((a) => ({ ...a, [id]: null }));
        const name = stripMarkdown(state.orgData[id]?.view?.org.cosName ?? summary.cosName) || t('cos.role');
        dispatch({ type: 'notice', orgId: id, text: t('notice.askFixFailed', { org: summary.name, cosName: name, reason: e instanceof Error ? e.message : String(e) }) });
      });
  };
  // The same from Settings, which can show another org: Settings closes and that org's chat shows.
  const askFixFromSettings = (id: OrgId, message: string) => {
    setSettingsOpen(false);
    if (id !== orgId) void loadOrg(id);
    sendAskFix(message, id);
  };

  // The CEO node: open the side panel if it is hidden, then "Waiting on you" is expanded and scrolled to.
  const showWaiting = () => {
    // With something waiting, the CEO node opens the focus view; with nothing, it reveals the panel section.
    if (orgId && askCount > 0) {
      openFocus();
      return;
    }
    if (resultOpen) resultSide.showPanel();
    else if (panelHidden) togglePanel();
    setRevealWaiting((n) => n + 1);
  };

  // A trial's line: its summary into view with the focus on it, wherever the person is. After a reload of the window the
  // summaries are gone (memory only): Scheduled opens.
  const showTrial = (trial: ScheduledTrialRun) => {
    if (!orgId) return;
    setSettingsOpen(false);
    setSkillsOpen(false);
    const place = scheduledPlans.reveal(orgId, trial.planId);
    if (place === 'cos') select(orgId, 'cos');
    else if (place) {
      // A new view: a task's detail open there would hide the summary.
      scheduledOpener.current = null;
      const at = ++scheduledJump.current;
      setScheduledStart((s) => ({ ...s, [orgId]: { at } }));
      setMainViews((v) => showView(v, orgId, 'scheduled'));
    }
    else openScheduled(orgId, {});
  };

  // Reply and Answer open the chief of staff tab with the item as a chip in the composer; the draft is kept.
  const answerFromFocus = (code: string | null, text?: string) => {
    // The focus view closes first; the composer takes focus once its own focus return is done.
    closeFocus();
    setTimeout(() => leaveFull.current(() => answer(code, text)), 0);
  };
  // The stream label of a slide: the same way out, so the stream's heading takes the focus last. Over that very stream, closing is all.
  const openStreamFromFocus = (id: OrgId, slug: string, code: string) => {
    closeFocus();
    if (mainView === 'stream' && streamSlug === slug) return;
    setTimeout(() => leaveFull.current(() => {
      openStream(id, slug);
      streamReturn.remember({ orgId: id, code, slug, view: mainView, viewSlug: mainView === 'stream' ? streamSlug : null });
    }), 0);
  };
  const answer = (code: string | null, text?: string) => {
    if (!orgId) return;
    select(orgId, 'cos');
    // The composer holds one reply context: the item takes the place of a quote or a topic being continued.
    draftContext.delete(threadKey(orgId, 'cos'));
    setReplyTargets((r) => ({ ...r, [orgId]: { code, text: text ?? '' } }));
    setFocusNonce((n) => n + 1);
  };

  // A tip's phrase is addressed to the chief of staff: switch to that chat (this closes the chart), put the phrase in its box
  // (after any text already there; never sent) and ask ThreadView to focus and select.
  const insertTipPhrase = (phrase: string) => {
    if (!orgId) return;
    select(orgId, 'cos');
    const ins = phraseInsertion(phrase, draftText.get(threadKey(orgId, 'cos')));
    draftText.set(threadKey(orgId, 'cos'), ins.text);
    setInsertRequest((r) => ({ nonce: (r?.nonce ?? 0) + 1, selStart: ins.selStart, selEnd: ins.selEnd }));
  };

  // The chief of staff's chat proposed a task: the summary waits at the end of its thread, whatever is on screen.
  const onPlanProposed = useRef<(id: OrgId, card: ScheduledPlanCard) => void>(() => undefined);
  onPlanProposed.current = (id, card) => {
    if (!createOn) return;
    scheduledPlans.fromChat(id, card);
    const onScreen = id === orgId && mainView === 'chat' && current === 'cos' && mainShowsThread && !settingsOpen && !skillsOpen && !createOpen;
    if (!onScreen) dispatch({ type: 'notice', orgId: id, text: t('scheduled.plan.ready', { name: card.input.name }), openChat: true });
  };
  useEffect(
    () =>
      api().onEvent((e) => {
        if (e.type === 'scheduled-plan') onPlanProposed.current(e.orgId, e.card);
      }),
    [],
  );

  const addOrg = async () => {
    const org = await api().openOrgDialog();
    if (org) {
      const { orgs } = await api().listOrgs();
      dispatch({ type: 'orgs', orgs, activeOrgId: org.id });
      await loadOrg(org.id);
    }
  };

  // The new hq is in the app's orgs: refresh the rail and, for "Open {cosName}", select it and open its chief of staff chat.
  const orgCreated = async (org: OrgSummary, openCos: boolean) => {
    const { orgs } = await api().listOrgs();
    dispatch({ type: 'orgs', orgs, activeOrgId: openCos ? org.id : activeOrgId });
    if (openCos) {
      select(org.id, 'cos');
      await loadOrg(org.id);
    }
  };

  // A sentence from beside the chat goes into the composer of the chat it came from (the chief of staff's when that one is closed).
  const askFromResult = (threadId: ThreadId, sentence: string) => {
    if (!orgId) return;
    const there = visibleTabs.some((x) => tabThread(x.tabId) === threadId && x.status === 'open') ? threadId : 'cos';
    select(orgId, there);
    const key = threadKey(orgId, there);
    const typed = draftText.get(key);
    draftText.set(key, typed.trim() ? `${typed}${typed.endsWith('\n') ? '' : '\n'}${sentence}` : sentence);
    setFocusNonce((n) => n + 1);
  };

  const askTab = closeAsk ? visibleTabs.find((x) => x.tabId === closeAsk.tabId) : undefined;

  // The rail's icon menu: the same actions as Settings, the outcome as one toast.
  const iconAction = async (id: OrgId, run: () => Promise<OrgIconNotice | null>) => {
    const n = await run();
    if (!n) return;
    const name = stripMarkdown(state.orgs.find((o) => o.id === id)?.name ?? '');
    dispatch({ type: 'notice', orgId: id, text: railNoticeText(n, name) });
  };
  const notices = useRef(state.notices);
  notices.current = state.notices;
  // Notices whose "Restart the app" was pressed: they stay, as the quit can still be cancelled or wait.
  const restartPressed = useRef(new Set<number>());
  const onDone = useCallback((id: number) => {
    if (restartPressed.current.has(id)) return;
    notices.current.find((n) => n.id === id)?.onExpire?.();
    dispatch({ type: 'notice-dismiss', id });
  }, []);
  // A toast's button: the org's chief of staff thread (switching org first when the toast is about another one).
  const onToastAction = (n: Notice) => {
    if (n.action?.kind === 'restart') {
      restartPressed.current.add(n.id);
      void api().restartApp();
      return;
    }
    dispatch({ type: 'notice-dismiss', id: n.id });
    if (n.action?.kind === 'run') {
      n.action.run();
      return;
    }
    if (n.action?.kind === 'choose-folder') {
      void addOrg();
      return;
    }
    if (!n.orgId || n.action?.kind !== 'focus-cos') return;
    select(n.orgId, 'cos');
    if (n.orgId !== orgId) void loadOrg(n.orgId);
  };

  // The frame's slots: the top bar (with the banner under it), the centre column, the timeline slot and the side panel.
  let main;
  let topBar: ReactNode;
  let timeline: ReactNode;
  let side: ReactNode;
  let sideOpen = false;
  let topBarShown = false;
  if (state.loaded && state.orgs.length === 0) {
    main = <Welcome onOpen={() => void addOrg()} onCreate={() => setCreateOpen(true)} />;
  } else if (!orgId || !orgSummary) {
    main = <Loading showMark />;
    topBar = <LoadingTopBar />;
    side = <LoadingSide />;
    sideOpen = true;
  } else if (data?.prereq && getReady) {
    main = <Prereqs orgId={orgId} prereq={data.prereq} signIn={state.signIn} pluginAction={data.pluginAction} fixes={state.prereqFix} updateRunning={state.claudeUpdate?.state === 'updating'} onRecheck={() => refreshPrereqs(orgId, true)} />;
  } else if (!data?.view && !viewFailed[orgId]) {
    main = <Loading />;
    topBar = <LoadingTopBar name={orgSummary.name} />;
    side = <LoadingSide />;
    sideOpen = true;
  } else {
    topBarShown = true;
    const view = data?.view ?? null;
    const threadId = current as ThreadId;
    const tab = current === 'cos' ? null : visibleTabs.find((x) => tabThread(x.tabId) === current) ?? null;
    const key = threadKey(orgId, threadId);
    const addEntry = scheduledOn ? scheduledAdd.entryFor(orgId, threadId) : undefined;
    const proposed = createOn && !tab ? scheduledPlans.entries(orgId, 'cos') : [];
    const noOtherCard = permissionsFor(state, orgId, threadId).length === 0;
    topBar = (
      <>
        <TopBar
          orgId={orgId}
          name={orgSummary.name}
          health={data?.health ?? null}
          plugin={data?.prereq?.plugin ?? null}
          appUpdate={state.appUpdate}
          claudeUpdate={state.claudeUpdate}
          pluginAction={data?.pluginAction ?? null}
          usage={state.usage}
          cosName={cosName}
          onRetryPlugin={() => refreshPrereqs(orgId, true)}
          panelHidden={panelHidden}
          waitingCount={waitingCount}
          onTogglePanel={togglePanel}
          askFixPending={!!askFix[orgId]}
          onAskRules={sendAskFix}
          onAskFix={() => {
            const kind = data?.health?.conflict;
            const problem = data?.health?.syncProblem;
            if (kind) sendAskFix(fixHqMessage(kind));
            else if (problem === 'signIn' || problem === 'permission') sendAskFix(fixGithubMessage(problem));
          }}
          chartOpen={mainView === 'chart'}
          onToggleChart={() => switchView(orgId, 'chart')}
          scheduled={scheduledOn ? { open: mainView === 'scheduled', onToggle: () => switchView(orgId, 'scheduled') } : undefined}
        />
        {prereqBanner && data?.prereq && (
          <PrereqBanner orgId={orgId} prereq={data.prereq} signIn={state.signIn} pluginAction={data.pluginAction} fixes={state.prereqFix} updateRunning={state.claudeUpdate?.state === 'updating'} update={claudeUpdateRun} onRecheck={() => refreshPrereqs(orgId, true)} />
        )}
      </>
    );
    // Where the chief of staff chat puts its timeline column (a department chat puts nothing here).
    timeline = <div className="timeline-slot" ref={setTimelineSlot} />;
    const chatTabs: TabStripItem[] = [
      {
        value: 'cos',
        label: stripMarkdown(t('tab.title', { name: cosName, role: t('cos.role') })),
        busy: !!state.threads[threadKey(orgId, 'cos')]?.busy,
        busyLabel: t('tab.working'),
        tooltip: tabActivity(state.threads[threadKey(orgId, 'cos')]),
      },
      ...visibleTabs.map((x): TabStripItem => {
        const id = tabThread(x.tabId);
        const th = state.threads[threadKey(orgId, id)];
        const handingOver = x.status === 'handing-over';
        return {
          value: id,
          label: stripMarkdown(t('tab.title', { name: x.persona, role: x.role })),
          busy: !!th?.busy,
          busyLabel: t('tab.working'),
          handingOver,
          handingOverLabel: t('tab.handingOver', { cosName }),
          tooltip: handingOver ? t('tab.handingOver', { cosName }) : tabActivity(th),
          onClose: () => closeTab(x.tabId),
          closeLabel: t('tab.close', { persona: stripMarkdown(x.persona) }),
        };
      }),
    ];
    const usualPanel = (
      <ItemCodeContext.Provider value={itemCodes}>
      <SidePanel
        orgId={orgId}
        cosName={cosName}
        waiting={view?.waiting ?? []}
        departments={view?.departments ?? []}
        orgUnreadable={view?.orgUnreadable}
        tabs={tabs}
        busyTabIds={visibleTabs.filter((x) => state.threads[threadKey(orgId, tabThread(x.tabId))]?.busy).map((x) => x.tabId)}
        cosBusy={!!state.threads[threadKey(orgId, 'cos')]?.busy}
        cosTurnStartedAt={timeOf(state.threads[threadKey(orgId, 'cos')]?.activity?.startedAt)}
        onAnswer={answer}
        scheduledProblems={view?.scheduledProblems}
        ownerOfRole={ownerOfRole}
        onOpenScheduled={(task) => openScheduled(orgId, { task })}
        onScheduledDeleted={(task) => setScheduledDeleted((d) => ({ ...d, [orgId]: task }))}
        onChat={(agent) => void chat(agent)}
        onOpenSchedule={scheduledOn ? (owner) => openScheduled(orgId, { owner }) : undefined}
        onOpenChart={() => setMainViews((v) => showView(v, orgId, 'chart'))}
        onOpenSkills={(roleId) => setRolePanel({ orgId, roleId })}
        held={heldDepartments}
        dispatches={dispatches}
        trials={data?.trials}
        onOpenTrial={showTrial}
        revealWaiting={revealWaiting}
        onOpenFocus={() => openFocus()}
        onOpenDispatch={(d) => orgId && setDispatchView({ orgId, dispatch: d })}
        onOpenItem={openItem}
        ownerOf={ownerOf}
        tip={tip}
        onUseTip={insertTipPhrase}
        onDismissTip={dismissTip}
        onNextTip={nextTip}
        tipCount={tipCount}
        streams={{
          orgId,
          cosName,
          info: streamsInfo,
          hasStreams: view?.hasStreams,
          openSlug: mainView === 'stream' ? streamSlug : null,
          closing: streamClosing.hiddenOf(orgId),
          onOpen: (slug) => openStream(orgId, slug),
          onRefresh: () => refreshStreams(orgId),
        }}
        streamColors={streamColors}
        selectedStreams={selectedStreams}
        onSelectStreams={selectStreams}
      />
      </ItemCodeContext.Provider>
    );
    // With the preview off the slot holds the bare panel.
    side = results ? (
      <ResultSide
        side={resultSide}
        panel={usualPanel}
        waitingCount={waitingCount}
        cosName={cosName}
        onAsk={askFromResult}
        onToast={({ text, action }) => dispatch(action ? { type: 'notice-run', text, label: action.label, run: action.run, durationMs: TOAST_MS } : { type: 'notice', orgId, text })}
        onFocusLost={() => setFocusNonce((n) => n + 1)}
        onTitle={setResultTitle}
        covered={mainView !== 'chat' || settingsOpen || skillsOpen || createOpen}
      />
    ) : (
      usualPanel
    );
    sideOpen = !panelHidden;
    main = (
      <>
        <div ref={stripRef} className="chat-tabs">
          <TabStrip label={t('tab.listLabel')} tabs={chatTabs} value={current} onValueChange={(id) => select(orgId, id as ThreadId)} />
          <div className="chat-tabs__end" ref={setHeadSlot} />
        </div>
        {tab && confirmClose === tab.tabId && (
          <ConfirmBar
            role="alertdialog"
            question={t('tab.confirmBusy', { persona: stripMarkdown(tab.persona) })}
            confirmLabel={t('tab.confirmStop')}
            cancelLabel={t('tab.confirmCancel')}
            onConfirm={() => closeTab(tab.tabId, true)}
            onCancel={() => setConfirmClose(null)}
          />
        )}
        {mainView === 'scheduled' ? (
          <ScheduledView
            key={`${orgId}:${scheduledStart[orgId]?.at ?? 0}`}
            orgId={orgId}
            cosName={cosName}
            chart={chart}
            onBack={() => leaveView(orgId)}
            initialOwner={scheduledStart[orgId]?.owner}
            initialTask={scheduledStart[orgId]?.task}
            deletedByCard={scheduledDeleted[orgId]}
            onDeletedByCardClose={() => setScheduledDeleted(({ [orgId]: _closed, ...rest }) => rest)}
            onAddCard={(card, inCharge) => void showAddCard(orgId, card, inCharge)}
            create={createOn ? { plans: scheduledPlans, onAsk: insertTipPhrase, onOpenTask: (task) => openScheduled(orgId, { task }) } : undefined}
          />
        ) : mainView === 'stream' && streamSlug ? (
          <StreamView
            key={`${orgId}:${streamSlug}`}
            orgId={orgId}
            slug={streamSlug}
            version={streams.versions[orgId] ?? 0}
            info={streamsInfo}
            waiting={view?.waiting ?? []}
            entries={state.threads[threadKey(orgId, 'cos')]?.entries ?? []}
            headingRef={streamHeading}
            onBack={returnCode ? backFromStream : () => leaveView(orgId)}
            backLabel={returnCode ? t('skills.back.plain') : undefined}
            onClose={() => closeStream(orgId, streamSlug)}
            onOpenItem={openItem}
            onOpenTopic={(slug) => {
              select(orgId, 'cos');
              setJumpTopic({ nonce: ++jumpNonce.current, slug });
              setFocusNonce((n) => n + 1);
            }}
          />
        ) : mainView === 'chart' ? (
          <OrgChartView
            scheduledFor={scheduledOn ? { orgId, problems: view?.scheduledProblems ?? [], onOpen: (owner) => openScheduled(orgId, { owner }), onOpenTask: (owner, task) => openScheduled(orgId, { owner, task }) } : undefined}
            onBack={() => {
              setMainViews((v) => closeView(v, orgId));
              focusStrip();
            }}
            chart={chart}
            live={chartLive}
            cosName={cosName}
            orgPath={orgSummary.path}
            waitingCount={waitingCount}
            roles={byId((view?.departments ?? []).map((d) => [d.id, d.role]))}
            tabs={tabs}
            askFixPending={!!askFix[orgId]}
            onAskFix={sendAskFix}
            dispatches={dispatches}
            onCos={() => runChartAction(cosClick(), cosName)}
            onCeo={showWaiting}
            onDepartment={(d) => runChartAction(departmentClick(d, chartLive, tabs), chart?.departments.find((x) => x.id === d.id)?.displayName ?? d.agent)}
            onChat={(agent) => runChartAction({ kind: 'start', agent }, chart?.departments.find((x) => x.agent === agent)?.displayName ?? agent)}
            skills={{
              orgId,
              orgName: orgSummary.name,
              org: skillsData.orgs.find((o) => o.id === orgId)?.skills ?? null,
              items: skillsData.items,
              show: state.orgData[orgId]?.settings?.chartShowSkills === true,
              onShow: (show) => changeSettings(orgId, { chartShowSkills: show }),
              reload: () => skillsData.reloadOrg(orgId),
              onOpenRole: (roleId) => setRolePanel({ orgId, roleId }),
              onOpenSkill: (key, opts) => openSkillsAt({ key, check: opts?.check }),
              onOpenOrg: () => openSkillsAt({ orgId }),
            }}
          />
        ) : (
        <ItemCodeContext.Provider value={itemCodes}>
        <ThreadView
          key={key}
          orgId={orgId}
          threadId={threadId}
          title={tab ? t('tab.title', { name: tab.persona, role: tab.role }) : t('tab.title', { name: cosName, role: t('cos.role') })}
          thread={state.threads[key]}
          speakerFallback={tab ? tab.persona : cosName}
          isCos={!tab}
          cosName={cosName}
          results={results}
          tabStatus={tab?.status ?? null}
          persona={tab?.persona ?? ''}
          permissions={permissionsFor(state, orgId, threadId)}
          appCard={(addEntry || proposed.length > 0) && (
            <>
              {addEntry && (
                <ScheduledAddView
                  orgId={orgId}
                  orgName={stripMarkdown(orgSummary.name)}
                  cosName={cosName}
                  chart={chart}
                  entry={addEntry}
                  last={noOtherCard && !proposed.some((e) => !e.dropped && e.outcome?.stand == null)}
                  onConfirm={() => scheduledAdd.confirm(orgId)}
                  onDismiss={() => {
                    scheduledAdd.discard(orgId);
                    setFocusNonce((n) => n + 1);
                  }}
                  onOwner={(owner) => scheduledAdd.setOwner(orgId, owner)}
                  onFocused={() => scheduledAdd.focused(orgId, addEntry.key)}
                  onOrgChosen={() => scheduledAdd.chosen(orgId, addEntry.key)}
                  onOpenClaude={() => void api().openExternal(CLAUDE_AI_SCHEDULED_URL)}
                />
              )}
              {proposed.length > 0 && (
                <ScheduledPlans
                  orgId={orgId}
                  cosName={cosName}
                  chart={chart}
                  plans={scheduledPlans}
                  place="cos"
                  last={noOtherCard}
                  onOpen={(task) => openScheduled(orgId, { task })}
                  onOpenClaude={() => void api().openExternal(CLAUDE_AI_SCHEDULED_URL)}
                  onClosed={() => setFocusNonce((n) => n + 1)}
                />
              )}
            </>
          )}
          reply={tab ? null : replyTargets[orgId] ?? null}
          onClearReply={() => setReplyTargets((r) => ({ ...r, [orgId]: null }))}
          onRestoreReply={(target) => setReplyTargets((r) => ({ ...r, [orgId]: target }))}
          focusNonce={focusNonce}
          insertRequest={tab ? null : insertRequest}
          claudeUpdate={state.claudeUpdate}
          onInsertDone={() => setInsertRequest(null)}
          lines={chatLines.of(orgId, threadId)}
          onOpenTask={(task) => openScheduled(orgId, { task })}
          showHeld={tab ? null : showHeld}
          onShowHeldDone={() => setShowHeld(null)}
          jumpTopic={tab ? null : jumpTopic}
          onJumpDone={() => setJumpTopic(null)}
          pendingWork={!!tab?.pendingWork}
          onHandOver={() => tab && void api().handOver(orgId, tab.tabId)}
          onToast={({ text, action }) => dispatch(action ? { type: 'notice-run', text, label: action.label, run: action.run, durationMs: TOAST_MS } : { type: 'notice', orgId, text })}
          onSetSettings={(patch) => changeSettings(orgId, patch)}
          onOpenSettings={() => openSettings(orgId)}
          onOpenConnectors={() => openSettings(orgId, 'connectors')}
          onOpenScheduled={!tab && scheduledOn ? () => openScheduled(orgId, {}) : undefined}
          avatars={chatAvatars}
          timelineSlot={timelineSlot}
          onTimelineDocked={setTimelineDocked}
          timelineStreams={tab ? undefined : timelineStreams}
          headSlot={headSlot}
          rightPanelOpen={!panelHidden}
          resultShown={resultOpen}
          covered={
            settingsOpen || skillsOpen || createOpen || !!rolePanel || focusOrg !== null || !!decisionView?.open || !!groupCode || !!dispatchView || !!lookTarget || !!closeAsk || !!confirmClose || !!scheduledPlans.form || activeOrgId !== orgId
          }
          timelineSaved={state.orgData[orgId]?.settings?.timelineOpen}
          sendPaused={prereqBlocking}
          closed={!!view?.closed}
        />
        </ItemCodeContext.Provider>
        )}
      </>
    );
  }

  const blocked: Blocked = {
    orgId: orgId ?? null,
    prereq: data?.prereq ?? null,
    signIn: state.signIn,
    pluginAction: data?.pluginAction ?? null,
    fixes: state.prereqFix ?? IDLE_FIXES,
    updateRunning: state.claudeUpdate?.state === 'updating',
    update: claudeUpdateRun,
    cosName,
    askFixPending: !!(orgId && askFix[orgId]),
    askCos: sendAskFix,
    // The banner draws the help and progress only for a check that fails.
    banner: topBarShown && prereqBanner && (data?.prereq?.signedIn === false || !data?.prereq?.claude.path),
  };

  return (
    <BlockedContext.Provider value={blocked}>
    <LooksContext.Provider value={looksCtx}>
    <ResultPanelContext.Provider value={resultSide.panel}>
    <div className="app">
      <div className="window-drag" aria-hidden="true" />
      <AppShell
        rail={
          <Sidebar
            orgs={state.orgs}
            loaded={state.loaded}
            activeOrgId={orgId}
            needsInput={needsInput}
            running={Object.fromEntries(state.orgs.map((o) => [o.id, runningCount(state.orgData[o.id]?.dispatches ?? NO_DISPATCHES)]))}
            onSelect={(id) => void loadOrg(id)}
            onAdd={() => void addOrg()}
            onCreate={() => setCreateOpen(true)}
            onSettings={() => orgId && openSettings(orgId)}
            onAbout={() => orgId && openSettings(orgId, ABOUT_SECTION)}
            onSkills={() => {
              setSkillsTarget(null);
              setSkillsOpen(true);
            }}
            skillsOpen={skillsOpen}
            skillsAttention={skillsData.attention}
            onSetIcon={(id) => void iconAction(id, () => setOrgIcon(id))}
            onRemoveIcon={(id) => void iconAction(id, () => removeOrgIconNotice(id))}
          />
        }
        topBar={topBar}
        timeline={timeline}
        // The timeline decides for itself between its docked and floating look: the frame only holds its place.
        timelineMode="docked"
        timelineOpen={timelineDocked}
        // No handle while the skeletons show; they already take the saved width.
        sideResize={{ ...sideResize, disabled: !topBarShown }}
        side={side}
        sideOpen={sideOpen}
        {...(results
          ? {
              sideKind: resultOpen && topBarShown ? ('preview' as const) : ('panel' as const),
              previewResize: { ...previewResize, disabled: !topBarShown },
              announcements: { preview: resultSide.open && resultTitle ? t('result.status', { title: resultTitle }) : undefined },
            }
          : {})}
      >
        {/* Every screen without a top bar still shows the plan usage. */}
        {!topBarShown && <UsageSlot usage={state.usage} />}
        {main}
      </AppShell>
      {settingsFor && (
        <SettingsView
          claudeUpdate={state.claudeUpdate}
          open={settingsOpen}
          initialSection={settingsSection}
          orgs={state.orgs}
          orgId={settingsFor}
          activeOrgId={orgId ?? null}
          settings={state.orgData[settingsFor]?.settings ?? null}
          pending={state.orgData[settingsFor]?.settingsPending ?? false}
          applying={applying}
          onOrg={(id) => {
            setSettingsFor(id);
            loadSettings(id);
          }}
          onChange={(patch) => changeSettings(settingsFor, patch)}
          onApply={() => applySettings(settingsFor)}
          onSessionChange={() => dispatch({ type: 'settings-pending', orgId: settingsFor, pending: true })}
          onError={(text) => dispatch({ type: 'notice', orgId: settingsFor, text })}
          onClose={() => setSettingsOpen(false)}
          askFixPending={!!askFix[settingsFor]}
          onAskFix={(message) => askFixFromSettings(settingsFor, message)}
        />
      )}
      <SkillsView
        open={skillsOpen}
        data={skillsData}
        target={skillsTarget}
        originOrgName={orgSummary?.name}
        onOpenRole={(id, roleId) => setRolePanel({ orgId: id, roleId })}
        onClose={() => setSkillsOpen(false)}
        onNotify={notifySkills}
        onCreateOrg={() => {
          setSkillsOpen(false);
          setCreateOpen(true);
        }}
      />
      {rolePanel && (
        <RoleSkillsPanel
          key={`${rolePanel.orgId}|${rolePanel.roleId}`}
          orgId={rolePanel.orgId}
          roleId={rolePanel.roleId}
          data={skillsData}
          onClose={() => setRolePanel(null)}
          onNotify={notifySkills}
          onOpenSkill={(key, opts) => openSkillsAt({ key, check: opts?.check })}
        />
      )}
      <CreateOrgView open={createOpen} signIn={state.signIn} fixes={state.prereqFix} onClose={() => setCreateOpen(false)} onFinished={(org, openCos) => orgCreated(org, openCos)} skillsData={skillsData} onNotify={notifySkills} />
      {closeAsk && closeAsk.orgId === orgId && askTab && (
        <CloseChatDialog
          open
          persona={stripMarkdown(askTab.persona)}
          cosName={cosName}
          busy={chatWorking(state.threads[threadKey(closeAsk.orgId, tabThread(closeAsk.tabId))])}
          onChoose={chooseClose}
        />
      )}
      {orgId && (
        <WaitingFocus
          key={orgId}
          open={focusOrg === orgId}
          startAt={focusStart}
          orgId={orgId}
          items={waitingItems}
          onClose={closeFocus}
          onReply={answerFromFocus}
          ownerOf={ownerOf}
          streamOf={(item) => streamOfItem(item, streamsInfo, streamClosing.hiddenOf(orgId))}
          streamColors={streamColors}
          onOpenStream={(slug, code) => openStreamFromFocus(orgId, slug, code)}
          shown={shownCodes(waitingItems, filterWaiting(data?.view?.waiting ?? [], data?.view?.scheduledProblems ?? [], streamsInfo, streamClosing.hiddenOf(orgId), selectedStreams))}
          cosName={cosName}
          backLabel={mainView === 'stream' ? t('streams.view.backFromItem') : undefined}
          fallbackFocus={mainView === 'stream' ? streamHeading : mainFocus}
        />
      )}
      {orgId && (
        <GroupDetail
          key={`group:${orgId}`}
          orgId={orgId}
          group={waitingItems.find((i) => i.code === groupCode) ?? null}
          items={waitingItems}
          onOpenChild={openChild}
          onClose={closeGroup}
          fallbackFocus={mainView === 'stream' ? streamHeading : undefined}
        />
      )}
      {decisionView && decisionView.orgId === orgId && (
        <DecisionView record={decisionView.record} open={decisionView.open} onClose={() => setDecisionView({ ...decisionView, open: false })} />
      )}
      <DispatchFocus open={!!dispatchView && dispatchView.orgId === orgId} dispatch={shownDispatch} onClose={() => setDispatchView(null)} />
      {lookModal && (
        <LookModal
          key={`${lookModal.orgId}:${lookModal.target.kind}:${lookModal.target.kind === 'department' ? lookModal.target.id : ''}`}
          orgId={lookModal.orgId}
          target={lookModal.target}
          displayName={lookModal.displayName}
          slot={lookModal.slot}
          onClose={() => setLookTarget(null)}
          onSaved={() => dispatch({ type: 'notice', orgId: lookModal.orgId, text: t('looks.toast.saved') })}
        />
      )}
      {createOn && orgId && scheduledPlans.form?.orgId === orgId && (
        // Taken out of the tree when done, so that focus can go to the summary.
        <ScheduledForm
          key={scheduledPlans.form.nonce}
          orgId={orgId}
          cosName={cosName}
          chart={chart}
          start={scheduledPlans.form.start}
          onChange={scheduledPlans.typed}
          onPlanned={scheduledPlans.planned}
          onClose={scheduledPlans.closeForm}
        />
      )}
      {/* They wait for full screen to close: their time starts then. */}
      <Toasts notices={fullOpen ? NO_NOTICES : state.notices} onDone={onDone} onAction={onToastAction} />
    </div>
    </ResultPanelContext.Provider>
    </LooksContext.Provider>
    </BlockedContext.Provider>
  );
}
