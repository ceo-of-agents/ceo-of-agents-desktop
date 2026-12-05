// @vitest-environment jsdom
// The looks on every surface: org chart nodes (avatars, problem dot, node menu, file-problem note), side panel rows and chat messages.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgChart, type OrgChartProps } from '../../src/renderer/OrgChart';
import { SidePanel } from '../../src/renderer/SidePanel';
import { Entry, type ChatAvatars } from '../../src/renderer/ThreadView';
import { LooksContext } from '../../src/renderer/look-context';
import { preloadIcons } from '../../src/renderer/look-icon';
import { fixLookMessage, fixLooksFileMessage } from '../../src/renderer/logic';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { CUSTOM_DEFAULT, resolveLook, type LooksFileProblem, type LookTarget } from '../../src/shared/looks';
import type { OrgChart as Chart, OrgChartLive, ThreadEntry } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), new Date('2026-11-18T10:42:00'));
const noop = () => undefined;
const live: OrgChartLive = { cos: { busy: false, handoffsWaiting: 0 }, departments: {} };
const props = (chart: Chart, over: Partial<OrgChartProps> = {}): OrgChartProps => ({
  chart, live, cosName: 'Ada', orgPath: '/hq', waitingCount: 0, roles: {}, tabs: [], askFixPending: false,
  onAskFix: noop, onCos: noop, onCeo: noop, onDepartment: noop, onChat: noop, ...over,
});
const withProblem = (chart: Chart, deptIndex: number): Chart => {
  const bad = resolveLook({ subject: 'department', name: 'x', entry: { icon: 'cod', colour: 'steel' }, roleDefault: CUSTOM_DEFAULT, picture: null });
  return { ...chart, departments: chart.departments.map((d, i) => (i === deptIndex ? { ...d, look: bad } : d)) };
};
const withFile = (chart: Chart, fileProblems: LooksFileProblem[]): Chart => ({ ...chart, looks: { ...chart.looks, fileProblems } });

