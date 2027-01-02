// @vitest-environment jsdom
// "Install or update it here": Claude Code and the add-on get one button where a person is blocked by them.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockedContext, type Blocked } from '../../src/renderer/blocked-context';
import { BackfillLine } from '../../src/renderer/ChapterBackfill';
import { ClaudeFix } from '../../src/renderer/ClaudeFix';
import { ModelUpdateLine } from '../../src/renderer/ModelUpdateLine';
import { SidePanel } from '../../src/renderer/SidePanel';
import { StreamsSection } from '../../src/renderer/StreamsSection';
import { heldOf } from './held';
import { infoOf, waitingItem } from './streams-sample';
import { FailedView } from '../../src/renderer/create-org/ResultViews';
import { IDLE_FIXES } from '../../src/renderer/prereq-fix-view';
import { OrgUpdateFix } from '../../src/renderer/OrgUpdateFix';
import { TopBar } from '../../src/renderer/TopBar';
import { EMPTY_BACKFILL, type ChaptersInfo } from '../../src/shared/chapters';
import { t } from '../../src/shared/strings';
import type { ClaudeUpdateStatus, HealthStatus, PluginStatus, PrereqFixState, PrereqStatus } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status = (patch: Partial<ClaudeUpdateStatus> = {}): ClaudeUpdateStatus => ({ state: 'available', current: '2.1.354', latest: '2.1.356', native: true, command: 'claude update', checking: false, error: null, ...patch });
const brew = { native: false, command: 'brew upgrade claude-code' };
const npm = { native: false, command: 'npm install -g @anthropic-ai/claude-code@latest' };

const coa = {
  getClaudeUpdate: vi.fn(async () => status()),
  updateClaude: vi.fn(async () => ({ ok: true as const })),
  startPrereqFix: vi.fn(async () => undefined),
  cancelPrereqFix: vi.fn(async () => undefined),
  installPlugin: vi.fn(async () => undefined),
  updateOrg: vi.fn(async () => undefined),
};
const askCos = vi.fn();
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  for (const f of [...Object.values(coa), askCos]) f.mockClear();
  coa.getClaudeUpdate.mockResolvedValue(status());
  (window as unknown as { coa: unknown }).coa = new Proxy(coa as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (async () => null) });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const plugin = (patch: Partial<PluginStatus> = {}) => ({ state: 'ok', updateAvailable: false, orgUpdateAvailable: false, dev: false, minimum: '0.13.0', ...patch }) as PluginStatus;
const blocked = (fix: PrereqFixState = IDLE_FIXES.claude, pluginStatus: PluginStatus | null = null): Blocked => ({
  orgId: 'o1',
  prereq: { plugin: pluginStatus } as PrereqStatus,
  signIn: { running: false, error: null },
  pluginAction: null,
  fixes: { ...IDLE_FIXES, claude: fix },
  updateRunning: false,
  update: { updating: false, failure: null, run: () => undefined },
  banner: false,
  cosName: 'Ada',
  askFixPending: false,
  askCos,
});
const render = (el: ReactElement, b: Blocked = blocked()) =>
  act(async () => {
    root.render(<BlockedContext.Provider value={b}>{el}</BlockedContext.Provider>);
  });
const button = (label: string) => [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === label);
const click = async (el: Element | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
};
const text = () => document.body.textContent ?? '';
const failed: PrereqFixState = { phase: 'failed', canCancel: false, error: 'The download stopped.', next: 'retry', detail: 'ECONNRESET' };

