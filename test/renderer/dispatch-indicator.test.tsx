import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import path from 'node:path';
import { DepartmentDispatches, HelpersBlock } from '../../src/renderer/DispatchIndicator';
import { dispatchItemOf } from '../../src/renderer/process-lines';
import { OrgChart, type OrgChartProps } from '../../src/renderer/OrgChart';
import { SidePanel } from '../../src/renderer/SidePanel';
import { Toasts } from '../../src/renderer/Toasts';
import { readOrgChart } from '../../src/main/hq/org-chart';
import type { Dispatch, OrgChartLive } from '../../src/shared/types';
import { heldOf } from './held';

const NOW = Date.parse('2026-11-18T10:10:00Z');
const at = (s: number): string => new Date(NOW - s * 1000).toISOString();
const d = (id: string, patch: Partial<Dispatch> = {}): Dispatch => ({
  id, agent: 'max', departmentId: 'engineering', name: 'Max', description: 'Fix the CI', background: true, state: 'running',
  startedAt: at(125), lastActivityAt: at(5), endedAt: null, ...patch,
});
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The visible text: without the tooltips and what each row shows only in a wide panel. */
const text = (html: string): string => html.replace(/<span id="[^"]*" role="tooltip".*?<\/span><\/span><\/span>/g, '').replace(/<[^>]+>/g, '');

describe('DepartmentDispatches (side panel lines)', () => {
  it('running: the pulsing dot, the words and the elapsed time as real text', () => {
    const h = renderToStaticMarkup(<DepartmentDispatches dispatches={[d('a')]} name="Max" cosName="Ada" />);
    expect(h).toContain('aria-label="Tasks dispatched to Max"');
    expect(h).toContain('ds-status-mark--working'); // the pulsing mark
    expect(text(h)).toBe('Fix the CIWorking, 2 min 5 s');
    expect(h).toContain('ds-dispatch-row__button'); // the line is a button: a click or Enter opens the full view
    expect(h).not.toContain('aria-expanded');
  });
  it('done: a static mark (no pulse) and the duration', () => {
    const h = renderToStaticMarkup(<DepartmentDispatches dispatches={[d('a', { state: 'done', endedAt: at(30), startedAt: at(105) })]} name="Max" cosName="Ada" />);
    expect(h).not.toContain('ds-status-mark--working');
    expect(h).toContain('ds-dispatch-row--done');
    expect(text(h)).toBe('Fix the CIDone, 1 min 15 s');
  });
  it('two in parallel: one line each, oldest first', () => {
    const h = renderToStaticMarkup(<DepartmentDispatches dispatches={[d('b', { description: 'Newer', startedAt: at(20) }), d('a')]} name="Max" cosName="Ada" />);
    expect((h.match(/<li /g) ?? []).length).toBe(2);
    expect(text(h)).toBe('Fix the CIWorking, 2 min 5 sNewerWorking, 20 s');
  });
  it('unknown: "From the last run" and no time', () => {
    const h = renderToStaticMarkup(<DepartmentDispatches dispatches={[d('a', { state: 'unknown' })]} name="Max" cosName="Ada" />);
    // No time: the row leaves the time out (the item's `time` is undefined).
    expect(text(h).replace('?', '')).toBe('Fix the CIFrom the last run');
    expect(h).toContain('ds-dispatch-row--unknown');
  });
  it('an unknown time is undefined, not an empty string', () => {
    expect(dispatchItemOf(d('a', { state: 'unknown' }), Date.now(), 'Ada').time).toBeUndefined();
  });
  it('nothing for no dispatches', () => {
    expect(renderToStaticMarkup(<DepartmentDispatches dispatches={[]} name="Max" cosName="Ada" />)).toBe('');
  });
});

