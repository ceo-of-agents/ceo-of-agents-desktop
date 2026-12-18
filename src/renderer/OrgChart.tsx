// The live org chart: the design system's `OrgChart` fed with the org. This file maps the app's state (the chart read from
// org.yaml, the live status of each chat, the dispatches, the looks, the skills) to the package's nodes, pills, legend and banners.
// The layout, the edges, the node menu, the keyboard and the skills layer's highlight are the package's own.
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  Icon, OrgChart as DsOrgChart, OrgCosBadge, OrgDashedPillSample, OrgLineSample, Tooltip,
  type MenuEntry, type OrgLegendItem, type OrgNodeData, type OrgNodeStatus, type OrgSkillMarkerKind, type OrgSkillPill,
} from '@ceo-of-agents/design-system';
import type { Dispatch, OrgChart as Chart, OrgChartDepartment, OrgChartLive, OrgChartWorker, TabInfo } from '../shared/types';
import { own } from '../shared/own';
import { lookFileProblemText, lookProblemText } from '../shared/look-texts';
import type { LookTarget, ResolvedLook } from '../shared/looks';
import { formatTime24 } from '../shared/format';
import { t } from '../shared/strings';
import { dsAvatarOf, useLookPictures, type DsAvatar } from './ds-avatar';
import { useLooksContext } from './look-context';
import { departmentNodeDispatch, dispatchesOfDepartment, dispatchTipLines, helpersNodeDispatch, isRunning, NO_DISPATCHES, runningHelpers, type LineParts } from './dispatch-logic';
import { fixAgentFileMessage, fixLookMessage, fixLooksFileMessage, fixOrgYamlMessage } from './logic';
import { stripMarkdown } from './markdown-safety';
import { chartSkills, countLabelName, countText, cosBadgeText, planPills, roleSummary, skillKeyOf, type ChartSkill, type SkillMarker } from './org-chart-skills-logic';
import type { OrgSkills } from '../shared/skills-api';
import type { SkillItem } from './skills/skills-logic';
import { chartChangeMessage, modelName, nodeStatus, statusWords, workerModels, type NodeStatus } from './org-chart-logic';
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
  /** The skills layer (spec 11): the count label under every role, the role Skills panel and, with `show`, the skill pills. Missing: no skills in the chart. */
  skills?: ChartSkillsProps;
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

/** "just now", "2 min ago", "3 h ago": how long ago the org was read (older than a day: the time of day). */
export function readAgo(iso: string | null, nowMs: number): string {
  const at = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return '';
  const minutes = Math.max(0, Math.floor((nowMs - at) / 60_000));
  if (minutes < 1) return t('orgchart.ago.now');
  if (minutes < 60) return t('orgchart.ago.minutes', { count: minutes });
  if (minutes < 24 * 60) return t('orgchart.ago.hours', { count: Math.floor(minutes / 60) });
  return clockTime(iso);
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
    workersMoreLabel: (count: number, names: string[]) => t('orgchart.workers.more', { count, names: names.join(', ') }),
  };
}

const placeholderNode = (id: string, kind: 'ceo' | 'cos'): OrgNodeData => ({ id, kind, name: '' });

const NO_DEPARTMENTS: OrgChartDepartment[] = [];
const NO_WORKERS: OrgChartWorker[] = [];

const STATUS_KIND: Record<NodeStatus, OrgNodeStatus['kind']> = { agentMissing: 'missing', handingOver: 'handing', handoffWaiting: 'handoff', working: 'working', chatOpen: 'open' };
const MARKER_KIND: Record<SkillMarker, OrgSkillMarkerKind> = { needsCheck: 'needs-check', needsTools: 'needs-tools', changed: 'changed', adapted: 'adapted' };

const partsText = (p: LineParts): string => p.before + p.description + p.after;

