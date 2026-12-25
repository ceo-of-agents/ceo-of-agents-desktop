import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import path from 'node:path';
import { OrgChart, clockTime, type OrgChartProps } from '../../src/renderer/OrgChart';
import { readOrgChart } from '../../src/main/hq/org-chart';
import type { OrgChartLive } from '../../src/shared/types';
import type { AssignedSkill } from '../../src/shared/skills-api';
import { orgSkills, roleSkills } from './skills-helpers';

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

describe('OrgChart', () => {
  it('shows the CEO, the CoS and the departments as tree items with their accessible names', () => {
    const h = html();
    expect(h).toContain('role="tree"');
    for (const label of [
      'You, CEO, 2 waiting on you.',
      'Ada, Chief of staff, Opus, Working. Helpers: reader, worker, Sonnet.',
      'Max, Engineering, Opus, Working. Helpers: reader, worker, Sonnet.',
      'Lena, Design and brand, Opus, Handoff waiting. Helpers: reader, Sonnet.',
    ]) expect(h).toContain(`aria-label="${label}"`);
    expect((h.match(/role="treeitem"/g) ?? []).length).toBe(4);
  });

  it('the accessible name carries the scheduled line a node shows, with no description beside it', () => {
    const own = ['a', 'b'].map((id) => ({ id, name: `Task ${id}`, owner: 'engineering', readAt: null, when: 'daily' }));
    const data = { account: null, own, others: null, readAt: null, reason: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, late: [], unrecorded: { count: 0, busy: false } };
    const h = html({ scheduled: { data, problems: [], onOpen: noop, onOpenTask: noop } });
    expect(h).toContain('aria-label="Max, Engineering, Opus, Working, 2 scheduled. Helpers: reader, worker, Sonnet."');
    expect(h).not.toMatch(/role="treeitem"[^>]*aria-description/);
  });

  it('roving tabindex: only the chief of staff is a tab stop at first', () => {
    const h = html();
    expect((h.match(/role="treeitem"[^>]*tabindex="0"/g) ?? []).length).toBe(1);
    expect(h).toMatch(/tabindex="0"[^>]*aria-label="Ada, [^"]*"/);
  });

  it('the helpers of the CoS and of each department that has the Agent tool are a caption with the model family', () => {
    const h = html();
    expect((h.match(/class="ds-org-node__helper"/g) ?? []).length).toBe(2 + 2 + 1 + 0);
    expect((h.match(/class="ds-org-node__workers"/g) ?? []).length).toBe(3);
    expect(h).toContain('class="ds-org-node__worker-model">Sonnet<');
    // no chip, no sample of one in the legend; one legend line per kind, and the words stay in the accessible name
    expect(h).not.toContain('chip');
    expect(h).toContain('Worker: does the work and writes.');
    expect(h).toContain('Reader: reads and searches.');
    expect(h).not.toContain('Another kind of helper.');
    expect(h).toContain('Helpers: reader, worker, Sonnet.');
    // one tooltip for the row, a line per helper with the kind in words
    expect(h).toContain('class="ds-org-node__tip-line">Reader: ');
  });
  it('a helper of another kind has its name, and is in the legend also when folded', () => {
    const scouts = chart.departments[0].workers.concat({ name: 'scout', model: 'haiku', description: 'Looks around.' });
    const h = html({ chart: { ...chart, departments: [{ ...chart.departments[0], workers: scouts }, chart.departments[1]] } });
    expect(h).toContain('ds-org-node__helper--other');
    expect(h).toContain('Another kind of helper.');
    expect(h).toContain('>Sonnet, Haiku<');
  });

  it('the legend names the chief of staff, and the update time has the file as its tooltip source', () => {
    const h = html();
    expect(h).toContain('You talk to Ada. Ada briefs the departments.');
    expect(h).toContain('A chat ends with a handoff note for Ada.');
    expect(h).toContain('Helpers and the model they run on.');
    expect(h).toContain('From org.yaml, updated 10:42');
  });

  it('persona equals role leaves the role line empty', () => {
    const h = html({ roles: { engineering: 'Max', 'design-brand': 'Design and brand' } });
    expect(h).toContain('aria-label="Max, Opus, Working. Helpers: reader, worker, Sonnet."');
  });

  it('no departments: the placeholder and the shorter first legend line', () => {
    const h = html({ chart: { ...chart, departments: [] }, live: null });
    expect(h).toContain('No departments yet');
    expect(h).toContain('Ada does the work for now. Ask Ada to add a department when one kind of work keeps coming back.');
    expect(h).toContain('You talk to Ada.</span>');
    expect(h).not.toContain('briefs the departments');
  });

  it('a department without an agent file says so and keeps the fix in its menu, not a click', () => {
    const broken = { ...chart, departments: [{ ...chart.departments[0], agentFile: { found: false, name: null, model: null } }] };
    const h = html({ chart: broken });
    expect(h).toContain('Agent file missing');
    expect(h).toContain('aria-label="Max, Engineering, Opus, Agent file missing."');
    expect(h).toContain('aria-disabled="true"');
  });

  it('a department whose agent file is missing shows no chip row, even when the chart still holds chips from an earlier read', () => {
    const broken = { ...chart, departments: [{ ...chart.departments[0], agentFile: { found: false, name: null, model: null } }, chart.departments[1]] };
    expect(broken.departments[0].workers.length).toBeGreaterThan(0);
    const h = html({ chart: broken });
    // the CoS helpers (2) and Lena's (1); none for Max
    expect((h.match(/class="ds-org-node__workers"/g) ?? []).length).toBe(2);
    expect((h.match(/class="ds-org-node__helper"/g) ?? []).length).toBe(2 + 1);
    expect(h).not.toContain('stub-0');
  });

  it('first-load error: the plate with the sentence, the detail and the action, no chart', () => {
    const h = html({ chart: { ...chart, departments: [], error: 'Line 23: bad indentation' }, live: null });
    expect(h).toContain('Could not read org.yaml.');
    expect(h).toContain('Line 23: bad indentation');
    expect(h).toContain('Ask Ada to fix it');
    expect(h).not.toContain('role="tree"');
  });

  it('stale error: the last good chart stays under a pinned plate with the time', () => {
    const h = html({ chart: { ...chart, staleError: 'Line 23: bad indentation' } });
    expect(h).toContain('Could not read org.yaml. Showing the org as of 10:42.');
    expect(h).toContain('role="alert"'); // the package draws the stale error as a plain line, with no fix button
    expect(h).toContain('role="tree"');
  });

  it('the fix button shows the sent state while the request is pending', () => {
    const h = html({ chart: { ...chart, departments: [], error: 'x' }, live: null, askFixPending: true });
    expect(h).toContain('aria-busy="true"');
  });

  it('shows a loading line before the chart arrives', () => {
    expect(html({ chart: null })).toContain('Loading the org chart.');
  });

  it('nothing waiting reads "Nothing waiting"', () => {
    expect(html({ waitingCount: 0 })).toContain('Nothing waiting');
  });

  it('the CEO and the chief of staff are circles that show their resolved looks (initial by default)', () => {
    const h = html();
    expect(h).toContain('ds-avatar ds-avatar--person ds-avatar--28');
    expect(h).toContain('ds-avatar ds-avatar--cos ds-avatar--28');
    expect(h).toContain('class="ds-avatar__face" aria-hidden="true">C<');
    expect(html({ chart: { ...chart, looks: { ...chart.looks, ceo: { ...chart.looks.ceo, resolved: { ...chart.looks.ceo.resolved, initials: 'Z' } } } } })).toContain('>Z<');
  });
});

