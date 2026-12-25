// @vitest-environment jsdom
// A text that says "click X" is shown only where a button X exists: the top bar and the setup screen name different ones.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Prereqs } from '../../src/renderer/Prereqs';
import { TopBar } from '../../src/renderer/TopBar';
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
const idle: SignInState = { running: false, url: null, error: null };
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
  const names = [...text.matchAll(/click ([A-Z][a-z]+(?: [a-z]+)*)/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(0);
  const shown = [...document.querySelectorAll('button, summary')].map((b) => b.textContent);
  for (const name of names) expect(shown).toContain(name);
};
const shows = (text: string) => expect(document.body.textContent).toContain(text);

describe('a text that names a button names one of its own place', () => {
  it.each(['plugin.err.addSource.topBar', 'plugin.err.install.topBar'] as const)('top bar: %s', async (key) => {
    await render(
      <TopBar orgId="A" name="ACME" health={null} plugin={plugin({})} appUpdate={null} claudeUpdate={null} pluginAction={failed(t(key))} usage={null} cosName="Ada" onRetryPlugin={noop}
        panelHidden={false} waitingCount={0} onTogglePanel={noop} onAskFix={noop} askFixPending={false} chartOpen={false} onToggleChart={noop} />,
    );
    const fold = document.querySelector('details')!;
    await act(async () => fold.querySelector('summary')!.click());
    expect(fold.open).toBe(true);
    expect(fold.textContent).toContain(t(key));
    expectNamedButtons(t(key));
  });

  it.each(['plugin.err.addSource', 'plugin.err.install'] as const)('setup screen: %s', async (key) => {
    await render(<Prereqs orgId="A" prereq={prereq()} signIn={idle} pluginAction={failed(t(key))} onRecheck={noop} />);
    shows(t(key));
    expectNamedButtons(t(key));
  });

  it('setup screen, wizard: no connection', async () => {
    await render(<Prereqs orgId={null} prereq={prereq({ plugin: null })} signIn={idle} pluginAction={null} pluginReady={{ ok: false, error: 'offline', code: 'offline' }} onRecheck={noop} onRetry={noop} />);
    shows(t('req.plugin.offline'));
    expectNamedButtons(t('req.plugin.offline'));
  });

  it('setup screen: the sign-in did not start', async () => {
    await render(<Prereqs orgId="A" prereq={prereq({ signedIn: false })} signIn={{ ...idle, error: t('signin.err.start') }} pluginAction={null} onRecheck={noop} />);
    shows(t('signin.err.start'));
    expectNamedButtons(t('signin.err.start'));
  });
});