const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), new Date('2026-11-18T10:42:00'));
const noop = () => undefined;
const live: OrgChartLive = {
  cos: { busy: true, handoffsWaiting: 0 },
  departments: {
    engineering: { running: true, openTabId: 't1', handingOver: false, handoffWaiting: false },
    'design-brand': { running: false, openTabId: null, handingOver: false, handoffWaiting: true },
  },
};
const props = (over: Partial<OrgChartProps> = {}): OrgChartProps => ({
  chart, live, cosName: 'Ada', orgPath: '/hq', waitingCount: 2, roles: { engineering: 'Engineering', 'design-brand': 'Design and brand' }, tabs: [], askFixPending: false,
  onAskFix: noop, onCos: noop, onCeo: noop, onDepartment: noop, onChat: noop, ...over,
});
const html = (over: Partial<OrgChartProps> = {}) => renderToStaticMarkup(<OrgChart {...props(over)} />);

describe('the org chart node', () => {
  const label = (h: string, id: string): string => h.match(new RegExp(`aria-label="([^"]*)"[^>]*data-node-id="${id}"`))?.[1] ?? '';
  it('shows the dispatch on the department node, in its accessible name, instead of the other statuses', () => {
    const h = html({ dispatches: [d('a')] });
    expect(label(h, 'engineering')).toBe('Max, Engineering, Opus, Fix the CI, 2 min 5 s. Helpers: reader, worker, Sonnet.');
    expect(h).toContain('<span class="ds-status-mark__label">Fix the CI, 2 min 5 s</span>');
  });
  it('two tasks for one department: "2 tasks working" in the name and on the line', () => {
    const h = html({ dispatches: [d('a'), d('b', { description: 'Other', startedAt: at(30) })] });
    expect(label(h, 'engineering')).toContain('Max, Engineering, Opus, 2 tasks working, 2 min 5 s.');
    expect(h).toContain('<span class="ds-status-mark__label">2 tasks working, 2 min 5 s</span>');
  });
  it('agent file missing comes first', () => {
    const broken = { ...chart, departments: [{ ...chart.departments[0], agentFile: { found: false, name: null, model: null } }, chart.departments[1]] };
    const h = html({ chart: broken, dispatches: [d('a')] });
    expect(label(h, 'engineering')).toContain('Max, Engineering, Opus, Agent file missing');
    expect(label(h, 'engineering')).not.toContain('Fix the CI');
  });
  it('a department without a dispatch keeps its own status (handoff waiting)', () => {
    const h = html({ dispatches: [d('a')] });
    expect(label(h, 'design-brand')).toBe('Lena, Design and brand, Opus, Handoff waiting. Helpers: reader, Sonnet.');
  });
  it('helpers show only on the chief of staff node, never as a department', () => {
    const helper = d('h', { departmentId: null, agent: 'reader', name: 'reader', description: 'Read logs', startedAt: at(20) });
    const h = html({ dispatches: [helper] });
    expect(label(h, 'cos')).toBe('Ada, Chief of staff, Opus, 1 helper working, 20 s. Helpers: reader, worker, Sonnet.');
    expect(h).toContain('<span class="ds-status-mark__label">1 helper working, 20 s</span>');
    expect(label(h, 'engineering')).toContain('Max, Engineering, Opus, Working');
    expect(label(h, 'engineering')).not.toContain('Read logs');
  });
  it('a handoff waiting for the chief of staff has priority over its helpers', () => {
    const helper = d('h', { departmentId: null, agent: 'reader', name: 'reader', startedAt: at(20) });
    const h = html({ dispatches: [helper], live: { ...live, cos: { busy: true, handoffsWaiting: 1 } } });
    expect(label(h, 'cos')).toContain('Ada, Chief of staff, Opus, 1 handoff waiting');
    expect(h).not.toContain('1 helper working');
  });
  it('nothing changes without dispatches', () => {
    expect(html()).toBe(html({ dispatches: [] }));
  });
});

