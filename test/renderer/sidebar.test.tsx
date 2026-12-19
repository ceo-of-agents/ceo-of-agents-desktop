import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar, sameRailOrgs } from '../../src/renderer/Sidebar';
import { t } from '../../src/shared/strings';
import type { OrgSummary } from '../../src/shared/types';

const org = (id: string, name: string, waitingCount = 0): OrgSummary => ({ id, name, available: true, waitingCount } as OrgSummary);
const noop = (): void => undefined;
const render = (orgs: OrgSummary[], activeOrgId: string | null, running?: Record<string, number>, extra: { skillsOpen?: boolean; skillsAttention?: number } = {}): string =>
  renderToStaticMarkup(<Sidebar orgs={orgs} activeOrgId={activeOrgId} running={running} onSelect={noop} onAdd={noop} onCreate={noop} onSettings={noop} onAbout={noop} onSkills={noop} onSetIcon={noop} onRemoveIcon={noop} {...extra} />);

// The rail is the design system's `OrgRail`; these tests cover what the app feeds it (names, states, words) and the frame around it.

describe('Sidebar: "My orgs" header', () => {
  it('is a heading, and the org list is labelled by it', () => {
    const html = render([org('a', 'ACME'), org('b', 'BOLT')], 'a');
    const id = html.match(/<h2 id="([^"]+)"[^>]*>My orgs<\/h2>/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<ul role="list" aria-labelledby="${id}"`);
    expect(html.match(/<li /g)).toHaveLength(2); // the two orgs; the "+" is outside the list
  });
  it('is shown when there is no org (Welcome), above the "+"', () => {
    const html = render([], null);
    expect(html.indexOf('My orgs')).toBeGreaterThan(-1);
    expect(html.indexOf('My orgs')).toBeLessThan(html.indexOf(t('sidebar.addOrg')));
  });
  it('marks the active org with aria-current, and only that one', () => {
    const html = render([org('a', 'ACME'), org('b', 'BOLT')], 'b');
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-label="BOLT"[^>]*aria-current="true"/);
  });
});

describe('Sidebar: app identity and Settings', () => {
  const html = render([org('a', 'ACME', 3)], 'a');
  it('is a button with the aria-label and the mark at 32 px', () => {
    expect(html).toMatch(/<button[^>]*aria-label="CEO of Agents, about this app"[^>]*class="ds-org-rail__identity"/);
    expect(html).toMatch(/<svg[^>]*class="ds-logo ds-logo--32"/);
    expect(html).toContain('>CEO of Agents</span></button>');
  });
  it('sits below the divider, above Settings, after the "+" in tab order', () => {
    expect(html.indexOf('ds-org-rail__divider')).toBeLessThan(html.indexOf('ds-org-rail__identity'));
    expect(html.indexOf('ds-org-rail__identity')).toBeLessThan(html.indexOf('aria-label="Settings"'));
    expect(html.indexOf(t('sidebar.addOrg'))).toBeLessThan(html.indexOf('ds-org-rail__identity'));
  });
  it('never carries a badge or the active state', () => {
    const block = html.slice(html.indexOf('<button type="button" aria-label="CEO of Agents, about this app"'), html.indexOf('</button>', html.indexOf('ds-org-rail__identity')));
    expect(block).not.toContain('badge');
    expect(block).not.toContain('aria-current');
  });
  const disabledOf = (h: string, label: string): boolean => (h.match(/<button[^>]*>/g) ?? []).some((tag) => tag.includes(`aria-label="${label}"`) && tag.includes('disabled=""'));
  it('disables the identity button and Settings when no org is open, and enables them otherwise', () => {
    const none = render([], null);
    expect(disabledOf(none, 'CEO of Agents, about this app')).toBe(true);
    expect(disabledOf(none, 'Settings')).toBe(true);
    expect(disabledOf(html, 'CEO of Agents, about this app')).toBe(false);
    expect(disabledOf(html, 'Settings')).toBe(false);
  });
});

