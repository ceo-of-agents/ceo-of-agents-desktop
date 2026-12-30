// @vitest-environment jsdom
// Opening a `{wait}` group heading, mounted in App: always its own detail, never a stream.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { pendingStore } from '../../src/renderer/pending-send';
import { resetHeldDepartments } from '../../src/renderer/side-departments';
import { startWaitingAction } from '../../src/renderer/waiting-actions';
import type { AppEvent, OrgSummary, OrgView, ThreadEntry, WaitingItem } from '../../src/shared/types';
import type { StreamsInfo } from '../../src/shared/streams';
import { infoOf, stream, waitingItem } from './streams-sample';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const orgs: OrgSummary[] = ['o1', 'o2'].map((id) => ({ id, path: `/${id}`, name: id, cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null }));
const head = (patch: Partial<WaitingItem> = {}) => waitingItem('LUM-A9', { action: 'wait', title: 'Beta launch', due: '2026-03', since: '2026-03-10', ...patch });
const kids = (slug?: string) => [
  waitingItem('LUM-A10', { parent: 'LUM-A9', ...(slug ? { stream: slug } : {}) }),
  waitingItem('LUM-A11', { parent: 'LUM-A9', due: '2027-01-08', ...(slug ? { stream: slug } : {}) }),
];
let waiting: WaitingItem[];
const viewOf = (org: OrgSummary): OrgView => ({ org, departments: [], waiting: org.id === 'o1' ? waiting : [], frameworkVersion: null, codePrefix: 'LUM', scheduledProblems: [], hasStreams: true });
const entries: ThreadEntry[] = [{ id: 'e1', kind: 'assistant', author: 'Ada', text: 'See LUM-A9 and [the launch](coa:item/LUM-A9).', time: '2026-12-14T09:00:00' }];

let host: HTMLDivElement;
let root: Root;
let listeners: Array<(e: AppEvent) => void> = [];
let infos: Record<string, StreamsInfo>;

