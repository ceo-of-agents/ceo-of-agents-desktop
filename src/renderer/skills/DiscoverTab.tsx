import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiscoverAddResult, DiscoverCatalog, DiscoverResult } from '../../shared/skills-api';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { BadgeCheck, ShieldAlert } from '../icons';
import { Button } from '../ui/Button';
import { Chip } from './parts';
import { discoverCheckLabel, discoverCountLine, discoverReason, discoverView, importReasonText, type Notify } from './skills-logic';

/**
 * The Discover tab: skills the user does not have yet. Opening the tab (and "Try again") asks main for the catalog, the only place that
 * reaches the network for it; typing in the search box only filters what is already here. "Add" brings a skill in pinned, into the
 * waiting list, and connects nothing.
 */
export function DiscoverTab({ query, onAdded, onNotify }: { query: string; onAdded(result: Extract<DiscoverAddResult, { ok: true }>): void; onNotify: Notify }) {
  const [catalog, setCatalog] = useState<DiscoverCatalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback((refresh: string[]) => {
    setFailed(false);
    api()
      .getDiscover(refresh)
      .then((c) => alive.current && setCatalog(c))
      .catch(() => alive.current && setFailed(true));
  }, []);
  useEffect(() => load([]), [load]);

  const view = useMemo(() => discoverView(catalog?.results ?? [], query), [catalog, query]);
  const plates = (catalog?.directories ?? []).filter((d) => !d.ok);

  const add = async (r: DiscoverResult) => {
    setAdding(r.key);
    try {
      const res = await api().addDiscoveredSkill(r.key);
      if (res.ok) onAdded(res);
      else onNotify(importReasonText(res.reason));
    } catch (e) {
      onNotify(ipcReason(e));
    } finally {
      setAdding(null);
    }
  };

  return (
    <div className="skills-main skills-discover">
      <p className="muted">{t('skills.discover.intro')}</p>
      <div className="skills-plates">
        {failed && (
          <div className="skills-plate attention" role="status">
            <span>{t('skills.discover.plate', { directory: t('skills.discover.dir.local'), reason: t('skills.discover.reason.unknown') })}</span>
            <Button variant="quiet" onClick={() => load([])}>
              {t('skills.tryAgain')}
            </Button>
          </div>
        )}
        {plates.map((d) => (
          <div key={d.id} className="skills-plate attention" role="status">
            <span>{t('skills.discover.plate', { directory: d.label, reason: d.error ? discoverReason(d.error) : '' })}</span>
            {d.stale && d.fetchedAt && <span className="muted">{t('skills.discover.stale', { date: d.fetchedAt.slice(0, 10) })}</span>}
            <Button variant="quiet" onClick={() => load([d.id])}>
              {t('skills.tryAgain')}
            </Button>
          </div>
        ))}
      </div>
      {catalog === null && !failed && <p className="muted" role="status">{t('skills.discover.loading')}</p>}
      {catalog && (
        <>
          <p className="skills-countline" role="status" aria-live="polite">
            {discoverCountLine(view.total, view.shown.length, query)}
          </p>
          <div className="skills-list" role="list" aria-label={t('skills.discover.list')}>
            {view.shown.map((r) => (
              <div key={r.key} role="listitem" className="skills-row">
                <div className="skills-row-main">
                  <div className="skills-row-line">
                    <span className="skills-name-text">{r.name}</span>
                    <span className="skills-chips">
                      <Chip label={t('skills.discover.from', { directory: r.directory })} className="source" />
                      <Chip tone={r.check === 'provider' ? 'muted' : 'attention'} icon={r.check === 'provider' ? BadgeCheck : ShieldAlert} label={discoverCheckLabel(r)} className="check" />
                      {r.license && <Chip label={t('skills.discover.license', { license: r.license })} />}
                      {r.version && <Chip label={t('skills.discover.version', { version: r.version })} />}
                    </span>
                  </div>
                  <p className="skills-desc">{r.description}</p>
                </div>
                <div className="skills-row-side">
                  {r.addable ? (
                    <Button variant="quiet" className="skills-row-btn" aria-label={t('skills.discover.addLabel', { name: r.name })} loading={adding === r.key} loadingLabel={t('skills.discover.adding')} disabled={adding !== null} onClick={() => void add(r)}>
                      {t('skills.discover.add')}
                    </Button>
                  ) : (
                    <span className="muted">{t('skills.discover.notAddable')}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
          {view.total === 0 && (
            <div className="skills-empty">
              <p>{catalog.results.length === 0 ? t('skills.discover.nothing') : t('skills.discover.none')}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
