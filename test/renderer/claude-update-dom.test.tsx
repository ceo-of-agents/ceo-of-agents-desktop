// @vitest-environment jsdom
// Where the update of Claude Code shows: the top bar, Settings > About and the requirements banner.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrereqBanner } from '../../src/renderer/PrereqBanner';
import { SettingsAbout } from '../../src/renderer/SettingsAbout';
import type { SectionProps } from '../../src/renderer/settings-logic';
import { TopBar } from '../../src/renderer/TopBar';
import { APP_DOWNLOAD_URL } from '../../src/shared/app-download';
import { t } from '../../src/shared/strings';
import type { AboutInfo, AppUpdateStatus, ClaudeUpdateStatus, PrereqStatus } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const about: AboutInfo = { appVersion: '1.1.0', claudeVersion: '2.1.354', claudeRange: '>=2.1.326 <2.2.0', pluginInstalled: null, pluginLatest: null, pluginSource: null, pluginBundled: null, frameworkVersion: null, hqPath: '/tmp/hq', scheduledSection: false, scheduledCreate: false };
const status = (patch: Partial<ClaudeUpdateStatus> = {}): ClaudeUpdateStatus => ({ state: 'available', current: '2.1.354', latest: '2.1.356', native: true, command: 'claude update', checking: false, error: null, ...patch });
const brew = { native: false, command: 'brew upgrade claude-code' };
const appUpdate: AppUpdateStatus = { state: 'available', current: '1.1.0', latest: '1.2.0', error: null };
const oldClaude: PrereqStatus = {
  claude: { found: true, path: '/c', version: '2.1.248', supported: false, range: '>=2.1.326 <2.2.0' },
  signedIn: true,
  git: { found: true, version: '2.45', devToolsMissing: false },
  plugin: null,
  checkedAt: 'now',
};

const updateClaude = vi.fn();
const getClaudeUpdate = vi.fn();
const openTerminal = vi.fn();
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  updateClaude.mockReset().mockResolvedValue({ ok: true });
  getClaudeUpdate.mockReset().mockResolvedValue(status(brew));
  const known: Record<string, unknown> = { updateClaude, getClaudeUpdate, openTerminal, getAbout: async () => about };
  (window as unknown as { coa: unknown }).coa = new Proxy(known, { get: (o, k: string) => o[k] ?? (async () => null) });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = async (el: ReactElement) => {
  await act(async () => root.render(el));
};
const bar = (claudeUpdate: ClaudeUpdateStatus | null, app: AppUpdateStatus | null = null) => (
  <TopBar orgId="A" name="ACME" health={null} plugin={null} appUpdate={app} claudeUpdate={claudeUpdate} pluginAction={null} usage={null} cosName="Ada" onRetryPlugin={() => undefined}
    panelHidden={false} waitingCount={0} onTogglePanel={() => undefined} onAskFix={() => undefined} onAskRules={() => undefined} askFixPending={false} chartOpen={false} onToggleChart={() => undefined} />
);
const buttons = () => [...document.querySelectorAll('button')];
const button = (label: string) => buttons().find((b) => b.textContent === label);
const click = async (el: Element | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
};
const noClaudeButton = () => expect(buttons().filter((b) => `${b.textContent} ${b.getAttribute('aria-label')}`.includes('Claude Code'))).toHaveLength(0);
const description = (el: Element) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join('');
const statusText = () => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join('');
const text = () => document.body.textContent ?? '';

