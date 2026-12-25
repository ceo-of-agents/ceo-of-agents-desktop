// @vitest-environment jsdom
// The "handoff notes waiting" banner, path by path, as the user sees it: a real OrgSession over a temp hq and the fake claude, its
// events through the renderer's reducer into the real InboxBanner. "Reload" is what switching to another org and back does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgSession, type OrgSessionDeps } from '../../src/main/org/org-session';
import { InboxBanner } from '../../src/renderer/ThreadView';
import { initialState, reducer, type AppState } from '../../src/renderer/logic';
import { t } from '../../src/shared/strings';
import type { ThreadState } from '../../src/shared/types';
import { fakeFactory, waitFor } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.setConfig({ testTimeout: 30_000 });

const ORG_YAML = `org:
  id: T
  name: Test Org
cos:
  display_name: "Ada"
departments:
  - id: engineering
    agent: max
    display_name: Max
  - id: design-brand
    agent: bea
    display_name: Bea
`;
const SETTLE = 120;
const NOTE_A = 'inbox/2026-01-01-engineering-to-cos-a.md';
const NOTE_B = 'inbox/2026-01-01-design-brand-to-cos-b.md';
const body = (from: string, extra = '') => `---\nfrom: ${from}\nto: cos\n${extra}---\n# A finding\n`;

let root: string;
let hq: string;
let data: string;
let state: AppState;
let org: OrgSession;
let host: HTMLDivElement;
let view: Root;
let cosEnv: Record<string, string>;
/** Held: the next process start waits (the request sits in the app's queue). */
let hold: Promise<void> | null;
const orgs: OrgSession[] = [];