describe('clockTime', () => {
  it('formats hh:mm and tolerates nothing', () => {
    expect(clockTime('2026-11-18T10:42:00')).toBe('10:42');
    expect(clockTime(null)).toBe('');
    expect(clockTime('nope')).toBe('');
  });
});

describe('skills the chief of staff also uses', () => {
  const skill = (name: string): AssignedSkill => ({ ref: `org/${name}`, name, kind: 'org', description: '', missing: false, tokenEstimate: 10, needsTools: [], problems: [] });
  const skillsProps = (show: boolean, cosSkills: string[]): Partial<OrgChartProps> => ({
    skills: {
      orgId: 'ACME', orgName: 'ACME', items: [], show, onShow: noop, reload: noop, onOpenRole: noop, onOpenSkill: noop, onOpenOrg: noop,
      org: orgSkills('ACME', { roles: [roleSkills('cos', 'Ada', cosSkills.map(skill)), roleSkills('engineering', 'Max', [skill('shared'), skill('solo')]), roleSkills('design-brand', 'Lena')] }),
    },
  });
  const legend = 'Also used by Ada';

  it('with skills shown and a skill shared with a department: the pill says so, with no badge and no legend line', () => {
    const h = html(skillsProps(true, ['shared']));
    expect(h).toContain(`aria-description="${legend}"`);
    expect(h).not.toContain('ds-org-pill__badge');
    expect(h).not.toContain(`<span>${legend}</span>`);
    expect(h).toContain('aria-label="Skills: Max"');
    expect(h).toMatch(/aria-label="Max, Engineering, Opus, Working, 2 skills\./);
  });

  it('no note with skills hidden, or when the chief of staff uses no skill', () => {
    expect(html(skillsProps(false, ['shared']))).not.toContain(legend);
    expect(html(skillsProps(true, []))).not.toContain(legend);
  });
});
