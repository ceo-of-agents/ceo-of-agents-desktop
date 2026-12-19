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

/** The org rail: the design system's `OrgRail` fed with the app's orgs. The frame keeps the strip under the window buttons clear. */
export function Sidebar({ orgs: allOrgs, loaded = true, activeOrgId, running, needsInput, onSelect, onAdd, onCreate, onSettings, onAbout, onSkills, skillsOpen, skillsAttention = 0, onSetIcon, onRemoveIcon }: Props) {
  const { shown: orgs, icons } = useRailIcons(allOrgs, loaded);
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
  return (
    <div className="rail-frame">
      <OrgRail
        windowButtonsInset={isMac()}
        orgs={railOrgs}
        copy={railCopy}
        onSelectOrg={onSelect}
        onCreateOrg={onCreate}
        onOpenOrg={onAdd}
        onSetIcon={onSetIcon}
        onRemoveIcon={onRemoveIcon}
        skillsOpen={skillsOpen ?? false}
        skillsAttention={skillsAttention}
        onToggleSkills={onSkills}
        // Both bottom buttons open a view of the open org: without one (Welcome) they are disabled, not just silent.
        noOrgOpen={activeOrgId === null}
        onOpenSettings={onSettings}
        onOpenAbout={onAbout}
      />
    </div>
  );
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
