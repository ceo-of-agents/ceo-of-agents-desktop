// @vitest-environment jsdom
// The org rail's list scrolls on its own, outside the bottom group; a fade attribute follows the scroll position.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Sidebar } from '../../src/renderer/Sidebar';
import type { OrgSummary } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = (): void => undefined;
const orgs = (n: number): OrgSummary[] => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, name: `Org ${i}`, available: true, waitingCount: 0 } as OrgSummary));
let host: HTMLDivElement;
let root: Root;
const mount = (n: number) =>
  act(() => root.render(<Sidebar orgs={orgs(n)} activeOrgId="o0" onSelect={noop} onAdd={noop} onCreate={noop} onSettings={noop} onAbout={noop} onSkills={noop} onSetIcon={noop} onRemoveIcon={noop} />));
const list = () => host.querySelector<HTMLElement>('.sidebar-orgs')!;
const fake = (el: HTMLElement, v: { scrollHeight: number; clientHeight: number; scrollTop: number }) => {
  for (const [k, val] of Object.entries(v)) Object.defineProperty(el, k, { configurable: true, writable: true, value: val });
};
const scroll = () => act(() => void list().dispatchEvent(new Event('scroll', { bubbles: true })));

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Sidebar: scrolling org list', () => {
  it('keeps the list and the bottom group as siblings, the bottom group outside the scroll container', () => {
    mount(24);
    const bottom = host.querySelector('.sidebar-bottom')!;
    expect(bottom.parentElement).toBe(list().parentElement);
    expect(list().contains(bottom)).toBe(false);
    expect(list().nextElementSibling).toBe(bottom);
    expect(bottom.querySelector('hr.sidebar-divider')).not.toBeNull();
    expect(bottom.querySelector('.app-identity')).not.toBeNull();
    expect(list().querySelector('.rail-marker')).not.toBeNull();
  });
  it('shows the fade only while more tiles wait below', () => {
    mount(24);
    expect(list().hasAttribute('data-fade-bottom')).toBe(false); // jsdom: nothing overflows
    fake(list(), { scrollHeight: 1200, clientHeight: 400, scrollTop: 0 });
    scroll();
    expect(list().getAttribute('data-fade-bottom')).toBe('true');
    fake(list(), { scrollHeight: 1200, clientHeight: 400, scrollTop: 400 });
    scroll();
    expect(list().getAttribute('data-fade-bottom')).toBe('true');
    fake(list(), { scrollHeight: 1200, clientHeight: 400, scrollTop: 799.5 });
    scroll();
    expect(list().hasAttribute('data-fade-bottom')).toBe(false);
  });
  it('re-measures when the org count changes', () => {
    mount(3);
    fake(list(), { scrollHeight: 1200, clientHeight: 400, scrollTop: 0 });
    mount(24);
    expect(list().getAttribute('data-fade-bottom')).toBe('true');
    fake(list(), { scrollHeight: 300, clientHeight: 400, scrollTop: 0 });
    mount(2);
    expect(list().hasAttribute('data-fade-bottom')).toBe(false);
  });
});
