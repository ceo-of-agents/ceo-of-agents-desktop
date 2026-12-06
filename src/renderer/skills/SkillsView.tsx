import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CLAUDE_AI_SKILLS_URL } from '../../shared/skills';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { ChevronDown, ExternalLink, FileText, FolderOpen, Link, MessageSquare, Plus, Search } from '../icons';
import { BackButton } from '../ui/BackButton';
import { Button } from '../ui/Button';
import { Popover } from '../ui/Popover';
import { Presence } from '../ui/Presence';
import { useFocusTrap } from '../ui/hooks';
import { AskDraftDialog } from './AskDraftDialog';
import { ConnectDialog } from './ConnectDialog';
import { DiscoverTab } from './DiscoverTab';
import { DoneDialog, LinkDialog, PickDialog, type DoneInfo, type StagedImport } from './ImportDialogs';
import { NewSkillDialog } from './NewSkillDialog';
import { SkillDetail } from './SkillDetail';
import { SkillsFilters, SkillsList } from './SkillsList';
import type { SkillsTarget } from './role-panel-logic';
import { NO_FILTERS, accountLine, addedLine, candidateSelectable, importReasonText, type Notify, type SkillFilters, type SkillItem, type SortKey } from './skills-logic';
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
}

/**
 * The Skills area: a full-window view like Settings. The list (filters on the left, rows on the right) and, in its place, the detail of
 * one skill; "All skills" returns to the list with its filters, search and scroll kept. Escape or Back leaves.
 */
export function SkillsView({ open, ...rest }: Props) {
  return (
    <Presence present={open} exitMs={120}>
      {(state) => <SkillsBody state={state} {...rest} />}
    </Presence>
  );
}

type Route = { kind: 'list' } | { kind: 'detail'; key: string; focusCheck: boolean };
type Tab = 'list' | 'discover';
const pendingKey = (name: string): string => `personal-pending|${name}`;

/** The two views next to each other: your skills, and Discover. Arrow keys move between them. */
function SkillsTabs({ tab, onTab }: { tab: Tab; onTab(t: Tab): void }) {
  const tabs: Tab[] = ['list', 'discover'];
  const key = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + 1) % tabs.length];
    onTab(next);
    requestAnimationFrame(() => document.getElementById(`skills-tab-${next}`)?.focus());
  };
  return (
    <div className="skills-tabs" role="tablist" aria-label={t('skills.tabs')} onKeyDown={key}>
      {tabs.map((id) => (
        <button key={id} id={`skills-tab-${id}`} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className="skills-tab" onClick={() => onTab(id)}>
          {t(`skills.tab.${id}`)}
        </button>
      ))}
    </div>
  );
}

const isTyping = (el: EventTarget | null): boolean => el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

