import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, Icon, SkillsArea, type MenuEntry } from '@ceo-of-agents/design-system';
import { isMac } from '../platform';
import { CLAUDE_AI_SKILLS_URL } from '../../shared/skills';
import { t } from '../../shared/strings';
import { api } from '../api';
import { Presence } from '../ui/Presence';
import { useFocusTrap } from '../ui/hooks';
import { AskDraftDialog } from './AskDraftDialog';
import { useDiscover } from './DiscoverTab';
import { SkillImportDialogs, pendingKey, useSkillImport } from './useSkillImport';
import { NewSkillDialog } from './NewSkillDialog';
import { SignInNotice } from '../SignInNotice';
import { SkillDetail } from './SkillDetail';
import { SkillRows, applyFilterChange, filterGroups } from './SkillsList';
import type { SkillsTarget } from './role-panel-logic';
import { NO_FILTERS, accountLine, addedLine, allSourcesAnswered, countLine, groupMatchesFilters, groupSkills, sortGroups, sourceErrorText, type Notify, type SkillFilters, type SkillItem, type SortKey } from './skills-logic';
import type { SkillsData } from './useSkillsData';

interface Props {
  open: boolean;
  data: SkillsData;
  onClose(): void;
  onNotify: Notify;
  /** "Create an org" in the connect dialog (App opens the create view). */
  onCreateOrg(): void;
  /** Where to open: a skill's detail, or the list filtered to an org (from the org chart and the role panel). */
  target?: SkillsTarget | null;
  /** "Open <role>'s skills": the role Skills panel. */
  onOpenRole?(orgId: string, roleId: string): void;
  /** The org view the skill was opened from (the org chart or the role panel): the detail's Back button names it. */
  originOrgName?: string;
}

/**
 * The Skills area: a full-window view like Settings. The list (the design system's `SkillsArea`: filters on the left, rows on the right) and, in its
 * place, the detail of one skill; "All skills" returns to the list with its filters, search and scroll kept. Escape or Back leaves.
 */
export function SkillsView({ open, ...rest }: Props) {
  return (
    <Presence present={open} exitMs={120}>
      {(state) => <SkillsBody state={state} {...rest} />}
    </Presence>
  );
}

/** `from`: where a skill's detail was opened. 'app' = from outside the view (the org chart, the role panel): Back closes the view and returns there. 'list' = from the skills list. */
type Route = { kind: 'list' } | { kind: 'detail'; key: string; focusCheck: boolean; from: 'app' | 'list' };
type Tab = 'list' | 'discover';

const isTyping = (el: EventTarget | null): boolean => el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

