import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrgSummary } from '../shared/types';
import { t, tn } from '../shared/strings';
import { OrgIconOrInitials } from './OrgIcon';
import { LibraryBig, Settings } from './icons';
import { stripMarkdown } from './markdown-safety';
import { AddOrgMenu } from './AddOrgMenu';
import { OrgRailMenu } from './OrgRailMenu';
import { Button } from './ui/Button';
import { LogoMark } from './ui/LogoMark';
import { Tooltip } from './ui/Tooltip';
import { railBusyText } from './dispatch-logic';
import { hasMoreBelow } from './rail-scroll';
import { needsInputLabel } from './attention';

interface Props {
  orgs: OrgSummary[];
  activeOrgId: string | null;
  /** Running dispatches per org id (the chief of staff's helpers, departments, department chats' sub-agents): a busy mark on the org's icon. Missing: none. */
  running?: Record<string, number>;
  /** Items that wait on the user per org id (pending list plus open permission and question cards): a distinct badge that takes the place of the busy mark. Missing: none. */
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

// The org list starts 4 px below its top edge (room for the waiting badge, which sticks out above the first tile), so the marker (20 px) centred on a 40 px tile sits at 4 + 10.
const RAIL_MARKER_OFFSET = 14;

export function Sidebar({ orgs, activeOrgId, running, needsInput, onSelect, onAdd, onCreate, onSettings, onAbout, onSkills, skillsOpen, skillsAttention = 0, onSetIcon, onRemoveIcon }: Props) {
  const [menu, setMenu] = useState<{ orgId: string; x: number; y: number } | null>(null);
  const menuOrg = menu ? orgs.find((o) => o.id === menu.orgId) : undefined;
  // One marker slides between tiles: tiles are 40 px tall with an 8 px gap, the marker is 20 px tall.
  const activeIndex = orgs.findIndex((o) => o.id === activeOrgId);
  // The list scrolls on its own; a fade (CSS mask, `data-fade-bottom`) shows while more tiles wait below, so tiles never read as running under the bottom group.
  const listRef = useRef<HTMLDivElement>(null);
  const [fadeBottom, setFadeBottom] = useState(false);
  const updateFade = useCallback(() => {
    const el = listRef.current;
    if (el) setFadeBottom(hasMoreBelow(el.scrollTop, el.clientHeight, el.scrollHeight));
  }, []);
  useEffect(() => {
    updateFade();
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateFade, orgs.length]);
  // Both bottom buttons open a view of the open org: without one (Welcome) they are disabled, not just silent.
  const noOrg = activeOrgId === null;
  return (
    <nav className="sidebar">
      <div className="sidebar-top" />
      <h2 className="sidebar-title" id="sidebar-orgs-title">
        {t('sidebar.myOrgs')}
      </h2>
      <div className="sidebar-orgs" ref={listRef} role="list" aria-labelledby="sidebar-orgs-title" data-fade-bottom={fadeBottom ? 'true' : undefined} onScroll={updateFade}>
        <span className="rail-marker" aria-hidden="true" style={{ transform: `translateY(${Math.max(activeIndex, 0) * 48 + RAIL_MARKER_OFFSET}px)`, opacity: activeIndex < 0 ? 0 : 1 }} />
        {orgs.map((o) => {
          const name = stripMarkdown(o.name);
          const busy = railBusyText(running?.[o.id] ?? 0);
          const input = needsInput?.[o.id] ?? 0;
          const inputLabel = input > 0 ? needsInputLabel(input) : '';
          const tip = [o.available ? name : t('sidebar.unavailable', { name }), inputLabel || (o.waitingCount > 0 ? t('sidebar.waiting', { count: o.waitingCount }) : ''), busy].filter(Boolean).join('\n');
          const label = [busy ? t('dispatch.rail.label', { name, busy }) : name, inputLabel].filter(Boolean).join('. ');
          return (
            <div key={o.id} role="listitem" className="rail-item">
              <Tooltip label={tip} placement="right">
                <button className={`org-icon${o.id === activeOrgId ? ' active' : ''}${o.available ? '' : ' unavailable'}`} aria-label={label} aria-current={o.id === activeOrgId ? 'true' : undefined} onClick={() => onSelect(o.id)} onContextMenu={(e) => { e.preventDefault(); setMenu({ orgId: o.id, x: e.clientX, y: e.clientY }); }}>
                  <OrgIconOrInitials orgId={o.id} iconStamp={o.iconStamp} name={name} />
                  {input > 0 ? <span className="org-needs-input" aria-hidden="true">?</span> : busy && <span className="org-busy" aria-hidden="true" />}
                  {o.waitingCount > 0 && (
                    <span className="badge" key={o.waitingCount}>
                      {o.waitingCount}
                    </span>
                  )}
                </button>
              </Tooltip>
            </div>
          );
        })}
        <div role="listitem" className="rail-item">
          <AddOrgMenu onCreate={onCreate} onOpen={onAdd} />
        </div>
      </div>
      {menu && menuOrg && <OrgRailMenu name={stripMarkdown(menuOrg.name)} hasIcon={menuOrg.iconStamp !== null && menuOrg.iconStamp !== undefined} x={menu.x} y={menu.y} onSet={() => onSetIcon(menu.orgId)} onRemove={() => onRemoveIcon(menu.orgId)} onClose={() => setMenu(null)} />}
      <div className="sidebar-bottom">
        <Tooltip label={skillsAttention > 0 ? tn('sidebar.skillsAttention', skillsAttention) : t('sidebar.skills')} placement="right">
          <button className={`icon-btn skills-btn${skillsOpen ? ' selected' : ''}`} aria-label={skillsAttention > 0 ? tn('sidebar.skillsAttention', skillsAttention) : t('sidebar.skills')} aria-pressed={skillsOpen ?? false} onClick={onSkills}>
            <LibraryBig />
            {skillsAttention > 0 && <span className="skills-dot-attn" aria-hidden="true" />}
          </button>
        </Tooltip>
        <hr className="sidebar-divider" />
        <Tooltip label={t('sidebar.about')} placement="right">
          <button className="app-identity" aria-label={t('sidebar.aboutLabel')} onClick={onAbout} disabled={noOrg}>
            <LogoMark size={32} />
            <span className="app-identity-name">{t('sidebar.appName')}</span>
          </button>
        </Tooltip>
        <Tooltip label={t('sidebar.settings')} placement="right">
          <button className="icon-btn" aria-label={t('sidebar.settings')} onClick={onSettings} disabled={noOrg}>
            <Settings />
          </button>
        </Tooltip>
      </div>
    </nav>
  );
}

export function Welcome({ onOpen, onCreate }: { onOpen(): void; onCreate(): void }) {
  return (
    <div className="welcome">
      <LogoMark size={48} className="welcome-mark" />
      <h1>{t('welcome.title')}</h1>
      <p className="muted">{t('welcome.subtitle')}</p>
      <div className="welcome-actions">
        <Button variant="primary" onClick={onCreate}>
          {t('welcome.create')}
        </Button>
        <Button onClick={onOpen}>{t('welcome.open')}</Button>
      </div>
      <p className="hint">{t('welcome.hint')}</p>
    </div>
  );
}
