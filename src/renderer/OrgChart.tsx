// The live org chart: the design system's `OrgChart` fed with the org. This file maps the app's state (the chart read from
// org.yaml, the live status of each chat, the dispatches, the looks, the skills) to the package's nodes, pills, legend and banners.
// The layout, the edges, the node menu, the keyboard and the skills layer's highlight are the package's own.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Icon, ORG_MAX_TASKS, OrgChart as DsOrgChart, OrgLineSample, Tooltip,
  type MenuEntry, type OrgLegendItem, type OrgNodeData, type OrgNodeStatus, type OrgSkillMarkerKind, type OrgSkillPill,
} from '@ceo-of-agents/design-system';
import type { Dispatch, OrgChart as Chart, OrgChartDepartment, OrgChartLive, OrgChartWorker, TabInfo } from '../shared/types';
import { own } from '../shared/own';
import { lookFileProblemText, lookProblemText } from '../shared/look-texts';
import type { LookTarget, ResolvedLook } from '../shared/looks';
import { formatTime24 } from '../shared/format';
import type { ScheduledProblem, ScheduledViewData } from '../shared/scheduled';
import { intlLocale, t, tn } from '../shared/strings';
import { useDsAvatars, type PersonAvatar } from './ds-avatar';
import { useLooksContext } from './look-context';
import { departmentNodeDispatch, dispatchesOfDepartment, helpersNodeDispatch, isLive, NO_DISPATCHES, runningHelpers, type LineParts } from './dispatch-logic';
import { WorkLines } from './WorkLines';
import { kindOf } from './process-lines';
import { modelFamily } from '../shared/model-label';
import { fixAgentFileMessage, fixLookMessage, fixLooksFileMessage, fixOrgYamlMessage } from './logic';
import { stripMarkdown } from './markdown-safety';
import { chartTasks, oldestShownReading, type ChartTask } from './chart-tasks';
import { chartSkills, countText, cosBadgeText, planPills, roleSummary, skillKeyOf, skillProblemText, type ChartSkill, type SkillMarker } from './org-chart-skills-logic';
import type { OrgSkills } from '../shared/skills-api';
import type { SkillItem } from './skills/skills-logic';
import { chartChangeMessage, modelName, nodeStatus, statusWords, workerModels, type NodeStatus } from './org-chart-logic';
import { readTime } from './scheduled-logic';
import { useNow } from './useDispatchAck';

/** "+ Add department" is designed (spec section 5) but not built. */
export const ADD_DEPARTMENT_ENABLED = false;

export interface OrgChartProps {
  chart: Chart | null;
  live: OrgChartLive | null;
  cosName: string;
  /** The org's folder, for the legend tooltip. */
  orgPath: string;
  /** Items waiting on the CEO (the same count as the top bar). */
  waitingCount: number;
  /** The department's role as its tab words it ("Design and brand"), by department id. */
  roles: Record<string, string>;
  tabs: TabInfo[];
  /** "Ask {cosName} to fix it" was sent and its turn has not ended. */
  askFixPending: boolean;
  onAskFix(message: string): void;
  /** The chief of staff's dispatches of this org: a department's tasks show on its node, helpers on the chief of staff's. */
  dispatches?: Dispatch[];
  onCos(): void;
  onCeo(): void;
  onDepartment(d: { id: string; agent: string }): void;
  /** Starts a chat with the department, or focuses its open one. */
  onChat(agent: string): void;
  /** The skills layer (spec 11): the skills button of every role, its warning line and, with `show`, the skill pills. Missing: no skills in the chart. */
  skills?: ChartSkillsProps;
  /** The org's scheduled tasks as the app holds them; missing while the Scheduled section is off. */
  scheduled?: ChartScheduledProps;
}