const api: Record<string, unknown> = {
  listOrgs: async () => ({ orgs, activeOrgId: 'o1' }),
  activateOrg: async (id: string) => viewOf(orgs.find((o) => o.id === id)!),
  getThread: async (orgId: string, threadId: string) => ({ orgId, threadId, busy: false, handoffsWaiting: 0, title: '', speaker: '', entries, streaming: '' }),
  getOrgChart: async () => new Promise(() => undefined),
  listTabs: async () => [],
  getDispatches: async () => [],
  getTips: async () => null,
  send: async () => undefined,
  onEvent: (l: (e: AppEvent) => void) => {
    listeners.push(l);
    return () => { listeners = listeners.filter((x) => x !== l); };
  },
  getStreams: async (id: string) => infos[id],
  getStream: async (_org: string, slug: string) => ({ ok: true, stream: { ...stream(slug, 'Flour', '2026-12-20'), events: [], topics: [] } }),
  getChapters: async () => ({ cards: [], backfillChapters: [], backfill: { status: 'none' }, dismissed: true, periods: { summaries: {}, problems: [] } }),
};

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const wait = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const settle = () => wait();
const exit = () => wait(600);
const click = async (el: Element) => {
  await act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); });
  await settle();
};
const emit = async (e: AppEvent) => {
  await act(async () => { for (const l of [...listeners]) l(e); });
  await settle();
};
const key = (k: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

const card = () => all<HTMLButtonElement>('.ds-waiting-card__title-button').find((b) => b.textContent!.includes('Beta launch'))!;
// The message names the group twice: by its code (shown as its title) and by a title link.
const chatCode = () => all<HTMLButtonElement>('button.item-code')[0];
const chatLink = () => all<HTMLButtonElement>('button.item-code')[1];
const detail = () => q('.ds-dialog');
const detailRows = () => all('[data-group-item]').map((e) => e.getAttribute('data-group-item'));
const closeButton = () => q<HTMLButtonElement>('.ds-dialog__close')!;
const view = () => q('.stream-view');
const focusView = () => q('.ds-focus-view');
const slide = () => q('[aria-roledescription="slide"]')?.getAttribute('aria-label');

let mounted = false;
async function start(items: WaitingItem[] = [head(), ...kids()]) {
  waiting = items;
  listeners = [];
  infos = { o1: infoOf([stream('flour', 'Flour'), stream('shop', 'Second shop')]), o2: infoOf([]) };
  vi.stubGlobal('coa', new Proxy(api, { get: (t, k: string) => t[k] ?? (async () => null) }));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  // jsdom has neither.
  Object.assign(Element.prototype, { scrollTo: () => undefined, scrollIntoView: () => undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  mounted = true;
  await settle();
}
afterEach(async () => {
  if (mounted) await act(async () => root.unmount());
  mounted = false;
  resetHeldDepartments();
  pendingStore.clear();
  document.body.innerHTML = '';
  globalThis.localStorage?.clear?.();
  vi.unstubAllGlobals();
});

const ENTRIES: Array<[string, () => HTMLElement]> = [['the card', card], ['a code in chat', chatCode], ['a title link', chatLink]];

describe('the detail of a group', () => {
  for (const [name, opener] of ENTRIES) {
    it(`opens from ${name}; Escape returns the focus there`, async () => {
      await start();
      const el = opener();
      await click(el);
      expect(focusView()).toBeNull();
      expect(view()).toBeNull();
      expect(document.getElementById(detail()!.getAttribute('aria-labelledby')!)!.textContent).toBe('Beta launch');
      expect(document.activeElement).toBe(closeButton());
      await key('Escape');
      await exit();
      expect(detail()).toBeNull();
      expect(document.activeElement).toBe(el);
    });
  }

  it('the close button returns the focus too', async () => {
    await start();
    const el = card();
    await click(el);
    await click(closeButton());
    await exit();
    expect(detail()).toBeNull();
    expect(document.activeElement).toBe(el);
  });

  it('says when it is due and lists its items; an empty text leaves no paragraph', async () => {
    await start();
    await click(card());
    expect(q('.group-detail__when')!.textContent).toMatch(/^Due Mar 2026.*waiting since/);
    expect(q('.group-detail__text')).toBeNull();
    expect(q('.group-detail__heading')!.textContent).toBe('2 items below');
    expect(q('[aria-labelledby="' + q('.group-detail__heading')!.id + '"]')!.tagName).toBe('UL');
    expect(detailRows()).toEqual(['LUM-A10', 'LUM-A11']);
    expect(all('.ds-dialog button').map((b) => b.textContent)).not.toContain('Approve');
  });

  it('shows the text under a bold title', async () => {
    await start([head({ text: 'The testers wait for the **build**.' }), ...kids()]);
    await click(card());
    expect(q('.group-detail__text')!.textContent).toBe('The testers wait for the build.');
  });

  it('without a bold title, names itself by its text and repeats nothing', async () => {
    await start([head({ title: undefined, text: 'Ship the beta' }), ...kids()]);
    await click(chatCode());
    expect(q('.ds-dialog__title')!.textContent).toBe('Ship the beta');
    expect(q('.group-detail__text')).toBeNull();
  });

  it('a child opens in the focus view, which then returns the focus to what opened the detail', async () => {
    await start();
    const el = card();
    await click(el);
    await click(q('[data-group-item="LUM-A11"]')!);
    await exit();
    expect(detail()).toBeNull();
    expect(slide()).toContain('Item LUM-A11');
    expect(focusView()!.contains(document.activeElement)).toBe(true);
    await key('Escape');
    await exit();
    expect(focusView()).toBeNull();
    expect(document.activeElement).toBe(el);
  });

  for (const [name, opener] of ENTRIES) {
    it(`opens from ${name} also when all its items are of one open stream`, async () => {
      await start([head(), ...kids('flour')]);
      expect(q('[data-stream-row="flour"]')).not.toBeNull();
      await click(opener());
      expect(detail()).not.toBeNull();
      expect(view()).toBeNull();
      expect(focusView()).toBeNull();
    });
  }

  it('Escape over an open stream closes the detail only and returns the focus; a child keeps "Back to stream"', async () => {
    await start([head(), ...kids('flour')]);
    await click(q('[data-stream-row="flour"]')!);
    const shown = view();
    expect(shown).not.toBeNull();
    const el = card();
    await click(el);
    expect(detail()).not.toBeNull();
    await key('Escape');
    await exit();
    expect(detail()).toBeNull();
    expect(view()).toBe(shown);
    expect(document.activeElement).toBe(el);
    await click(card());
    await click(q('[data-group-item="LUM-A10"]')!);
    expect(focusView()!.textContent).toContain('Back to stream');
  });

  it('Cmd+W acts on the view behind, as with the other dialogs', async () => {
    await start();
    await click(q('[data-stream-row="shop"]')!);
    await click(card());
    await emit({ type: 'menu', command: 'close-tab' });
    expect(view()).toBeNull();
    expect(detail()).not.toBeNull();
  });

  it('leaves answered items out, live, and says when none is left', async () => {
    await start();
    await click(card());
    await act(async () => { q<HTMLElement>('[data-group-item="LUM-A10"]')!.focus(); });
    await act(async () => startWaitingAction('o1', 'LUM-A10', 'done'));
    expect(detailRows()).toEqual(['LUM-A11']);
    // The row that had the focus is gone: Escape still closes the detail.
    expect(detail()!.contains(document.activeElement)).toBe(true);
    await act(async () => startWaitingAction('o1', 'LUM-A11', 'done'));
    expect(detailRows()).toEqual([]);
    expect(q('.group-detail__empty')!.textContent).toBe('Nothing left to answer in this group.');
    await act(async () => pendingStore.undo('o1', 'LUM-A10'));
    expect(detailRows()).toEqual(['LUM-A10']);
  });

  it('closes when the group leaves the list, and does not come back with it', async () => {
    await start();
    await click(card());
    await emit({ type: 'org-view', orgId: 'o1', view: { ...viewOf(orgs[0]), waiting: kids() } });
    await exit();
    expect(detail()).toBeNull();
    await emit({ type: 'org-view', orgId: 'o1', view: viewOf(orgs[0]) });
    expect(detail()).toBeNull();
  });

  it('closes on a change of org', async () => {
    await start();
    await click(card());
    await click(q('.ds-org-rail [aria-label^="o2"]')!);
    await exit();
    expect(detail()).toBeNull();
    await click(q('.ds-org-rail [aria-label^="o1"]')!);
    expect(detail()).toBeNull();
  });
});

describe('what stays as it was', () => {
  it('a child card in a group opens that child', async () => {
    await start();
    await click(q('.ds-waiting-card__group-toggle')!);
    await click(all('.ds-waiting-card__title-button').find((b) => b.textContent!.includes('Item LUM-A11'))!);
    expect(slide()).toContain('Item LUM-A11');
    expect(detail()).toBeNull();
  });

  it('a parent that asks something is not a group', async () => {
    await start([head({ action: 'ok' }), ...kids()]);
    await click(card());
    expect(slide()).toContain('Beta launch');
    expect(view()).toBeNull();
  });

  it('the focus view skips the heading and the panel does not count it', async () => {
    await start();
    expect(q('.ds-waiting-card')!.closest('section')!.querySelector('[aria-label="2 waiting on you"]')).not.toBeNull();
    await emit({ type: 'menu', command: 'focus-waiting' });
    expect(slide()).toMatch(/^1 of 2/);
    await key('ArrowRight');
    await settle();
    expect(slide()).toMatch(/^2 of 2/);
    expect(slide()).not.toContain('Beta launch');
  });
});
