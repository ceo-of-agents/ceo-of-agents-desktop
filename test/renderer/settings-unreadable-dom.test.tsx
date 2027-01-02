// @vitest-environment jsdom
// Settings of an org whose app settings file cannot be read: one message with the file's path, and the rows kept in it disabled.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView } from '../../src/renderer/SettingsView';
import { t } from '../../src/shared/strings';
import type { OrgSummary, Settings } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
const good: Settings = {
  permissionMode: 'auto', permissionModeSource: 'default', effort: 'high', effortSource: 'default', model: null, cosModel: null,
  cosModelSource: 'default', orgYamlModel: null, modelTiers: [], autoPush: true, newSessionAfterMinutes: 30, renewSessionAtTokens: 150000,
  tips: true, chartShowSkills: false, timelineOpen: false, unreadableSettingsFile: null,
};
const FILE = '/data/orgs/o1/settings.json';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  // Every api call is a promise that never settles and every `on...` subscription a no-op: the view only needs to mount.
  (window as unknown as { coa: unknown }).coa = new Proxy({}, {
    get: (_t, key) => (String(key).startsWith('on') ? () => noop : () => new Promise(noop)),
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (settings: Settings) =>
  act(() => root.render(
    <SettingsView open orgs={[org]} orgId="o1" activeOrgId="o1" settings={settings} pending={false} applying={false}
      onOrg={noop} onChange={noop} onApply={noop} onSessionChange={noop} onError={noop} onClose={noop} onAskFix={noop} askFixPending={false} />,
  ));

/** The control of the settings row with this label. */
function control(label: string): HTMLInputElement | HTMLSelectElement {
  const row = Array.from(document.querySelectorAll('.ds-setting')).find((r) => r.textContent?.includes(t(label)));
  return row!.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
}
const IN_THE_FILE = ['settings.newSessionAfter', 'settings.renewSessionAt', 'settings.autoPush', 'settings.tips'];

describe('Settings and the app settings file', () => {
  it('with a good file shows no message and every row can be changed', () => {
    show(good);
    expect(document.body.textContent).not.toContain(t('settings.file.unreadable.heading'));
    for (const label of IN_THE_FILE) expect(control(label).disabled, label).toBe(false);
  });

  it('with a file that cannot be read says so once with its path, and disables the rows kept in it', () => {
    show({ ...good, autoPush: false, unreadableSettingsFile: FILE });
    const banners = document.querySelectorAll('.ds-banner');
    expect(banners).toHaveLength(1);
    for (const text of [t('settings.file.unreadable.heading'), t('settings.file.unreadable.effect'), FILE, t('settings.file.unreadable.fix', { settings: t('sidebar.settings'), reset: t('settings.file.reset') })]) {
      expect(banners[0].textContent).toContain(text);
    }
    for (const label of IN_THE_FILE) expect(control(label).disabled, label).toBe(true);
    expect((control('settings.autoPush') as HTMLInputElement).checked).toBe(false);
    // Effort lives in the hq's own file, which still saves.
    expect(control('settings.effort').disabled).toBe(false);
    // Read again after a repair: the message goes and the rows work.
    show(good);
    for (const label of IN_THE_FILE) expect(control(label).disabled, label).toBe(false);
  });

  const press = async (label: string) => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent === label);
    expect(b, label).toBeDefined();
    await act(async () => b!.click());
  };

  it('"Reset to defaults" asks first, then says where the copy is', async () => {
    const reset = vi.fn().mockResolvedValue({ settings: good, backup: `${FILE}.bak` });
    (window as unknown as { coa: unknown }).coa = new Proxy({}, { get: (_t, key) => (key === 'resetSettings' ? reset : String(key).startsWith('on') ? () => noop : () => new Promise(noop)) });
    show({ ...good, autoPush: false, unreadableSettingsFile: FILE });
    await press(t('settings.file.reset'));
    expect(reset).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(t('settings.file.reset.confirm'));
    await press(t('settings.file.reset'));
    expect(reset).toHaveBeenCalledWith('o1');
    show(good);
    expect(document.body.textContent).toContain(t('settings.file.reset.done', { path: `${FILE}.bak` }));
  });

  it('says so when nothing could be changed', async () => {
    (window as unknown as { coa: unknown }).coa = new Proxy({}, { get: (_t, key) => (key === 'resetSettings' ? async () => null : String(key).startsWith('on') ? () => noop : () => new Promise(noop)) });
    show({ ...good, autoPush: false, unreadableSettingsFile: FILE });
    await press(t('settings.file.reset'));
    await press(t('settings.file.reset'));
    expect(document.body.textContent).toContain(t('settings.file.reset.failed'));
  });
});