describe('top bar', () => {
  it('one click updates a native install', async () => {
    await render(bar(status()));
    await click(button(t('claudeUpdate.action')));
    expect(updateClaude).toHaveBeenCalledTimes(1);
  });
  it('the app’s own update comes first, for both kinds of install', async () => {
    for (const s of [status(), status(brew), status({ state: 'failed' }), status({ state: 'updating' })]) {
      await render(bar(s, appUpdate));
      expect(button(t('appUpdate.button'))).toBeTruthy();
      expect(button(t('claudeUpdate.action'))).toBeUndefined();
      expect(button(t('claudeUpdate.retry'))).toBeUndefined();
      noClaudeButton();
    }
  });
  it('a version the app cannot install: the button opens the download page', async () => {
    const openExternal = vi.fn(async () => undefined);
    const updateApp = vi.fn(async () => undefined);
    Object.assign(window as unknown as { coa: unknown }, { coa: new Proxy({ openExternal, updateApp } as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (async () => null) }) });
    await render(bar(null, { ...appUpdate, next: 'download', error: t('appUpdate.err.translocated') }));
    await click(button(t('req.plugin.download')));
    expect(openExternal).toHaveBeenCalledWith(APP_DOWNLOAD_URL);
    expect(updateApp).not.toHaveBeenCalled();
    expect(button(t('appUpdate.button'))).toBeUndefined();
  });
  it('while running the button is disabled and the sentence is the status', async () => {
    await render(bar(status({ state: 'updating' })));
    const b = buttons().find((x) => x.textContent?.includes(t('claudeUpdate.running')));
    expect(b?.getAttribute('aria-disabled')).toBe('true');
    expect(b?.disabled).toBe(false);
    expect(b?.getAttribute('aria-busy')).toBe('true');
    expect(statusText()).toBe(t('claudeUpdate.running'));
  });
  it('a failure is an alert with Try again', async () => {
    await render(bar(status({ state: 'failed', error: 'no network' })));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(t('claudeUpdate.failed'));
    await click(button(t('claudeUpdate.retry')));
    expect(updateClaude).toHaveBeenCalledTimes(1);
  });
  it('a failure shows the reason on the button, and describes it', async () => {
    await render(bar(status({ state: 'failed', error: 'no network' })));
    const b = button(t('claudeUpdate.retry'))!;
    expect(description(b)).toBe(t('claudeUpdate.failedReason', { reason: 'no network' }));
    // Reached with the keyboard: jsdom gives :focus-visible only after a key press.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    await act(async () => b.focus());
    await vi.waitFor(() => expect(document.getElementById(b.getAttribute('aria-describedby')!)!.hidden).toBe(false));
  });
  it('a failure without a reason has no tooltip', async () => {
    await render(bar(status({ state: 'failed', error: '' })));
    expect(button(t('claudeUpdate.retry'))!.getAttribute('aria-describedby')).toBeNull();
  });
  it('the button is the same from the click to Try again, and keeps the focus', async () => {
    await render(bar(status()));
    const b = button(t('claudeUpdate.action'))!;
    b.focus();
    await click(b);
    await render(bar(status({ state: 'updating' })));
    expect(document.activeElement).toBe(b);
    expect(b.disabled).toBe(false);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.getAttribute('aria-busy')).toBe('true');
    await click(b);
    expect(updateClaude).toHaveBeenCalledTimes(1);
    await render(bar(status({ state: 'failed', error: 'no network' })));
    expect(button(t('claudeUpdate.retry'))).toBe(b);
    expect(document.activeElement).toBe(b);
  });
  it.each(['unknown', 'upToDate', 'unsupported', 'limited', 'disabled', 'checkFailed'] as const)('%s shows nothing', async (state) => {
    await render(bar(status({ state })));
    noClaudeButton();
  });
});

describe('top bar, an install the app cannot update', () => {
  const trigger = () => [...document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]')].find((b) => b.textContent === t('claudeUpdate.action'))!;
  const dialog = () => document.querySelector('[role="dialog"]');

  it('offers the install, keeps the command to the details, Esc returns, and nothing is updated', async () => {
    await render(bar(status(brew)));
    expect(description(trigger())).toBe(t('claudeUpdate.available', { latest: '2.1.356', current: '2.1.354' }));
    await click(trigger());
    expect(dialog()?.textContent).toContain(t('claudeUpdate.manual'));
    const details = () => dialog()!.querySelector('details')!;
    expect(details().open).toBe(false);
    expect(details().textContent).toContain('brew upgrade claude-code');
    expect(button(t('req.claude.installLatest'))).toBeTruthy();
    expect(dialog()?.querySelector('.claude-manual-text')?.textContent).toBe(t('claudeUpdate.manual'));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.activeElement).toBe(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(updateClaude).not.toHaveBeenCalled();
  });
  it('says it is still the old version after checking again', async () => {
    await render(bar(status(brew)));
    await click(trigger());
    await click(button(t('claudeUpdate.checkAgain')));
    expect(getClaudeUpdate).toHaveBeenCalledWith(true);
    const sentence = [...dialog()!.querySelectorAll('[aria-live="polite"]')].find((e) => e.textContent);
    expect(sentence?.textContent).toBe(t('claudeUpdate.still', { current: '2.1.354' }));
    expect(updateClaude).not.toHaveBeenCalled();
  });
  it('starts clean when the update goes away and comes back', async () => {
    await render(bar(status(brew)));
    await click(trigger());
    await click(button(t('claudeUpdate.checkAgain')));
    expect(dialog()!.textContent).toContain(t('claudeUpdate.still', { current: '2.1.354' }));
    await render(bar(status({ ...brew, state: 'upToDate' })));
    await render(bar(status(brew)));
    expect(dialog()).toBeNull();
    await click(trigger());
    expect(dialog()!.textContent).toContain(t('claudeUpdate.manual'));
  });
  it('a check that answers after the app’s own update took the slot leaves nothing behind', async () => {
    let answer!: (s: ClaudeUpdateStatus) => void;
    getClaudeUpdate.mockReturnValue(new Promise<ClaudeUpdateStatus>((r) => (answer = r)));
    await render(bar(status(brew)));
    await click(trigger());
    await click(button(t('claudeUpdate.checkAgain')));
    await render(bar(status(brew), appUpdate));
    await render(bar(status(brew)));
    await act(async () => answer(status(brew)));
    await click(trigger());
    expect(dialog()!.textContent).toContain(t('claudeUpdate.manual'));
    expect(button(t('claudeUpdate.checkAgain'))!.getAttribute('aria-busy')).toBeNull();
  });
  it('closes when the update is gone and keeps the focus in the bar', async () => {
    await render(bar(status(brew)));
    await click(trigger());
    await render(bar(status({ ...brew, state: 'upToDate' })));
    expect(dialog()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.closest('.ds-topbar')).toBeTruthy();
  });
});