export interface ChartScheduledProps {
  /** Null until read. */
  data: ScheduledViewData | null;
  /** The problem cards of "Waiting on you". */
  problems: readonly ScheduledProblem[];
  /** Opens the section filtered by who is in charge. */
  onOpen(owner: string): void;
  /** Opens one task's detail; "Back" goes to the list of its owner. */
  onOpenTask(owner: string, taskId: string): void;
}

export interface ChartSkillsProps {
  orgId: string;
  orgName: string;
  /** The org's skills file as the Skills view read it; null while it loads (no labels yet). */
  org: OrgSkills | null;
  /** Every skill of the Skills view, to find the item of a plugin skill. */
  items: readonly SkillItem[];
  /** "Show skills" is on. */
  show: boolean;
  /** "Show skills" changed (the chart's switch; remembered per org). */
  onShow(show: boolean): void;
  /** The chart opened: read the org's skills again (the originals are compared now). */
  reload(): void;
  /** Opens the role Skills panel. */
  onOpenRole(roleId: string): void;
  /** Opens a skill in the Skills view (its detail, at the Check section with `check`). */
  onOpenSkill(key: string, opts?: { check?: boolean }): void;
  /** Opens the Skills view filtered to this org. */
  onOpenOrg(): void;
}

/** "10:42" for the time of the last good read. */
export function clockTime(iso: string | null): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return formatTime24(d);
}

/** The words and callbacks every state of the chart shares. */
function chartText(p: OrgChartProps & { onBack?(): void }, cosName: string) {
  return {
    label: t('orgchart.label'),
    backLabel: t('orgchart.back'),
    onBack: p.onBack,
    onEscape: p.onBack,
    emptyTitle: t('orgchart.empty.title'),
    emptyText: t('orgchart.empty.body', { cosName }),
    helpersLabel: t('orgchart.helpers.label'),
    menuButtonLabel: (name: string) => t('orgchart.menu.button', { name }),
    menuLabel: (name: string) => t('orgchart.menu.label', { name }),
  };
}

const placeholderNode = (id: string, kind: 'ceo' | 'cos'): OrgNodeData => ({ id, kind, name: '' });

const NO_DEPARTMENTS: OrgChartDepartment[] = [];
const NO_WORKERS: OrgChartWorker[] = [];

const STATUS_KIND: Record<NodeStatus, OrgNodeStatus['kind']> = { agentMissing: 'missing', handingOver: 'handing', handoffWaiting: 'handoff', working: 'working', chatOpen: 'open' };
const MARKER_KIND: Record<SkillMarker, OrgSkillMarkerKind> = { needsCheck: 'needs-check', needsTools: 'needs-tools', changed: 'changed', adapted: 'adapted' };

const partsText = (p: LineParts): string => p.before + p.description + p.after;

/** The lines of a node's tooltip: name, role, model, the dispatch lines and the agent file. */
function tooltipOf(lines: ReactNode[], path?: string): ReactNode {
  return (
    <>
      {lines.filter(Boolean).map((l, i) => (
        <div key={i}>{l}</div>
      ))}
      {path && <code>{path}</code>}
    </>
  );
}

