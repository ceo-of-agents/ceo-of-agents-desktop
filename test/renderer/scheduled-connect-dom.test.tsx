// @vitest-environment jsdom
// Giving an org's scheduled tasks the whole org: what the dialog says, in which order, and what closes it. Invented data.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduledChooseOrg, ScheduledConnectDialog, ScheduledSyncLine } from '../../src/renderer/ScheduledConnectDialog';
import type { ScheduledOrgAccess, ScheduledOrgChoiceResult } from '../../src/shared/scheduled-plan';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const access: ScheduledOrgAccess = { state: 'ready', repository: 'example/notes', visibility: 'private', account: 'ada@example.com' };

let host: HTMLDivElement;
let root: Root;
const openExternal = vi.fn(async (_url: string) => undefined);
const onUse = vi.fn<() => Promise<ScheduledOrgChoiceResult>>();
const onInstructions = vi.fn();
const onClose = vi.fn();
const getScheduledOrgAccess = vi.fn<() => Promise<ScheduledOrgAccess>>();
const chooseScheduledOrg = vi.fn<(orgId: string, input: object) => Promise<ScheduledOrgChoiceResult>>();

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const dialog = () => document.querySelector('[role="dialog"]');
const all = (sel: string) => [...document.querySelectorAll(sel)];
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label)!;
const click = async (el: Element) => {
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const render = async (node: React.ReactNode) => {
  await act(async () => root.render(node));
  await settle();
};
const show = (patch: Partial<ScheduledOrgAccess> = {}, more: { adding?: boolean } = {}) =>
  render(<ScheduledConnectDialog access={{ ...access, ...patch }} {...more} onUse={onUse} onInstructions={onInstructions} onClose={onClose} />);
const esc = async () => {
  await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle();
};
const labels = () => all('[role="dialog"] .ds-fact-list__row > dt').map((d) => d.textContent);
const notes = () => all('[role="dialog"] .ds-fact-list__note').map((p) => p.textContent);
const CONFIDENTIAL = 'If the org holds personal, client or confidential data, connect it only if you are allowed to share it with Anthropic.';

beforeEach(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })) as never;
  for (const fn of [openExternal, onUse, onInstructions, onClose, getScheduledOrgAccess, chooseScheduledOrg]) fn.mockClear();
  onUse.mockResolvedValue({ ok: true });
  (window as unknown as { coa: unknown }).coa = { openExternal, getScheduledOrgAccess, chooseScheduledOrg };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

