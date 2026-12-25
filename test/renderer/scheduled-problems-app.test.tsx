// @vitest-environment jsdom
// The problem cards mounted in App: the top bar, the rail, the panel and the CEO node count them alike.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { readOrgChart } from '../../src/main/hq/org-chart';
import type { ScheduledProblem } from '../../src/shared/scheduled';
import type { OrgChartLive, OrgSummary, OrgView, WaitingItem } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), new Date('2026-11-18T10:42:00'));
const live: OrgChartLive = { cos: { busy: false, handoffsWaiting: 0 }, departments: {} };
const item: WaitingItem = { code: 'ACM-A1', kind: 'A', urgency: 'normal', text: 'Merge it', since: '2027-03-01', escalate: false, action: 'ok' };
const problems: ScheduledProblem[] = [
  { taskId: 'a', kind: 'failed', key: 'k', owner: chart.departments[0].id, name: 'Numbers' },
  { taskId: 'b', kind: 'paused', key: 'k', owner: 'cos', name: 'Ideas' },
];

let host: HTMLDivElement;
let root: Root;
const setFocusAvailable = vi.fn(async (_available: boolean) => undefined);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

async function mount(waiting: WaitingItem[]) {
  setFocusAvailable.mockClear();
  // What main gives: the same count in the org list as in the view.
  const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: waiting.length + problems.length, lastOpened: null, available: true, iconStamp: null };
  const view: OrgView = { org, departments: [], waiting, frameworkVersion: null, codePrefix: 'ACM', scheduledProblems: problems };
  const known: Record<string, unknown> = {
    listOrgs: async () => ({ orgs: [org], activeOrgId: 'o1' }),
    activateOrg: async () => view,
    getOrgChart: async () => ({ chart, live }),
    listTabs: async () => [],
    getDispatches: async () => [],
    getTips: async () => null,
    onEvent: () => () => undefined,
    setWaitingFocusAvailable: setFocusAvailable,
  };
  (window as unknown as { coa: unknown }).coa = new Proxy(known, { get: (t, k: string) => t[k] ?? (async () => null) });
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await settle();
}
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  // The hidden side panel is remembered there (not on every Node version): no test may inherit it.
  globalThis.localStorage?.clear?.();
});

const counts = () => [
  q('.ds-waiting-list .ds-section-head__badge')?.textContent,
  q('.ds-topbar__badge')?.textContent,
  q('.ds-org-rail [aria-label*="waiting on you"]')?.getAttribute('aria-label')?.match(/(\d+) waiting/)?.[1],
];
/** The top bar shows its count while the side panel is hidden. */
const hidePanel = () => act(async () => q('.ds-topbar [aria-controls="side-panel"]')!.click());
const openChart = async () => {
  await act(async () => q('[aria-label="Open org chart"]')!.click());
  await settle();
};
const ceo = () => q('main [role="treeitem"][data-node-id="ceo"]')!;

describe('problem cards in the app', () => {
  it('count the same in the panel, the top bar, the rail and the CEO node', async () => {
    await mount([item]);
    await hidePanel();
    expect(counts()).toEqual(['3', '3', '3']);
    await openChart();
    expect(ceo().textContent).toContain('3 waiting on you');
    expect(setFocusAvailable).toHaveBeenLastCalledWith(true);
  });

  it('alone, leave the focus view off and Open goes to the task', async () => {
    await mount([]);
    await hidePanel();
    expect(counts()).toEqual(['2', '2', '2']);
    expect(setFocusAvailable).not.toHaveBeenCalledWith(true);
    await openChart();
    await act(async () => ceo().querySelector<HTMLElement>('button')!.click());
    await settle();
    expect(q('.ds-focus')).toBeNull();
  });
});
