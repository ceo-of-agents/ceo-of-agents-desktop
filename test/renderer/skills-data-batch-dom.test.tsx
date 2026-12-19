// @vitest-environment jsdom
// useSkillsData commits sources, skills, account and org data in one update: the list is never drawn half-loaded.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useSkillsData, type SkillsData } from '../../src/renderer/skills/useSkillsData';
import { SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useSkillsData', () => {
  it('shows no skill until every source has answered, then all of them at once', async () => {
    const waits: Record<string, () => void> = {};
    (window as unknown as { coa: unknown }).coa = {
      listSkillSources: vi.fn(async () => SOURCES),
      getSkillsAccount: vi.fn(async () => ({ ok: true, email: 'a@b.c', orgName: 'x' })),
      getOrgSkills: vi.fn(async () => undefined),
      getOrgChart: vi.fn(async () => ({ chart: undefined })),
      listSkills: vi.fn(
        (id: string) =>
          new Promise((resolve) => {
            waits[id] = () => resolve({ sourceId: id, skills: [view(id, `skill-${id}`)] });
          }),
      ),
      onEvent: vi.fn(() => () => undefined),
    };
    const seen: number[] = [];
    let latest!: SkillsData;
    function Probe() {
      latest = useSkillsData([], true);
      seen.push(latest.items.length);
      return null;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const ids = Object.keys(waits);
    expect(ids.length).toBe(SOURCES.length);
    await act(async () => {
      for (const id of ids.slice(0, -1)) waits[id]();
      await Promise.resolve();
    });
    expect(latest.items.length).toBe(0);
    await act(async () => {
      waits[ids[ids.length - 1]]();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(latest.items.length).toBe(SOURCES.length);
    expect(seen.filter((n) => n > 0 && n < SOURCES.length)).toEqual([]);
  });
});
