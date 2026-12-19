import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Banner, SkillsList as DsSkillsList, SkillsRow, type SkillsAreaProps } from '@ceo-of-agents/design-system';
import type { DiscoverAddResult, DiscoverCatalog, DiscoverResult } from '../../shared/skills-api';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { discoverCheckLabel, discoverCountLine, discoverReason, discoverView, importReasonText, type Notify } from './skills-logic';

type Slots = Pick<SkillsAreaProps, 'countText' | 'notices' | 'loading' | 'loadingLabel' | 'empty' | 'children'>;

/**
 * The Discover tab: skills the user does not have yet. Opening the tab (and "Try again") asks main for the catalog, the only place that
 * reaches the network for it; typing in the search box only filters what is already here. "Add" brings a skill in pinned, into the
 * waiting list, and connects nothing. It gives the slots of the design system's `SkillsArea` (count, plates, list), so the area stays one view.
 */
export function useDiscover({ enabled, query, onAdded, onNotify }: { enabled: boolean; query: string; onAdded(result: Extract<DiscoverAddResult, { ok: true }>): void; onNotify: Notify }): Slots {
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
  // Opening the tab asks again.
  useEffect(() => {
    if (!enabled) return;
    setCatalog(null);
    load([]);
  }, [enabled, load]);

  const view = useMemo(() => discoverView(catalog?.results ?? [], query), [catalog, query]);
  const plates = (catalog?.directories ?? []).filter((d) => !d.ok);

  const add = async (r: DiscoverResult) => {
    if (adding !== null) return;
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

  const notices: ReactNode = (
    <>
      <p className="skills-intro">{t('skills.discover.intro')}</p>
      {failed && (
        <Banner role="status" actionLabel={t('skills.tryAgain')} onAction={() => load([])}>
          {t('skills.discover.plate', { directory: t('skills.discover.dir.local'), reason: t('skills.discover.reason.unknown') })}
        </Banner>
      )}
      {plates.map((d) => (
        <Banner key={d.id} role="status" actionLabel={t('skills.tryAgain')} onAction={() => load([d.id])}>
          {t('skills.discover.plate', { directory: d.label, reason: d.error ? discoverReason(d.error) : '' })}
          {d.stale && d.fetchedAt ? ` ${t('skills.discover.stale', { date: d.fetchedAt.slice(0, 10) })}` : ''}
        </Banner>
      ))}
    </>
  );

  return {
    countText: catalog ? discoverCountLine(view.total, view.shown.length, query) : '',
    notices,
    loading: catalog === null && !failed,
    loadingLabel: t('skills.discover.loading'),
    empty: catalog && view.total === 0 ? { text: catalog.results.length === 0 ? t('skills.discover.nothing') : t('skills.discover.none') } : undefined,
    children: (
      <DsSkillsList label={t('skills.discover.list')} mode="open" filtered={!!query.trim()}>
        {view.shown.map((r) => (
          <SkillsRow
            key={r.key}
            rowId={`discover-${r.key}`}
            name={r.name}
            description={r.description}
            chips={[
              { label: t('skills.discover.from', { directory: r.directory }) },
              r.check === 'provider' ? { label: discoverCheckLabel(r), icon: 'check' } : { label: discoverCheckLabel(r), tone: 'warning', icon: 'shield-alert' },
              ...(r.license ? [{ label: t('skills.discover.license', { license: r.license }) }] : []),
              ...(r.version ? [{ label: t('skills.discover.version', { version: r.version }) }] : []),
              ...(r.addable ? [] : [{ label: t('skills.discover.notAddable') }]),
            ]}
            connectLabel={r.addable ? (adding === r.key ? t('skills.discover.adding') : t('skills.discover.add')) : undefined}
            onConnect={() => void add(r)}
          />
        ))}
      </DsSkillsList>
    ),
  };
}