let host: HTMLDivElement;
let root: Root;
const mount = (node: React.ReactNode) => act(() => root.render(node));
beforeAll(() => preloadIcons(['code', 'palette']));
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('org chart', () => {
  it('draws 28 px avatars on every node: two circles and a rounded square per department, each named after its node', () => {
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook: noop }}>
        <OrgChart {...props(base)} />
      </LooksContext.Provider>,
    );
    expect(host.querySelectorAll('.look-avatar.ci.s28').length).toBe(2);
    expect(host.querySelectorAll('.look-avatar.sq.s28').length).toBe(base.departments.length);
    expect(host.querySelector('button[data-look-target="ceo"]')!.getAttribute('aria-label')).toBe('You');
    expect(host.querySelector('button[data-look-target="cos"]')!.getAttribute('aria-label')).toBe('Ada');
    const dept = host.querySelector(`button[data-look-target="${base.departments[0].id}"]`)!;
    expect(dept.getAttribute('aria-label')).toBe(base.departments[0].displayName);
    expect(dept.getAttribute('tabindex')).toBe('-1');
    expect(host.querySelector('.oc-avatar')).toBeNull();
  });

  it('clicking an avatar opens the look of that node and does not open the node', () => {
    const openLook = vi.fn<(t: LookTarget) => void>();
    const onDepartment = vi.fn();
    const onCeo = vi.fn();
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook }}>
        <OrgChart {...props(base, { onDepartment, onCeo })} />
      </LooksContext.Provider>,
    );
    act(() => host.querySelector<HTMLElement>(`button[data-look-target="${base.departments[1].id}"]`)!.click());
    expect(openLook).toHaveBeenLastCalledWith({ kind: 'department', id: base.departments[1].id });
    act(() => host.querySelector<HTMLElement>('button[data-look-target="ceo"]')!.click());
    expect(openLook).toHaveBeenLastCalledWith({ kind: 'ceo' });
    act(() => host.querySelector<HTMLElement>('button[data-look-target="cos"]')!.click());
    expect(openLook).toHaveBeenLastCalledWith({ kind: 'cos' });
    expect(onDepartment).not.toHaveBeenCalled();
    expect(onCeo).not.toHaveBeenCalled();
  });

  it('the node menu has "Change look" for every node, which opens that look', () => {
    const openLook = vi.fn();
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook }}>
        <OrgChart {...props(base)} />
      </LooksContext.Provider>,
    );
    const buttons = host.querySelectorAll<HTMLElement>('.oc-menu-btn');
    expect(buttons.length).toBe(2 + base.departments.length);
    act(() => host.querySelector<HTMLElement>('[data-node="cos"] .oc-menu-btn')!.click());
    const items = [...host.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent);
    expect(items).toEqual(['Change look']);
    act(() => (host.querySelector('[role="menuitem"]') as HTMLElement).click());
    expect(openLook).toHaveBeenCalledWith({ kind: 'cos' });
  });

  it('an entry problem: the tile keeps its fallback with the dot; the menu says what is wrong and offers the ask-fix action; the node stays usable', () => {
    const chart = withProblem(base, 0);
    const onAskFix = vi.fn();
    const onDepartment = vi.fn();
    const openLook = vi.fn();
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook }}>
        <OrgChart {...props(chart, { onAskFix, onDepartment })} />
      </LooksContext.Provider>,
    );
    const node = host.querySelector(`[data-node="dept:${chart.departments[0].id}"]`)!;
    expect(node.querySelector('[data-problem]')).not.toBeNull();
    expect(node.getAttribute('data-inert')).toBeNull();
    expect(node.querySelector('.oc-mark.bang')).toBeNull();
    expect(host.querySelectorAll('[data-problem]').length).toBe(1);
    act(() => node.querySelector<HTMLElement>('.oc-menu-btn')!.click());
    const items = [...host.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent);
    expect(items).toEqual(['Open chat', 'Change look', 'Ask the chief of staff to fix']);
    expect(host.querySelector('.oc-menu-note')!.textContent).toBe('Look problem: unknown icon "cod"');
    act(() => (host.querySelectorAll('[role="menuitem"]')[2] as HTMLElement).click());
    const name = chart.departments[0].displayName;
    expect(onAskFix).toHaveBeenCalledWith(fixLookMessage(name, ['Look problem: unknown icon "cod"']));
  });

  it('a look problem on a department with a missing agent file keeps the orange mark for the agent, not for the look', () => {
    const chart = withProblem({ ...base, departments: base.departments.map((d, i) => (i === 0 ? { ...d, agentFile: { found: false, name: null, model: null } } : d)) }, 0);
    const h = renderToStaticMarkup(
      <LooksContext.Provider value={{ orgId: 'o1', openLook: noop }}>
        <OrgChart {...props(chart)} />
      </LooksContext.Provider>,
    );
    expect((h.match(/oc-mark bang/g) ?? []).length).toBe(1);
    expect(h).toContain('data-problem');
  });

  it('a file problem shows a note under the chart with the ask-fix action; nothing is shown for a file without problems', () => {
    expect(renderToStaticMarkup(<OrgChart {...props(base)} />)).not.toContain('look-note');
    const onAskFix = vi.fn();
    const chart = withFile(base, [{ code: 'invalidYaml', severity: 'problem' }]);
    mount(<OrgChart {...props(chart, { onAskFix })} />);
    const note = host.querySelector('.look-note')!;
    expect(note.className).toContain('attention');
    expect(note.className).not.toContain('soft');
    expect(note.textContent).toContain('The look file company/looks.yaml is not valid YAML, so default looks are shown.');
    expect(note.compareDocumentPosition(host.querySelector('.oc-chart')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    const button = note.querySelector('button')!;
    expect(button.textContent).toBe('Ask the chief of staff to fix');
    act(() => button.click());
    expect(onAskFix).toHaveBeenCalledWith(fixLooksFileMessage(['The look file company/looks.yaml is not valid YAML, so default looks are shown.']));
  });

  it('the old-file note is softer than a problem', () => {
    mount(<OrgChart {...props(withFile(base, [{ code: 'oldFileIgnored', severity: 'note' }]))} />);
    const note = host.querySelector('.look-note')!;
    expect(note.className).toContain('soft');
    expect(note.textContent).toContain('Old look file ignored');
    act(() => root.render(<OrgChart {...props(withFile(base, [{ code: 'oldFileIgnored', severity: 'note' }, { code: 'tooLarge', severity: 'problem' }]))} />));
    expect(host.querySelector('.look-note')!.className).not.toContain('soft');
  });

  it('re-renders from the next chart: a changed look shows with the chart prop alone (the org chart event carries it)', () => {
    mount(<OrgChart {...props(base)} />);
    const before = host.querySelector(`[data-node="dept:${base.departments[0].id}"] .la-face`)!.getAttribute('style');
    const changed = {
      ...base,
      departments: base.departments.map((d, i) => (i === 0 ? { ...d, look: resolveLook({ subject: 'department', name: 'x', entry: { icon: 'code', colour: 'plum' }, roleDefault: CUSTOM_DEFAULT, picture: null }) } : d)),
    };
    act(() => root.render(<OrgChart {...props(changed)} />));
    const after = host.querySelector(`[data-node="dept:${base.departments[0].id}"] .la-face`)!.getAttribute('style');
    expect(after).toContain('rgb(157, 23, 77)');
    expect(after).not.toBe(before);
  });
});

