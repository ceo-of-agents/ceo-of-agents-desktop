// @vitest-environment jsdom
// A text that says "click X" is shown only where a button X exists: the top bar and the setup screen name different ones.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PrereqBanner } from '../../src/renderer/PrereqBanner';
import { Prereqs } from '../../src/renderer/Prereqs';
import { pluginRetryVars } from '../../src/renderer/requirements-logic';
import { TopBar } from '../../src/renderer/TopBar';
import { pluginErrorVars, signInErrorVars } from '../../src/shared/button-labels';
import { t } from '../../src/shared/strings';
import type { PluginActionState, PluginStatus, PrereqStatus, SignInState } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plugin = (over: Partial<PluginStatus>): PluginStatus => ({
  state: 'ok', installed: '0.28.0', latest: '0.28.0', updateAvailable: false, hqFrameworkVersion: '0.28.0', orgUpdateAvailable: false, belowMinimum: false, minimum: '0.13.0', latestCheckFailed: false, dev: false,
  source: 'bundled', bundledVersion: '0.28.0', updateTarget: '0.28.0', ...over,
});
const prereq = (over: Partial<PrereqStatus> = {}): PrereqStatus => ({
  claude: { found: true, path: '/c', version: '2.1.330', supported: true, range: '' },
  signedIn: true,
  git: { found: true, version: '2.45', devToolsMissing: false },
  plugin: plugin({ state: 'missing', installed: null, source: null }),
  checkedAt: 'now',
  ...over,
});
const idle: SignInState = { running: false, error: null };
const failed = (error: string): PluginActionState => ({ running: false, action: 'install', error });
const noop = () => undefined;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (window as unknown as { coa: unknown }).coa = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (async () => null) });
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

/** Every button the text says to click is on screen. */
const expectNamedButtons = (text: string) => {
  expect(text).not.toMatch(/\{\w+\}/);
  const after = text.split(/\b[Cc]lick /).slice(1);
  expect(after.length).toBeGreaterThan(0);
  const shown = [...document.querySelectorAll('button, summary')].map((b) => b.textContent ?? '').filter(Boolean);
  for (const rest of after) expect(shown.some((name) => rest.startsWith(name) && !/^\w/.test(rest.slice(name.length))), `a button for "${rest}"`).toBe(true);
};
const shows = (text: string) => expect(document.body.textContent).toContain(text);

describe('a text that names a button names one of its own place', () => {
  it.each(['plugin.err.addSource.topBar', 'plugin.err.install.topBar'] as const)('top bar: %s', async (key) => {
    const text = t(key, pluginErrorVars('topBar'));
    await render(
      <TopBar orgId="A" name="ACME" health={null} plugin={plugin({})} appUpdate={null} claudeUpdate={null} pluginAction={failed(text)} usage={null} cosName="Ada" onRetryPlugin={noop}
        panelHidden={false} waitingCount={0} onTogglePanel={noop} onAskFix={noop} onAskRules={noop} askFixPending={false} chartOpen={false} onToggleChart={noop} />,
    );
    const fold = document.querySelector('details')!;
    await act(async () => fold.querySelector('summary')!.click());
    expect(fold.open).toBe(true);
    expect(fold.textContent).toContain(text);
    expectNamedButtons(text);
  });

  it.each(['plugin.err.addSource', 'plugin.err.install'] as const)('setup screen: %s', async (key) => {
    const text = t(key, pluginErrorVars('setup'));
    await render(<Prereqs orgId="A" prereq={prereq()} signIn={idle} pluginAction={failed(text)} onRecheck={noop} />);
    shows(text);
    expectNamedButtons(text);
  });

  it('setup screen, wizard: no connection', async () => {
    await render(<Prereqs orgId={null} prereq={prereq({ plugin: null })} signIn={idle} pluginAction={null} pluginReady={{ ok: false, error: 'offline', code: 'offline' }} onRecheck={noop} onRetry={noop} />);
    const text = t('req.plugin.offline', pluginRetryVars());
    shows(text);
    expectNamedButtons(text);
  });

  it.each(['signin.err.start', 'signin.err.notFinished', 'signin.err.timeout'] as const)('setup screen: %s', async (key) => {
    const text = t(key, signInErrorVars());
    await render(<Prereqs orgId="A" prereq={prereq({ signedIn: false })} signIn={{ ...idle, error: text }} pluginAction={null} onRecheck={noop} />);
    shows(text);
    expectNamedButtons(text);
    // The sign-in row names the button by the label it has after the failure.
    shows(t('req.signin.no', { signIn: t('prereq.signIn.again') }));
  });

  it('setup screen: the missing add-on names Install, and Try again after a failed install', async () => {
    const screen = (action: PluginActionState | null) => <Prereqs orgId="A" prereq={prereq()} signIn={idle} pluginAction={action} onRecheck={noop} />;
    await render(screen(null));
    const before = t('prereq.plugin.missing', { install: t('prereq.plugin.install') });
    shows(before);
    expectNamedButtons(before);
    await render(screen(failed('boom')));
    const after = t('prereq.plugin.missing', { install: t('prereq.plugin.tryAgain') });
    shows(after);
    expectNamedButtons(after);
  });

  it('banner: a failed install leaves its button, and the text, at Install', async () => {
    await render(<PrereqBanner orgId="A" prereq={prereq()} signIn={idle} pluginAction={failed('boom')} onRecheck={noop} />);
    const text = t('prereq.plugin.missing', { install: t('prereq.plugin.install') });
    shows(text);
    expectNamedButtons(text);
  });

  it('banner: no sign-in button while the sign-in runs, so none is named', async () => {
    await render(<PrereqBanner orgId="A" prereq={prereq({ signedIn: false })} signIn={{ ...idle, running: true }} pluginAction={null} onRecheck={noop} />);
    shows(t('req.signin.no.noButton'));
    expect(document.body.textContent).not.toContain(t('req.signin.no', { signIn: t('prereq.signIn') }));
  });
});