/** The lines of a node's tooltip: name, role, model, the dispatch lines and the agent file. */
function tooltipOf(lines: Array<string | false | undefined>, path?: string): ReactNode {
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
  const now = useNow(dispatches.some(isRunning));

  const usable = !!chart && !chart.error;
  const departments = usable ? chart.departments : NO_DEPARTMENTS;

  // The live region: one polite message per change of the chart.
  useEffect(() => {
    if (!chart) return;
    const msg = chartChangeMessage(prevChart.current, chart);
    prevChart.current = chart;
    if (msg) setMessage(msg);
  }, [chart]);

  const pictures = useLookPictures(looksOrg, [
    { id: 'ceo', target: { kind: 'ceo' }, look: chart?.looks?.ceo.resolved },
    { id: 'cos', target: { kind: 'cos' }, look: chart?.looks?.cos.resolved },
    ...departments.map((d) => ({ id: d.id, target: { kind: 'department' as const, id: d.id }, look: d.look })),
  ]);

  // Skills: the counts are there once the org's skills are read; the pills only with "Show skills" on.
  const sk = p.skills;
  const skOrg = usable ? (sk?.org ?? null) : null;
  const showSkills = !!sk?.show && !!skOrg;
  const roleIds = useMemo(() => ['cos', ...departments.map((d) => d.id)], [departments]);
  const chartSk = useMemo(() => chartSkills(skOrg, roleIds), [skOrg, roleIds]);
  const plan = useMemo(() => planPills(chartSk, roleIds), [chartSk, roleIds]);
  // The package names a pill `<role id>-<skill reference>`: the reference behind each one, for the click.
  const pillRefs = useMemo(() => new Map([...plan.held].flatMap(([roleId, list]) => list.map((s): [string, string] => [`${roleId}-${s.ref}`, s.ref]))), [plan]);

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
  const avatarOf = (id: string, look: ResolvedLook | null | undefined, target: LookTarget, name: string): DsAvatar => dsAvatarOf(look, target, pictures[id], name);

  // What a node says about its skills: the count under it, and with "Show skills" its pills.
  const skillsOf = (roleId: string, name: string): OrgNodeData['skills'] => {
    if (!skOrg || !sk) return undefined;
    const role = skOrg.roles.find((r) => r.roleId === roleId);
    const summary = roleSummary(role);
    const held = plan.held.get(roleId) ?? [];
    const plus = plan.plus.get(roleId) ?? 0;
    return {
      countLabel: countText(summary.count),
      ariaLabel: countLabelName(name, summary),
      marker: summary.marker ? MARKER_KIND[summary.marker.kind] : undefined,
      onOpen: () => sk.onOpenRole(roleId),
      pills: showSkills ? held.map((s) => pillOf(s, roleId)) : undefined,
      moreLabel: showSkills && plus > 0 ? `+${plus}` : undefined,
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

  // The node menu: the chat (or the fix for a broken department), Skills and Change look, with the look's problems and their fix.
  const menuOf = (target: LookTarget, name: string, look: ResolvedLook | null | undefined, first: MenuEntry[], roleId?: string): MenuEntry[] => {
    const problems = (look?.problems ?? []).map(lookProblemText);
    const items: MenuEntry[] = [...first];
    if (roleId && sk && skOrg) items.push({ id: 'skills', label: t('sidebar.skills'), onSelect: () => sk.onOpenRole(roleId) });
    if (openLook) items.push({ id: 'look', label: t('looks.menu.change'), onSelect: () => openLook(target) });
    if (problems.length > 0) items.push({ id: 'look-fix', label: t('looks.menu.askFix'), description: problems.join('; '), disabled: p.askFixPending, onSelect: () => p.onAskFix(fixLookMessage(name, problems)) });
    return items;
  };

  const cosWorkers = chart.workers.types;
  const cosModel = modelName(chart.cos.model);
  const cosHandoffs = live?.cos.handoffsWaiting ?? 0;
  const cosStatus = nodeStatus({ handoffWaiting: cosHandoffs > 0, working: !!live?.cos.busy });
  // The chief of staff's status: a handoff waiting first, then its running helpers, then the rest.
  const helpersLine = cosStatus !== 'handoffWaiting' && runningHelpers(dispatches).length > 0 ? helpersNodeDispatch(dispatches, now) : null;
  const cosNodeStatus: OrgNodeStatus | undefined = helpersLine ? { kind: 'dispatch', text: partsText(helpersLine.parts) } : cosStatus ? { kind: STATUS_KIND[cosStatus], text: statusWords(cosStatus, cosHandoffs) } : undefined;

  const workersOf = (workers: OrgChartWorker[]): OrgNodeData['workers'] =>
    workers.length > 0 ? { model: workerModels(workers) || undefined, names: workers.map((w) => w.name), descriptions: Object.fromEntries(workers.map((w) => [w.name, w.description])) } : undefined;

  const ceo: OrgNodeData = {
    id: 'ceo',
    kind: 'ceo',
    name: ceoName,
    role: t('orgchart.ceo.role'),
    avatar: avatarOf('ceo', chart.looks?.ceo.resolved, { kind: 'ceo' }, ceoName),
    status: { kind: p.waitingCount > 0 ? 'waiting' : 'idle', text: waitingText },
    tooltip: tooltipOf([ceoName, t('orgchart.ceo.role')]),
    menu: menuOf({ kind: 'ceo' }, ceoName, chart.looks?.ceo.resolved, []),
  };
  const cos: OrgNodeData = {
    id: 'cos',
    kind: 'cos',
    name: cosName,
    role: t('orgchart.cos.role'),
    model: cosModel || undefined,
    avatar: avatarOf('cos', chart.looks?.cos.resolved, { kind: 'cos' }, cosName),
    status: cosNodeStatus,
    workers: workersOf(cosWorkers),
    skills: skillsOf('cos', cosName),
    tooltip: tooltipOf([cosName, t('orgchart.cos.role'), cosModel && t('orgchart.tip.model', { model: cosModel }), ...dispatchTipLines(runningHelpers(dispatches), now, true)], 'CLAUDE.md'),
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
    return {
      id: d.id,
      kind: 'department',
      name,
      role,
      model: model || undefined,
      avatar: avatarOf(d.id, d.look, { kind: 'department', id: d.id }, d.displayName),
      status: dispatchLine ? { kind: 'dispatch', text: partsText(dispatchLine.parts) } : status ? { kind: STATUS_KIND[status], text: statusWords(status) } : undefined,
      inert: broken,
      workers: workersOf(helpers),
      skills: skillsOf(d.id, name),
      tooltip: tooltipOf([name, roleRaw, model && t('orgchart.tip.model', { model }), ...dispatchTipLines(dispatched, now, false)], d.agentPath),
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

  const showsBadge = showSkills && chartSk.some((s) => s.roles.includes('cos'));
  const legend: OrgLegendItem[] = [
    { id: 'talk', sample: <OrgLineSample />, text: t(departments.length === 0 ? 'orgchart.legend.talkOnly' : 'orgchart.legend.talk', { cosName }) },
    { id: 'handoff', sample: <Icon name="transfer" size={12} />, text: t('orgchart.legend.handoff', { cosName }) },
    { id: 'helpers', sample: <OrgDashedPillSample />, text: t('orgchart.legend.helpers') },
    ...(showsBadge ? [{ id: 'badge', sample: <OrgCosBadge avatar={avatarOf('cos', chart.looks?.cos.resolved, { kind: 'cos' }, cosName)} name={cosName} />, text: cosBadgeText(cosName) }] : []),
    ...(chart.readAt
      ? [{ id: 'read', text: <Tooltip content={`${p.orgPath}/org.yaml`}><span>{t('orgchart.updated', { time: readAgo(chart.readAt, Date.now()) })}</span></Tooltip> }]
      : []),
  ];
  const fileProblems = chart.looks?.fileProblems ?? [];
  const soft = fileProblems.length > 0 && fileProblems.every((x) => x.severity === 'note');
  const sentences = fileProblems.map(lookFileProblemText);

  // The package draws the skill pills as plain buttons; opening a skill is the app's: a click (or Enter) on a pill, "+N" or "+N more skills".
  const onChartClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!sk || !skOrg) return;
    const target = e.target as HTMLElement;
    const pill = target.closest<HTMLElement>('[data-skill-id]');
    if (pill) {
      const ref = pillRefs.get(pill.dataset.skillId ?? '');
      const key = ref ? skillKeyOf(sk.orgId, ref, sk.items) : null;
      if (key) sk.onOpenSkill(key);
      else sk.onOpenOrg();
      return;
    }
    const more = target.closest<HTMLElement>('[data-more-key]')?.dataset.moreKey;
    if (!more) return;
    if (more === 'more-skills') sk.onOpenOrg();
    else sk.onOpenRole(more.replace(/-more$/, ''));
  };

  return (
    <div onClick={onChartClick} className="oc-view ds-fade-in">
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
        legend={legend}
        liveMessage={message}
        looksNote={fileProblems.length > 0 ? { tone: soft ? 'neutral' : 'warning', text: sentences.join(' '), actionLabel: soft ? undefined : t('looks.file.askFix'), onAction: soft ? undefined : () => p.onAskFix(fixLooksFileMessage(sentences)) } : undefined}
        onActivate={(node) => (node.kind === 'ceo' ? p.onCeo() : node.kind === 'cos' ? p.onCos() : !node.inert && p.onDepartment({ id: node.id, agent: departments.find((d) => d.id === node.id)?.agent ?? node.id }))}
      />
    </div>
  );
}
