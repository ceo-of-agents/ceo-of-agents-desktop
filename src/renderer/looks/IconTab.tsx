import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { t } from '../../shared/strings';
import { ALLOWED_ICON_NAMES, searchIcons, suggestedIcons } from '../../shared/look-icons';
import type { RenderIcon } from './icon-render';

/** Cells drawn at first and added each time the grid is scrolled near its end: keeps the first paint small. */
export const ICON_CHUNK = 160;
const CELL = 40;
const GAP = 4;
const FALLBACK_COLS = 8;

/** A roving-tabindex grid of icon buttons; arrows move, Enter or Space picks. Only the first `shown` cells exist; more come on scroll or when an arrow runs past the end. */
function IconGrid({ names, selected, onSelect, renderIcon, label, scroll }: { names: readonly string[]; selected: string | null; onSelect(name: string): void; renderIcon: RenderIcon; label: string; scroll?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(ICON_CHUNK);
  const [active, setActive] = useState(() => Math.max(0, selected ? names.indexOf(selected) : 0));
  const focusAfter = useRef(false);
  const count = Math.min(shown, names.length);
  const grow = () => setShown((n) => Math.min(names.length, n + ICON_CHUNK));

  useLayoutEffect(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    ref.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.focus();
  });

  const columns = (): number => {
    const w = ref.current?.clientWidth ?? 0;
    return w > 0 ? Math.max(1, Math.floor((w + GAP) / (CELL + GAP))) : FALLBACK_COLS;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const cols = columns();
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
    let next: number | null = null;
    if (e.key in step) next = Math.min(names.length - 1, Math.max(0, active + step[e.key]));
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = names.length - 1;
    if (next === null) return;
    e.preventDefault();
    if (next >= shown) setShown(Math.min(names.length, next + ICON_CHUNK));
    focusAfter.current = true;
    setActive(next);
  };

  return (
    <div
      ref={ref}
      className={`look-icon-grid${scroll ? ' scroll' : ''}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (count < names.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 160) grow();
      }}
    >
      {names.slice(0, count).map((name, i) => (
        <button key={name} type="button" role="radio" aria-checked={name === selected} aria-label={name} title={name} data-idx={i} tabIndex={i === active ? 0 : -1} className="look-icon-cell" onClick={() => { setActive(i); onSelect(name); }}>
          {renderIcon(name, 20, 'currentColor')}
        </button>
      ))}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="look-icon-grid scroll" aria-busy="true" data-testid="look-icon-skeleton">
      {Array.from({ length: 40 }, (_, i) => (
        <span key={i} className="look-icon-cell skeleton" />
      ))}
    </div>
  );
}

export function IconTab({ roleIcon, selected, onSelect, renderIcon, searchRef }: { roleIcon: string | null; selected: string | null; onSelect(name: string): void; renderIcon: RenderIcon; searchRef: RefObject<HTMLInputElement> }) {
  const [query, setQuery] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setReady(true), 0);
    return () => clearTimeout(id);
  }, []);
  const suggested = useMemo(() => suggestedIcons(roleIcon), [roleIcon]);
  const q = query.trim();
  const results = useMemo(() => (q ? searchIcons(q) : ALLOWED_ICON_NAMES), [q]);
  return (
    <div className="look-tab-body">
      <input ref={searchRef} className="input look-search" type="search" aria-label={t('looks.icon.search')} placeholder={t('looks.icon.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
      {!q && (
        <div className="look-suggested">
          <div className="look-sub">{t('looks.icon.suggested')}</div>
          <IconGrid names={suggested} selected={selected} onSelect={onSelect} renderIcon={renderIcon} label={t('looks.icon.suggested')} />
        </div>
      )}
      {!ready ? (
        <Skeleton />
      ) : results.length === 0 ? (
        <p className="look-empty muted">{t('looks.icon.empty', { query: q })}</p>
      ) : (
        <IconGrid key={q} names={results} selected={selected} onSelect={onSelect} renderIcon={renderIcon} label={t('looks.icon.all')} scroll />
      )}
    </div>
  );
}
