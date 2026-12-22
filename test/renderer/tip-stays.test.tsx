// @vitest-environment jsdom
// When the tip box appears, stays and goes: the hook runs in a real DOM against the real tips service on temp hqs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useTip } from '../../src/renderer/TipCard';
import { SettingsStore } from '../../src/main/settings';
import { PluginTipsSource } from '../../src/main/tips/plugin-tips';
import { TipsService } from '../../src/main/tips/service';
import type { AppEvent } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The app's own tips. */
const GENERAL = ['app-org-icon', 'app-paste-images'];

let root_: string;
let settings: SettingsStore;
let service: TipsService;
let read: (orgId: string) => ReturnType<TipsService['list']>;
let listeners: Set<(e: AppEvent) => void>;
let host: HTMLDivElement;
let root: Root;
let shown: ReturnType<typeof useTip>;

const hq = (orgId: string) => path.join(root_, orgId);
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root_, rel)), { recursive: true });
  fs.writeFileSync(path.join(root_, rel), text);
};
const orgYaml = (orgId: string, extra = '', version = '0.21.0') => write(`${orgId}/org.yaml`, `org:\n  id: X\nframework_version: "${version}"\n${extra}`);
/** `n` items waiting for an OK. */
const waiting = (orgId: string, n: number) =>
  write(`${orgId}/company/state.md`, `---\nlast_updated: 2026-03-09\n---\n\n## Waiting on the CEO\n\n${Array.from({ length: n }, (_, i) => `- X-A${i + 1} [normal] {ok}: item (since 2026-03-0${i + 1})\n`).join('')}`);
const dismissAll = (orgId: string, ids: string[]) => ids.forEach((id) => settings.dismissTip(orgId, id));

function Harness({ orgId }: { orgId: string }) {
  shown = useTip(orgId, true);
  return <p>{shown[0]?.id ?? '-'}</p>;
}

const show = (orgId: string) => act(async () => root.render(<Harness orgId={orgId} />));
const changed = (orgId: string) => act(async () => listeners.forEach((l) => l({ type: 'settings', orgId } as AppEvent)));
/** The user leaves for another org and comes back. */
const reopen = async (orgId: string) => {
  await show('elsewhere');
  await show(orgId);
};
const onScreen = () => host.textContent;
const next = () => act(async () => shown[2]());
const gotIt = () => act(async () => shown[1](shown[0]!.id));

