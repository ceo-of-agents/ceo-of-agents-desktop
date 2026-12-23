// @vitest-environment jsdom
// The look modal mounted in App: every avatar opens it, Save writes and toasts, Cancel and Escape write nothing.
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { readOrgChart } from '../../src/main/hq/org-chart';
import type { OrgChartLive, OrgSummary, OrgView } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), new Date('2026-11-18T10:42:00'));
const live: OrgChartLive = { cos: { busy: false, handoffsWaiting: 0 }, departments: {} };
const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
const view: OrgView = { org, departments: chart.departments.map((d) => ({ id: d.id, agent: d.agent, persona: d.displayName, role: d.displayName })), waiting: [], frameworkVersion: null, codePrefix: 'ACM', scheduledProblems: [] };

const saveLook = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true }));
const resetLook = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true }));
const savePicture = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true }));
const removePicture = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true }));
const known: Record<string, unknown> = {
  listOrgs: async () => ({ orgs: [org], activeOrgId: 'o1' }),
  activateOrg: async () => view,
  getOrgChart: async () => ({ chart, live }),
  listTabs: async () => [],
  getDispatches: async () => [],
  getTips: async () => null,
  onEvent: () => () => undefined,
  saveLook, resetLook, savePicture, removePicture,
};
// Anything the test does not care about resolves to null.
const coa = new Proxy(known, { get: (t, k: string) => t[k] ?? (async () => null) });

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const writes = () => [saveLook, resetLook, savePicture, removePicture].reduce((n, f) => n + f.mock.calls.length, 0);

beforeEach(async () => {
  [saveLook, resetLook, savePicture, removePicture].forEach((f) => f.mockClear());
  (window as unknown as { coa: unknown }).coa = coa;
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await settle();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

const dept = chart.departments[0];
const chartOpen = () => act(async () => { q('[aria-label="Open org chart"]')!.click(); });
const closeModal = () => act(async () => { q('.ds-look [aria-label="Close"]')!.click(); });
/** The avatars of the design system are not buttons: the look opens from the node menu of the org chart ("Change look"). */
const openLook = async (nodeId: string) => {
  const node = q(`main [role="treeitem"][data-node-id="${nodeId}"]`);
  expect(node, nodeId).not.toBeNull();
  await act(async () => node!.querySelector<HTMLElement>('.ds-org-node__menu button')!.click());
  const item = Array.from(node!.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((i) => i.textContent === 'Change look');
  await act(async () => item!.click());
  await settle();
};
const openDeptLook = async () => {
  await chartOpen();
  await settle();
  await openLook(dept.id);
};

describe('look modal in the app', () => {
  it('the node menu of the org chart opens the modal titled with the names of the department, the chief of staff and the CEO', async () => {
    await openDeptLook();
    expect(q('[role="dialog"] h2')?.textContent).toBe(`Change look: ${dept.displayName}`);
    await closeModal();
    await openLook('cos');
    expect(q('[role="dialog"] h2')?.textContent).toBe('Change look: Ada');
    await closeModal();
    await openLook('ceo');
    expect(q('[role="dialog"] h2')?.textContent).toBe(`Change look: ${chart.ceo.displayName || 'You'}`);
  });
  it('Cancel and Escape close it and write nothing', async () => {
    await openDeptLook();
    await act(async () => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Cancel')!.click());
    expect(q('.ds-look')).toBeNull();
    await openLook(dept.id);
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await settle();
    expect(q('.ds-look')).toBeNull();
    expect(writes()).toBe(0);
  });
  it('Save writes through saveLook, closes and shows the toast', async () => {
    await openDeptLook();
    await act(async () => q('.ds-look [role="tab"]:nth-child(2)')!.click());
    await act(async () => q('.ds-look [aria-label="Colour"] [role="radio"][aria-checked="false"]')!.click());
    await act(async () => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Save')!.click());
    await settle();
    expect(saveLook).toHaveBeenCalledTimes(1);
    expect(saveLook.mock.calls[0][0]).toBe('o1');
    expect(q('.ds-look')).toBeNull();
    expect(document.body.textContent).toContain('Saved in the org folder.');
  });
});
