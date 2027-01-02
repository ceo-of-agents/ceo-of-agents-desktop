// @vitest-environment jsdom
// The health popover's one button per problem: try again, sign in, ask the chief of staff, start a history.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from '../../src/renderer/TopBar';
import { t } from '../../src/shared/strings';
import type { HealthStatus } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: HealthStatus = { color: 'red', sentence: 'Problem.', hasRemote: true, ahead: 0, behind: 0, lastSyncAt: null, autoPushFailing: false, syncing: false, pushError: null };
const coa = { sync: vi.fn(), retryPush: vi.fn(), signInGithub: vi.fn(async () => undefined), cancelGithubSignIn: vi.fn(async () => undefined), startHistory: vi.fn() };
const copy = vi.fn(async () => undefined);
const ask = vi.fn();

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  (window as unknown as { coa: unknown }).coa = coa;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const noop = () => undefined;
const buttons = () => [...document.querySelectorAll('button')];
const press = async (label: string) => {
  const b = buttons().find((x) => x.textContent === label);
  expect(b, label).toBeDefined();
  await act(async () => b!.click());
};
const show = async (health: Partial<HealthStatus>, open = true, orgId = 'A') => {
  await act(async () =>
    root.render(
      <TopBar orgId={orgId} name="ACME" health={{ ...base, ...health }} plugin={null} appUpdate={null} claudeUpdate={null} pluginAction={null} usage={null} cosName="Ada" onRetryPlugin={noop}
        panelHidden={false} waitingCount={0} onTogglePanel={noop} askFixPending={false} onAskFix={ask} onAskRules={noop} chartOpen={false} onToggleChart={noop} />,
    ),
  );
  if (open) await act(async () => buttons().find((b) => (b.getAttribute('aria-label') ?? '').startsWith('hq health'))!.click());
};
const text = () => document.body.textContent ?? '';
const labelled = (label: string) => buttons().some((b) => b.textContent === label);

describe('health popover: GitHub and history', () => {
  it('offers Try again when GitHub cannot be reached, and says when it fails again', async () => {
    coa.sync.mockResolvedValue(false);
    await show({ syncProblem: 'offline' });
    await press(t('health.tryAgain'));
    expect(coa.sync).toHaveBeenCalledWith('A');
    expect(text()).toContain(t('health.stillFailing'));
  });

  it('retries the automatic push where that is what failed', async () => {
    coa.retryPush.mockResolvedValue(true);
    await show({ color: 'yellow', autoPushFailing: true, syncProblem: 'other', ahead: 1 });
    await press(t('health.tryAgain'));
    expect(coa.retryPush).toHaveBeenCalledWith('A');
    expect(text()).not.toContain(t('health.stillFailing'));
  });

  it('signs in, shows the code with Copy and Cancel', async () => {
    await show({ syncProblem: 'signIn', signInOffered: true });
    expect(labelled(t('health.askCos', { cosName: 'Ada' }))).toBe(false);
    await press(t('health.github.signIn'));
    expect(coa.signInGithub).toHaveBeenCalledWith('A');
    await show({ color: 'green', githubSignIn: { running: true, code: 'AB12-CD34', error: null } }, false);
    expect(text()).toContain('AB12-CD34');
    await press(t('copy.code'));
    expect(copy).toHaveBeenCalledWith('AB12-CD34');
    await press(t('health.github.cancel'));
    expect(coa.cancelGithubSignIn).toHaveBeenCalled();
  });

  it('says it is sending once signed in, with nothing left to cancel', async () => {
    await show({ githubSignIn: { running: true, code: null, error: null, sending: true } });
    expect(text()).toContain(t('health.github.sending'));
    expect(labelled(t('health.github.cancel'))).toBe(false);
    expect(labelled(t('health.github.signIn'))).toBe(false);
  });

  it('asks the chief of staff where the app cannot sign in, and for a refused account', async () => {
    for (const syncProblem of ['signIn', 'permission'] as const) {
      await show({ syncProblem }, syncProblem === 'signIn');
      expect(labelled(t('health.github.signIn'))).toBe(false);
      expect(labelled(t('health.askCos', { cosName: 'Ada' }))).toBe(true);
    }
    await press(t('health.askCos', { cosName: 'Ada' }));
    expect(ask).toHaveBeenCalled();
  });

  it('starts a history, and offers Try again when it fails', async () => {
    coa.startHistory.mockResolvedValue({ ok: false, reason: 'failed' });
    await show({ noHistory: true, hasRemote: false });
    expect(text()).toContain(t('health.history.what'));
    await press(t('health.history.start'));
    expect(text()).toContain(t('health.history.failed'));
    expect(labelled(t('health.tryAgain'))).toBe(true);
  });

  it('keeps a running Try again or first save with the org it was started for', async () => {
    coa.sync.mockReturnValue(new Promise(() => undefined));
    await show({ syncProblem: 'offline' });
    await press(t('health.tryAgain'));
    await show({ syncProblem: 'offline' }, false, 'B');
    expect(labelled(t('health.tryAgain'))).toBe(true);
    coa.startHistory.mockReturnValue(new Promise(() => undefined));
    await show({ noHistory: true, hasRemote: false }, false, 'B');
    await press(t('health.history.start'));
    await show({ noHistory: true, hasRemote: false }, false, 'C');
    expect(labelled(t('health.history.start'))).toBe(true);
  });

  it('has no Connect to GitHub button', async () => {
    await show({ color: 'orange', hasRemote: false });
    expect(text()).not.toContain('Connect to GitHub');
  });
});