function SkillsBody({ state, data, onClose, onNotify, onCreateOrg, target, onOpenRole }: Omit<Props, 'open'> & { state: 'open' | 'closed' }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const savedScroll = useRef(0);
  const open = state === 'open';
  const [route, setRoute] = useState<Route>({ kind: 'list' });
  const [filters, setFilters] = useState<SkillFilters>(NO_FILTERS);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('name');
  const [connectKey, setConnectKey] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('list');
  const [linkOpen, setLinkOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  /** A skill just written: opened as soon as the waiting list has been read again. */
  const [openNew, setOpenNew] = useState<string | null>(null);
  const [staged, setStaged] = useState<StagedImport | null>(null);
  const [done, setDone] = useState<DoneInfo | null>(null);
  /** Skills just added, waiting to be connected one after the other ("Connect…" in the summary). */
  const [queue, setQueue] = useState<string[]>([]);
  const menuBox = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, open);

  // Opening the view asks again: the originals are compared now.
  useEffect(() => {
    data.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sent here by the org chart or the role panel: open that skill, or filter the list to that org.
  useEffect(() => {
    if (!target) return;
    if (target.key) setRoute({ kind: 'detail', key: target.key, focusCheck: !!target.check });
    else if (target.orgId) {
      setRoute({ kind: 'list' });
      setFilters({ ...NO_FILTERS, connected: 'some', orgs: [target.orgId] });
      setQuery('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.nonce]);

  const detailItem = route.kind === 'detail' ? data.items.find((i) => i.key === route.key) : undefined;
  const loaded = data.sources !== null && data.sources.every((s) => data.bySource[s.id] !== undefined);
  const connectItem = connectKey ? data.items.find((i) => i.key === connectKey) : undefined;

  const backToList = () => setRoute({ kind: 'list' });

  // ---- Imports (folder, link, Discover) ----
  const finishImport = (info: DoneInfo) => {
    setStaged(null);
    setLinkOpen(false);
    setDone(info);
    data.reloadSource('personal-pending');
  };
  const importFolder = async () => {
    try {
      const r = await api().importSkillsFromFolder();
      if (!r.ok) {
        if (r.reason !== 'canceled') onNotify(importReasonText(r.reason));
        return;
      }
      // One skill that can be added needs no checklist.
      if (r.candidates.length === 1 && candidateSelectable(r.candidates[0])) {
        const c = await api().commitSkillImport(r.stage, [r.candidates[0].id]);
        if (c.ok) finishImport({ added: c.added, skipped: c.skipped });
        else onNotify(importReasonText(c.reason));
      } else setStaged({ stage: r.stage, label: r.origin.label, kind: 'folder', candidates: r.candidates });
    } catch (e) {
      onNotify(ipcReason(e));
    }
  };
  const cancelStaged = () => {
    if (staged) void api().cancelSkillImport(staged.stage).catch(() => undefined);
    setStaged(null);
  };
  const startConnectQueue = (names: string[]) => {
    setDone(null);
    setQueue(names);
    setConnectKey(names.length ? pendingKey(names[0]) : null);
  };
  const closeConnect = () => {
    const rest = queue.slice(1);
    setQueue(rest);
    setConnectKey(rest.length ? pendingKey(rest[0]) : null);
  };
  // A skill just written opens once the waiting list has been read again and has it.
  useEffect(() => {
    if (!openNew) return;
    const item = data.items.find((i) => i.key === pendingKey(openNew));
    if (!item) return;
    setOpenNew(null);
    setTab('list');
    setRoute({ kind: 'detail', key: item.key, focusCheck: false });
  }, [openNew, data.items]);
  // A skill that is gone (a draft just added or deleted) sends the detail back to the list.
  useEffect(() => {
    if (route.kind === 'detail' && loaded && !detailItem) setRoute({ kind: 'list' });
  }, [route, loaded, detailItem]);

  const openItem = (item: SkillItem, focusCheck = false) => {
    savedScroll.current = scrollRef.current?.scrollTop ?? 0;
    setRoute({ kind: 'detail', key: item.key, focusCheck });
  };
  useLayoutEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = route.kind === 'list' ? savedScroll.current : 0;
  }, [route.kind]);

  // Escape goes back one step (detail to list, list to the app); a dialog or menu handles its own Escape first. `/` jumps to the search field.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const layered = !!document.querySelector('.modal-backdrop[data-state="open"], .popover[data-state="open"]');
      if (e.key === 'Escape' && !e.defaultPrevented && !layered) {
        e.stopPropagation();
        if (route.kind === 'detail') backToList();
        else onClose();
      } else if (e.key === '/' && route.kind === 'list' && !layered && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, route.kind, onClose]);

  const line = accountLine(data.account);
  const inDetail = route.kind === 'detail' && !!detailItem;
  const pick = (go: () => void) => () => {
    setMenuOpen(false);
    go();
  };
  const clearAll = () => {
    setFilters(NO_FILTERS);
    setQuery('');
  };

  return (
    <div ref={ref} className="settings-view skills-view" data-state={state} role="dialog" aria-modal="true" aria-label={t('skills.heading')} tabIndex={-1}>
      <header className="settings-strip skills-strip">
        {inDetail ? <BackButton label={t('skills.back.all')} onClick={backToList} /> : <BackButton onClick={onClose} />}
        <div className="skills-strip-title">
          <h2>{t('skills.heading')}</h2>
          {line && !inDetail && <span className="skills-account muted">{line}</span>}
        </div>
        {!inDetail && (
          <>
            <label className="skills-search">
              <Search size={14} aria-hidden="true" />
              <input ref={searchRef} className="input" type="search" aria-label={t('skills.search')} placeholder={tab === 'discover' ? t('skills.discover.placeholder') : t('skills.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <div className="skills-add" ref={menuBox}>
              <Button variant="primary" icon={<Plus size={14} />} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
                {t('skills.add')}
                <ChevronDown size={14} />
              </Button>
              <Popover open={menuOpen} onClose={() => setMenuOpen(false)} container={menuBox} className="skills-add-menu" label={t('skills.add')}>
                <div role="menu" aria-label={t('skills.add')}>
                  <button role="menuitem" className="add-menu-item" onClick={pick(() => void importFolder())}>
                    <FolderOpen className="add-menu-icon" />
                    <span className="add-menu-text">
                      <span className="add-menu-title">{t('skills.add.folder')}</span>
                    </span>
                  </button>
                  <button role="menuitem" className="add-menu-item" onClick={pick(() => setLinkOpen(true))}>
                    <Link className="add-menu-icon" />
                    <span className="add-menu-text">
                      <span className="add-menu-title">{t('skills.add.link')}</span>
                    </span>
                  </button>
                  <button role="menuitem" className="add-menu-item" onClick={pick(() => setNewOpen(true))}>
                    <FileText className="add-menu-icon" />
                    <span className="add-menu-text">
                      <span className="add-menu-title">{t('skills.add.new')}</span>
                    </span>
                  </button>
                  <button role="menuitem" className="add-menu-item" onClick={pick(() => setAskOpen(true))}>
                    <MessageSquare className="add-menu-icon" />
                    <span className="add-menu-text">
                      <span className="add-menu-title">{t('skills.add.ask')}</span>
                    </span>
                  </button>
                  <hr className="skills-menu-sep" />
                  <button role="menuitem" className="add-menu-item" onClick={pick(() => void api().openExternal(CLAUDE_AI_SKILLS_URL))}>
                    <ExternalLink className="add-menu-icon" />
                    <span className="add-menu-text">
                      <span className="add-menu-title">{t('skills.account.open')}</span>
                    </span>
                  </button>
                </div>
              </Popover>
            </div>
          </>
        )}
      </header>
      {connectItem && <ConnectDialog key={connectItem.key} item={connectItem} data={data} onClose={closeConnect} onNotify={onNotify} onCreateOrg={onCreateOrg} />}
      {linkOpen && (
        <LinkDialog
          onClose={() => setLinkOpen(false)}
          onStaged={(st) => {
            setLinkOpen(false);
            setStaged(st);
          }}
        />
      )}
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
      {staged && <PickDialog staged={staged} onCancel={cancelStaged} onDone={finishImport} />}
      {done && <DoneDialog info={done} onClose={() => setDone(null)} onConnect={startConnectQueue} />}
      {askOpen && <AskDraftDialog orgs={data.orgs} onClose={() => setAskOpen(false)} onNotify={onNotify} onCreateOrg={onCreateOrg} />}
      <div className="settings-body">
        {!inDetail && tab === 'list' && <SkillsFilters items={data.items} orgs={data.orgs} filters={filters} onFilters={setFilters} onOpenRole={onOpenRole} />}
        <div className="settings-scroll skills-scroll" ref={scrollRef}>
          <div className="skills-column">
            {inDetail && detailItem && route.kind === 'detail' ? (
              <SkillDetail key={detailItem.key} item={detailItem} data={data} focusCheck={route.focusCheck} onBack={backToList} onConnect={(i) => setConnectKey(i.key)} onNotify={onNotify} />
            ) : (
              <>
                <SkillsTabs tab={tab} onTab={setTab} />
                {tab === 'discover' ? (
                  <DiscoverTab query={query} onAdded={(r) => finishImport({ added: r.added, skipped: r.skipped })} onNotify={onNotify} />
                ) : (
                  <>
                    {line && <p className="skills-follow muted">{t('skills.account.follow')}</p>}
                    <SkillsList
                      data={data}
                      filters={filters}
                      query={query}
                      sort={sort}
                      onSort={setSort}
                      onClearAll={clearAll}
                      onOpen={(i) => openItem(i)}
                      onConnect={(i) => setConnectKey(i.key)}
                      onCheckFirst={(i) => openItem(i, true)}
                      onImportFolder={() => void importFolder()}
                      onImportLink={() => setLinkOpen(true)}
                    />
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