describe('side panel', () => {
  beforeAll(() => {
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  });
  it('shows a 24 px avatar on each Departments row; a click opens that department look', () => {
    const openLook = vi.fn();
    const looks = { legal: resolveLook({ subject: 'department', name: 'Nora', entry: { icon: 'palette', colour: 'pink' }, roleDefault: CUSTOM_DEFAULT, picture: null }) };
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook }}>
        <SidePanel orgId="o1" cosName="Ada" waiting={[]} departments={[{ id: 'legal', agent: 'nora', persona: 'Nora', role: 'Legal' }, { id: 'ops', agent: 'ola', persona: 'Ola', role: 'Ops' }]} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null} hidden={false} onAnswer={noop} onChat={noop} onOpenChart={noop} looks={looks} revealWaiting={0} />
      </LooksContext.Provider>,
    );
    const avatars = host.querySelectorAll('.dept-row .look-avatar.sq.s24');
    expect(avatars.length).toBe(2);
    expect(avatars[0].getAttribute('aria-label')).toBe('Nora');
    expect(avatars[1].textContent).toBe('OL');
    expect(host.querySelector('.dept-name')!.textContent).toContain('Nora');
    act(() => (avatars[0] as HTMLElement).click());
    expect(openLook).toHaveBeenCalledWith({ kind: 'department', id: 'legal' });
  });
});

