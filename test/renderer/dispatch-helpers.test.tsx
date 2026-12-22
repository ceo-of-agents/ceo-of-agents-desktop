// @vitest-environment jsdom
// The helpers of a dispatched agent: the pure rules, and the three views that draw the one HelperList.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DispatchFocus } from '../../src/renderer/DispatchFocus';
import { DepartmentDispatches } from '../../src/renderer/DispatchIndicator';
import { HELPER_QUIET_MS, dispatchPanelWords, dispatchQuietText, dispatchesToAck, helperLine, isLive, syncAckMemory, type AckContext } from '../../src/renderer/dispatch-logic';
import { OrgChart, type OrgChartProps } from '../../src/renderer/OrgChart';
import { readOrgChart } from '../../src/main/hq/org-chart';
import type { Dispatch, DispatchHelper } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-11-18T10:10:00Z');
const at = (s: number): string => new Date(NOW - s * 1000).toISOString();
const h = (id: string, patch: Partial<DispatchHelper> = {}): DispatchHelper => ({
  id, agent: 'max-reader', model: 'haiku', description: 'Read the logs', background: false, startedAt: at(70), lastActivityAt: at(5), ...patch,
});
const d = (id: string, patch: Partial<Dispatch> = {}): Dispatch => ({
  id, agent: 'max', departmentId: 'engineering', name: 'Max', description: 'Fix the CI', background: true, state: 'running',
  startedAt: at(125), lastActivityAt: at(5), endedAt: null, ...patch,
});
const byRow = (patch: Partial<Dispatch> = {}): Dispatch => d('b', { agent: 'worker', model: 'claude-haiku-4-5-20251001', by: { threadId: 'tab:t1', departmentId: 'engineering', name: 'Max' }, ...patch });
const two = [h('h1', { latest: 'Reading ci.yml' }), h('h2', { agent: 'max-worker', model: 'claude-sonnet-4-5-20250929', latest: 'Running the tests' })];

describe('helperLine', () => {
  it('drops the dispatch agent prefix from the type, else keeps the full name', () => {
    expect(helperLine(h('a'), 'max', NOW).type).toBe('reader');
    expect(helperLine(h('a', { agent: 'general-purpose' }), 'max', NOW).type).toBe('general-purpose');
    expect(helperLine(h('a', { agent: 'maxine' }), 'max', NOW).type).toBe('maxine');
  });
  it('labels an alias and a full model id, and nothing when unknown', () => {
    expect(helperLine(h('a'), 'max', NOW).model).toBe('Haiku');
    expect(helperLine(h('a', { model: 'claude-haiku-4-5-20251001' }), 'max', NOW).model).toBe('Haiku 4.5');
    expect(helperLine(h('a', { model: undefined }), 'max', NOW).model).toBe('');
  });
  it('the step is the latest line, else the description, else nothing', () => {
    expect(helperLine(h('a', { latest: 'Reading ci.yml' }), 'max', NOW).step).toBe('Reading ci.yml');
    expect(helperLine(h('a'), 'max', NOW).step).toBe('Read the logs');
    expect(helperLine(h('a', { description: '' }), 'max', NOW).step).toBe('');
    expect(helperLine(h('a'), 'max', NOW).time).toBe('1 min 10 s');
  });
  it('is quiet from the threshold on, not before, in whole minutes', () => {
    const since = (ms: number) => helperLine(h('a', { lastActivityAt: new Date(NOW - ms).toISOString() }), 'max', NOW).quiet;
    expect(since(HELPER_QUIET_MS - 1000)).toBeNull();
    expect(since(HELPER_QUIET_MS)).toBe('May be stuck: 12 min quiet');
    expect(since(HELPER_QUIET_MS + 59_000)).toBe('May be stuck: 12 min quiet');
  });
});