describe('Settings, About', () => {
  const view = (claudeUpdate: ClaudeUpdateStatus | null) => <SettingsAbout {...({ orgId: 'A', claudeUpdate } as SectionProps)} />;
  const row = () => document.querySelector('.ds-setting')!;
  const show = async (s: ClaudeUpdateStatus) => render(view(s));

  it('available: the version, the newest one and the button; the facts have no Claude Code line', async () => {
    await show(status());
    expect(row().textContent).toContain('Claude Code2.1.356 is available');
    expect(row().textContent).toContain('2.1.354');
    expect([...document.querySelectorAll('dt')].map((e) => e.textContent)).not.toContain(t('settings.about.claude'));
    expect(text()).toContain('Versions come from the last check.');
    await click(button(t('claudeUpdate.action')));
    expect(updateClaude).toHaveBeenCalledTimes(1);
  });
  it('updating: the button is busy and the change is a status', async () => {
    await show(status({ state: 'updating' }));
    expect(row().querySelector('button')?.getAttribute('aria-busy')).toBe('true');
    expect(statusText()).toContain(t('claudeUpdate.running'));
  });
  it('failed: an alert with the reason, Try again, and the output and command behind the fold', async () => {
    await show(status({ state: 'failed', error: 'no network', detail: 'ECONNREFUSED' }));
    expect(row().querySelector('[role="alert"]')?.textContent).toBe(t('claudeUpdate.failedReason', { reason: 'no network' }));
    const fold = document.querySelector('details')!;
    expect(fold.querySelector('summary')?.textContent).toBe(t('req.plugin.showDetails'));
    expect(fold.textContent).toContain('ECONNREFUSED');
    expect(fold.textContent).toContain('claude update');
    await click(button(t('claudeUpdate.retry')));
    expect(updateClaude).toHaveBeenCalledTimes(1);
  });
  it('not native: the command under the row and Check again, and nothing is run', async () => {
    await show(status(brew));
    expect(text()).toContain('brew upgrade claude-code');
    expect(button(t('claudeUpdate.action'))).toBeUndefined();
    await click(button(t('claudeUpdate.checkAgain')));
    expect(getClaudeUpdate).toHaveBeenCalledWith(true);
    expect(updateClaude).not.toHaveBeenCalled();
  });
  it('the other states say what they are; only a failed check can be run again', async () => {
    for (const [state, key] of [['upToDate', 'claudeUpdate.upToDate'], ['unsupported', 'claudeUpdate.unsupported'], ['limited', 'claudeUpdate.limited'], ['disabled', 'claudeUpdate.disabled'], ['checkFailed', 'claudeUpdate.checkFailed'], ['unknown', 'settings.about.unknown']] as const) {
      await show(status({ state }));
      expect(row().textContent).toContain(t(key, { latest: '2.1.356' }));
      expect(row().querySelectorAll('button')).toHaveLength(state === 'checkFailed' ? 1 : 0);
    }
  });
});

describe('requirements banner', () => {
  const banner = (prereq: PrereqStatus, onRecheck = () => undefined) => <PrereqBanner orgId="A" prereq={prereq} signIn={{ running: false, error: null }} pluginAction={null} onRecheck={onRecheck} />;

  it('offers Update for me for a version that is too old, then checks again', async () => {
    const recheck = vi.fn();
    await render(banner(oldClaude, recheck));
    expect(text()).not.toContain('claude update');
    await click(button(t('req.claude.updateForMe')));
    expect(updateClaude).toHaveBeenCalledTimes(1);
    expect(recheck).toHaveBeenCalledTimes(1);
  });
  it('says why it failed', async () => {
    updateClaude.mockResolvedValue({ ok: false, error: 'Claude Code could not be updated: offline', detail: 'ECONNREFUSED' });
    await render(banner(oldClaude));
    await click(button(t('req.claude.updateForMe')));
    expect(text()).toContain('could not be updated: offline');
    expect(text()).toContain('ECONNREFUSED');
  });
  it('offers an install, and no command, when the version cannot be read or the app cannot update the install', async () => {
    for (const claude of [{ ...oldClaude.claude, version: null }, { ...oldClaude.claude, path: '/opt/homebrew/bin/claude' }]) {
      await render(banner({ ...oldClaude, claude }));
      expect(button(t('req.claude.updateForMe'))).toBeUndefined();
      expect(button(t(claude.version ? 'req.claude.installLatest' : 'req.claude.installAgain'))).toBeTruthy();
      expect(button(t('req.claude.copyCommand'))).toBeUndefined();
    }
    expect(updateClaude).not.toHaveBeenCalled();
  });
});
