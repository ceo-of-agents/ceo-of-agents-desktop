// @vitest-environment jsdom
// The side panel's department rows: an org switch swaps the whole list at once, the fold does not touch them,
// an empty list says so, and the panel never scrolls sideways.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidePanel } from '../../src/renderer/SidePanel';
import { LooksContext } from '../../src/renderer/look-context';
import { CUSTOM_DEFAULT, resolveLook, type ResolvedLook } from '../../src/shared/looks';
import type { Department } from '../../src/shared/types';
import { heldOf } from './held';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
const dept = (id: string, persona: string): Department => ({ id, agent: id, persona, role: id });
const lookOf = (name: string): ResolvedLook => resolveLook({ subject: 'department', name, entry: { colour: 'pink' }, roleDefault: CUSTOM_DEFAULT, picture: null });
const looksFor = (deps: Department[]) => Object.fromEntries(deps.map((d) => [d.id, lookOf(d.persona)]));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const panel = (orgId: string, departments: Department[], extra: { unreadable?: boolean; onChat?: (a: string) => void; onOpenSchedule?: (id: string) => void; onOpenSkills?: (id: string) => void } = {}) => (
  <LooksContext.Provider value={{ orgId, openLook: noop }}>
    <SidePanel orgId={orgId} cosName="Ada" waiting={[]} departments={departments} orgUnreadable={extra.unreadable} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null} onAnswer={noop} onChat={extra.onChat ?? noop} onOpenChart={noop} onOpenSchedule={extra.onOpenSchedule} onOpenSkills={extra.onOpenSkills} held={heldOf(orgId, departments, looksFor(departments))} revealWaiting={0} />
  </LooksContext.Provider>
);
const render = (node: React.ReactNode) => act(() => root.render(node));
const rows = () => [...host.querySelectorAll<HTMLElement>('.ds-dept-row')];
const names = () => rows().map((r) => r.querySelector('.ds-dept-row__name')?.textContent ?? '');

describe('department rows', () => {
  it('an org switch swaps the whole list at once: every row of the next org is there in the same render, none enters one by one', () => {
    render(panel('one', [dept('a', 'Max'), dept('b', 'Lena')]));
    render(panel('two', [dept('c', 'Nora'), dept('d', 'Otto'), dept('e', 'Pia')]));
    expect(names().join('|')).toBe('Nora|Otto|Pia');
    expect(host.querySelectorAll('.ds-enter')).toHaveLength(0);
    expect(host.querySelector('.dept-swap')).toBeNull(); // no fade of its own
    render(panel('one', [dept('a', 'Max'), dept('b', 'Lena')]));
    expect(names().join('|')).toBe('Max|Lena');
    expect(host.querySelectorAll('.ds-enter')).toHaveLength(0);
  });

  it('a render that changes nothing (a fold, a state change elsewhere) does not reach the rows', () => {
    const deps = [dept('a', 'Max'), dept('b', 'Lena')];
    render(panel('one', deps));
    const mutations: MutationRecord[] = [];
    const obs = new MutationObserver((m) => mutations.push(...m));
    obs.observe(host.querySelector('.ds-departments')!.querySelector('ul')!, { subtree: true, childList: true, attributes: true, characterData: true });
    // Fold the section closed and open again: the rows are not rebuilt.
    const toggle = host.querySelectorAll<HTMLButtonElement>('.ds-section-head__toggle')[1];
    act(() => toggle.click());
    act(() => toggle.click());
    render(panel('one', deps));
    obs.takeRecords();
    expect(mutations).toEqual([]);
    expect(rows()).toHaveLength(2);
  });

  it('says so when the org has no department (the empty text shows)', () => {
    render(panel('one', []));
    expect(host.querySelector('.ds-departments__empty')?.textContent).toBeTruthy();
    expect(host.querySelector('.ds-dept-row')).toBeNull();
  });

  it('shows the three icons at rest, in the order scheduled, skills, chat, each on the latest handler', () => {
    const calls: string[] = [];
    const handlers = (n: string) => ({ onOpenSchedule: (id: string) => calls.push(`${n}:schedule:${id}`), onOpenSkills: (id: string) => calls.push(`${n}:skills:${id}`), onChat: (a: string) => calls.push(`${n}:chat:${a}`) });
    render(panel('one', [dept('a', 'Max')], handlers('first')));
    render(panel('one', [dept('a', 'Max')], handlers('second')));
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.ds-dept-row button[aria-label*=": "]')].filter((b) => !b.getAttribute('aria-label')!.startsWith('Change look'));
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Scheduled: Max', 'Skills: Max', 'Chat: Max']);
    expect(buttons.map((b) => b.textContent)).toEqual(['', '', '']);
    for (const b of buttons) act(() => b.click());
    expect(calls).toEqual(['second:schedule:a', 'second:skills:a', 'second:chat:a']);
  });

  it('draws the clock again when the section goes on or off, and no number on it', () => {
    const deps = [dept('a', 'Max')];
    const clock = () => host.querySelector('.ds-dept-row button[aria-label="Scheduled: Max"]');
    render(panel('one', deps));
    expect(clock()).toBeNull();
    render(panel('one', deps, { onOpenSchedule: () => undefined }));
    expect(clock()!.textContent).toBe('');
    render(panel('one', deps));
    expect(clock()).toBeNull();
  });

  it('a click on Chat reaches the latest handler', () => {
    const calls: string[] = [];
    render(panel('one', [dept('a', 'Max')], { onChat: (a) => calls.push(`first:${a}`) }));
    render(panel('one', [dept('a', 'Max')], { onChat: (a) => calls.push(`second:${a}`) }));
    act(() => host.querySelector<HTMLButtonElement>('.ds-dept-row button[aria-label="Chat: Max"]')!.click());
    expect(calls).toEqual(['second:a']);
  });
});

describe('side panel styles', () => {
  it('the panel never scrolls sideways', () => {
    const css = readFileSync(join(__dirname, '../../src/renderer/styles/panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\.side-panel\s*\{[^}]*overflow-x:\s*clip/);
    expect(css).not.toContain('.dept-swap');
  });
});
