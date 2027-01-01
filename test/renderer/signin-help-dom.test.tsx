// @vitest-environment jsdom
// The sign-in row and the banner while a sign-in runs: the page in the browser first, the window only for a page with a code.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrereqBanner } from '../../src/renderer/PrereqBanner';
import { Prereqs } from '../../src/renderer/Prereqs';
import { t } from '../../src/shared/strings';
import type { PrereqStatus, SignInState } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const prereq: PrereqStatus = {
  claude: { found: true, path: '/c', version: '2.1.330', supported: true, range: '' },
  signedIn: false,
  git: { found: true, version: '2.45', devToolsMissing: false },
  plugin: null,
  checkedAt: 'now',
};
const FORBIDDEN = /terminal|command window|https?:/i;
const command = "'/c' auth login";

const calls = { signIn: vi.fn(), retrySignIn: vi.fn(), cancelSignIn: vi.fn(), startSignInInTerminal: vi.fn(), openTerminal: vi.fn() };
let host: HTMLDivElement;
let root: Root;

const system = (windows: boolean) => vi.stubGlobal('navigator', { platform: windows ? 'Win32' : 'MacIntel', userAgent: '', language: 'en', languages: ['en'] });

beforeEach(() => {
  for (const f of Object.values(calls)) f.mockReset().mockResolvedValue(undefined);
  (window as unknown as { coa: unknown }).coa = new Proxy(calls as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (k === 'onEvent' ? () => () => undefined : async () => null) });
  system(false);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const places = {
  screen: (signIn: SignInState) => <Prereqs orgId="A" prereq={prereq} signIn={signIn} pluginAction={null} onRecheck={() => undefined} />,
  banner: (signIn: SignInState) => <PrereqBanner orgId="A" prereq={prereq} signIn={signIn} pluginAction={null} onRecheck={() => undefined} />,
};
const render = async (el: ReactElement) => {
  await act(async () => root.render(el));
};
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const click = async (label: string) => {
  expect(button(label), label).toBeTruthy();
  await act(async () => button(label)!.click());
};
const help = () => host.querySelector('.signin-help') as HTMLElement;
const outside = () => {
  const copy = host.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.signin-help').forEach((d) => d.remove());
  return copy.textContent ?? '';
};
const running: SignInState = { running: true, error: null, command };

describe.each(['screen', 'banner'] as const)('%s', (place) => {
  const el = places[place];

  it('first the page in the browser: no steps, no link, no field, three buttons', async () => {
    await render(el(running));
    expect(help().textContent).toContain(t('prereq.signIn.browser', { again: t('prereq.signIn.again') }));
    expect([...help().querySelectorAll('button')].map((b) => b.textContent)).toEqual([t('prereq.signIn.again'), t('prereq.signIn.codeShown'), t('prereq.cancel')]);
    expect(help().textContent).not.toMatch(FORBIDDEN);
    expect(host.querySelectorAll('ol, a, input, textarea, details')).toHaveLength(0);
    expect(outside()).not.toMatch(FORBIDDEN);
    await click(t('prereq.signIn.again'));
    await click(t('prereq.cancel'));
    expect(calls.retrySignIn).toHaveBeenCalledTimes(1);
    expect(calls.cancelSignIn).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('"The page shows a code" opens the steps (Windows: %s)', async (windows) => {
    system(windows);
    await render(el(running));
    await click(t('prereq.signIn.codeShown'));
    const start = t(windows ? 'prereq.signIn.startWindowWindows' : 'prereq.signIn.startWindow');
    expect(help().querySelectorAll('li')).toHaveLength(6);
    expect(help().textContent).toContain(t('prereq.signIn.noPaste', { again: t('prereq.signIn.again') }));
    expect(help().textContent).toContain(t(windows ? 'prereq.signIn.step.pasteWindows' : 'prereq.signIn.step.paste'));
    expect(help().querySelector('details code')?.textContent).toBe(command);
    expect(help().querySelector('details')?.open).toBe(false);
    expect(button(t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal'))).toBeTruthy();
    if (windows) expect(help().textContent).not.toMatch(/terminal|cmd\+/i);
    expect(outside()).not.toMatch(FORBIDDEN);
    expect(host.querySelectorAll('button.ds-button--primary').length).toBeLessThanOrEqual(1);
    expect(help().querySelector('.ds-button--primary')).toBeNull();
    await click(start);
    expect(calls.startSignInInTerminal.mock.calls).toEqual([[]]);
  });

  it('a further try shows the steps at once', async () => {
    await render(el({ ...running, again: true }));
    expect(help().querySelectorAll('li')).toHaveLength(6);
    expect(button(t('prereq.signIn.codeShown'))).toBeUndefined();
  });

  it('while the window is open: the steps without the click, Try again and Cancel', async () => {
    await render(el({ ...running, mode: 'terminal' }));
    expect(help().textContent).toContain(t('prereq.signIn.inWindow'));
    expect(help().querySelectorAll('li')).toHaveLength(5);
    expect(button(t('prereq.signIn.startWindow'))).toBeUndefined();
    expect(button(t('prereq.signIn.again'))).toBeTruthy();
    expect(button(t('prereq.cancel'))).toBeTruthy();
  });

  it.each([false, true])('a window that did not open: the error, the command, Try again and Cancel (Windows: %s)', async (windows) => {
    system(windows);
    await render(el({ running: true, error: t('signin.window.failed'), mode: 'terminal', command }));
    expect(help().textContent).toContain(t('signin.window.failed'));
    expect(help().querySelector('code')?.textContent).toBe(command);
    expect(help().querySelector('details, ol')).toBeNull();
    expect(button(t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal'))).toBeTruthy();
    expect(host.textContent).not.toContain(t('prereq.signIn.signingIn'));
    if (place === 'screen') expect(host.textContent).toContain(t('prereq.status.waitingForYou'));
    await click(t('prereq.signIn.again'));
    await click(t('prereq.cancel'));
    expect(calls.retrySignIn).toHaveBeenCalledTimes(1);
    expect(calls.cancelSignIn).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('the steps say what to do with the address when no page opens (Windows: %s)', async (windows) => {
    system(windows);
    await render(el({ ...running, again: true }));
    expect(help().textContent).toContain('If no page opens, copy the address shown in the window and paste it in your browser.');
  });

  it('after the time limit: the error and the command to copy', async () => {
    await render(el({ running: false, error: t('signin.byHand.timeout', { retry: t('prereq.signIn.again') }), command }));
    expect(help().textContent).toContain(t('signin.byHand.timeout', { retry: t('prereq.signIn.again') }));
    expect(help().querySelector('code')?.textContent).toBe(command);
    await click(t('prereq.signIn.again'));
    expect(calls.signIn).toHaveBeenCalledTimes(1);
  });
});