export function OrgChart(p: OrgChartProps & { onBack?(): void; /** The polite sentence after the "Show skills" switch changed. */ skillsStatus?: string }) {
  const { chart, live, cosName } = p;
  const dispatches = p.dispatches ?? NO_DISPATCHES;
  const { openLook, orgId: looksOrg } = useLooksContext();
  const [message, setMessage] = useState('');
  const prevChart = useRef<Chart | null>(null);
  const now = useNow(dispatches.some(isLive));

  const usable = !!chart && !chart.error;
  const departments = usable ? chart.departments : NO_DEPARTMENTS;

  // The live region: one polite message per change of the chart.
  useEffect(() => {
    if (!chart) return;
    const msg = chartChangeMessage(prevChart.current, chart);
    prevChart.current = chart;
    if (msg) setMessage(msg);
  }, [chart]);

  const avatars = useDsAvatars(looksOrg, [
    { id: 'ceo', target: { kind: 'ceo' }, look: chart?.looks?.ceo.resolved, name: chart?.ceo.displayName || t('orgchart.ceo.name') },
    { id: 'cos', target: { kind: 'cos' }, look: chart?.looks?.cos.resolved, name: cosName },
    ...departments.map((d) => ({ id: d.id, target: { kind: 'department' as const, id: d.id }, look: d.look, name: d.displayName })),
  ]);

  // Skills: the counts are there once the org's skills are read; the pills only with "Show skills" on.
  const sk = p.skills;
  const skOrg = usable ? (sk?.org ?? null) : null;
  const showSkills = !!sk?.show && !!skOrg;
  const roleIds = useMemo(() => ['cos', ...departments.map((d) => d.id)], [departments]);
  const chartSk = useMemo(() => chartSkills(skOrg, roleIds), [skOrg, roleIds]);
  const plan = useMemo(() => planPills(chartSk, roleIds), [chartSk, roleIds]);
  // The tasks that are on, by who is in charge. Told as of this render.
  const tasks = chartTasks(usable ? (p.scheduled?.data ?? null) : null, p.scheduled?.problems ?? [], roleIds, new Date(), intlLocale());

  if (!chart || chart.error) {
    const detail = chart?.error ?? '';
    return (
      <DsOrgChart
        {...chartText(p, cosName)}
        state={chart ? 'error' : 'loading'}
        loadingLabel={t('orgchart.loading')}
        error={chart ? { title: t('orgchart.error'), reason: detail || undefined, actionLabel: t('orgchart.fix', { cosName }), onAction: () => p.onAskFix(fixOrgYamlMessage(detail)), actionBusy: p.askFixPending } : undefined}
        ceo={placeholderNode('ceo', 'ceo')}
        cos={placeholderNode('cos', 'cos')}
        departments={[]}
      />
    );
  }

  const ceoName = chart.ceo.displayName || t('orgchart.ceo.name');
  const waitingText = p.waitingCount > 0 ? t('orgchart.waiting', { count: p.waitingCount }) : t('orgchart.waiting.none');
  const avatarOf = (id: string): PersonAvatar => avatars[id];

  // What a node says about its skills: the count (in its name and tooltip), a warning, and with "Show skills" its pills.
  const skillsOf = (roleId: string): { skills?: OrgNodeData['skills']; skillProblem?: string } => {
    if (!skOrg || !sk) return {};
    const summary = roleSummary(skOrg.roles.find((r) => r.roleId === roleId));
    const held = plan.held.get(roleId) ?? [];
    const plus = plan.plus.get(roleId) ?? 0;
    return {
      skillProblem: skillProblemText(summary),
      skills: {
        countLabel: countText(summary.count),
        pills: showSkills ? held.map((s) => pillOf(s, roleId)) : undefined,
        moreLabel: showSkills && plus > 0 ? `+${plus}` : undefined,
      },
    };
  };
  const pillOf = (s: ChartSkill, owner: string): OrgSkillPill => {
    const usedByCos = s.roles.includes('cos');
    const markers = s.markers.map((m) => ({ kind: MARKER_KIND[m], label: t(`skills.chart.marker.${m}`) }));
    return {
      id: s.ref,
      name: s.name,
      plugin: s.plugin,
      markers,
      usedByCosLabel: usedByCos ? cosBadgeText(cosName) : undefined,
      alsoUsedBy: s.roles.filter((r) => r !== owner && r !== 'cos' && roleIds.includes(r)),
      pluginLine: s.plugin ? t('skills.chart.pluginLine', { skill: s.name, plugin: s.plugin }) : undefined,
    };
  };

  const sched = p.scheduled;
  const tasksOf = (id: string): ChartTask[] => tasks.of.get(id) ?? [];
  // The three icons, the same on every node; one is left out only when its function does not exist for the whole org.
  const actionsOf = (id: string, name: string, chat: () => void): OrgNodeData['actions'] => ({
    schedule: sched ? { label: t('departments.scheduled', { name }), onClick: () => sched.onOpen(id) } : undefined,
    skills: sk ? { label: t('skills.panel.sidePanel', { name }), onClick: () => sk.onOpenRole(id) } : undefined,
    chat: { label: t('departments.chatWith', { name }), onClick: chat },
  });
  // The tasks under a node, and how many are on for its accessible name.
  const scheduledOf = (id: string, name: string): Pick<OrgNodeData, 'scheduled' | 'tasks' | 'allTasks'> => {
    const list = tasksOf(id);
    if (!sched || list.length === 0) return {};
    return {
      scheduled: { label: tn('scheduled.node', list.length) },
      tasks: list.map(({ id: taskId, name: taskName, when, problem, ariaLabel, tooltip }) => ({
        id: taskId,
        name: taskName,
        when,
        problem,
        ariaLabel,
        tooltip: tooltipOf(tooltip),
        onOpen: () => sched.onOpenTask(id, taskId),
      })),
      allTasks: list.length > ORG_MAX_TASKS ? { label: t('orgchart.tasks.all', { count: list.length }), ariaLabel: t('orgchart.tasks.allName', { count: list.length, name }), onOpen: () => sched.onOpen(id) } : undefined,
    };
  };

  // The node menu: the chat (or the fix for a broken department), Skills and Change look, with the look's problems and their fix.
  const menuOf = (target: LookTarget, name: string, look: ResolvedLook | null | undefined, first: MenuEntry[], roleId?: string): MenuEntry[] => {
    const problems = (look?.problems ?? []).map(lookProblemText);
    // In the order of the icons: Scheduled, Skills, then the chat.
    const items: MenuEntry[] = [];
    if (roleId && p.scheduled) items.push({ id: 'scheduled', label: t('scheduled.title'), onSelect: () => p.scheduled!.onOpen(roleId) });
    if (roleId && sk) items.push({ id: 'skills', label: t('sidebar.skills'), onSelect: () => sk.onOpenRole(roleId) });
    items.push(...first);
    if (openLook) items.push({ id: 'look', label: t('looks.menu.change'), onSelect: () => openLook(target) });
    if (problems.length > 0) items.push({ id: 'look-fix', label: t('looks.menu.askFix'), description: problems.join('; '), disabled: p.askFixPending, onSelect: () => p.onAskFix(fixLookMessage(name, problems)) });
    return items;
  };

  const cosWorkers = chart.workers.types;
  // The family on the node, the version in its tooltip.
  const cosModel = modelName(chart.cos.model);
  const cosHandoffs = live?.cos.handoffsWaiting ?? 0;
  const cosStatus = nodeStatus({ handoffWaiting: cosHandoffs > 0, working: !!live?.cos.busy });
  // The chief of staff's status: a handoff waiting first, then its running helpers, then the rest.
  const helpersLine = cosStatus !== 'handoffWaiting' && runningHelpers(dispatches).length > 0 ? helpersNodeDispatch(dispatches, now) : null;
  const cosNodeStatus: OrgNodeStatus | undefined = helpersLine ? { kind: 'dispatch', text: partsText(helpersLine.parts) } : cosStatus ? { kind: STATUS_KIND[cosStatus], text: statusWords(cosStatus, cosHandoffs) } : undefined;

  const workersOf = (workers: OrgChartWorker[]): OrgNodeData['workers'] =>
    workers.length > 0
      ? {
          model: workerModels(workers) || undefined,
          names: workers.map((w) => w.name),
          kinds: Object.fromEntries(workers.map((w) => {
            const { kind, kindLabel } = kindOf(w.name);
            return [w.name, { kind: kind ?? 'other', label: kindLabel }];
          })),
          descriptions: Object.fromEntries(workers.map((w) => [w.name, w.description])),
        }
      : undefined;
  const workLines = (list: Dispatch[]): ReactNode => (list.length > 0 ? <WorkLines dispatches={list} now={now} cosName={cosName} /> : null);

  const cosSkills = skillsOf('cos');
  const ceo: OrgNodeData = {
    id: 'ceo',
    kind: 'ceo',
    name: ceoName,
    role: t('orgchart.ceo.role'),
    avatar: avatarOf('ceo'),
    status: { kind: p.waitingCount > 0 ? 'waiting' : 'idle', text: waitingText },
    tooltip: tooltipOf([ceoName, t('orgchart.ceo.role')]),
    menu: menuOf({ kind: 'ceo' }, ceoName, chart.looks?.ceo.resolved, []),
  };
  const cos: OrgNodeData = {
    id: 'cos',
    kind: 'cos',
    name: cosName,
    role: t('orgchart.cos.role'),
    model: modelFamily(chart.cos.model) || undefined,
    avatar: avatarOf('cos'),
    status: cosNodeStatus,
    workers: workersOf(cosWorkers),
    ...cosSkills,
    ...scheduledOf('cos', cosName),
    actions: actionsOf('cos', cosName, p.onCos),
    tooltip: tooltipOf([cosName, t('orgchart.cos.role'), cosModel && t('orgchart.tip.model', { model: cosModel }), cosSkills.skills?.countLabel, workLines(runningHelpers(dispatches))], 'CLAUDE.md'),
    menu: menuOf({ kind: 'cos' }, cosName, chart.looks?.cos.resolved, [], 'cos'),
  };
  const deptNodes: OrgNodeData[] = departments.map((d) => {
    const ld = own(live?.departments, d.id);
    const openTab = ld?.openTabId ? p.tabs.find((x) => x.tabId === ld.openTabId) : undefined;
    const broken = !d.agentFile.found;
    // A missing agent file says nothing about helpers: no chip row (and none from an earlier read).
    const helpers = broken ? NO_WORKERS : d.workers;
    // Priority: agent file missing, then the dispatch indicator, then the other statuses.
    const dispatched = broken ? NO_DISPATCHES : dispatchesOfDepartment(dispatches, d.id);
    const status = nodeStatus({ agentMissing: broken, handingOver: ld?.handingOver, handoffWaiting: ld?.handoffWaiting, working: ld?.running, chatOpen: !!openTab });
    const dispatchLine = dispatched.length > 0 && status !== 'agentMissing' ? departmentNodeDispatch(dispatched, now) : null;
    const name = stripMarkdown(d.displayName);
    const roleRaw = stripMarkdown(own(p.roles, d.id) ?? d.catalogRole ?? '');
    // "Persona equals role": the role line stays empty.
    const role = roleRaw.toLowerCase() === name.toLowerCase() ? '' : roleRaw;
    const model = modelName(d.model);
    const skills = skillsOf(d.id);
    return {
      id: d.id,
      kind: 'department',
      name,
      role,
      model: modelFamily(d.model) || undefined,
      avatar: avatarOf(d.id),
      status: dispatchLine ? { kind: 'dispatch', text: partsText(dispatchLine.parts) } : status ? { kind: STATUS_KIND[status], text: statusWords(status) } : undefined,
      inert: broken,
      workers: workersOf(helpers),
      ...skills,
      ...scheduledOf(d.id, name),
      // No chat without an agent file: the clock and the book stay where they are.
      actions: actionsOf(d.id, name, () => p.onChat(d.agent)),
      tooltip: tooltipOf([name, roleRaw, model && t('orgchart.tip.model', { model }), skills.skills?.countLabel, workLines(dispatched)], d.agentPath),
      menu: menuOf(
        { kind: 'department', id: d.id },
        name,
        d.look,
        broken
          ? [{ id: 'fix', label: t('orgchart.fix', { cosName }), disabled: p.askFixPending, onSelect: () => p.onAskFix(fixAgentFileMessage(name, d.agentPath)) }]
          : [{ id: 'chat', label: t('orgchart.menu.chat'), onSelect: () => p.onChat(d.agent) }],
        d.id,
      ),
    };
  });

  const drawn = oldestShownReading(tasks);
  const legend: OrgLegendItem[] = [
    { id: 'talk', sample: <OrgLineSample />, text: t(departments.length === 0 ? 'orgchart.legend.talkOnly' : 'orgchart.legend.talk', { cosName }) },
    { id: 'handoff', sample: <Icon name="transfer" size={12} />, text: t('orgchart.legend.handoff', { cosName }) },
    ...(chart.readAt
      ? [{ id: 'read', text: <Tooltip content={`${p.orgPath}/org.yaml`}><span>{t('orgchart.updated', { time: clockTime(chart.readAt) })}</span></Tooltip> }]
      : []),
  ];
  const fileProblems = chart.looks?.fileProblems ?? [];
  const soft = fileProblems.length > 0 && fileProblems.every((x) => x.severity === 'note');
  const sentences = fileProblems.map(lookFileProblemText);

  // A pill is a skill of the org: its key in the Skills view (none: the Skills view of the org).
  const openSkill = (pill: OrgSkillPill, check?: boolean) => {
    if (!sk) return;
    const key = skillKeyOf(sk.orgId, pill.id, sk.items);
    if (key && check) sk.onOpenSkill(key, { check: true });
    else if (key) sk.onOpenSkill(key);
    else sk.onOpenOrg();
  };

  return (
    <div className="oc-view ds-fade-in">
      <DsOrgChart
        {...chartText(p, cosName)}
        state="ready"
        ceo={ceo}
        cos={cos}
        departments={deptNodes}
        staleError={chart.staleError ? `${t('orgchart.error.stale', { time: clockTime(chart.readAt) })} ${chart.staleError}` : undefined}
        skillsSwitchLabel={skOrg && sk ? t('orgchart.skills.show') : undefined}
        showSkills={showSkills}
        onShowSkillsChange={sk ? (on) => sk.onShow(on) : undefined}
        skillsStatus={p.skillsStatus}
        moreSkillsLabel={showSkills && plan.folded > 0 ? t('skills.chart.more', { count: plan.folded }) : undefined}
        onSkillOpen={sk && skOrg ? (pill) => openSkill(pill) : undefined}
        onSkillMenu={sk && skOrg ? (pill, owner, action) => (action === 'open-role-skills' ? sk.onOpenRole(owner.id) : openSkill(pill, action === 'check-first')) : undefined}
        onMoreSkillsOpen={sk && skOrg ? (owner) => (owner ? sk.onOpenRole(owner.id) : sk.onOpenOrg()) : undefined}
        legend={legend}
        helpersLegend={{ text: t('orgchart.legend.helpers'), kinds: { worker: t('orgchart.legend.worker'), reader: t('orgchart.legend.reader'), other: t('orgchart.legend.other') } }}
        tasksLegend={drawn === null ? t('orgchart.legend.scheduledUnread') : t('orgchart.legend.scheduled', { when: readTime(drawn, new Date()) })}
        liveMessage={message}
        looksNote={fileProblems.length > 0 ? { tone: soft ? 'neutral' : 'warning', text: sentences.join(' '), actionLabel: soft ? undefined : t('looks.file.askFix'), onAction: soft ? undefined : () => p.onAskFix(fixLooksFileMessage(sentences)) } : undefined}
        onActivate={(node) => (node.kind === 'ceo' ? p.onCeo() : node.kind === 'cos' ? p.onCos() : !node.inert && p.onDepartment({ id: node.id, agent: departments.find((d) => d.id === node.id)?.agent ?? node.id }))}
      />
    </div>
  );
}