beforeEach(() => {
  root_ = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-tip-stays-'));
  write('plugin/.claude-plugin/plugin.json', JSON.stringify({ name: 'p', version: '0.21.0' }));
  write('plugin/tips/tips.yaml', fs.readFileSync(path.join(__dirname, '../fixtures/tips/tips.yaml'), 'utf8'));
  for (const id of ['a', 'b', 'elsewhere']) {
    orgYaml(id);
    waiting(id, 0);
    write(`${id}/company/briefs/2026-03-09-brief.md`, '# brief\n');
  }
  settings = new SettingsStore({ dataDir: path.join(root_, 'data'), userFile: path.join(root_, 'none.json') });
  service = new TipsService({ settings, plugin: new PluginTipsSource(async () => ({ dir: path.join(root_, 'plugin'), version: '0.21.0' })), now: () => new Date(2026, 2, 10, 12) });
  dismissAll('elsewhere', GENERAL);
  read = (orgId) => service.list(orgId, hq(orgId));
  listeners = new Set();
  (window as unknown as { coa: unknown }).coa = {
    getTips: (orgId: string) => read(orgId),
    dismissTip: async (orgId: string, id: string) => service.dismiss(orgId, id),
    onEvent: (l: (e: AppEvent) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  delete (window as unknown as { coa?: unknown }).coa;
  fs.rmSync(root_, { recursive: true, force: true });
});

describe('a count condition (approve-several, at least 3 items)', () => {
  beforeEach(() => dismissAll('a', GENERAL));

  it('with the general tips dismissed, 2, 3, 2 waiting items never make the box appear', async () => {
    const seen: (string | null)[] = [];
    waiting('a', 2);
    await show('a');
    seen.push(onScreen());
    for (const n of [3, 2]) {
      waiting('a', n);
      await changed('a');
      seen.push(onScreen());
    }
    expect(seen).toEqual(['-', '-', '-']);
  });

  it('opened with 3, stays with 2, also after switching org and back, and its phrase follows the items', async () => {
    waiting('a', 3);
    await show('a');
    expect(shown[0]?.phrase).toBe('Approve X-A1, X-A2, X-A3');
    waiting('a', 2);
    await changed('a');
    expect(onScreen()).toBe('approve-several');
    expect(shown[0]?.phrase).toBe('Approve X-A1, X-A2');
    await reopen('a');
    expect(onScreen()).toBe('approve-several');
  });

  it('from 3 to 0 it stays on screen and is gone at the next opening', async () => {
    waiting('a', 3);
    await show('a');
    waiting('a', 0);
    await changed('a');
    expect(onScreen()).toBe('approve-several');
    await reopen('a');
    expect(onScreen()).toBe('-');
  });

  it('opened with 2, a third item does not bring the box; the next opening does', async () => {
    waiting('a', 2);
    await show('a');
    waiting('a', 3);
    await changed('a');
    expect(onScreen()).toBe('-');
    await reopen('a');
    expect(onScreen()).toBe('approve-several');
  });
});

describe('a yes/no condition (update-hq)', () => {
  it('stays on screen once it no longer holds and is gone at the next opening', async () => {
    dismissAll('a', GENERAL);
    orgYaml('a', '', '0.20.0');
    await show('a');
    expect(onScreen()).toBe('update-hq');
    orgYaml('a');
    await changed('a');
    expect(onScreen()).toBe('update-hq');
    await reopen('a');
    expect(onScreen()).toBe('-');
  });
});

describe('off and dismissed hide at once', () => {
  beforeEach(() => {
    dismissAll('a', GENERAL);
    waiting('a', 3);
  });

  it('tips off in Settings; turning them on again is an opening', async () => {
    await show('a');
    settings.set('a', hq('a'), { tips: false });
    await changed('a');
    expect(onScreen()).toBe('-');
    waiting('a', 0);
    settings.set('a', hq('a'), { tips: true });
    await changed('a');
    expect(onScreen()).toBe('-');
    waiting('a', 3);
    settings.set('a', hq('a'), { tips: false });
    await changed('a');
    settings.set('a', hq('a'), { tips: true });
    await changed('a');
    expect(onScreen()).toBe('approve-several');
  });

  it('tips.show: false in org.yaml', async () => {
    await show('a');
    orgYaml('a', 'tips:\n  show: false\n');
    await changed('a');
    expect(onScreen()).toBe('-');
  });

  it('a dismissal in org.yaml, also of a tip that no longer applies', async () => {
    await show('a');
    waiting('a', 2);
    await changed('a');
    orgYaml('a', 'tips:\n  dismissed: [approve-several]\n');
    await changed('a');
    expect(onScreen()).toBe('-');
  });
});

describe('a failed read', () => {
  beforeEach(() => {
    dismissAll('a', GENERAL);
    waiting('a', 3);
  });

  it('on opening leaves the choice to the next successful read', async () => {
    write('a/org.yaml', 'org:\n  id: "X');
    await show('a');
    expect(onScreen()).toBe('-');
    orgYaml('a');
    await changed('a');
    expect(onScreen()).toBe('approve-several');
  });

  it('later keeps the tip', async () => {
    await show('a');
    fs.rmSync(path.join(hq('a'), 'org.yaml'));
    await changed('a');
    expect(onScreen()).toBe('approve-several');
  });
});

describe('Next tip and Got it', () => {
  beforeEach(() => waiting('a', 3));

  it('Next tip goes through the tips that apply now, and the count matches', async () => {
    await show('a');
    expect(shown[3]).toBe(3);
    while (onScreen() !== 'approve-several') await next();
    waiting('a', 2);
    await changed('a');
    expect(onScreen()).toBe('approve-several');
    expect(shown[3]).toBe(3); // the one on screen plus the two that apply
    await next();
    expect(GENERAL).toContain(onScreen());
    expect(shown[3]).toBe(2);
    await next();
    await next();
    expect(GENERAL).toContain(onScreen());
  });

  it('with every tip dismissed the box stays away', async () => {
    await show('a');
    for (let i = 0; i < 3; i++) await gotIt();
    expect(onScreen()).toBe('-');
    expect(shown[3]).toBe(0);
    await changed('a');
    await reopen('a');
    expect(onScreen()).toBe('-');
  });
});

describe('each org keeps its own tip', () => {
  beforeEach(() => {
    dismissAll('a', GENERAL);
    waiting('a', 3);
    dismissAll('b', ['app-org-icon']);
  });

  it('across switches', async () => {
    await show('a');
    await show('b');
    expect(onScreen()).toBe('app-paste-images');
    await show('a');
    expect(onScreen()).toBe('approve-several');
  });

  it("never shows another org's while the new one is being read, or from a late answer", async () => {
    const real = read;
    let answer: () => void = () => undefined;
    read = (orgId) => (orgId === 'a' ? new Promise((done) => (answer = () => void real('a').then(done))) : new Promise(() => undefined));
    await show('a');
    await show('b');
    await act(async () => answer());
    expect(onScreen()).toBe('-');
    await show('a');
    expect(onScreen()).toBe('-');
  });
});