describe('Sidebar: org states', () => {
  it('says "n tasks working" in the name of every org with running work, active or not', () => {
    const html = render([org('a', 'ACME'), org('b', 'BOLT'), org('c', 'KITE')], 'a', { b: 2, c: 1 });
    expect(html.match(/ds-org-tile__busy/g)).toHaveLength(2);
    expect(html).toContain('aria-label="BOLT. 2 tasks working"');
    expect(html).toContain('aria-label="KITE. 1 task working"');
    expect(html).toContain('aria-label="ACME"');
  });
  it('shows nothing when idle or without counts', () => {
    expect(render([org('a', 'ACME')], 'a', { a: 0 })).not.toContain('ds-org-tile__busy');
    expect(render([org('a', 'ACME')], 'a')).not.toContain('ds-org-tile__busy');
  });
  it('says the folder is not available and keeps the tile out of selection', () => {
    const html = renderToStaticMarkup(<Sidebar orgs={[{ ...org('a', 'ACME'), available: false }]} activeOrgId={null} onSelect={noop} onAdd={noop} onCreate={noop} onSettings={noop} onAbout={noop} onSkills={noop} onSetIcon={noop} onRemoveIcon={noop} />);
    expect(html).toContain('aria-label="ACME. (folder not available)"');
    expect(html).toContain('aria-disabled="true"');
  });
  it('shows the waiting count in the name', () => {
    expect(render([org('a', 'ACME', 3)], 'a')).toContain('aria-label="ACME. 3 waiting on you"');
  });
});

describe('Sidebar: Skills button', () => {
  it('is a labelled button above the divider, enabled with no org, with no dot at 0', () => {
    const h = render([], null);
    expect(h).toMatch(/<button[^>]*aria-label="Skills"/);
    expect(h).not.toMatch(/aria-label="Skills"[^>]*disabled/);
    expect(h).not.toContain('ds-org-rail__attention');
    expect(h.indexOf('aria-label="Skills"')).toBeLessThan(h.indexOf('ds-org-rail__divider'));
  });
  it('says how many skills need you, in words, and shows the dot', () => {
    expect(render([org('a', 'ACME')], null, undefined, { skillsAttention: 1 })).toContain('aria-label="Skills: 1 needs you"');
    const h = render([org('a', 'ACME')], null, undefined, { skillsAttention: 3 });
    expect(h).toContain('aria-label="Skills: 3 need you"');
    expect(h).toContain('ds-org-rail__attention');
  });
  it('is pressed while the view is open', () => {
    expect(render([org('a', 'ACME')], null, undefined, { skillsOpen: true })).toContain('aria-pressed="true"');
    expect(render([org('a', 'ACME')], null)).toContain('aria-pressed="false"');
  });
});

describe('Sidebar: strings', () => {
  it('has the four strings of the spec', () => {
    expect(t('sidebar.myOrgs')).toBe('My orgs');
    expect(t('sidebar.appName')).toBe(t('app.title'));
    expect(t('sidebar.about')).toBe('About CEO of Agents');
    expect(t('sidebar.aboutLabel')).toBe('CEO of Agents, about this app');
  });
});

describe('Sidebar: first paint', () => {
  it('draws nothing in the rail (no "+", no tiles) until the org list is read, then the whole rail at once', () => {
    const before = renderToStaticMarkup(<Sidebar orgs={[]} loaded={false} activeOrgId={null} onSelect={noop} onAdd={noop} onCreate={noop} onSettings={noop} onAbout={noop} onSkills={noop} onSetIcon={noop} onRemoveIcon={noop} />);
    expect(before).toBe('<div class="rail-frame"></div>');
    const after = renderToStaticMarkup(<Sidebar orgs={[org('a', 'ACME')]} loaded activeOrgId="a" onSelect={noop} onAdd={noop} onCreate={noop} onSettings={noop} onAbout={noop} onSkills={noop} onSetIcon={noop} onRemoveIcon={noop} />);
    expect(after).toContain('aria-current="true"'); // the active marker is in the first drawn rail
    expect(after.match(/<li /g)).toHaveLength(1);
  });
});

describe('sameRailOrgs', () => {
  const tile = { id: 'a', name: 'ACME', src: undefined, initials: 'AC', active: true, waiting: 0, working: 0, needsInput: 0, unavailable: false, hasIcon: false };
  it('is true for the same tiles and false when anything the rail draws changes', () => {
    expect(sameRailOrgs([tile], [{ ...tile }])).toBe(true);
    for (const change of [{ active: false }, { waiting: 2 }, { working: 1 }, { needsInput: 1 }, { src: 'data:x' }, { name: 'B' }, { unavailable: true }]) expect(sameRailOrgs([tile], [{ ...tile, ...change }])).toBe(false);
    expect(sameRailOrgs([tile], [tile, tile])).toBe(false);
  });
});
