// @vitest-environment jsdom
// The full view of a running-work line in a real DOM: a click on a row opens it with the task, the latest line, who, the state and the elapsed time; Back and Esc close it.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DepartmentDispatches, HelpersBlock } from '../../src/renderer/DispatchIndicator';
import { DispatchFocus } from '../../src/renderer/DispatchFocus';
import type { Dispatch } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-11-19T10:00:00Z');
const at = (s: number): string => new Date(NOW - s * 1000).toISOString();
const d = (id: string, patch: Partial<Dispatch> = {}): Dispatch => ({
  id, agent: 'max', departmentId: 'engineering', name: 'Max', description: 'Fix the failing CI check on the release branch', background: true, state: 'running',
  startedAt: at(125), lastActivityAt: at(5), endedAt: null, latest: 'Running the tests', ...patch,
});
const helper = d('h1', { agent: 'reader', departmentId: null, name: 'reader', description: 'Read the app code, then list what changes', latest: 'Reading Settings.tsx', startedAt: at(25) });
const dept = d('d1');

/** What App does: the panel's rows open the view; the view keeps the last copy seen. */
function Harness({ list }: { list: Dispatch[] }) {
  const [shown, setShown] = useState<Dispatch | null>(null);
  const [open, setOpen] = useState(false);
  const pick = (x: Dispatch) => {
    setShown(x);
    setOpen(true);
  };
  return (
    <>
      <HelpersBlock dispatches={list} cosName="Ada" onOpen={pick} />
      <DepartmentDispatches dispatches={list.filter((x) => x.departmentId === 'engineering')} name="Max" cosName="Ada" onOpen={pick} />
      <DispatchFocus open={open} dispatch={shown} onClose={() => setOpen(false)} />
    </>
  );
}

let host: HTMLDivElement;
let root: Root;
const click = (el: Element) => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const dialog = () => document.querySelector('[role="dialog"]');
const section = (h: string) => Array.from(document.querySelectorAll('.ds-work-sheet section')).find((x) => x.querySelector('h3')?.textContent === h)?.querySelector('p')?.textContent;
const fact = (dt: string) => Array.from(document.querySelectorAll('.ds-work-sheet__fact')).find((x) => x.querySelector('dt')?.textContent === dt)?.querySelector('dd')?.textContent;
const field = (id: string): string | undefined =>
  ({ 'dpf-task': section('Task'), 'dpf-now': section('Now'), 'dpf-who': fact('Who'), 'dpf-state': fact('State'), 'dpf-elapsed': fact('Elapsed') })[id];
const lines = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.ds-dispatch-row__button'));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<Harness list={[helper, dept]} />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelectorAll('.ds-work-sheet-layer').forEach((x) => x.remove());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('DispatchFocus', () => {
  it('a click on a helper row opens the view with its real data', () => {
    expect(dialog()).toBeNull();
    click(lines()[0]);
    expect(dialog()).not.toBeNull();
    expect(field('dpf-task')).toBe('Read the app code, then list what changes');
    expect(field('dpf-now')).toBe('Reading Settings.tsx');
    expect(field('dpf-who')).toBe('reader');
    expect(field('dpf-state')).toBe('Working');
    expect(field('dpf-elapsed')).toBe('25 s');
  });
  it('a click on a department row opens it too', () => {
    click(lines()[1]);
    expect(field('dpf-task')).toBe('Fix the failing CI check on the release branch');
    expect(field('dpf-now')).toBe('Running the tests');
    expect(field('dpf-who')).toBe('Max');
    expect(field('dpf-elapsed')).toBe('2 min 5 s');
  });
  it('never invents progress: an ended task has no latest line', () => {
    act(() => root.render(<Harness list={[d('d2', { state: 'done', endedAt: at(30), startedAt: at(105), latest: 'stale' })]} />));
    act(() => void vi.advanceTimersByTime(1000));
    click(lines().filter((l) => l.textContent?.startsWith('Done'))[0]);
    expect(field('dpf-now')).toBeUndefined();
    expect(field('dpf-state')).toBe('Done');
    expect(field('dpf-elapsed')).toBe('1 min 15 s');
  });
  it('the Back button closes it', () => {
    click(lines()[0]);
    const back = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Back to app'))!;
    click(back);
    act(() => void vi.advanceTimersByTime(200));
    expect(dialog()).toBeNull();
  });
  it('Esc closes it', () => {
    click(lines()[0]);
    act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    act(() => void vi.advanceTimersByTime(200));
    expect(dialog()).toBeNull();
  });
});
