import { useMemo, useRef } from 'react';
import { useSettleOnMount } from './settle-motion';
import { OrgRail, WelcomeScreen, type OrgRailCopy, type RailOrg } from '@ceo-of-agents/design-system';
import type { OrgSummary } from '../shared/types';
import { t, tn } from '../shared/strings';
import { stripMarkdown } from './markdown-safety';
import { useRailIcons } from './org-icon-cache';
import { orgTileOf } from './OrgIcon';
import { needsInputLabel } from './attention';
import { isMac } from './platform';

interface Props {
  orgs: OrgSummary[];
  activeOrgId: string | null;
  /** The org list has been read. False (the first paint): the rail holds back its orgs, so they appear in one step with their pictures. Default true. */
  loaded?: boolean;
  /** Running dispatches per org id (the chief of staff's helpers, departments, department chats' sub-agents): the working mark on the org's tile. Missing: none. */
  running?: Record<string, number>;
  /** Items that wait on the user per org id (open permission and question cards): the "?" mark that takes the place of the working mark. Missing: none. */
  needsInput?: Record<string, number>;
  onSelect(orgId: string): void;
  /** Open an existing org. */
  onAdd(): void;
  onCreate(): void;
  onSettings(): void;
  onAbout(): void;
  /** The Skills button above the divider (enabled with no org). */
  onSkills(): void;
  /** The Skills view is open: the button is selected. */
  skillsOpen?: boolean;
  /** Skills that wait on the user (a check, a skill waiting to be added, an original that changed): a dot, and the count in the tooltip and the accessible name. */
  skillsAttention?: number;
  /** "Set icon…" in an org's right-click menu (the same picker as Settings). */
  onSetIcon(orgId: string): void;
  /** "Remove icon" in an org's right-click menu. */
  onRemoveIcon(orgId: string): void;
}

/** The rail's words, from the app's strings. */
const railCopy: Partial<OrgRailCopy> = {
  title: t('sidebar.myOrgs'),
  waiting: (count) => t('sidebar.waiting', { count }),
  working: (count) => tn('dispatch.rail.busy', count),
  needsInput: needsInputLabel,
  unavailable: t('sidebar.folderUnavailable'),
  addOrg: t('sidebar.addOrg'),
  createOrg: t('addOrg.create'),
  createOrgHint: t('addOrg.createHint'),
  openOrg: t('addOrg.open'),
  openOrgHint: t('addOrg.openHint'),
  contextMenu: (name) => t('orgIcon.menu.label', { name }),
  setIcon: t('orgIcon.menu.set'),
  removeIcon: t('orgIcon.menu.remove'),
  skills: t('sidebar.skills'),
  skillsNeedYou: (count) => tn('sidebar.skillsAttention', count),
  settings: t('sidebar.settings'),
  about: t('sidebar.aboutLabel'),
  aboutTooltip: t('sidebar.about'),
  appName: t('sidebar.appName'),
};

/** True when two rail lists draw the same tiles (every field the rail reads, the picture by value). */
export function sameRailOrgs(a: readonly RailOrg[], b: readonly RailOrg[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i];
    return x.id === y.id && x.name === y.name && x.src === y.src && x.initials === y.initials && x.active === y.active && x.waiting === y.waiting && x.working === y.working && x.needsInput === y.needsInput && x.unavailable === y.unavailable && x.hasIcon === y.hasIcon;
  });
}

/**
 * The org rail: the design system's `OrgRail` fed with the app's orgs. The frame keeps the strip under the window buttons clear.
 * Until the org list, every picture and the active org are in, the frame stays empty (no "+", no half a list), then the rail
 * appears in one step. The rail element is rebuilt only when what it draws changes: the package measures its rows on every
 * render, so a render that changes nothing would only restart its motion.
 */
export function Sidebar(props: Props) {
  const { orgs: allOrgs, loaded = true, activeOrgId, running, needsInput, skillsOpen, skillsAttention = 0 } = props;
  const { shown: orgs, icons, ready } = useRailIcons(allOrgs, loaded);
  const railOrgs: RailOrg[] = orgs.map((o) => {
    const name = stripMarkdown(o.name);
    return {
      id: o.id,
      name,
      ...orgTileOf(name, icons[o.id], 40),
      active: o.id === activeOrgId,
      waiting: o.waitingCount,
      working: running?.[o.id] ?? 0,
      needsInput: needsInput?.[o.id] ?? 0,
      unavailable: !o.available,
      hasIcon: o.iconStamp !== null && o.iconStamp !== undefined,
    };
  });
  // Handlers go through a ref so the rail's props stay the same between renders.
  const latest = useRef(props);
  latest.current = props;
  const handlers = useRef({
    select: (id: string) => latest.current.onSelect(id),
    create: () => latest.current.onCreate(),
    open: () => latest.current.onAdd(),
    setIcon: (id: string) => latest.current.onSetIcon(id),
    removeIcon: (id: string) => latest.current.onRemoveIcon(id),
    skills: () => latest.current.onSkills(),
    settings: () => latest.current.onSettings(),
    about: () => latest.current.onAbout(),
  }).current;
  const kept = useRef<RailOrg[]>(railOrgs);
  if (!sameRailOrgs(kept.current, railOrgs)) kept.current = railOrgs;
  const stable = kept.current;
  const noOrgOpen = activeOrgId === null;
  const frame = useRef<HTMLDivElement>(null);
  // Once, when the rail first appears: one more render so the package measures the settled tiles (see settle-motion.ts).
  const settled = useSettleOnMount(frame, ready);
  const rail = useMemo(
    () => (
      <OrgRail
        windowButtonsInset={isMac()}
        orgs={stable}
        copy={railCopy}
        onSelectOrg={handlers.select}
        onCreateOrg={handlers.create}
        onOpenOrg={handlers.open}
        onSetIcon={handlers.setIcon}
        onRemoveIcon={handlers.removeIcon}
        skillsOpen={skillsOpen ?? false}
        skillsAttention={skillsAttention}
        onToggleSkills={handlers.skills}
        // Both bottom buttons open a view of the open org: without one (Welcome) they are disabled, not just silent.
        noOrgOpen={noOrgOpen}
        onOpenSettings={handlers.settings}
        onOpenAbout={handlers.about}
      />
    ),
    // `settled` is not read inside: it only makes the rail render once more.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stable, skillsOpen, skillsAttention, noOrgOpen, handlers, settled],
  );
  return <div className="rail-frame" ref={frame}>{ready ? rail : null}</div>;
}

export function Welcome({ onOpen, onCreate }: { onOpen(): void; onCreate(): void }) {
  return (
    <WelcomeScreen
      title={t('welcome.title')}
      subtitle={t('welcome.subtitle')}
      createLabel={t('welcome.create')}
      openLabel={t('welcome.open')}
      hint={t('welcome.hint')}
      onCreate={onCreate}
      onOpen={onOpen}
    />
  );
}
