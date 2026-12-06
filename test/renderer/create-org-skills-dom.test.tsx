// @vitest-environment jsdom
// "Bring your skills" on the done screen of "Create a new org": optional, imports land in the waiting list, account skills are only
// offered for connecting, and nothing is connected without a click.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoneView } from '../../src/renderer/create-org/ResultViews';
import { attentionCount, buildItems, type OrgData } from '../../src/renderer/skills/skills-logic';
import type { SkillsData } from '../../src/renderer/skills/useSkillsData';
import type { ImportCandidate } from '../../src/shared/skills-api';
import { EMPTY_FACTS } from '../../src/shared/setup';
import type { CoaApi } from '../../src/shared/types';
import { bySource, orgData, orgSkills, SOURCES, view } from './skills-helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let coa: Record<string, ReturnType<typeof vi.fn>>;
let onOpen: ReturnType<typeof vi.fn>;
let beforeConnect: ReturnType<typeof vi.fn>;

const makeData = (account: string[] = [], pending: string[] = []): SkillsData => {
  const orgs: OrgData[] = [orgData('ACME', 'ACME', orgSkills('ACME'))];
  const sources = SOURCES.slice(0, 3);
  const by = bySource(['personal', account.map((n) => view('personal', n))], ['personal-pending', pending.map((n) => view('personal-pending', n))], ['computer', []]);
  const items = buildItems(sources, by, orgs);
  return { sources, bySource: by, orgs, items, attention: attentionCount(items), account: { ok: true, email: 'me@example.com' }, reload: vi.fn(), reloadSource: vi.fn(), reloadOrg: vi.fn() };
};
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
};
const mount = async (data: SkillsData, facts: typeof EMPTY_FACTS = { ...EMPTY_FACTS, pluginEnabled: true, commit: 'a1b2c3d' }) => {
  act(() =>
    root.render(<DoneView name="Acme" cosName="Ada" folder="/tmp/acme-hq" facts={facts} todoCount={2} message={null} error={null} opening={false} onOpen={onOpen as never} onSend={vi.fn() as never} skills={{ data, onNotify: vi.fn() as never, beforeConnect: beforeConnect as never }} />),
  );
  await flush();
};
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
};
const buttonByText = (t: string, within: ParentNode = document) => Array.from(within.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === t);
const cand = (id: string, patch: Partial<ImportCandidate> = {}): ImportCandidate => ({ id, name: id, description: `The ${id} skill`, problems: [], accountProblems: [], hasScripts: false, hasAllowedTools: false, sizeBytes: 900, files: 1, exists: false, ...patch });

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  Element.prototype.scrollIntoView = vi.fn();
  onOpen = vi.fn();
  beforeConnect = vi.fn(async () => true);
  coa = {
    importSkillsFromFolder: vi.fn(),
    importSkillsFromLink: vi.fn(),
    commitSkillImport: vi.fn(),
    cancelSkillImport: vi.fn(async () => undefined),
    applySkillConnections: vi.fn(),
    connectSkill: vi.fn(),
  };
  (window as unknown as { coa: Partial<CoaApi> }).coa = coa as unknown as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Bring your skills on the done screen', () => {
  it('renders as optional, next to the unchanged Open button', async () => {
    await mount(makeData());
    const section = host.querySelector('section[aria-labelledby="co-skills-title"]')!;
    expect(section.textContent).toContain('Bring your skills');
    expect(section.textContent).toContain('you can skip this');
    expect(section.textContent).toContain('Nothing is connected until you choose');
    click(buttonByText('Open Ada'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('a folder with one skill is added at once and the summary says it is not connected yet', async () => {
    coa.importSkillsFromFolder.mockResolvedValue({ ok: true, stage: 's1', origin: { kind: 'folder', label: 'brand' }, candidates: [cand('.', { name: 'brand' })] });
    coa.commitSkillImport.mockResolvedValue({ ok: true, added: [{ name: 'brand', accountProblems: [] }], skipped: [] });
    const data = makeData([], ['brand']);
    await mount(data);
    click(buttonByText('Import from a folder…'));
    await flush();
    expect(coa.commitSkillImport).toHaveBeenCalledWith('s1', ['.']);
    expect(data.reloadSource).toHaveBeenCalledWith('personal-pending');
    expect(document.querySelector('[role="dialog"][aria-label="Skills added"]')?.textContent).toContain('1 skill added. It is not connected yet.');
    expect(beforeConnect).not.toHaveBeenCalled();
  });

  it('a link opens the link dialog and submitting a URL imports from it', async () => {
    coa.importSkillsFromLink.mockResolvedValue({ ok: false, reason: 'unreachable' });
    await mount(makeData());
    click(buttonByText('Import from a link…'));
    await flush();
    const dialog = document.querySelector('[role="dialog"][aria-label="Import from a link"]')!;
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('h2')?.textContent).toBe('Import from a link');
    const input = dialog.querySelector<HTMLInputElement>('input[type="url"]')!;
    expect(input).toBeTruthy();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' https://github.com/acme/skills ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(coa.importSkillsFromLink).toHaveBeenCalledWith('https://github.com/acme/skills');
  });

  it.each([
    ['no commit yet', { ...EMPTY_FACTS, pluginEnabled: true }],
    ['plugin not enabled', { ...EMPTY_FACTS, commit: 'a1b2c3d' }],
  ])('is hidden while the setup is incomplete (%s)', async (_n, facts) => {
    await mount(makeData(['alpha']), facts);
    expect(host.textContent).not.toContain('Bring your skills');
    expect(buttonByText('Connect…')).toBeUndefined();
  });

  it('shows the skills already on the account and Connect… registers the org, then opens the connect dialog', async () => {
    await mount(makeData(['alpha', 'beta']));
    expect(host.textContent).toContain('2 skills are already on your account.');
    click(buttonByText('Connect…'));
    await flush();
    expect(beforeConnect).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('alpha');
  });

  it('says nothing about the account when it has no skills, and connects nothing without a click', async () => {
    await mount(makeData());
    expect(host.textContent).not.toContain('already on your account');
    expect(buttonByText('Connect…')).toBeUndefined();
    expect(coa.applySkillConnections).not.toHaveBeenCalled();
    expect(coa.connectSkill).not.toHaveBeenCalled();
  });

  it('a failed registration keeps the user on the screen without opening the dialog', async () => {
    beforeConnect.mockResolvedValue(false);
    await mount(makeData(['alpha']));
    click(buttonByText('Connect…'));
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