describe('a dispatch with helpers is not seen yet', () => {
  const ctx: AckContext = { visibleThread: 'cos', windowFocused: true, threadBusy: false, nowMs: NOW };
  const ended = d('a', { state: 'done', endedAt: at(60) });
  it('is never acked while helpers run, and acked normally once they are gone', () => {
    expect(isLive({ ...ended, helpers: two })).toBe(true);
    expect(dispatchesToAck([{ ...ended, helpers: two }], ctx)).toEqual([]);
    expect(dispatchesToAck([ended], ctx)).toEqual(['a']);
  });
  it('forgets its ack state like a running one', () => {
    const firstSeen = new Map([['a', 1]]);
    const acked = new Set(['a']);
    syncAckMemory([{ ...ended, helpers: two }], firstSeen, acked, NOW);
    expect(acked.size).toBe(0);
    expect(firstSeen.size).toBe(0);
    syncAckMemory([ended], firstSeen, acked, NOW);
    expect(firstSeen.get('a')).toBe(NOW);
  });
});

describe('rows made in a department chat', () => {
  it('say their model', () => {
    expect(dispatchPanelWords(byRow())).toBe('Working: → worker (Haiku 4.5) Fix the CI');
    expect(dispatchPanelWords(byRow({ model: undefined }))).toBe('Working: → worker Fix the CI');
  });
  it('are possibly stuck only when running, silent and without an active helper of their own', () => {
    const silent = { lastActivityAt: at(14 * 60) };
    expect(dispatchQuietText(byRow(silent), NOW)).toBe('May be stuck: 14 min quiet');
    expect(dispatchQuietText(byRow({ ...silent, state: 'done' }), NOW)).toBeNull();
    expect(dispatchQuietText(byRow({ ...silent, helpers: [h('x')] }), NOW)).toBeNull();
    expect(dispatchQuietText(d('a', silent), NOW)).toBeNull();
  });
});

let host: HTMLDivElement;
let root: Root;
const render = (el: React.ReactElement) => act(() => root.render(el));
const items = (scope: ParentNode = document) => Array.from(scope.querySelectorAll('.helper-list__item'));
const stepsOf = (scope?: ParentNode) => items(scope).map((li) => li.querySelector('.helper-list__step')?.textContent);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelectorAll('.ds-work-sheet-layer').forEach((x) => x.remove());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the side panel', () => {
  const panel = (list: Dispatch[]) => <DepartmentDispatches dispatches={list} name="Max" cosName="Ada" />;
  it('lists parallel helpers right under their dispatch, each with its own step, and drops a finished one', () => {
    render(panel([d('a', { helpers: two }), d('c', { description: 'Later', startedAt: at(10) })]));
    expect(host.querySelectorAll('.ds-dispatch-list')).toHaveLength(1);
    const lines = Array.from(host.querySelectorAll('.ds-dispatch-row'));
    expect(lines.map((x) => !!x.querySelector('.helper-list'))).toEqual([true, false]);
    expect(host.querySelector('.helper-list')?.getAttribute('aria-label')).toBe('Helpers of Max');
    expect(stepsOf()).toEqual(['Reading ci.yml', 'Running the tests']);
    expect(items()[0].textContent).toBe('reader Haiku 1 min 10 sReading ci.yml');
    expect(items()[0].querySelector('button, a, [tabindex]')).toBeNull();
    // A line that goes closes its space first, then leaves the page.
    render(panel([d('a', { helpers: [two[1]] })]));
    act(() => void vi.advanceTimersByTime(1000));
    expect(stepsOf()).toEqual(['Running the tests']);
    render(panel([d('a')]));
    act(() => void vi.advanceTimersByTime(1000));
    expect(host.querySelector('.helper-list')).toBeNull();
  });
  it('ticks for an ended dispatch with helpers and flags one that turns silent', () => {
    render(panel([d('a', { state: 'done', endedAt: at(3), helpers: [h('h1', { lastActivityAt: at(12 * 60 - 2) })] })]));
    expect(host.querySelector('.ds-chip')).toBeNull();
    act(() => void vi.advanceTimersByTime(3000));
    expect(items()[0].querySelector('.ds-chip--warning')?.textContent).toBe('May be stuck: 12 min quiet');
    expect(items()[0].querySelector('.ds-status-mark--waiting')).not.toBeNull();
  });
  it('flags a silent sub-agent of a department chat under its row', () => {
    render(panel([byRow({ lastActivityAt: at(13 * 60) })]));
    expect(host.querySelector('.ds-dispatch-row .quiet-note')?.textContent).toBe('May be stuck: 13 min quiet');
  });
  it('without helpers is the one package list, as before', () => {
    const out = renderToStaticMarkup(panel([d('a'), d('c', { startedAt: at(10) })]));
    expect(out.match(/<ul /g)).toHaveLength(1);
    expect(out.startsWith('<ul ')).toBe(true);
    expect(out).not.toContain('helper-list');
    expect(out).not.toContain('quiet-note');
  });
});

