// @vitest-environment jsdom
// The full-window views (Settings, Create a new org, "Waiting on you") are left with a labelled Back control or Escape, never a bare X.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateOrgView } from '../../src/renderer/CreateOrgView';
import { SettingsView } from '../../src/renderer/SettingsView';
import { WaitingFocus } from '../../src/renderer/WaitingFocus';
import { pendingStore } from '../../src/renderer/pending-send';
import { t } from '../../src/shared/strings';
import type { CoaApi, OrgSummary, WaitingItem } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
const org: OrgSummary = { id: 'o1', path: '/hq', name: 'Acme', cosName: 'Ada', waitingCount: 0, lastOpened: null, available: true, iconStamp: null };
const waiting: WaitingItem[] = [{ code: 'A-1', kind: 'A', urgency: 'normal', text: 'Text', since: '2026-11-10', escalate: false, action: 'ok' }];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  // Every api call is a promise that never settles and every `on...` subscription a no-op: the views only need to mount.
  (window as unknown as { coa: unknown }).coa = new Proxy({}, {
    get: (_t, key) => (String(key).startsWith('on') ? () => noop : () => new Promise(noop)),
  }) as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pendingStore.clear();
  vi.unstubAllGlobals();
});

const back = () => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === t('view.back'));
const click = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const esc = () => act(() => void (document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));

const views: Record<string, (onClose: () => void) => React.ReactElement> = {
  Settings: (onClose) => (
    <SettingsView open orgs={[org]} orgId="o1" activeOrgId="o1" settings={null} pending={false} applying={false}
      onOrg={noop} onChange={noop} onApply={noop} onSessionChange={noop} onError={noop} onClose={onClose} onAskFix={noop} askFixPending={false} />
  ),
  'Create a new org': (onClose) => <CreateOrgView open signIn={{ running: false, error: null }} onClose={onClose} onFinished={noop} />,
  'Waiting on you': (onClose) => <WaitingFocus open orgId="o1" items={waiting} onClose={onClose} onReply={noop} />,
};

describe.each(Object.keys(views))('%s', (name) => {
  it('has a labelled Back control at the start of the view and no bare X', () => {
    act(() => root.render(views[name](noop)));
    const b = back();
    expect(b).toBeTruthy();
    expect(b!.querySelector('svg')).toBeTruthy();
    expect(document.querySelector(`button[aria-label="${t('view.back')}"]`)).toBeNull();
    expect(document.querySelector('.icon-btn svg.lucide-x')).toBeNull();
  });
  it('leaves with the Back control', () => {
    const onClose = vi.fn();
    act(() => root.render(views[name](onClose)));
    click(back()!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('leaves with Escape', () => {
    const onClose = vi.fn();
    act(() => root.render(views[name](onClose)));
    esc();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
