// The skills part of the org chart (spec 11): the count label under every role, and, with "Show skills" on, the skill pills with
// their dashed links. Where everything goes comes from the pure `layoutSkills`; this file draws it, handles hover and focus
// (highlight and dim), the keyboard (one tab stop, arrows) and the pill menu.
import { useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { t } from '../shared/strings';
import { GitFork, TriangleAlert, Wrench } from './icons';
import { cosBadgeText, listText, countLabelName, countText, moreName, pillDescription, pillName, plusName, roleInSentence, type ChartSkill, type Hot, type HotSets, type RoleSummary, type SkillMarker } from './org-chart-skills-logic';
import { NODE_H } from './org-chart-layout';
import { BADGE_ICON, nextPill, type PlacedPill, type SkillsLayout } from './org-chart-skills-layout';
import { CUSTOM_DEFAULT, resolveLook, type ResolvedLook } from '../shared/looks';
import { LookIcon, useLookIcon } from './look-icon';
import { Popover } from './ui/Popover';
import { Tooltip } from './ui/Tooltip';

/** At most this many "Open <role>'s skills" items in a pill's menu. */
export const MENU_ROLES_MAX = 5;

function MarkerIcon({ kind }: { kind: SkillMarker }) {
  if (kind === 'needsCheck') return <TriangleAlert size={12} className="oc-marker attention" />;
  if (kind === 'needsTools') return <Wrench size={12} className="oc-marker attention" />;
  if (kind === 'adapted') return <GitFork size={12} className="oc-marker" />;
  return <span className="oc-marker-dot" aria-hidden="true" />;
}

export interface SkillLabelSpec {
  roleId: string;
  /** The node's top-left; the label sits 4 px under it, centred on the node's width. */
  x: number;
  y: number;
  name: string;
  summary: RoleSummary;
}

/** "3 skills" under a node, a button that opens the role's Skills panel; the most urgent marker follows the count. */
export function SkillLabels({ labels, dim, onOpen, onHot }: { labels: SkillLabelSpec[]; dim: (roleId: string) => boolean; onOpen(roleId: string): void; onHot(h: Hot): void }) {
  return (
    <>
      {labels.map((l) => (
        <button
          key={l.roleId}
          type="button"
          className="oc-skill-count"
          data-role={l.roleId}
          data-dim={dim(l.roleId) || undefined}
          style={{ transform: `translate(${l.x}px, ${l.y + NODE_H + 4}px)` }}
          aria-label={countLabelName(l.name, l.summary)}
          onClick={() => onOpen(l.roleId)}
          onMouseEnter={() => onHot({ kind: 'role', roleId: l.roleId })}
          onMouseLeave={() => onHot(null)}
          onFocus={() => onHot({ kind: 'role', roleId: l.roleId })}
          onBlur={() => onHot(null)}
        >
          <span aria-hidden="true" className="oc-skill-count-text">
            {countText(l.summary.count)}
          </span>
          {l.summary.marker && <MarkerIcon kind={l.summary.marker.kind} />}
        </button>
      ))}
    </>
  );
}

interface LayerProps {
  orgName: string;
  layout: SkillsLayout;
  skills: ReadonlyMap<string, ChartSkill>;
  /** Display names by role id. */
  names: Readonly<Record<string, string>>;
  hot: HotSets | null;
  onHot(h: Hot): void;
  /** The chief of staff's look, for the badge. */
  cosLook?: ResolvedLook | null;
  /** The chief of staff's display name, for "Also used by <name>" on a badged pill. */
  cosName: string;
  onOpenSkill(ref: string, opts?: { check?: boolean }): void;
  onOpenRole(roleId: string): void;
  onOpenOrg(): void;
}

function pillTooltip(s: ChartSkill, names: Readonly<Record<string, string>>, cosName?: string): { label: string; content: JSX.Element } {
  const roles = listText(s.roles.map((r) => roleInSentence(r, names)));
  return {
    label: s.text,
    content: (
      <>
        <div>{s.text}</div>
        <div>{t('skills.chart.desc.usedBy', { roles })}</div>
        {cosName && <div>{cosBadgeText(cosName)}</div>}
      </>
    ),
  };
}

/** The chief of staff badge: a mini version of their avatar (colour, then icon, else initials), on a pill and in the legend, at one size. */
export function CosBadge({ look, name }: { look?: ResolvedLook | null; name: string }) {
  const resolved = look ?? resolveLook({ subject: 'cos', name, entry: null, roleDefault: CUSTOM_DEFAULT, picture: null });
  const icon = useLookIcon(resolved.icon);
  const content = resolved.icon && !icon.failed ? <LookIcon name={resolved.icon} size={BADGE_ICON} /> : resolved.initials.slice(0, 1);
  return (
    <span className="oc-pill-badge" aria-hidden="true" style={{ background: resolved.fill, color: resolved.glyphColour }}>
      {content}
    </span>
  );
}

/** The links (an SVG under the pills) and the pills as one group, one tab stop. */
export function SkillsLayer(p: LayerProps) {
  const { layout, hot } = p;
  const pills = layout.pills;
  const [focusId, setFocusId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuBox = useRef<HTMLDivElement | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const current = pills.find((x) => x.id === focusId)?.id ?? pills[0]?.id;

  const open = (pill: PlacedPill, opts?: { check?: boolean }) => {
    if (pill.kind === 'more') p.onOpenOrg();
    else if (pill.kind === 'plus') p.onOpenRole(pill.roles[0]);
    else p.onOpenSkill(pill.id, opts);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const id = target.closest<HTMLElement>('[data-pill]')?.dataset.pill;
    if (!id || !target.matches('.oc-pill')) return;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      const pill = pills.find((x) => x.id === id);
      if (pill?.kind === 'skill') {
        e.preventDefault();
        setMenuFor(id);
      }
      return;
    }
    const next = nextPill(e.key, id, pills);
    if (!next) return;
    e.preventDefault();
    setFocusId(next);
    refs.current.get(next)?.focus();
  };

  const litLink = (id: string): boolean => !!hot?.links.has(id);

  return (
    <>
      <svg className="oc-skill-links" width="100%" height={layout.height} aria-hidden="true" >
        {layout.links.map((l) => (
          <path key={l.id} className="oc-skill-link" d={l.d} data-on={litLink(l.id) || undefined} data-dim={(hot && !litLink(l.id)) || undefined} />
        ))}
      </svg>
      <div className="oc-pills" role="group" aria-label={t('skills.chart.group', { org: p.orgName })} onKeyDown={onKeyDown}>
        {pills.map((pill) => {
          const skill = pill.kind === 'skill' ? p.skills.get(pill.id) : undefined;
          const roleName = pill.kind === 'plus' ? roleInSentence(pill.roles[0], p.names) : '';
          const label = skill ? pillName(skill) : pill.kind === 'plus' ? plusName(pill.count, roleName) : moreName(pill.count, p.orgName);
          const badgeName = skill && pill.badge ? p.cosName : undefined;
          const tip = skill ? pillTooltip(skill, p.names, badgeName) : null;
          const lit = !!hot?.pills.has(pill.id);
          const menuOpen = menuFor === pill.id;
          const btn = (
            <button
              type="button"
              className="oc-pill"
              data-kind={pill.kind}
              aria-label={label}
              aria-description={skill ? pillDescription(skill, p.names, badgeName) : undefined}
              aria-haspopup={skill ? 'menu' : undefined}
              aria-expanded={skill ? menuOpen : undefined}
              tabIndex={current === pill.id ? 0 : -1}
              ref={(el) => {
                if (el) refs.current.set(pill.id, el);
                else refs.current.delete(pill.id);
              }}
              onFocus={() => {
                setFocusId(pill.id);
                p.onHot({ kind: 'pill', id: pill.id });
              }}
              onBlur={() => p.onHot(null)}
              onMouseEnter={() => p.onHot({ kind: 'pill', id: pill.id })}
              onMouseLeave={() => p.onHot(null)}
              onClick={() => open(pill)}
              onContextMenu={
                skill
                  ? (e) => {
                      e.preventDefault();
                      setFocusId(pill.id);
                      setMenuFor(pill.id);
                    }
                  : undefined
              }
            >
              {skill && skill.markers.map((m) => <MarkerIcon key={m} kind={m} />)}
              {skill?.plugin ? (
                <span className="oc-pill-text">
                  <span className="oc-pill-plugin">{skill.plugin} · </span>
                  {skill.name}
                </span>
              ) : (
                <span className="oc-pill-text">{skill ? skill.name : pill.kind === 'plus' ? `+${pill.count}` : t('skills.chart.more', { count: pill.count })}</span>
              )}
              {pill.badge && <CosBadge look={p.cosLook} name={p.cosName} />}
            </button>
          );
          return (
            <div
              key={pill.id}
              className="oc-pill-wrap"
              data-pill={pill.id}
              data-lit={lit || undefined}
              data-dim={(hot && !lit) || undefined}
              style={{ transform: `translate(${pill.x}px, ${pill.y}px)`, width: pill.w }}
              ref={menuOpen ? (menuBox as RefObject<HTMLDivElement>) : undefined}
            >
              {tip ? (
                <Tooltip label={tip.label} content={tip.content} placement="top">
                  {btn}
                </Tooltip>
              ) : (
                btn
              )}
              {skill && (
                <Popover open={menuOpen} onClose={() => setMenuFor(null)} container={menuBox as RefObject<HTMLElement>} className="oc-menu" label={t('skills.chart.menu.label', { name: skill.text })}>
                  <div className="oc-menu-list" role="menu">
                    <button
                      role="menuitem"
                      className="oc-menu-item"
                      onClick={() => {
                        setMenuFor(null);
                        open(pill);
                      }}
                    >
                      {t('skills.chart.menu.open')}
                    </button>
                    {skill.roles.slice(0, MENU_ROLES_MAX).map((r) => (
                      <button
                        key={r}
                        role="menuitem"
                        className="oc-menu-item"
                        onClick={() => {
                          setMenuFor(null);
                          p.onOpenRole(r);
                        }}
                      >
                        {r === 'cos' ? t('skills.role.openCos') : t('skills.role.open', { role: p.names[r] ?? r })}
                      </button>
                    ))}
                    {skill.needsCheck && (
                      <button
                        role="menuitem"
                        className="oc-menu-item"
                        onClick={() => {
                          setMenuFor(null);
                          open(pill, { check: true });
                        }}
                      >
                        {t('skills.checkFirst')}
                      </button>
                    )}
                  </div>
                </Popover>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