describe('the install or update of Claude Code, where it is needed', () => {
  it('missing: one Install button, its progress, the failure and Try again, and done after a run', async () => {
    const onDone = vi.fn();
    const el = <ClaudeFix need="missing" onDone={onDone} />;
    await render(el);
    await click(button(t('req.claude.install')));
    expect(coa.startPrereqFix).toHaveBeenCalledWith('claude');
    await render(el, blocked({ phase: 'installing', canCancel: false }));
    expect(text()).toContain(t('prereqFix.claude.installing'));
    await render(el, blocked(failed));
    expect(text()).toContain('The download stopped.');
    expect(onDone).not.toHaveBeenCalled();
    await click(button(t('prereqFix.tryAgain')));
    expect(coa.startPrereqFix).toHaveBeenCalledTimes(2);
    await render(el, blocked({ phase: 'installing', canCancel: false }));
    await render(el, blocked({ phase: 'idle', canCancel: false, done: true }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('too old and native: Update for me', async () => {
    const onDone = vi.fn();
    await render(<ClaudeFix need="old" onDone={onDone} />);
    await click(button(t('req.claude.updateForMe')));
    expect(coa.updateClaude).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalled();
    expect(coa.startPrereqFix).not.toHaveBeenCalled();
  });

  it('too old and not native: the installer, never claude update', async () => {
    coa.getClaudeUpdate.mockResolvedValue(status(brew));
    await render(<ClaudeFix need="old" />);
    // The command for that copy is only behind "Show details".
    expect(document.querySelector('details')!.open).toBe(false);
    expect(document.querySelector('details')!.textContent).toContain('brew upgrade');
    await click(button(t('req.claude.installLatest')));
    expect(coa.startPrereqFix).toHaveBeenCalledWith('claude');
    expect(coa.updateClaude).not.toHaveBeenCalled();
  });

  it('a cancelled install is not done: the same button stays', async () => {
    coa.getClaudeUpdate.mockResolvedValue(status(brew));
    const view = <FailedView created={false} text={t('setup.needsUpdate')} answersFile="" folder="/tmp/x" steps={[]} needsClaudeUpdate onRetry={() => undefined} onChooseOther={() => undefined} onBack={() => undefined} />;
    await render(view);
    await click(button(t('req.claude.installLatest')));
    await render(view, blocked({ phase: 'downloading', canCancel: true }));
    await click(button(t('prereq.cancel')));
    expect(coa.cancelPrereqFix).toHaveBeenCalledWith('claude');
    await render(view);
    expect(button(t('req.claude.installLatest'))).toBeTruthy();
    expect(button(t('createOrg.tryAgain'))).toBeUndefined();
  });

  it('an npm copy: says before the click that it is removed, and only for npm', async () => {
    coa.getClaudeUpdate.mockResolvedValue(status(npm));
    await render(<ClaudeFix need="old" />);
    expect(text()).toContain(t('claudeUpdate.replaces'));
    await render(<ModelUpdateLine text="x" need={{ model: 'Opus', had: '2.1.354' }} status={status(npm)} canRetry onRetry={() => undefined} />);
    expect(text()).toContain(t('claudeUpdate.replaces'));
    await render(<ModelUpdateLine text="x" need={{ model: 'Opus', had: '2.1.354' }} status={status(brew)} canRetry onRetry={() => undefined} />);
    expect(text()).not.toContain(t('claudeUpdate.replaces'));
  });

  it('nothing newer while still too old: says so, and is not done', async () => {
    const onDone = vi.fn();
    coa.getClaudeUpdate.mockResolvedValueOnce(status()).mockResolvedValue(status({ state: 'upToDate' }));
    coa.updateClaude.mockResolvedValueOnce({ ok: false, error: 'Up to date' } as never);
    await render(<ClaudeFix need="old" onDone={onDone} />);
    await click(button(t('req.claude.updateForMe')));
    expect(text()).toContain(t('claudeUpdate.noneYet'));
    expect(button(t('req.claude.updateForMe'))).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('nothing newer because it was updated elsewhere: done', async () => {
    const onDone = vi.fn();
    coa.getClaudeUpdate.mockResolvedValueOnce(status()).mockResolvedValue(status({ state: 'upToDate', current: '2.1.356' }));
    coa.updateClaude.mockResolvedValueOnce({ ok: false, error: 'Up to date' } as never);
    await render(<ClaudeFix need="old" onDone={onDone} />);
    await click(button(t('req.claude.updateForMe')));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a new org that needs a newer Claude Code: the update first, then Try again', async () => {
    const view = <FailedView created={false} text={t('setup.needsUpdate')} answersFile="" folder="/tmp/x" steps={[]} needsClaudeUpdate onRetry={() => undefined} onChooseOther={() => undefined} onBack={() => undefined} />;
    await render(view);
    expect(button(t('createOrg.tryAgain'))).toBeUndefined();
    await click(button(t('req.claude.updateForMe')));
    expect(button(t('createOrg.tryAgain'))).toBeTruthy();
    expect(button(t('req.claude.updateForMe'))).toBeUndefined();
  });
});

describe('an org that needs its update', () => {
  it('offers Update when there is one', async () => {
    await render(<OrgUpdateFix />, blocked(undefined, plugin({ orgUpdateAvailable: true })));
    await click(button(t('plugin.update')));
    expect(coa.updateOrg).toHaveBeenCalledWith('o1');
  });

  it('asks the chief of staff when there is none, since Update would do nothing', async () => {
    await render(<OrgUpdateFix />, blocked(undefined, plugin()));
    expect(button(t('plugin.update'))).toBeUndefined();
    await click(button(t('health.askCos', { cosName: 'Ada' })));
    expect(askCos).toHaveBeenCalledWith(t('cos.msg.fixOrgFormat'));
    expect(coa.updateOrg).not.toHaveBeenCalled();
  });

  it('puts the button on the chapters line', async () => {
    const info: ChaptersInfo = { cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: {}, problems: [] }, notReady: 'updateOrg' };
    await render(<BackfillLine orgId="o1" notice="updateOrg" info={info} onReview={() => undefined} onHideDone={() => undefined} />, blocked(undefined, plugin({ orgUpdateAvailable: true })));
    await click(button(t('plugin.update')));
    expect(coa.updateOrg).toHaveBeenCalledWith('o1');
  });
});

describe('the health popover and the add-on', () => {
  const health = (cause: HealthStatus['cause']): HealthStatus => ({ color: 'red', sentence: 'Problem.', cause, hasRemote: true, ahead: 0, behind: 0, lastSyncAt: null, autoPushFailing: false, syncing: false, pushError: null });
  const open = async (h: HealthStatus, p: PluginStatus | null) => {
    await render(
      <TopBar orgId="o1" name="ACME" health={h} plugin={p} appUpdate={null} pluginAction={null} usage={null} cosName="Ada" onRetryPlugin={() => undefined}
        panelHidden={false} waitingCount={0} onTogglePanel={() => undefined} onAskFix={() => undefined} onAskRules={() => undefined} askFixPending={false} chartOpen={false} onToggleChart={() => undefined} />,
    );
    await click([...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label')?.startsWith('hq health')));
  };
  const inPopover = (label: string) => [...(document.querySelector('[role="dialog"]')?.querySelectorAll('button') ?? [])].find((x) => x.textContent?.trim() === label);

  it('missing: installs it', async () => {
    await open(health('pluginMissing'), null);
    await click(inPopover(t('prereq.plugin.install')));
    expect(coa.installPlugin).toHaveBeenCalledWith('o1');
  });

  it('too old with an update: updates the org', async () => {
    await open(health('pluginOld'), plugin({ updateAvailable: true }));
    await click(inPopover(t('plugin.update')));
    expect(coa.updateOrg).toHaveBeenCalledWith('o1');
  });

  it('too old with no update the app can run: asks the chief of staff, never a button that does nothing', async () => {
    await open(health('pluginOld'), plugin());
    await click(inPopover(t('health.askCos', { cosName: 'Ada' })));
    expect(askCos).toHaveBeenCalledWith(t('cos.msg.fixPluginOld', { minimum: '0.13.0' }));
    expect(document.querySelector('[aria-label^="hq health"]')!.getAttribute('aria-expanded')).toBe('false');
    expect(coa.updateOrg).not.toHaveBeenCalled();
  });

  it('beside a failing push: both buttons, only the add-on one primary', async () => {
    await open({ ...health('pluginMissing'), autoPushFailing: true }, null);
    expect(inPopover(t('health.tryAgain'))).toBeTruthy();
    expect([...document.querySelectorAll('[role="dialog"] .ds-button--primary')]).toEqual([inPopover(t('prereq.plugin.install'))]);
  });
});

describe('the chat line of a model that needs a newer Claude Code, on a copy the app cannot update', () => {
  const line = <ModelUpdateLine text="x" need={{ model: 'Opus', had: '2.1.354' }} status={status(brew)} canRetry onRetry={() => undefined} />;
  const plateButtons = () => [...document.querySelectorAll('.ds-error-plate .ds-banner__actions button')];

  it('keeps one button through install, failure and retry', async () => {
    await render(line);
    expect(plateButtons()).toHaveLength(1);
    await click(plateButtons()[0]);
    await render(line, blocked({ phase: 'installing', canCancel: false }));
    expect(plateButtons()[0].getAttribute('aria-busy')).toBe('true');
    expect(text()).toContain(t('prereqFix.claude.installing'));
    await render(line, blocked(failed));
    expect(text()).toContain('The download stopped.');
    expect(plateButtons().map((b) => b.textContent)).toEqual([t('prereqFix.tryAgain')]);
    await click(plateButtons()[0]);
    expect(coa.startPrereqFix).toHaveBeenCalledTimes(2);
    expect(coa.updateClaude).not.toHaveBeenCalled();
  });
});

describe('the waiting list and the streams of an org that needs its update', () => {
  const behind = () => blocked(undefined, plugin({ orgUpdateAvailable: true }));

  it('puts the button under the older-format hint', async () => {
    await render(
      <SidePanel orgId="o1" cosName="Ada" waiting={[waitingItem('A1', { action: null })]} departments={[]} tabs={[]} busyTabIds={[]} cosBusy={false} cosTurnStartedAt={null} onAnswer={() => undefined} onChat={() => undefined} onOpenChart={() => undefined} held={heldOf('o1', [])} revealWaiting={0} />,
      behind(),
    );
    expect(text()).toContain(t('waiting.untaggedHint'));
    await click(button(t('plugin.update')));
    expect(coa.updateOrg).toHaveBeenCalledWith('o1');
  });

  it('offers it when a search for streams is refused', async () => {
    (window as unknown as { coa: unknown }).coa = { ...coa, estimateStreamFind: async () => ({ ok: false, reason: 'updateOrg' }) };
    await render(<StreamsSection orgId="o1" cosName="Ada" info={infoOf([])} openSlug={null} closing={new Set()} onOpen={() => undefined} onRefresh={async () => undefined} open onToggle={() => undefined} />, behind());
    await click(button(t('streams.intro.find')));
    expect(text()).toContain(t('streams.intro.err.updateOrg'));
    await click(button(t('plugin.update')));
    expect(coa.updateOrg).toHaveBeenCalledWith('o1');
  });

  it('stops offering it once the org is updated', async () => {
    (window as unknown as { coa: unknown }).coa = { ...coa, estimateStreamFind: async () => ({ ok: false, reason: 'updateOrg' }) };
    const el = <StreamsSection orgId="o1" cosName="Ada" info={infoOf([])} openSlug={null} closing={new Set()} onOpen={() => undefined} onRefresh={async () => undefined} open onToggle={() => undefined} />;
    await render(el, behind());
    await click(button(t('streams.intro.find')));
    await render(el, blocked(undefined, plugin()));
    expect(text()).not.toContain(t('streams.intro.err.updateOrg'));
    expect(button(t('health.askCos', { cosName: 'Ada' }))).toBeUndefined();
    expect(button(t('plugin.update'))).toBeUndefined();
  });
});