describe('the side panel row', () => {
  const panel = (dispatches: Dispatch[]) =>
    renderToStaticMarkup(
      <SidePanel
        orgId="o1" cosName="Ada" waiting={[]} departments={[{ id: 'engineering', agent: 'max', persona: 'Max', role: 'Engineering' }, { id: 'design-brand', agent: 'lena', persona: 'Lena', role: 'Design and brand' }]}
        tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null}
        onAnswer={noop} onChat={noop} onOpenChart={noop} held={heldOf('o1', [{ id: 'engineering', agent: 'max', persona: 'Max', role: 'Engineering' }, { id: 'design-brand', agent: 'lena', persona: 'Lena', role: 'Design and brand' }])} revealWaiting={0} dispatches={dispatches}
      />,
    );
  it('lists each dispatch under its own department row, none under the others', () => {
    const h = panel([d('a'), d('b', { description: 'Other' }), d('c', { departmentId: 'design-brand', name: 'Lena', description: 'Draw', state: 'done', endedAt: at(3), startedAt: at(40) })]);
    expect((h.match(/class="ds-dispatch-list"/g) ?? []).length).toBe(2);
    expect(h).toContain('aria-label="Tasks dispatched to Max"');
    expect(h).toContain('aria-label="Tasks dispatched to Lena"');
    expect(h).toContain('Fix the CI');
    expect(h).toContain('Other');
    expect(h).toContain('aria-label="Draw. Done"');
  });
  it('helpers are not a department row: they get the chief of staff block at the top, outside the sections', () => {
    const h = panel([d('h', { departmentId: null, agent: 'reader', name: 'reader', description: 'Read logs' })]);
    expect(h).not.toContain('aria-label="Tasks dispatched to');
    expect(h).toContain('Ada: 1 at work');
    expect(h.indexOf('ds-helpers')).toBeLessThan(h.indexOf('Waiting on you'));
    expect(h).toContain('Read logs');
  });
});

describe('the toast button', () => {
  it('a toast with an action has a real button named by the action label; a plain one has none', () => {
    const h = renderToStaticMarkup(
      <Toasts
        notices={[{ id: 1, orgId: 'o1', text: 'Max finished: Fix the CI', action: { kind: 'focus-cos', label: "Open Ada's thread" } }, { id: 2, orgId: 'o1', text: 'Plain' }]}
        onDone={noop}
        onAction={noop}
      />,
    );
    expect(h).toContain('Max finished: Fix the CI');
    // The action is the package toast's own button, named by its label; the plain toast has none (and no dismiss button).
    expect(h).toContain('Open Ada&#x27;s thread');
    // The action button and the whole-toast open button (both named by the label).
    expect((h.match(/<button/g) ?? []).length).toBe(2);
    expect(h).toContain('Plain');
  });
});

describe('HelpersBlock (chief of staff helpers in the side panel)', () => {
  const helper = (id: string, patch: Partial<Dispatch> = {}): Dispatch => d(id, { agent: 'reader', departmentId: null, name: 'reader', description: 'Read the app code', ...patch });
  it('says how many helpers work, under the configured chief of staff name, with one summary each', () => {
    const h = renderToStaticMarkup(<HelpersBlock cosName="Ada" dispatches={[helper('a', { latest: 'Reading logs.md' }), helper('b', { description: 'Write a record' })]} />);
    expect(h).toContain('Ada: 2 at work');
    expect(h).toContain('aria-label="Read the app code. Working, Reader"');
    expect(h).toContain('<span class="ds-process__now">Now: Reading logs.md</span>');
    expect(text(h)).toContain('Write a recordWorking, 2 min 5 s');
    expect(h).toContain('role="status"');
  });
  it('shows a helper that just ended, not one that ended long ago, and a department dispatch never', () => {
    const justEnded = helper('a', { state: 'failed', endedAt: at(2) });
    const h = renderToStaticMarkup(<HelpersBlock cosName="Ada" dispatches={[justEnded, helper('b', { state: 'done', endedAt: at(60) }), d('c')]} />);
    expect(h).toContain('Ada: finished');
    expect(h).toContain('aria-label="Read the app code. Failed, Reader"');
    expect(text(h)).not.toContain('Fix the CI');
  });
  it('renders nothing when no helper runs or just ended', () => {
    expect(renderToStaticMarkup(<HelpersBlock cosName="Ada" dispatches={[d('c'), helper('a', { state: 'done', endedAt: at(60) })]} />)).toBe('');
  });
});