const at = (rel: string) => path.join(hq, rel);
const note = (rel: string, from = 'engineering', extra = '') => fs.writeFileSync(at(rel), body(from, extra));
const remove = (rel: string) => fs.rmSync(at(rel));
/** The hq watcher fired for inbox/. */
const watched = () => org.refreshInbox();
const flag = (name: string) => path.join(root, name);
const release = (name: string) => fs.writeFileSync(flag(name), '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Past the settle time. */
const settled = () => sleep(SETTLE * 3);
const idle = async () => {
  await waitFor(() => !org.cos.busy && !org.cos.awaitingReport);
  await settled();
};
const holdStarts = () => {
  let go!: () => void;
  hold = new Promise<void>((r) => (go = r));
  return () => {
    hold = null;
    go();
  };
};
/** The user messages Claude Code got. */
const sent = (): string[] => {
  try {
    return fs
      .readFileSync(flag('claude.log'), 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('{'))
      .map((l) => String(JSON.parse(l).message.content));
  } catch {
    return [];
  }
};
const userEntries = () => org.cos.info().entries.filter((e) => e.kind === 'user').map((e) => e.text);

const thread = () => state.threads['o1|cos'] ?? Object.values(state.threads)[0];
const ask = async () => {
  await Promise.resolve();
  // What ThreadView does: its own request when the app has one, else a plain message (as before this change).
  const o = org as OrgSession & { askInbox?: () => void };
  if (o.askInbox) o.askInbox();
  else org.send('cos', t('cos.msg.processInbox'));
};
const draw = () => {
  const th = thread();
  view.render(createElement(InboxBanner, { notes: th?.inbox ?? [], cosName: 'Ada', disabled: false, busy: !!th?.busy, onAsk: ask }));
};
const redraw = () => act(() => draw());
const button = () => {
  redraw();
  return host.querySelector('button');
};
const reload = () => {
  state = reducer(state, { type: 'thread-loaded', info: org.getThread('cos')! });
  redraw();
};
const click = async () => {
  const b = button()!;
  expect(b).toBeTruthy();
  await act(async () => {
    b.click();
    await sleep(0);
  });
};
/** No banner, neither on the chat as it is nor after it is loaded again. */
const expectHidden = (when: string) => {
  expect.soft(!!button(), `banner ${when}`).toBe(false);
  reload();
  expect.soft(!!button(), `banner ${when}, after a reload`).toBe(false);
};
const expectShown = (when: string, names?: string) => {
  expect.soft(!!button(), `banner ${when}`).toBe(true);
  reload();
  expect.soft(!!button(), `banner ${when}, after a reload`).toBe(true);
  if (names) expect.soft(host.textContent).toContain(names);
};

function open(): OrgSession {
  const deps: OrgSessionDeps = {
    claudePath: () => 'claude',
    settings: () => ({ permissionMode: 'default', effort: 'high', cosModel: 'opus' }) as never,
    broker: { register: () => '{}', unregister: () => undefined } as never,
    serverScript: 'server.js',
    nodePath: process.execPath,
    canStart: () => null,
    pluginReady: async () => {
      await hold;
    },
    inboxSettleMs: SETTLE,
    emit: (e) => {
      if (e.type !== 'thread-state' && e.type !== 'thread-entry') return;
      state = reducer(state, e as { type: 'thread-state'; state: ThreadState });
      redraw();
    },
  };
  const o = new OrgSession('o1', hq, data, deps);
  orgs.push(o);
  const cos = fakeFactory(hq, () => ({ FAKE_TOOL_RESULTS: '1', FAKE_LOG: flag('claude.log'), ...cosEnv }));
  const tab = fakeFactory(hq, { FAKE_TOOL_RESULTS: '1' });
  (o as any).makeSession = (threadId: string, resumeId: string | null) => (threadId === 'cos' ? cos : tab).makeSession(resumeId); // eslint-disable-line @typescript-eslint/no-explicit-any
  return o;
}
/** Opens the app on the org: a new session object and a freshly loaded renderer (its localStorage stays). */
const start = () => {
  state = initialState;
  org = open();
  reload();
};
const restart = async () => {
  await org.stopAll();
  hold = null;
  start();
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-banner-'));
  hq = path.join(root, 'hq');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(hq, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(hq, 'org.yaml'), ORG_YAML);
  fs.writeFileSync(path.join(hq, 'CLAUDE.md'), '# Test\n');
  // The renderer's storage: it outlives a restart of the app.
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  cosEnv = {};
  hold = null;
  host = document.createElement('div');
  document.body.append(host);
  view = createRoot(host);
});
afterEach(async () => {
  hold = null;
  await Promise.all(orgs.splice(0).map((o) => o.stopAll()));
  act(() => view.unmount());
  host.remove();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const bgDepartment = (id: string, agent: string, rel: string, from: string) => ({ id, agent, path: at(rel), content: body(from), gate: flag(`${id}-note`), reportGate: flag(`${id}-report`) });

describe('inbox banner: while the chief of staff is busy', () => {
  it('path 1a: a note written during a running turn', async () => {
    cosEnv = { FAKE_GATE: flag('turn') };
    start();
    org.send('cos', 'work');
    await waitFor(() => sent().length === 1);
    note(NOTE_A);
    watched();
    expectHidden('during the turn');
    remove(NOTE_A);
    release('turn');
    await idle();
    expectHidden('once handled');
  });

  it('path 1b: the note of a dispatched background department, until the chief of staff has handled its report', async () => {
    cosEnv = { FAKE_BG_AGENTS: JSON.stringify([bgDepartment('d1', 'max', NOTE_A, 'engineering')]) };
    start();
    org.send('cos', 'dispatch');
    await waitFor(() => !org.cos.busy && org.dispatches().length === 1);
    await settled();
    expectHidden('while the department runs, before its note');
    release('d1-note');
    await waitFor(() => fs.existsSync(at(NOTE_A)) && org.cos.awaitingReport);
    watched();
    await settled();
    expectHidden('while the report turn runs');
    remove(NOTE_A);
    release('d1-report');
    await idle();
    expectHidden('once handled');
  });

  it('path 1c: an older note while a background department still runs', async () => {
    note(NOTE_B, 'design-brand');
    cosEnv = { FAKE_BG_AGENTS: JSON.stringify([bgDepartment('d1', 'max', NOTE_A, 'engineering')]) };
    start();
    org.send('cos', 'dispatch');
    await waitFor(() => !org.cos.busy && org.dispatches().length === 1);
    await settled();
    expectHidden('while a department will still report');
  });

  it('path 11a: a turn Claude Code starts on its own (a background command ended)', async () => {
    cosEnv = { FAKE_OWN_TURN: JSON.stringify({ gate: flag('own'), endGate: flag('own-end') }) };
    start();
    org.send('cos', 'work');
    await idle();
    release('own');
    await sleep(200);
    note(NOTE_A);
    watched();
    await settled();
    expectHidden('during the turn of its own');
    release('own-end');
    await sleep(200);
    await settled();
    expectShown('when it is over and the note is still there', 'Max');
  });

  it('path 11b: a handoff from a department chat that was queued and is now being handled', async () => {
    cosEnv = { FAKE_GATE: flag('turn') };
    start();
    const rec = org.startTab('max');
    note(NOTE_A);
    await org.handOver(rec.tabId);
    await waitFor(() => sent().length === 1);
    watched();
    expectHidden('while the handoff is handled');
    remove(NOTE_A);
    release('turn');
    await idle();
    expectHidden('once handled');
  });

  it('path 5: several departments finishing one after the other', async () => {
    cosEnv = { FAKE_BG_AGENTS: JSON.stringify([bgDepartment('d1', 'max', NOTE_A, 'engineering'), bgDepartment('d2', 'bea', NOTE_B, 'design-brand')]) };
    start();
    org.send('cos', 'dispatch both');
    await waitFor(() => !org.cos.busy && org.dispatches().length === 2);
    release('d1-note');
    await waitFor(() => fs.existsSync(at(NOTE_A)) && org.cos.awaitingReport);
    watched();
    expectHidden('during the first report');
    release('d1-report');
    await waitFor(() => !org.cos.awaitingReport);
    await settled();
    expectHidden('between the two, the second still running');
    release('d2-note');
    await waitFor(() => fs.existsSync(at(NOTE_B)) && org.cos.awaitingReport);
    watched();
    expectHidden('during the second report');
    remove(NOTE_A);
    release('d2-report');
    await idle();
    expectShown('for the one left over', 'Bea');
    expect(host.textContent).not.toContain('Max');
  });
});

describe('inbox banner: the request', () => {
  it('path 2a: the note is removed while the request waits to be sent', async () => {
    note(NOTE_A);
    start();
    const go = holdStarts();
    await click();
    remove(NOTE_A);
    go();
    await idle();
    expect.soft(sent(), 'messages Claude Code got').toEqual([]);
    expect.soft(userEntries(), 'messages left in the chat').toEqual([]);
    expect.soft(org.cos.busy).toBe(false);
    expectHidden('with nothing left');
  });

  it('path 2b: only some notes are left when the queued request is sent', async () => {
    note(NOTE_A);
    note(NOTE_B, 'design-brand');
    start();
    const go = holdStarts();
    await click();
    remove(NOTE_A);
    go();
    await idle();
    expect(sent()).toHaveLength(1);
    expect.soft(sent()[0]).toContain(NOTE_B);
    expect.soft(sent()[0]).not.toContain(NOTE_A);
    expect.soft(userEntries()).toEqual([t('cos.msg.processInbox')]);
  });

  it('path 2c: the chief of staff starts a turn of its own while the request waits: nothing is queued behind it', async () => {
    cosEnv = { FAKE_OWN_TURN: JSON.stringify({ gate: flag('own'), endGate: flag('own-end') }) };
    start();
    org.send('cos', 'work');
    await idle();
    note(NOTE_A);
    watched();
    const go = holdStarts();
    await click();
    release('own');
    await waitFor(() => !!(org.cos as any).session?.turnOpen); // eslint-disable-line @typescript-eslint/no-explicit-any
    go();
    await sleep(100);
    expect.soft(sent(), 'messages Claude Code got').toEqual(['work']);
    expect.soft(userEntries()).toEqual(['work']);
    expect.soft(org.cos.busy).toBe(false);
  });

  it('path 3a: the note is removed between the display and the click', async () => {
    note(NOTE_A);
    start();
    expect(button()).toBeTruthy();
    remove(NOTE_A); // the watcher has not fired yet
    await click();
    await idle();
    expect.soft(sent()).toEqual([]);
    expect.soft(userEntries()).toEqual([]);
    expectHidden('after the click');
  });

  it('path 3b: some notes are removed between the display and the click', async () => {
    note(NOTE_A);
    note(NOTE_B, 'design-brand');
    start();
    remove(NOTE_A);
    await click();
    await idle();
    expect(sent()).toHaveLength(1);
    expect.soft(sent()[0]).toContain(NOTE_B);
    expect.soft(sent()[0]).not.toContain(NOTE_A);
  });

  it('path 4a: a note edited after the click stays hidden while handled and comes back if it is still there', async () => {
    cosEnv = { FAKE_GATE: flag('turn') };
    note(NOTE_A);
    start();
    await click();
    await waitFor(() => sent().length === 1);
    note(NOTE_A, 'engineering', 'progress: more\n');
    watched();
    expectHidden('while it is handled');
    release('turn');
    await idle();
    expectShown('changed and still there once idle');
  });

  it('path 4b: a note the chief of staff read and kept unchanged stays hidden until it changes (#108)', async () => {
    note(NOTE_A);
    start();
    await click();
    await idle();
    expectHidden('kept on purpose');
    note(NOTE_A, 'engineering', 'progress: more\n');
    watched();
    expectShown('once edited');
  });
});

describe('inbox banner: restart, other sources, leftovers, failures', () => {
  it('path 6a: a restart with the request still queued', async () => {
    note(NOTE_A);
    start();
    holdStarts();
    await click();
    await restart();
    expectShown('the request never reached the chief of staff');
  });

  it('path 6b: a restart in the middle of handling', async () => {
    cosEnv = { FAKE_GATE: flag('turn') };
    note(NOTE_A);
    start();
    await click();
    await waitFor(() => sent().length === 1);
    await restart();
    expectShown('the handling never ended');
  });

  it('path 6c: handled before the restart, or read and kept before it', async () => {
    note(NOTE_A);
    note(NOTE_B, 'design-brand');
    start();
    await click();
    await idle();
    await restart();
    expectHidden('read and kept');
    remove(NOTE_A);
    remove(NOTE_B);
    await restart();
    expectHidden('handled');
  });

  it('path 7a: a note from a direct chat with a department, while the app is idle', async () => {
    start();
    note(NOTE_A);
    watched();
    expect(!!button(), 'banner without any reload').toBe(true);
    expect(host.textContent).toContain('Max');
    remove(NOTE_A);
    watched();
    expect(!!button(), 'banner once the note is gone, without any reload').toBe(false);
  });

  it('path 7b: a note of a department chat of the app: hidden while the chat is open, shown once closed without passing it on', async () => {
    start();
    const rec = org.startTab('max');
    note(NOTE_A);
    watched();
    expectHidden('while the chat owns it');
    await org.closeTab(rec.tabId, { passNote: false });
    expectShown('after the chat closed');
  });

  it('path 8: a note from an earlier session shows at once', () => {
    note(NOTE_A);
    start();
    expect(!!button()).toBe(true);
  });

  it('path 9a: a note left over after the chief of staff finished shows after the settle time, not before', async () => {
    cosEnv = { FAKE_GATE: flag('turn') };
    start();
    org.send('cos', 'work');
    await waitFor(() => sent().length === 1);
    note(NOTE_A);
    watched();
    release('turn');
    await waitFor(() => !org.cos.busy);
    expectHidden('right at the end of the turn');
    await settled();
    expectShown('once settled', 'Max');
  });

  it('path 9b: a note deleted at the end of the turn, before the watcher fires, never flashes', async () => {
    note(NOTE_A);
    cosEnv = { FAKE_GATE: flag('turn'), FAKE_RM: at(NOTE_A) };
    start();
    org.send('cos', 'work');
    await waitFor(() => sent().length === 1);
    release('turn');
    await waitFor(() => !org.cos.busy);
    expectHidden('right at the end of the turn');
    await settled();
    expectHidden('once settled');
  });

  it('path 10a: the handling fails: the banner comes back', async () => {
    cosEnv = { FAKE_ERROR_ON: 'Process the inbox' };
    note(NOTE_A);
    start();
    await click();
    await idle();
    expectShown('after the failed turn');
  });

  it('path 10b: the handling is stopped: the banner comes back', async () => {
    cosEnv = { FAKE_GATE: flag('turn') };
    note(NOTE_A);
    start();
    await click();
    await waitFor(() => sent().length === 1);
    await org.cos.interrupt();
    await settled();
    expectShown('after the stop');
  });

  it('path 11c: the request cannot be sent: the error shows under it and the banner comes back', async () => {
    note(NOTE_A);
    start();
    (org as any).makeSession = () => { throw new Error('no process'); }; // eslint-disable-line @typescript-eslint/no-explicit-any
    (org as any).cos.o.makeSession = () => { throw new Error('no process'); }; // eslint-disable-line @typescript-eslint/no-explicit-any
    await click();
    await idle();
    expect.soft(org.cos.info().entries.map((e) => e.kind).filter((k) => k !== 'session')).toEqual(['user', 'error']);
    expectShown('after the failed start');
  });

  it('notes on hold: no banner, and the list stays with the state, busy or not', async () => {
    note(NOTE_A, 'engineering', 'hold: true\n');
    cosEnv = { FAKE_GATE: flag('turn') };
    start();
    expect(host.textContent).toBe('');
    expect(thread().inboxHeld).toHaveLength(1);
    org.send('cos', 'work');
    await waitFor(() => sent().length === 1);
    expectHidden('during the turn');
    expect(thread().inboxHeld).toHaveLength(1);
    release('turn');
  });
});