describe('the running work sheet', () => {
  const sheet = (x: Dispatch) => <DispatchFocus open dispatch={x} onClose={() => undefined} />;
  const fact = (dt: string) => Array.from(document.querySelectorAll('.ds-work-sheet__fact')).find((x) => x.querySelector('dt')?.textContent === dt)?.querySelector('dd');
  it('has a Helpers fact, also once the dispatch has ended, and none without helpers', () => {
    render(sheet(d('a', { state: 'done', endedAt: at(3), helpers: two })));
    expect(stepsOf(fact('Helpers')!)).toEqual(['Reading ci.yml', 'Running the tests']);
    render(sheet(d('a', { helpers: [two[0]] })));
    expect(stepsOf(fact('Helpers')!)).toEqual(['Reading ci.yml']);
    render(sheet(d('a')));
    expect(fact('Helpers')).toBeUndefined();
    expect(fact('Model')).toBeUndefined();
  });
  it('shows the model and the hint of a department chat sub-agent', () => {
    render(sheet(byRow({ lastActivityAt: at(13 * 60) })));
    expect(fact('Model')?.textContent).toBe('Haiku 4.5');
    expect(fact('State')?.textContent).toBe('WorkingMay be stuck: 13 min quiet');
  });
});

describe('the org chart tooltip', () => {
  const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), new Date('2026-11-18T10:42:00'));
  const noop = () => undefined;
  const props: OrgChartProps = {
    chart, live: { cos: { busy: false, handoffsWaiting: 0 }, departments: {} }, cosName: 'Ada', orgPath: '/hq', waitingCount: 0, roles: {}, tabs: [], askFixPending: false,
    onAskFix: noop, onCos: noop, onCeo: noop, onDepartment: noop, onChat: noop,
  };
  const tipLists = () => Array.from(document.querySelectorAll('[role="tooltip"] .helper-list'));
  const view = (list: Dispatch[]) => <OrgChart {...props} dispatches={list} />;
  it('lists the helpers under the dispatch line, and only while there are some', () => {
    render(view([d('a', { helpers: two })]));
    expect(tipLists()).toHaveLength(1);
    expect(stepsOf(tipLists()[0])).toEqual(['Reading ci.yml', 'Running the tests']);
    expect(tipLists()[0].parentElement?.textContent).toContain('Working: Fix the CI');
    render(view([d('a', { helpers: [two[1]] })]));
    expect(stepsOf(tipLists()[0])).toEqual(['Running the tests']);
    render(view([d('a')]));
    expect(tipLists()).toHaveLength(0);
  });
  it('flags a silent sub-agent of a department chat', () => {
    render(view([byRow({ lastActivityAt: at(13 * 60) })]));
    expect(document.querySelector('[role="tooltip"] .quiet-note')?.textContent).toBe('May be stuck: 13 min quiet');
  });
});
