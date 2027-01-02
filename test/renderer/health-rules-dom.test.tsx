// @vitest-environment jsdom
// What the health popover says of saved rules that are too broad: the app leaves them out, Claude Code can still apply them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixRulesMessage } from '../../src/renderer/logic';
import { TopBar } from '../../src/renderer/TopBar';
import { t, tn } from '../../src/shared/strings';
import type { HealthStatus } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const health: HealthStatus = {
  color: 'green', sentence: 'All good.', hasRemote: false, ahead: 0, behind: 0, lastSyncAt: null, autoPushFailing: false, syncing: false, pushError: null,
  droppedRules: { local: ['Bash(python *)'], project: ['WebFetch'] },
};

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  (window as unknown as { coa: unknown }).coa = {};
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const click = async (match: (b: HTMLButtonElement) => boolean) => {
  const b = [...document.querySelectorAll('button')].find(match);
  expect(b).toBeDefined();
  await act(async () => b!.click());
};
const noop = () => undefined;

describe('health popover: rules that are too broad', () => {
  it('a rule in the committed settings has a button that only sends the request', async () => {
    const ask = vi.fn();
    const broad: HealthStatus = { ...health, broadRules: { local: [], project: ['Bash(gh *)'] } };
    await act(async () =>
      root.render(
        <TopBar orgId="A" name="ACME" health={broad} plugin={null} appUpdate={null} claudeUpdate={null} pluginAction={null} usage={null} cosName="Ada" onRetryPlugin={noop}
          panelHidden={false} waitingCount={0} onTogglePanel={noop} askFixPending={false} onAskFix={noop} onAskRules={ask} chartOpen={false} onToggleChart={noop} />,
      ),
    );
    await click((b) => (b.getAttribute('aria-label') ?? '').startsWith('hq health'));
    await click((b) => b.textContent === tn('health.rules.ask', 1, { cosName: 'Ada' }));
    expect(ask).toHaveBeenCalledWith(fixRulesMessage(['Bash(gh *)']));
    expect(fixRulesMessage(['Bash(gh *)'])).toContain('`Bash(gh *)`');
  });

  it('a very long rule is cut in the request', () => {
    expect(fixRulesMessage(['a'.repeat(500), 'b'])).toContain(`\`${'a'.repeat(200)}\`, \`b\``);
  });

  it('never says they are off', async () => {
    await act(async () =>
      root.render(
        <TopBar orgId="A" name="ACME" health={health} plugin={null} appUpdate={null} claudeUpdate={null} pluginAction={null} usage={null} cosName="Ada" onRetryPlugin={noop}
          panelHidden={false} waitingCount={0} onTogglePanel={noop} askFixPending={false} onAskFix={noop} onAskRules={noop} chartOpen={false} onToggleChart={noop} />,
      ),
    );
    await click((b) => (b.getAttribute('aria-label') ?? '').startsWith('hq health'));
    await click((b) => b.textContent === t('health.rules.show'));
    const text = () => document.body.textContent ?? '';
    expect(text()).toContain('2 saved permission rules are too broad');
    expect(text()).toContain('Claude Code reads them itself, so it can act without asking you. Clean up removes them.');
    expect(text()).toContain('Claude Code reads that file itself and can apply them.');
    expect(text()).not.toMatch(/ignored|does not use/);
    await click((b) => b.textContent === t('health.rules.cleanUp'));
    expect(text()).toContain(tn('health.rules.confirm', 1));
    expect(tn('health.rules.confirm', 1)).toBe("Remove 1 rule that is too broad from this org's local settings?");
    expect(t('settings.rules.dropped')).toBe('Too broad: Claude Code can still apply it');
  });
});
