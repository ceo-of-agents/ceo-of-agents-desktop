import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar } from '../../src/renderer/Sidebar';
import { needsInputByOrg, orgsNeedingInput, windowTitle } from '../../src/renderer/attention';
import type { OrgSummary, PermissionRequest } from '../../src/shared/types';

const org = (id: string, waitingCount = 0): OrgSummary => ({ id, name: id.toUpperCase(), available: true, waitingCount } as OrgSummary);
const perm = (orgId: string, requestId = 'r1'): PermissionRequest => ({ requestId, orgId, threadId: 't' as PermissionRequest['threadId'], toolName: 'Bash', input: {}, summary: 'x', rule: 'Bash(x)' });
const noop = (): void => undefined;
const render = (orgs: OrgSummary[], needsInput: Record<string, number>, running?: Record<string, number>): string =>
  renderToStaticMarkup(<Sidebar orgs={orgs} activeOrgId="a" running={running} needsInput={needsInput} onSelect={noop} onAdd={noop} onCreate={noop} onSettings={noop} onAbout={noop} onSkills={noop} onSetIcon={noop} onRemoveIcon={noop} />);

describe('needs-your-input badge on the org icon', () => {
  it('shows a distinct badge with an accessible label and the count (plural)', () => {
    const html = render([org('a', 1)], needsInputByOrg(['a'], [perm('a'), perm('a', 'r2')]));
    expect(html).toContain('ds-org-rail__needs-input');
    expect(html).toContain('Needs your input: 2 items"');
  });
  it('uses the singular for one item', () => {
    expect(render([org('a')], { a: 1 })).toContain('aria-label="A. Needs your input: 1 item"');
  });
  it('shows nothing when nothing waits, and the working dot when only working', () => {
    expect(render([org('a')], { a: 0 })).not.toContain('ds-org-rail__needs-input');
    const working = render([org('a')], { a: 0 }, { a: 2 });
    expect(working).toContain('ds-org-tile__busy');
    expect(working).not.toContain('ds-org-rail__needs-input');
  });
  it('shows only the needs-input badge when the org is both working and waiting', () => {
    const html = render([org('a')], { a: 1 }, { a: 2 });
    expect(html).toContain('ds-org-rail__needs-input');
    expect(html).not.toContain('ds-org-tile__busy');
  });
  it('leaves the existing count badge alone', () => {
    const html = render([org('a', 3)], { a: 3 });
    expect(html).toMatch(/ds-org-tile__badge">3<\/span>/);
    expect(html).toContain('ds-org-rail__needs-input');
  });
  it('shows no badge for a pending list with no open prompt, and keeps the working dot', () => {
    const orgs = [org('a', 4)];
    const html = render(orgs, needsInputByOrg(['a'], []), { a: 1 });
    expect(html).not.toContain('ds-org-rail__needs-input');
    expect(html).toContain('ds-org-tile__busy');
    expect(html).toMatch(/ds-org-tile__badge">4<\/span>/);
  });
  it('clears when the prompts go away', () => {
    const orgs = [org('a')];
    expect(render(orgs, needsInputByOrg(['a'], [perm('a')]))).toContain('ds-org-rail__needs-input');
    expect(render(orgs, needsInputByOrg(['a'], []))).not.toContain('ds-org-rail__needs-input');
  });
});

describe('needsInputByOrg, orgsNeedingInput, windowTitle', () => {
  it('counts only the open prompts of each org, never the pending list', () => {
    expect(needsInputByOrg(['a', 'b'], [perm('a'), perm('b', 'r2'), perm('b', 'r3')])).toEqual({ a: 1, b: 2 });
    expect(needsInputByOrg(['a'], [])).toEqual({ a: 0 });
  });
  it('counts a question card like a permission card', () => {
    const q: PermissionRequest = { ...perm('a', 'q1'), toolName: 'AskUserQuestion', rule: 'AskUserQuestion' };
    expect(needsInputByOrg(['a'], [q, perm('a')])).toEqual({ a: 2 });
  });
  it('an org with a pending list and no prompt is not counted for the dock or title', () => {
    const by = needsInputByOrg(['a', 'b'], [perm('b')]);
    expect(orgsNeedingInput(by, null)).toBe(1);
  });
  it('counts orgs other than the one in focus', () => {
    const by = { a: 2, b: 1, c: 0 };
    expect(orgsNeedingInput(by, 'a')).toBe(1);
    expect(orgsNeedingInput(by, null)).toBe(2);
  });
  it('puts the count in the window title only when it is above 0', () => {
    expect(windowTitle(0)).toBe('CEO of Agents');
    expect(windowTitle(1)).toBe('CEO of Agents: 1 org needs your input');
    expect(windowTitle(2)).toBe('CEO of Agents: 2 orgs need your input');
  });
});