describe('chat', () => {
  const look = (subject: 'ceo' | 'cos' | 'department', name: string) => resolveLook({ subject, name, entry: { colour: 'blue' }, roleDefault: CUSTOM_DEFAULT, picture: null });
  const avatars: ChatAvatars = {
    you: { name: 'You', look: look('ceo', 'Sam'), target: { kind: 'ceo' } },
    self: { name: 'Nora', look: look('department', 'Nora'), target: { kind: 'department', id: 'legal' } },
  };
  const entry = (kind: ThreadEntry['kind'], extra: Partial<ThreadEntry> = {}): ThreadEntry => ({ id: kind, kind, author: kind === 'user' ? 'You' : 'Nora', text: 'hello', time: '2026-12-05T10:00:00Z', ...extra });
  const row = (e: ThreadEntry, first = true, a: ChatAvatars | null = avatars) => (
    <LooksContext.Provider value={{ orgId: 'o1', openLook: noop }}>
      <Entry entry={e} orgId="o1" speaker="Nora" first={first} fresh={false} action={null} onGo={noop} onRetry={noop} onStart={noop} onAskNote={noop} avatars={a ?? undefined} />
    </LooksContext.Provider>
  );
  const count = (h: string) => (h.match(/msg-av/g) ?? []).length;

  it('a 24 px avatar sits left of every message from the CEO and from the answering side, named after the sender, with the name text still there', () => {
    const user = renderToStaticMarkup(row(entry('user')));
    expect(count(user)).toBe(1);
    expect(user).toContain('look-avatar ci s24 msg-av');
    expect(user).toContain('aria-label="You"');
    expect(user).toContain('<span class="name you">You</span>');
    const answer = renderToStaticMarkup(row(entry('assistant', { author: 'Nora' })));
    expect(answer).toContain('look-avatar sq s24 msg-av');
    expect(answer).toContain('aria-label="Nora"');
    expect(answer).toContain('<span class="name sys">Nora</span>');
    expect(count(renderToStaticMarkup(row(entry('activity', { steps: [] }))))).toBe(1);
  });

  it('every message has one, not only the first of a run', () => {
    expect(count(renderToStaticMarkup(row(entry('user'), false)))).toBe(1);
    expect(count(renderToStaticMarkup(row(entry('assistant'), false)))).toBe(1);
  });

  it('the chief of staff thread uses the chief of staff look (circle)', () => {
    const cos: ChatAvatars = { ...avatars, self: { name: 'Ada', look: look('cos', 'Ada'), target: { kind: 'cos' } } };
    expect(renderToStaticMarkup(row(entry('assistant', { author: 'Ada' }), true, cos))).toContain('look-avatar ci s24 msg-av');
  });

  it('tool, system, status, error, permission and handoff lines get no avatar', () => {
    for (const e of [entry('system'), entry('permission'), entry('error'), entry('session'), entry('handoff'), entry('tool')]) expect(count(renderToStaticMarkup(row(e)))).toBe(0);
  });

  describe('department results', () => {
    const withDeps: ChatAvatars = { ...avatars, departments: [{ id: 'engineering', agent: 'max', name: 'Max', look: look('department', 'Max') }] };
    const steps = [{ text: 'Asked a department', agent: 'max' }, { text: 'Asked a helper', agent: 'reader' }, { text: 'Read a file' }];

    it('a handoff card with a known departmentId has a 24 px avatar named after the department, before the icon', () => {
      mount(row(entry('handoff', { departmentId: 'engineering' }), true, withDeps));
      const av = host.querySelector('.card.handoff .handoff-av')!;
      expect(av.getAttribute('aria-label')).toBe('Max');
      expect(av.classList.contains('s24')).toBe(true);
      expect(host.querySelector('.card.handoff')!.firstElementChild).toBe(av);
      expect(host.querySelector('.card.handoff .handoff-icon')).not.toBeNull();
      const openLook = vi.fn();
      act(() => root.unmount());
      root = createRoot(host);
      mount(
        <LooksContext.Provider value={{ orgId: 'o1', openLook }}>
          <Entry entry={entry('handoff', { departmentId: 'engineering' })} orgId="o1" speaker="Nora" first fresh={false} action={null} onGo={noop} onRetry={noop} onStart={noop} onAskNote={noop} avatars={withDeps} />
        </LooksContext.Provider>,
      );
      act(() => host.querySelector<HTMLElement>('.handoff-av')!.click());
      expect(openLook).toHaveBeenLastCalledWith({ kind: 'department', id: 'engineering' });
    });

    it('a handoff card without departmentId, with an unknown one, or without departments has none', () => {
      expect(renderToStaticMarkup(row(entry('handoff'), true, withDeps))).not.toContain('handoff-av');
      expect(renderToStaticMarkup(row(entry('handoff', { departmentId: 'finance' }), true, withDeps))).not.toContain('handoff-av');
      expect(renderToStaticMarkup(row(entry('handoff', { departmentId: 'engineering' })))).not.toContain('handoff-av');
    });

    it('an expanded step of a department agent has a 20 px avatar; helper and plain steps have none', () => {
      mount(row(entry('activity', { steps }), true, withDeps));
      act(() => host.querySelector<HTMLElement>('.step-summary')!.click());
      const lis = [...host.querySelectorAll('.step')];
      expect(lis[0].querySelector('.step-av.s20')!.getAttribute('aria-label')).toBe('Max');
      expect(lis[1].querySelector('.look-avatar')).toBeNull();
      expect(lis[2].querySelector('.look-avatar')).toBeNull();
      expect(host.querySelector('button.step-av')).toBeNull();
    });
  });

  it('a click on a chat avatar opens that look', () => {
    const openLook = vi.fn();
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook }}>
        <Entry entry={entry('assistant')} orgId="o1" speaker="Nora" first fresh={false} action={null} onGo={noop} onRetry={noop} onStart={noop} onAskNote={noop} avatars={avatars} />
        <Entry entry={entry('user')} orgId="o1" speaker="Nora" first fresh={false} action={null} onGo={noop} onRetry={noop} onStart={noop} onAskNote={noop} avatars={avatars} />
      </LooksContext.Provider>,
    );
    const [a, u] = [...host.querySelectorAll<HTMLElement>('button.msg-av')];
    act(() => a.click());
    expect(openLook).toHaveBeenLastCalledWith({ kind: 'department', id: 'legal' });
    act(() => u.click());
    expect(openLook).toHaveBeenLastCalledWith({ kind: 'ceo' });
  });

  it('without avatars (none known) a message renders as before', () => {
    expect(count(renderToStaticMarkup(row(entry('user'), true, null)))).toBe(0);
  });

  it('the stylesheet keeps the 24 px column plus 8 px gap on every row, so text columns line up', () => {
    const c = readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'styles', 'thread.css'), 'utf8');
    expect(c).toMatch(/\.row-wrap, \.vrow > \.turn-activity, \.thread-content > \.line\.system \{ padding-left: 32px; \}/);
    expect(c).toMatch(/\.msg > \.msg-av \{ position: absolute; top: 0; left: -32px; \}/);
  });
});
