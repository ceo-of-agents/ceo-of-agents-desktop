// @vitest-environment jsdom
// The permission mode menu of the composer footer, in the chat it belongs to, and the Auto mode help text in Settings.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPermissions } from '../../src/renderer/SettingsPermissions';
import { ThreadView } from '../../src/renderer/ThreadView';
import type { SectionProps } from '../../src/renderer/settings-logic';
import type { PermissionMode, ThreadInfo } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => undefined;

const coa = {
  getModels: vi.fn(() => Promise.resolve({ models: null, loading: true, reason: null })),
  onEvent: vi.fn(() => () => undefined),
  setReplySelectionAvailable: vi.fn(async () => undefined),
  getPermissionRules: vi.fn(() => new Promise<never>(() => undefined)),
};

let host: HTMLElement;
let root: Root;
let seq = 0;
let org = '';
const onSet = vi.fn<(patch: unknown) => Promise<boolean>>();

beforeEach(() => {
  org = `m${++seq}`;
  onSet.mockReset().mockResolvedValue(true);
  (window as unknown as { coa: unknown }).coa = { ...coa };
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  HTMLElement.prototype.scrollTo = function () {} as typeof HTMLElement.prototype.scrollTo;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const show = (mode: PermissionMode, over: Record<string, unknown> = {}) =>
  act(async () =>
    root.render(
      createElement(ThreadView, {
        orgId: org, threadId: 'cos' as const, title: 'Ada',
        thread: { orgId: org, threadId: 'cos', entries: [], streaming: '', busy: false, speaker: 'Ada', title: 'Ada', permissionMode: mode, model: 'opus', runChoice: { model: null, effort: null }, runDefaults: { model: 'opus', effort: 'high' } } as unknown as ThreadInfo,
        speakerFallback: 'Ada', isCos: true, cosName: 'Ada', tabStatus: null, persona: 'Ada', permissions: [], reply: null, focusNonce: 0,
        onClearReply: () => undefined, onRestoreReply: () => undefined, pendingWork: false, onHandOver: () => undefined, onOpenSettings: () => undefined, onSetSettings: onSet, ...over,
      }),
    ),
  );

// Longer than the menu's exit motion, so a reopened menu is a fresh one.
const wait = () => act(async () => void (await new Promise((r) => setTimeout(r, 200))));
const trigger = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.ds-composer__selects > button'))[0]!;
// A closing menu stays for its exit motion, inert.
const menu = () => document.querySelector<HTMLElement>('.ds-menu:not([inert])');
const rows = () => Array.from(menu()?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
const row = (name: string) => rows().find((r) => r.textContent?.startsWith(name))!;
const nameOf = (r: Element) => document.getElementById(r.getAttribute('aria-labelledby')!)!.textContent;
const helpOf = (r: Element) => document.getElementById(r.getAttribute('aria-describedby')!)!.textContent;
const checked = () => rows().filter((r) => r.getAttribute('aria-checked') === 'true').map(nameOf);
const bar = () => host.querySelector<HTMLElement>('.ds-confirm-bar');
const barButton = (name: string) => Array.from(bar()!.querySelectorAll('button')).find((b) => b.textContent === name)!;
const said = () => Array.from(host.querySelectorAll('.ds-composer-wrap > [role="status"]'), (n) => n.textContent?.replace(/\u00a0/g, '')).join('');
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await wait();
};
const key = async (k: string) => {
  await act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
  await wait();
};
const choose = async (name: string) => {
  await click(trigger());
  await click(row(name));
};

describe('mode menu: what it shows', () => {
  it('has no native list in the footer', async () => {
    await show('default');
    expect(host.querySelector('.ds-composer select')).toBeNull();
    await click(trigger());
    expect(host.querySelector('.ds-composer select')).toBeNull();
  });

  it('lists the four modes with their help texts, one check, the mark on Auto mode and no "Mode:"', async () => {
    await show('acceptEdits');
    await click(trigger());
    expect(rows().map((r) => [nameOf(r), helpOf(r)])).toEqual([
      ['Default', 'Ask before changes'],
      ['Accept edits', 'Allow file edits, ask for the rest'],
      ['Auto mode Recommended', 'Let Claude Code decide when to ask'],
      ['Plan mode', 'Plan only, change nothing'],
    ]);
    expect(checked()).toEqual(['Accept edits']);
    expect(rows().filter((r) => r.querySelector('.ds-menu__end svg'))).toHaveLength(1);
    expect(menu()!.querySelector('.ds-menu__mark')!.textContent).toBe('Recommended');
    expect(menu()!.textContent).not.toContain('Mode:');
  });

  it('is a button with a menu; the menu and its group are named for the permission mode', async () => {
    await show('default');
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().hasAttribute('aria-label')).toBe(false);
    await click(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(menu()!.getAttribute('aria-label')).toBe('Permission mode for this organisation');
    expect(menu()!.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Permission mode for this organisation');
    expect(rows().map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false']);
  });

  it.each([
    ['default', 'Mode: Default'],
    ['acceptEdits', 'Mode: Accept edits'],
    ['auto', 'Mode: Auto mode'],
    ['plan', 'Mode: Plan mode'],
  ] as const)('the button for %s reads "%s"', async (mode, text) => {
    await show(mode);
    expect(trigger().textContent).toBe(text);
  });
});

describe('mode menu: choosing', () => {
  it('applies another mode, closes and gives the focus back', async () => {
    await show('default');
    await choose('Plan mode');
    expect(onSet.mock.calls).toEqual([[{ permissionMode: 'plan' }]]);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('sends nothing for the current mode', async () => {
    await show('acceptEdits');
    await choose('Accept edits');
    expect(onSet).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
    expect(said()).toBe('');
  });

  it('asks before Auto mode, with the focus on Cancel and the old mode until confirmed', async () => {
    await show('acceptEdits');
    await choose('Auto mode');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(barButton('Cancel'));
    expect(trigger().textContent).toBe('Mode: Accept edits');
    expect(onSet).not.toHaveBeenCalled();
    await click(trigger());
    expect(checked()).toEqual(['Accept edits']);
    await key('Escape');
    await click(barButton('Switch to Auto mode'));
    expect(onSet.mock.calls).toEqual([[{ permissionMode: 'auto' }]]);
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it.each(['Cancel', 'Escape'])('%s leaves the old mode and returns to the button', async (how) => {
    await show('default');
    await choose('Auto mode');
    if (how === 'Escape') await key('Escape');
    else await click(barButton('Cancel'));
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(onSet).not.toHaveBeenCalled();
    expect(said()).toBe('');
  });

  it('another choice, or the current mode, closes the bar', async () => {
    await show('default');
    await choose('Auto mode');
    await choose('Plan mode');
    expect(bar()).toBeNull();
    expect(onSet.mock.calls).toEqual([[{ permissionMode: 'plan' }]]);
    onSet.mockClear();
    await show('plan');
    await choose('Auto mode');
    await choose('Plan mode');
    expect(bar()).toBeNull();
    expect(onSet).not.toHaveBeenCalled();
  });

  it('Auto mode chosen again while the bar is open keeps it, with the focus on Cancel', async () => {
    await show('default');
    await choose('Auto mode');
    await choose('Auto mode');
    expect(document.activeElement).toBe(barButton('Cancel'));
    await click(barButton('Cancel'));
    expect(document.activeElement).toBe(trigger());
  });
});

describe('mode menu: keyboard', () => {
  // Enter and Space are the native activation of a button, which jsdom does not do from a key event: a click stands in.
  it('opens with Down on the current mode; moves, wraps, jumps; Escape and Tab close', async () => {
    await show('acceptEdits');
    const at = () => nameOf(document.activeElement!);
    act(() => trigger().focus());
    await key('ArrowDown');
    expect(at()).toBe('Accept edits');
    await key('ArrowDown');
    expect(at()).toBe('Auto mode Recommended');
    await key('End');
    expect(at()).toBe('Plan mode');
    await key('ArrowDown');
    expect(at()).toBe('Default');
    await key('ArrowUp');
    expect(at()).toBe('Plan mode');
    await key('Home');
    expect(at()).toBe('Default');
    await key('p');
    expect(at()).toBe('Plan mode');
    await key('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    await key('ArrowDown');
    await key('Tab');
    expect(menu()).toBeNull();
    expect(trigger().type).toBe('button');
  });
});

describe('mode menu: the status message', () => {
  it('says the new mode once it is applied', async () => {
    let done!: (ok: boolean) => void;
    onSet.mockImplementation(() => new Promise<boolean>((r) => (done = r)));
    await show('default');
    await choose('Plan mode');
    expect(said()).toBe('');
    await show('plan');
    await act(async () => done(true));
    expect(said()).toBe('Mode: Plan mode');
  });

  it('says it after the Auto mode confirm too', async () => {
    await show('default');
    await choose('Auto mode');
    await click(barButton('Switch to Auto mode'));
    expect(said()).toBe('Mode: Auto mode');
  });

  it('says nothing when the write fails, also if the same mode arrives later from elsewhere', async () => {
    onSet.mockResolvedValue(false);
    await show('default');
    await choose('Plan mode');
    await show('plan');
    expect(said()).toBe('');
  });

  it('says nothing for a change made elsewhere', async () => {
    await show('default');
    await show('plan');
    await show('auto');
    expect(said()).toBe('');
  });
});

describe('mode menu: while the chat is handed over', () => {
  it('closes an open menu and does not open', async () => {
    await show('default');
    await click(trigger());
    expect(menu()).not.toBeNull();
    await show('default', { tabStatus: 'handing-over' });
    await wait();
    expect(menu()).toBeNull();
    expect(trigger().disabled).toBe(true);
    await click(trigger());
    expect(menu()).toBeNull();
    await show('default');
    expect(menu()).toBeNull();
  });
});

describe('Settings', () => {
  it('says Auto mode is recommended under its help text', async () => {
    const props = { orgId: 'o', orgName: 'ACME', settings: { permissionMode: 'default', permissionModeSource: 'default' }, pending: false, applying: false, onChange: () => undefined, onApply: () => undefined, onSessionChange: () => undefined, onError: () => undefined };
    await act(async () => root.render(createElement(SettingsPermissions, props as unknown as SectionProps)));
    expect(host.textContent).toContain('Let Claude Code decide when to ask (recommended)');
    expect(host.textContent).toContain('Allow file edits, ask for the rest');
    expect(host.textContent!.match(/\(recommended\)/g)).toHaveLength(1);
  });
});
