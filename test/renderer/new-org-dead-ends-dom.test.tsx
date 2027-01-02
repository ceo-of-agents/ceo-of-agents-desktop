// @vitest-environment jsdom
// The buttons that solve a problem where it appears: the add-on install on the done screen, the privacy settings for a notes
// folder the app cannot read, and "Choose another folder" on the toast of a folder with no company.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoneView } from '../../src/renderer/create-org/ResultViews';
import { ExistingStep } from '../../src/renderer/create-org/steps-existing';
import { initialState, reducer } from '../../src/renderer/logic';
import { Toasts } from '../../src/renderer/Toasts';
import { EMPTY_FACTS, type SetupPluginInstall } from '../../src/shared/setup';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const platform = vi.hoisted(() => ({ mac: true }));
vi.mock('../../src/renderer/platform', async (original) => ({ ...(await original<object>()), isMac: () => platform.mac }));

let host: HTMLDivElement;
let root: Root;
const noop = () => undefined;
const openPrereqHelp = vi.fn(async () => undefined);
const button = (label: string) => Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
const click = (label: string) => act(async () => void button(label)!.dispatchEvent(new MouseEvent('click', { bubbles: true })));

beforeEach(() => {
  platform.mac = true;
  openPrereqHelp.mockClear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  (window as unknown as { coa: object }).coa = { openPrereqHelp };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('done screen without the add-on', () => {
  it('installs once at a click, shows a failure with the raw text in details, and tries again', async () => {
    const results: Array<(r: SetupPluginInstall) => void> = [];
    const install = vi.fn(() => new Promise<SetupPluginInstall>((r) => results.push(r)));
    act(() => root.render(<DoneView name="Acme" cosName="Ada" folder="/x" facts={{ ...EMPTY_FACTS, orgYaml: true, commit: 'abc1234' }} todoCount={0} message={null} error={null} opening={false} onOpen={noop} onSend={noop} onInstallPlugin={install} />));
    await click(t('createOrg.done.install'));
    await click(t('createOrg.done.installing'));
    expect(install).toHaveBeenCalledTimes(1);
    await act(async () => results[0]({ ok: false, offline: false, error: 'It did not install.\nraw output', detail: 'raw output' }));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('It did not install.');
    expect(host.textContent).toContain(t('req.plugin.showDetails'));
    await click(t('prereq.plugin.tryAgain'));
    await act(async () => results[1]({ ok: true }));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(install).toHaveBeenCalledTimes(2);
  });
});

describe('a notes folder the app cannot read', () => {
  const step = (problem: 'unreadable' | 'cancelled') => <ExistingStep mode={null as never} path="" problem={problem} errors={{}} onChoose={noop} onNone={noop} />;
  it('offers the privacy settings on a Mac, keeping Try again', async () => {
    act(() => root.render(step('unreadable')));
    expect(button(t('createOrg.existing.tryAgain'))).toBeTruthy();
    await click(t('createOrg.existing.openPrivacy'));
    expect(openPrereqHelp).toHaveBeenCalledWith('filesAndFolders');
  });
  it('has no such button on Windows, or when the choice was only cancelled', () => {
    platform.mac = false;
    act(() => root.render(step('unreadable')));
    expect(button(t('createOrg.existing.openPrivacy'))).toBeUndefined();
    platform.mac = true;
    act(() => root.render(step('cancelled')));
    expect(button(t('createOrg.existing.openPrivacy'))).toBeUndefined();
  });
});

describe('a folder with no company', () => {
  it('the toast stays and offers another folder', async () => {
    const state = reducer(initialState, { type: 'notice', orgId: null, text: t('org.noHq'), chooseFolder: true });
    expect(state.notices[0]).toMatchObject({ tone: 'error', action: { kind: 'choose-folder', label: t('org.chooseOther') } });
    const onAction = vi.fn();
    act(() => root.render(<Toasts notices={state.notices} onDone={noop} onAction={onAction} />));
    await click(t('org.chooseOther'));
    expect(onAction).toHaveBeenCalledWith(state.notices[0]);
    expect(t('org.noHq')).not.toMatch(/\.(yaml|md)/);
  });
});
