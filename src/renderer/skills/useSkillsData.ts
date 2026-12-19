// What the Skills view and the sidebar's dot read: the sources, each source's skills (loaded one by one, so rows appear as sources
// finish), the account line, and every org's skills file and chart. It lives in App, so the dot is right before the view opens;
// opening the view asks again, and a `skills` event of an org (its skills file or folders changed) refreshes that org only.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SkillSource } from '../../shared/skills';
import type { OrgSkills, SkillsAccount, SourceSkills } from '../../shared/skills-api';
import type { OrgChart, OrgSummary } from '../../shared/types';
import { api } from '../api';
import { stripMarkdown } from '../markdown-safety';
import { attentionCount, buildItems, type OrgData, type SkillItem } from './skills-logic';

export interface SkillsData {
  /** Null until the list of sources has arrived. */
  sources: SkillSource[] | null;
  /** `bySource[id]` is undefined while that source loads. */
  bySource: Record<string, SourceSkills | undefined>;
  orgs: OrgData[];
  account: SkillsAccount | null;
  items: SkillItem[];
  /** The sidebar dot: skills that wait on the user. */
  attention: number;
  /** Everything again (opening the view). */
  reload(): void;
  /** One source again ("Try again"). */
  reloadSource(sourceId: string): void;
  reloadOrg(orgId: string): void;
}

const failedSource = (sourceId: string): SourceSkills => ({ sourceId, skills: [], error: 'unreadable' });

export function useSkillsData(summaries: readonly OrgSummary[], enabled: boolean): SkillsData {
  const [sources, setSources] = useState<SkillSource[] | null>(null);
  const [bySource, setBySource] = useState<Record<string, SourceSkills | undefined>>({});
  const [skillsByOrg, setSkillsByOrg] = useState<Record<string, OrgSkills | undefined>>({});
  const [chartByOrg, setChartByOrg] = useState<Record<string, OrgChart | undefined>>({});
  const [account, setAccount] = useState<SkillsAccount | null>(null);
  const alive = useRef(true);
  const generation = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const loadSource = useCallback((sourceId: string) => {
    const gen = generation.current;
    api()
      .listSkills(sourceId)
      .catch(() => failedSource(sourceId))
      .then((r) => alive.current && gen === generation.current && setBySource((m) => ({ ...m, [sourceId]: r })));
  }, []);

  const loadOrg = useCallback(
    (orgId: string, withChart: boolean) => {
      const gen = generation.current;
      const live = () => alive.current && gen === generation.current;
      api()
        .getOrgSkills(orgId)
        .then((r) => live() && setSkillsByOrg((m) => ({ ...m, [orgId]: r })))
        .catch(() => undefined);
      if (withChart)
        api()
          .getOrgChart(orgId)
          .then((r) => live() && setChartByOrg((m) => ({ ...m, [orgId]: r.chart })))
          .catch(() => undefined);
    },
    [],
  );

  const orgIds = summaries.filter((o) => o.available).map((o) => o.id);
  const orgKey = orgIds.join('\n');

  // Everything the list shows (sources, their skills, the account line, each org's skills file and chart) is fetched together and
  // committed in ONE state update, so the list is first drawn in its final order and with its final notices: rows never move as sources finish.
  const reload = useCallback(() => {
    const gen = ++generation.current;
    const live = () => alive.current && gen === generation.current;
    const orgList = orgKey ? orgKey.split('\n') : [];
    const sourcesP = api()
      .listSkillSources()
      .then(async (list) => ({ list, skills: await Promise.all(list.map((s) => api().listSkills(s.id).catch(() => failedSource(s.id)))) }))
      .catch(() => null);
    const accountP = api()
      .getSkillsAccount()
      .catch((): SkillsAccount => ({ ok: false, reason: 'command-failed' }));
    const orgsP = Promise.all(
      orgList.map(async (id) => ({
        id,
        skills: await api().getOrgSkills(id).catch(() => undefined),
        chart: await api()
          .getOrgChart(id)
          .then((r) => r.chart)
          .catch(() => undefined),
      })),
    );
    void Promise.all([sourcesP, accountP, orgsP]).then(([src, acct, orgData]) => {
      if (!live()) return;
      setSources(src ? src.list : []);
      if (src) setBySource(Object.fromEntries(src.list.map((s, i) => [s.id, src.skills[i]])));
      setAccount(acct);
      setSkillsByOrg((m) => ({ ...m, ...Object.fromEntries(orgData.flatMap((o) => (o.skills ? [[o.id, o.skills]] : []))) }));
      setChartByOrg((m) => ({ ...m, ...Object.fromEntries(orgData.flatMap((o) => (o.chart ? [[o.id, o.chart]] : []))) }));
    });
  }, [orgKey]);

  // First load, and again when the set of orgs changes.
  useEffect(() => {
    if (enabled) reload();
  }, [enabled, reload]);

  // A skills file or a skill folder of an org changed: that org's skills file, and its two sources.
  useEffect(
    () =>
      api().onEvent((e) => {
        if (e.type !== 'skills') return;
        loadOrg(e.orgId, false);
        loadSource(`org:${e.orgId}`);
        loadSource(`org-draft:${e.orgId}`);
      }),
    [loadOrg, loadSource],
  );

  const orgs = useMemo<OrgData[]>(
    () => summaries.filter((o) => o.available).map((o) => ({ id: o.id, name: stripMarkdown(o.name), iconStamp: o.iconStamp, available: true, skills: skillsByOrg[o.id] ?? null, chart: chartByOrg[o.id] ?? null })),
    [summaries, skillsByOrg, chartByOrg],
  );
  const items = useMemo(() => buildItems(sources ?? [], bySource, orgs), [sources, bySource, orgs]);
  const attention = useMemo(() => attentionCount(items), [items]);
  return { sources, bySource, orgs, account, items, attention, reload, reloadSource: loadSource, reloadOrg: (id) => loadOrg(id, true) };
}
