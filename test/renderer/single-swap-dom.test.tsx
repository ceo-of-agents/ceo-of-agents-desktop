// @vitest-environment jsdom
// The org rail and the department rows swap once: never initials first and the picture after, never a half-resolved list.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRailIcons } from '../../src/renderer/org-icon-cache';
import { useHeldDepartments, shownOrgId, DEPARTMENTS_HOLD_MAX_MS, resetHeldDepartments, type DepartmentsShown } from '../../src/renderer/side-departments';
import { clearLookPictures, primeLookPicture } from '../../src/renderer/look-picture-cache';
import { iconReady, preloadIcons } from '../../src/renderer/look-icon';
import type { ResolvedLook } from '../../src/shared/looks';
import type { Department } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const getOrgIcon = vi.fn();
const getLookPicture = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  getOrgIcon.mockReset();
  getLookPicture.mockReset();
  (window as unknown as { coa: unknown }).coa = { getOrgIcon, getLookPicture };
  clearLookPictures();
  resetHeldDepartments();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

type RailOrg = { id: string; iconStamp: string | null };
describe('org rail icons', () => {
  it('first paint with the list not loaded shows nothing, then the orgs once with their pictures (no initials-then-picture state)', async () => {
    getOrgIcon.mockImplementation((id: string) => new Promise((r) => setTimeout(() => r(`data:${id}`), 50)));
    const seen: string[] = [];
    function Probe({ orgs, loaded }: { orgs: RailOrg[]; loaded: boolean }) {
      const { shown, icons } = useRailIcons(orgs, loaded);
      seen.push(shown.map((o) => `${o.id}:${icons[o.id] ?? 'none'}`).join('|'));
      return null;
    }
    const orgs = [{ id: 'a', iconStamp: '1-1' }, { id: 'b', iconStamp: '1-1' }, { id: 'c', iconStamp: null }];
    act(() => root.render(<Probe orgs={[]} loaded={false} />));
    act(() => root.render(<Probe orgs={orgs} loaded />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    const states = [...new Set(seen)];
    // Intermediate states: empty (before), then the final one. No state has an org whose picture is missing.
    expect(states).toEqual(['', 'a:data:a|b:data:b|c:none']);
  });

  it('a second launch with the icons already in memory draws the orgs with pictures on the very first render', () => {
    getOrgIcon.mockResolvedValue('data:x');
    const seen: string[] = [];
    function Probe({ orgs }: { orgs: RailOrg[] }) {
      const { shown, icons } = useRailIcons(orgs, true);
      seen.push(shown.map((o) => `${o.id}:${icons[o.id] ?? 'none'}`).join('|'));
      return null;
    }
    return (async () => {
      const orgs = [{ id: 'p', iconStamp: '2-2' }];
      act(() => root.render(<Probe orgs={orgs} />));
      await flush();
      seen.length = 0;
      act(() => root.unmount());
      root = createRoot(host);
      act(() => root.render(<Probe orgs={orgs} />));
      expect(seen[0]).toBe('p:data:x');
    })();
  });

  it('an org added later joins once its own icon is in; the others do not move', async () => {
    getOrgIcon.mockImplementation((id: string) => new Promise((r) => setTimeout(() => r(`data:${id}`), 30)));
    const seen: string[] = [];
    function Probe({ orgs }: { orgs: RailOrg[] }) {
      const { shown } = useRailIcons(orgs, true);
      seen.push(shown.map((o) => o.id).join(','));
      return null;
    }
    const first = [{ id: 'q1', iconStamp: '1-1' }];
    act(() => root.render(<Probe orgs={first} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40);
    });
    act(() => root.render(<Probe orgs={[...first, { id: 'q2', iconStamp: '1-1' }]} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40);
    });
    expect([...new Set(seen)]).toEqual(['', 'q1', 'q1,q2']);
  });
});

const dept = (id: string): Department => ({ id, agent: id, persona: id, role: id });
const picture = (stamp: string): ResolvedLook => ({ kind: 'picture', fill: '#112233', glyphColour: '#F8FAFC', contrast: 9, icon: null, initials: 'XX', pictureStamp: stamp } as ResolvedLook);
const initialsLook: ResolvedLook = { kind: 'initials', fill: '#112233', glyphColour: '#F8FAFC', contrast: 9, icon: null, initials: 'XX' } as ResolvedLook;