describe('the dialog', () => {
  it('says each thing in its order, and starts on the quiet button', async () => {
    await show({ githubAccount: 'ada-example' });
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Let Claude access this org');
    expect(labels()).toEqual(['Claude account', 'GitHub account', 'To choose on GitHub', 'What it can read', 'What happens', 'It can also write', 'How long it stays', 'To stop']);
    expect(dialog()!.textContent).toContain('example/notes');
    expect(dialog()!.textContent).toContain('We could not check what Claude can read. Check on GitHub.');
    expect(notes()).toEqual(['On GitHub choose only example/notes.', CONFIDENTIAL]);
    expect(document.activeElement).toBe(button('Use only the instructions'));
    expect(all('[role="dialog"] .ds-button--primary').map((b) => b.textContent)).toEqual(['Use the whole org']);
  });

  it('has no row for a Claude account that is not known', async () => {
    await show({ account: null });
    expect(labels().slice(0, 2)).toEqual(['GitHub account', 'To choose on GitHub']);
  });

  const github = () => all('[role="dialog"] .ds-fact-list__row').find((r) => r.querySelector('dt')!.textContent === 'GitHub account')!.querySelector('dd')!.textContent!;

  it('says the GitHub name read on this computer, and that another may be in use', async () => {
    await show({ githubAccount: 'ada-example' });
    expect(github()).toBe('ada-exampleThe one set up on this computer. The browser and Claude may use another: check the name on GitHub before you choose.');
    expect(labels().slice(1, 3)).toEqual(['GitHub account', 'To choose on GitHub']);
  });

  it.each([null, undefined])('keeps the row when the name is not known (%s), with the owner only in the hint', async (githubAccount) => {
    await show({ githubAccount });
    expect(github()).toBe('Not knownThe repo belongs to example. On GitHub, use an account that can manage it.');
    expect(labels().slice(1, 3)).toEqual(['GitHub account', 'To choose on GitHub']);
  });

  it.each([
    ['public', 'example/notes is public on GitHub: anyone can already read it.'],
    ['unknown', 'We could not check whether example/notes is private. Check on GitHub.'],
  ] as const)('says who can read it when %s', async (visibility, line) => {
    await show({ visibility });
    expect(notes()).toEqual(['On GitHub choose only example/notes.', line, CONFIDENTIAL]);
  });

  it('opens the two pages in the browser', async () => {
    await show();
    await click(button('Connect on GitHub, opens in the browser'));
    await click(button('Privacy settings on Claude, opens in the browser'));
    expect(openExternal.mock.calls.map(([u]) => u)).toEqual(['https://github.com/apps/claude', 'https://claude.ai/settings/data-privacy-controls']);
  });

  it('Esc closes and records nothing', async () => {
    await show();
    await esc();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onUse).not.toHaveBeenCalled();
    expect(onInstructions).not.toHaveBeenCalled();
  });

  it('the quiet button is the instructions, or Cancel for a task that is there', async () => {
    await show();
    await click(button('Use only the instructions'));
    expect(onInstructions).toHaveBeenCalledTimes(1);
    await show({}, { adding: true });
    expect(button('Use only the instructions')).toBeUndefined();
    await click(button('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onUse).not.toHaveBeenCalled();
  });

  it.each([
    ['changed', 'The repository changed since this opened, so nothing was saved. Close this and open it again.'],
    ['account', 'We could not save your choice. Choose “Use the whole org” again.'],
    ['writeFailed', 'We could not save your choice. Choose “Use the whole org” again.'],
  ] as const)('says a refused choice (%s) and stays', async (reason, said) => {
    onUse.mockResolvedValue({ ok: false, reason });
    await show();
    await click(button('Use the whole org'));
    expect(dialog()!.textContent).toContain(said);
  });
});

describe('asked from a task that reads the org', () => {
  const onChosen = vi.fn();
  const choose = () => render(<ScheduledChooseOrg orgId="o1" onClose={onClose} onChosen={onChosen} />);

  it.each(['closedOrg', 'off', 'failed'] as const)('says the org could not be checked (%s), never that a choice was not saved', async (state) => {
    const found = vi.fn(async () => {
      if (state === 'failed') throw new Error('gone');
      return { state, account: null };
    });
    (window as unknown as { coa: unknown }).coa = { ...(window as unknown as { coa: object }).coa, getScheduledOrgAccess: found };
    await choose();
    await act(async () => undefined);
    expect(dialog()!.textContent).toContain('We could not check the repository of this org. Close this and open it again.');
    expect(button('Close')).toBeTruthy();
  });

  it('records what was shown', async () => {
    getScheduledOrgAccess.mockResolvedValue(access);
    chooseScheduledOrg.mockResolvedValue({ ok: true });
    await choose();
    await click(button('Use the whole org'));
    expect(chooseScheduledOrg).toHaveBeenCalledWith('o1', { repository: 'example/notes', visibility: 'private' });
    expect(onChosen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['notOnGithub', 'This org is not on GitHub.'],
    ['several', 'This org is on more than one GitHub repository, so the app cannot attach it.'],
    ['insideAnother', 'This org is a folder inside a larger repository, so the app cannot attach it.'],
  ] as const)('says why there is nothing to choose (%s)', async (state, said) => {
    getScheduledOrgAccess.mockResolvedValue({ state, account: null });
    await choose();
    expect(dialog()!.textContent).toContain(said);
    expect(button('Use the whole org')).toBeUndefined();
    await click(button('Close'));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('the sync line', () => {
  const onSync = vi.fn();

  it('is there only when something is not sent', async () => {
    for (const unsynced of [false, null, undefined]) {
      await render(<ScheduledSyncLine unsynced={unsynced} onSync={onSync} />);
      expect(host.textContent).toBe('');
    }
    await render(<ScheduledSyncLine unsynced onSync={onSync} />);
    expect(host.textContent).toBe('Some changes are not synced yet: the next run will not see them. Sync now');
    await click(button('Sync now'));
    expect(onSync).toHaveBeenCalledTimes(1);
  });
});