function SkillsBody({ state, data, onClose, onNotify, onCreateOrg, target, onOpenRole, originOrgName }: Omit<Props, 'open'> & { state: 'open' | 'closed' }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const open = state === 'open';
  const [route, setRoute] = useState<Route>({ kind: 'list' });
  const [filters, setFilters] = useState<SkillFilters>(NO_FILTERS);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('name');
  /** The rows whose copies are all showing. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  /** The editor of the open skill is showing: the detail's top strip then says "Back to the skill" and asks before dropping unsaved edits. */
  const [editing, setEditing] = useState(false);
  const leaveEditorRef = useRef<(() => void) | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('list');
  const [newOpen, setNewOpen] = useState(false);
  /** A skill just written: opened as soon as the waiting list has been read again. */
  const [openNew, setOpenNew] = useState<string | null>(null);
  const imp = useSkillImport(data, onNotify);
  const { setConnectKey, importFolder, finishImport } = imp;
  useFocusTrap(ref, open);

  // Opening the view asks again: the originals are compared now.
  useEffect(() => {
    data.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sent here by the org chart or the role panel: open that skill, or filter the list to that org.
  useEffect(() => {
    if (!target) return;
    if (target.key) setRoute({ kind: 'detail', key: target.key, focusCheck: !!target.check, from: 'app' });
    else if (target.orgId) {
      setRoute({ kind: 'list' });
      setFilters({ ...NO_FILTERS, connected: 'some', orgs: [target.orgId] });
      setQuery('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.nonce]);

  const { sources, bySource, items, orgs, account } = data;
  // One row per skill, with its copies under it: the list, its count and its filters all work on these.
  const settled = allSourcesAnswered(sources, bySource);
  const groups = useMemo(() => groupSkills(items, orgs, settled), [items, orgs, settled]);
  const detailItem = route.kind === 'detail' ? data.items.find((i) => i.key === route.key) : undefined;
  const loaded = data.sources !== null && data.sources.every((s) => data.bySource[s.id] !== undefined);

  const backToList = useCallback(() => setRoute({ kind: 'list' }), []);
  // Back from a detail opened elsewhere (the org chart) returns there, to its scroll and selection, which the closed view never touched.
  const goBack = useCallback(() => (route.kind === 'detail' && route.from === 'app' ? onClose() : backToList()), [route, onClose, backToList]);

  // A skill just written opens once the waiting list has been read again and has it.
  useEffect(() => {
    if (!openNew) return;
    const item = data.items.find((i) => i.key === pendingKey(openNew));
    if (!item) return;
    setOpenNew(null);
    setTab('list');
    setRoute({ kind: 'detail', key: item.key, focusCheck: false, from: 'list' });
  }, [openNew, data.items]);
  // A skill that is gone (a draft just added or deleted) sends the detail back to the list.
  useEffect(() => {
    if (route.kind === 'detail' && loaded && !detailItem) setRoute({ kind: 'list' });
  }, [route, loaded, detailItem]);

  const scroller = () => ref.current?.querySelector<HTMLElement>('.ds-skills-area__main') ?? scrollRef.current;
  const openItem = (item: SkillItem, focusCheck = false) => {
    savedScroll.current = scroller()?.scrollTop ?? 0;
    setRoute({ kind: 'detail', key: item.key, focusCheck, from: 'list' });
  };
  useLayoutEffect(() => {
    const el = route.kind === 'list' ? scroller() : scrollRef.current;
    if (el) el.scrollTop = route.kind === 'list' ? savedScroll.current : 0;
  }, [route.kind]);

  // Escape goes back one step (detail to list, list to the app); a dialog or menu handles its own Escape first. `/` jumps to the search field.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const layered = !!document.querySelector('.ds-scrim:not(.is-leaving), .ds-menu');
      if (e.key === 'Escape' && !e.defaultPrevented && !layered) {
        e.stopPropagation();
        if (route.kind === 'detail') goBack();
        else onClose();
      } else if (e.key === '/' && route.kind === 'list' && !layered && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        ref.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, route, onClose, goBack]);

  const discover = useDiscover({
    enabled: tab === 'discover',
    query,
    onAdded: (r) => finishImport({ added: r.added, skipped: r.skipped }),
    onNotify,
  });

  const line = accountLine(data.account);
  const inDetail = route.kind === 'detail' && !!detailItem;
  const clearAll = () => {
    setFilters(NO_FILTERS);
    setQuery('');
  };

  // ---- the list: what the area's slots hold ----
  const visible = sortGroups(groups.filter((g) => groupMatchesFilters(g, filters, query)), sort);
  const listLoading = sources === null || sources.some((s) => bySource[s.id] === undefined);
  const failed = (sources ?? []).flatMap((s) => {
    const code = bySource[s.id]?.error ?? s.error;
    return code ? [{ source: s, code }] : [];
  });
  const personalReady = ['personal', 'personal-pending'].every((id) => !sources?.some((s) => s.id === id) || bySource[id] !== undefined);
  const personalEmpty = !!sources && personalReady && !items.some((i) => i.source.kind === 'personal' || i.source.kind === 'personal-pending') && !failed.some((f) => f.source.kind === 'personal');
  const showPersonalEmpty = personalEmpty && account?.ok === true;
  const nothingFilter = filters.connected === 'none' && !query.trim() && filters.groups.length === 0 && !filters.needsYou;
  const notices = (
    <>
      {account && !account.ok && account.reason === 'not-signed-in' && <SignInNotice covers text={t('skills.account.not-signed-in')} onSignedIn={data.reload} />}
      {account && !account.ok && account.reason !== 'not-signed-in' && <Banner role="status">{t(`skills.account.${account.reason}`)}</Banner>}
      {failed.map((f) => (
        <Banner key={f.source.id} role="status" actionLabel={t('skills.tryAgain')} onAction={() => data.reloadSource(f.source.id)}>
          {t('skills.sourceError', { source: f.source.label, reason: sourceErrorText(f.code) })}
        </Banner>
      ))}
      {showPersonalEmpty && (
        <Banner tone="neutral" role="status" actionLabel={t('skills.empty.personal.folder')} onAction={() => void importFolder()} secondaryLabel={t('skills.empty.personal.link')} onSecondary={imp.openLink}>
          {`${t('skills.empty.personal')} ${t('skills.empty.personal.sync')}`}
        </Banner>
      )}
    </>
  );
  const addItems: MenuEntry[] = [
    { id: 'folder', label: t('skills.add.folder'), onSelect: () => void importFolder() },
    { id: 'link', label: t('skills.add.link'), onSelect: imp.openLink },
    { id: 'new', label: t('skills.add.new'), onSelect: () => setNewOpen(true) },
    { id: 'ask', label: t('skills.add.ask'), onSelect: () => setAskOpen(true) },
    { separator: true },
    { id: 'account', label: t('skills.account.open'), onSelect: () => void api().openExternal(CLAUDE_AI_SKILLS_URL) },
  ];
  const onDiscover = tab === 'discover';

  return (
    <div ref={ref} className="settings-view skills-view" data-state={state} data-tab={tab}>
      {inDetail && detailItem && route.kind === 'detail' ? (
        <div className="skills-frame" role="dialog" aria-modal="true" aria-label={t('skills.heading')}>
          <header className="skills-frame-strip">
            <Button variant="ghost" size="sm" leadingIcon={<Icon name="back" size={16} />} onClick={editing ? () => leaveEditorRef.current?.() : goBack}>
              {editing ? t('skills.edit.back') : route.from === 'app' ? (originOrgName ? t('skills.back.org', { name: originOrgName }) : t('skills.back.plain')) : t('skills.back.all')}
            </Button>
            <h2>{t('skills.heading')}</h2>
          </header>
          <div className="skills-frame-scroll" ref={scrollRef}>
            <div className="skills-column">
              <SkillDetail key={detailItem.key} item={detailItem} data={data} focusCheck={route.focusCheck} onBack={goBack} onConnect={(i) => setConnectKey(i.key)} onNotify={onNotify} editing={editing} onEditingChange={setEditing} leaveEditorRef={leaveEditorRef} />
            </div>
          </div>
        </div>
      ) : (
        <SkillsArea
          label={t('skills.heading')}
          title={t('skills.heading')}
          backLabel={t('view.back')}
          onBack={onClose}
          windowButtonsInset={isMac()}
          accountLine={line ?? undefined}
          followNote={line && !onDiscover ? t('skills.account.follow') : undefined}
          searchLabel={onDiscover ? t('skills.discover.placeholder') : t('skills.search')}
          search={query}
          onSearchChange={setQuery}
          addLabel={t('skills.add')}
          addMenuLabel={t('skills.add')}
          addItems={addItems}
          filtersLabel={t('skills.filters')}
          filters={onDiscover ? [] : filterGroups(groups, orgs, filters, onOpenRole)}
          onFilterChange={(group, option, checked) => setFilters((f) => applyFilterChange(f, group, option, checked))}
          clearFiltersLabel={t('skills.filter.clear')}
          onClearFilters={clearAll}
          tabsLabel={t('skills.tabs')}
          tabs={[
            { id: 'list', label: t('skills.tab.list') },
            { id: 'discover', label: t('skills.tab.discover') },
          ]}
          tab={tab}
          onTabChange={(id) => setTab(id as Tab)}
          countText={onDiscover ? discover.countText : countLine(visible.length)}
          sortLabel={t('skills.sort')}
          sortOptions={[
            { value: 'name', label: t('skills.sort.name') },
            { value: 'recent', label: t('skills.sort.recent') },
            { value: 'connected', label: t('skills.sort.connected') },
          ]}
          sort={sort}
          sortHidden={onDiscover}
          onSortChange={(value) => setSort(value as SortKey)}
          notices={onDiscover ? discover.notices : notices}
          loading={onDiscover ? discover.loading : listLoading}
          loadingLabel={onDiscover ? discover.loadingLabel : t('skills.loading')}
          empty={
            onDiscover
              ? discover.empty
              : !listLoading && visible.length === 0 && groups.length > 0
                ? { text: nothingFilter ? t('skills.empty.allConnected') : t('skills.empty.noMatch'), actionLabel: t('skills.filter.clear'), onAction: clearAll }
                : undefined
          }
        >
          {onDiscover ? discover.children : <SkillRows groups={visible} orgs={orgs} expanded={expanded} onExpandedChange={(key, on) => setExpanded((s) => new Set(on ? [...s, key] : [...s].filter((k) => k !== key)))} onOpen={(i) => openItem(i)} onConnect={(i) => setConnectKey(i.key)} onCheckFirst={(i) => openItem(i, true)} filtered={!!query.trim() || filters.groups.length > 0 || filters.connected !== 'any' || filters.orgs.length > 0 || filters.roles.length > 0 || filters.needsYou} />}
        </SkillsArea>
      )}
      <SkillImportDialogs imp={imp} data={data} onNotify={onNotify} onCreateOrg={onCreateOrg} />
      {newOpen && (
        <NewSkillDialog
          onClose={() => setNewOpen(false)}
          onCreated={(name) => {
            setNewOpen(false);
            data.reloadSource('personal-pending');
            onNotify(addedLine([{ name, accountProblems: [] }]));
            setOpenNew(name);
          }}
        />
      )}
      {askOpen && <AskDraftDialog orgs={data.orgs} onClose={() => setAskOpen(false)} onNotify={onNotify} onCreateOrg={onCreateOrg} />}
    </div>
  );
}