describe('department rows across an org switch', () => {
  function run(): { seen: DepartmentsShown[]; render(orgId: string, deps: Department[], looks: Record<string, ResolvedLook | null>, ready: boolean): void } {
    const seen: DepartmentsShown[] = [];
    function Probe(p: { orgId: string; deps: Department[]; looks: Record<string, ResolvedLook | null>; ready: boolean }) {
      const shown = useHeldDepartments(p.orgId, p.deps, p.looks, p.ready);
      if (shown) seen.push(shown);
      return null;
    }
    return { seen, render: (orgId, deps, looks, ready) => act(() => root.render(<Probe orgId={orgId} deps={deps} looks={looks} ready={ready} />)) };
  }

  it('keeps the previous org until the next one has its looks and pictures, then swaps once with everything in', async () => {
    primeLookPicture('one', { kind: 'department', id: 'eng' }, '1-1', 'data:one-eng');
    getLookPicture.mockImplementation(() => new Promise((r) => setTimeout(() => r('data:two-eng'), 40)));
    const { seen, render } = run();
    render('one', [dept('eng')], { eng: picture('1-1') }, true);
    expect(seen.at(-1)).toMatchObject({ orgId: 'one', pictures: { eng: 'data:one-eng' } });
    // Switch: the view is here, the chart (looks) is not.
    render('two', [dept('eng'), dept('ops')], {}, false);
    expect(seen.at(-1)?.orgId).toBe('one');
    // The chart arrives, the picture is still loading: still the previous org.
    render('two', [dept('eng'), dept('ops')], { eng: picture('2-2'), ops: initialsLook }, true);
    expect(seen.at(-1)?.orgId).toBe('one');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    const orgs = seen.map((s) => s.orgId);
    expect(orgs.filter((o, i) => o !== orgs[i - 1])).toEqual(['one', 'two']); // one swap
    expect(seen.at(-1)).toMatchObject({ orgId: 'two', pictures: { eng: 'data:two-eng' } });
    // No state of org two ever had a picture look without its picture.
    expect(seen.filter((s) => s.orgId === 'two').every((s) => s.pictures.eng === 'data:two-eng')).toBe(true);
  });

  it('the org the window draws (header, rail selection, panels) follows the held org: it swaps in the same render as the rows, never before', async () => {
    primeLookPicture('one', { kind: 'department', id: 'eng' }, '1-1', 'data:one-eng');
    getLookPicture.mockImplementation(() => new Promise((r) => setTimeout(() => r('data:two-eng'), 40)));
    const known = ['one', 'two'];
    // Per render: the org the header and the rail draw, and the org of the rows.
    const frames: string[] = [];
    function Probe(p: { active: string; deps: Department[]; looks: Record<string, ResolvedLook | null>; ready: boolean }) {
      const held = useHeldDepartments(p.active, p.deps, p.looks, p.ready);
      frames.push(`${shownOrgId(p.active, held, known)}/${held?.orgId ?? '-'}`);
      return null;
    }
    const draw = (active: string, deps: Department[], looks: Record<string, ResolvedLook | null>, ready: boolean) => act(() => root.render(<Probe active={active} deps={deps} looks={looks} ready={ready} />));
    draw('one', [dept('eng')], { eng: picture('1-1') }, true);
    // The user picks org two: its view is here, its chart and picture are not.
    draw('two', [dept('eng'), dept('ops')], {}, false);
    draw('two', [dept('eng'), dept('ops')], { eng: picture('2-2'), ops: initialsLook }, true);
    expect(frames.at(-1)).toBe('one/one');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(frames.at(-1)).toBe('two/two');
    // Every render drew one org only: the shown org is always the one of the rows.
    expect(frames.every((f) => f.split('/')[0] === f.split('/')[1])).toBe(true);
  });

  it('the shown org is the active one while nothing is held (first load) and when the held org left the list', () => {
    expect(shownOrgId('two', null, ['one', 'two'])).toBe('two');
    expect(shownOrgId(null, null, [])).toBeNull();
    const held: DepartmentsShown = { orgId: 'gone', departments: [], looks: {}, pictures: {} };
    expect(shownOrgId('two', held, ['one', 'two'])).toBe('two');
    expect(shownOrgId('two', { ...held, orgId: 'one' }, ['one', 'two'])).toBe('one');
  });

  it('an org seen before swaps on the first render (looks cached)', () => {
    primeLookPicture('one', { kind: 'department', id: 'eng' }, '1-1', 'data:one-eng');
    primeLookPicture('two', { kind: 'department', id: 'eng' }, '2-2', 'data:two-eng');
    const { seen, render } = run();
    render('one', [dept('eng')], { eng: picture('1-1') }, true);
    render('two', [dept('eng')], { eng: picture('2-2') }, true);
    expect(seen.at(-1)).toMatchObject({ orgId: 'two', pictures: { eng: 'data:two-eng' } });
    expect(getLookPicture).not.toHaveBeenCalled();
  });

  it('keeps the previous org until the icons of the next one are loaded: no row is drawn with an empty avatar', async () => {
    vi.useRealTimers();
    const iconLook = (icon: string): ResolvedLook => ({ ...initialsLook, kind: 'icon', icon } as ResolvedLook);
    const { seen, render } = run();
    render('one', [dept('eng')], {}, true); // no icon: shown at once
    expect(iconReady('anchor')).toBe(false);
    render('two', [dept('eng')], { eng: iconLook('anchor') }, true);
    expect(seen.at(-1)?.orgId).toBe('one');
    await act(async () => {
      await preloadIcons(['anchor']);
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(seen.at(-1)?.orgId).toBe('two');
    expect(iconReady('anchor')).toBe(true);
    expect(seen.filter((s) => s.orgId === 'two').length).toBeGreaterThan(0);
  });

  it('keeps the previous org when the panel unmounts and mounts again for the next org (the loading side shows in between)', () => {
    const { seen, render } = run();
    render('one', [dept('eng')], { eng: initialsLook }, true);
    expect(seen.at(-1)?.orgId).toBe('one');
    act(() => root.unmount());
    root = createRoot(host);
    seen.length = 0;
    // First render of the new mount: the next org's view is here, its chart is not.
    render('two', [dept('ops')], {}, false);
    expect(seen).toHaveLength(1); // not null: the caller would draw placeholders
    expect(seen[0].orgId).toBe('one');
  });

  it('a true first load has nothing to show', () => {
    const { seen, render } = run();
    render('one', [dept('eng')], {}, false);
    expect(seen).toHaveLength(0);
  });

  it('gives up holding when the looks never arrive', async () => {
    const { seen, render } = run();
    render('one', [dept('eng')], { eng: initialsLook }, true);
    render('two', [dept('ops')], {}, false);
    expect(seen.at(-1)?.orgId).toBe('one');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEPARTMENTS_HOLD_MAX_MS + 10);
    });
    expect(seen.at(-1)?.orgId).toBe('two');
  });
});
