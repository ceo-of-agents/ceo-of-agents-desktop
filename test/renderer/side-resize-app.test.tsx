// @vitest-environment jsdom
// The resizable side panel in App: what a drag and the keys store, what the window never stores, and what the shell is told
// about the docked timeline. jsdom does no layout: the observer below reports the shell body as the window minus the rail.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { OrgSummary, OrgView } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string, name: string): OrgSummary => ({ id, path: `/${id}`, name, cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null });
const orgs = [summary('o1', 'Acme'), summary('o2', 'Bolt')];
const viewOf = (id: string): OrgView => ({ org: orgs.find((o) => o.id === id)!, departments: [], waiting: [], scheduledProblems: [], frameworkVersion: null, codePrefix: 'ACM' });

let activate: (id: string) => Promise<OrgView>;
let timelineSaved = false;
let write: ReturnType<typeof vi.fn<(k: string, v: string) => void>>;
const known: Record<string, unknown> = {
  listOrgs: async () => ({ orgs, activeOrgId: 'o1' }),
  activateOrg: (id: string) => activate(id),
  getSettings: async () => ({ timelineOpen: timelineSaved }),
  listTabs: async () => [],
  getDispatches: async () => [],
  getTips: async () => null,
  onEvent: () => () => undefined,
};
// Anything the test does not care about resolves to null.
const coa = new Proxy(known, { get: (t, k: string) => t[k] ?? (async () => null) });

const observers = new Set<FakeObserver>();
class FakeObserver {
  targets = new Set<Element>();
  constructor(private callback: ResizeObserverCallback) {
    observers.add(this);
  }
  observe(target: Element) {
    this.targets.add(target);
    if (target.classList.contains('ds-app-shell__body')) this.fire(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
    observers.delete(this);
  }
  fire(target: Element) {
    const width = target.classList.contains('ds-app-shell__body') ? window.innerWidth - 72 : 0;
    this.callback([{ target, contentRect: { width } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
}

let host: HTMLDivElement;
let root: Root;
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const handle = () => q('[role="separator"][aria-label="Side panel width"]');
const panel = () => q('.ds-app-shell__side')!;
const shownWidth = () => panel().style.getPropertyValue('--ds-side-width');
const saved = () => localStorage.getItem('coa.sideWidth');

const resizeWindow = async (width: number) => {
  await act(async () => {
    (window as { innerWidth: number }).innerWidth = width;
    for (const o of observers) for (const t of o.targets) if (t.classList.contains('ds-app-shell__body')) o.fire(t);
    window.dispatchEvent(new Event('resize'));
  });
};
const key = (k: string, target: Element = handle()!) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
const pointer = (type: string, x: number) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  return act(async () => { handle()!.dispatchEvent(event); });
};
const drag = async (by: number) => {
  await pointer('pointerdown', 900);
  await pointer('pointermove', 900 - by);
  await pointer('pointerup', 900 - by);
};
const start = async () => {
  await act(async () => root.render(<App />));
  await settle(60);
};

beforeEach(() => {
  (window as unknown as { coa: unknown }).coa = coa;
  activate = async (id) => viewOf(id);
  timelineSaved = false;
  const store = new Map<string, string>();
  write = vi.fn((k: string, v: string) => void store.set(k, v));
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: write, removeItem: (k: string) => void store.delete(k), clear: () => store.clear() });
  (window as { innerWidth: number }).innerWidth = 1280;
  window.matchMedia = (() => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  Element.prototype.scrollTo ??= (() => undefined) as never;
  Element.prototype.scrollIntoView ??= (() => undefined) as never;
  vi.stubGlobal('ResizeObserver', FakeObserver);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  observers.clear();
  vi.unstubAllGlobals();
});

describe('side panel width in the app', () => {
  it('has no handle while the panel loads, and the skeleton takes the saved width', async () => {
    localStorage.setItem('coa.sideWidth', '420');
    activate = () => new Promise(() => undefined);
    await start();
    expect(shownWidth()).toBe('420px');
    expect(handle()).toBeNull();
  });

  it('a drag stores the width on release', async () => {
    await start();
    expect(shownWidth()).toBe('300px');
    expect(saved()).toBeNull();
    await drag(100);
    expect(saved()).toBe('400');
    expect(shownWidth()).toBe('400px');
    expect(handle()!.getAttribute('aria-valuetext')).toBe('400 pixels');
  });

  it('a narrower window takes room without writing, and the width comes back', async () => {
    localStorage.setItem('coa.sideWidth', '440');
    await start();
    write.mockClear();
    await resizeWindow(960);
    expect(shownWidth()).toBe('360px');
    await resizeWindow(1280);
    expect(shownWidth()).toBe('440px');
    expect(saved()).toBe('440');
    expect(write.mock.calls.filter(([k]) => k === 'coa.sideWidth')).toEqual([]);
  });

  it('the arrows change it and Enter goes back to the default', async () => {
    await start();
    await key('ArrowLeft');
    await key('End');
    await settle(500);
    expect(saved()).toBe('480');
    await key('Enter');
    expect(saved()).toBeNull();
    expect(shownWidth()).toBe('300px');
  });

  it('hiding and showing keeps the width, and there is no handle while hidden', async () => {
    localStorage.setItem('coa.sideWidth', '400');
    await start();
    const toggle = () => act(async () => { q<HTMLButtonElement>('[aria-controls="side-panel"][aria-expanded]')!.click(); });
    await toggle();
    expect(handle()).toBeNull();
    await toggle();
    expect(shownWidth()).toBe('400px');
    expect(handle()).not.toBeNull();
  });

  it('names the panel button without the shortcut', async () => {
    await start();
    expect(q('button[aria-controls="side-panel"]')!.getAttribute('aria-label')).toBe('Hide side panel');
  });

  it('is the same in another org', async () => {
    await start();
    await drag(60);
    await act(async () => { q<HTMLButtonElement>('.ds-org-rail__orgs [aria-label^="Bolt"]')!.click(); });
    await settle(60);
    expect(q('.ds-topbar__title')!.textContent).toBe('Bolt');
    expect(shownWidth()).toBe('360px');
  });

  it('keeps room for a docked open timeline, and gives it back when the timeline closes', async () => {
    (window as { innerWidth: number }).innerWidth = 1440;
    timelineSaved = true;
    await start();
    expect(q('.tl-dock[data-mode="docked"][data-open="true"]')).not.toBeNull();
    expect(handle()!.getAttribute('aria-valuemax')).toBe('368');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: !navigator.platform.startsWith('Mac'), metaKey: navigator.platform.startsWith('Mac'), bubbles: true })); });
    await settle();
    expect(handle()!.getAttribute('aria-valuemax')).toBe('480');
  });
});
