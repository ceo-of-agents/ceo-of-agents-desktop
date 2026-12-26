// The pictures through the org's chats and the IPC handlers, on temp folders with the fake claude and a fake drawer. Electron is a stub.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
const electron = vi.hoisted(() => ({ showSaveDialog: vi.fn(), showItemInFolder: vi.fn(), openPath: vi.fn(), downloads: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => electron.downloads },
  BrowserWindow: class {},
  dialog: { showSaveDialog: electron.showSaveDialog },
  shell: { showItemInFolder: electron.showItemInFolder, openPath: electron.openPath },
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));
import { registerIpc } from '../../src/main/ipc';
import { PICTURES_PROMPT } from '../../src/main/config';
import { OrgSession, type OrgSessionDeps } from '../../src/main/org/org-session';
import type { AppEvent, PictureSaveResult, PictureView, ThreadEntry, ThreadId } from '../../src/shared/types';
import { fakeFactory, waitFor } from '../org/helpers';
import { fakeDrawer, png, scratchpad, SESSION_ID } from './helpers';

const ORG_YAML = 'org:\n  id: T\n  name: Test Org\ncos:\n  display_name: "Ada"\ndepartments:\n  - id: engineering\n    agent: max\n    display_name: Max\n';
const TEXT = 'Look ![chart](pictures/a.png "Chart")';

let root: string;
let hq: string;
let data: string;
let events: AppEvent[];
const orgs: OrgSession[] = [];

beforeEach(() => {
  handlers.clear();
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-picorg-')));
  hq = path.join(root, 'hq');
  data = path.join(root, 'data');
  electron.downloads = root;
  electron.showSaveDialog.mockReset();
  electron.showItemInFolder.mockReset();
  fs.mkdirSync(path.join(hq, 'pictures'), { recursive: true });
  fs.writeFileSync(path.join(hq, 'org.yaml'), ORG_YAML);
  fs.writeFileSync(path.join(hq, 'pictures', 'a.png'), png('a'));
});
afterEach(async () => {
  await Promise.all(orgs.splice(0).map((o) => o.stopAll()));
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function open(reply = TEXT, extra: Partial<OrgSessionDeps> = {}, env: Record<string, string> = {}) {
  events = [];
  const drawer = fakeDrawer();
  const org = new OrgSession('o1', hq, data, {
    claudePath: () => 'claude',
    settings: () => ({ permissionMode: 'default', effort: 'high', cosModel: 'opus' }) as never,
    broker: { register: () => '{}', unregister: () => undefined } as never,
    serverScript: 'server.js',
    nodePath: process.execPath,
    canStart: () => null,
    emit: (e) => events.push(e),
    pictureDrawer: () => drawer,
    ...extra,
  });
  orgs.push(org);
  const make = (org as any).makeSession.bind(org); // eslint-disable-line @typescript-eslint/no-explicit-any
  const factory = fakeFactory(hq, { FAKE_REPLY: reply, ...env });
  (org as any).makeSession = (_t: string, resumeId: string | null) => factory.makeSession(resumeId); // eslint-disable-line @typescript-eslint/no-explicit-any
  const ipc = { session: () => org };
  handlers.clear();
  registerIpc({ win: () => null, orgs: ipc as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
  return { org, drawer, make };
}

const call = <T>(name: string, ...args: unknown[]) => Promise.resolve(handlers.get(name)!({}, ...args) as T | Promise<T>);

async function ask(org: OrgSession, threadId: ThreadId): Promise<ThreadEntry> {
  org.send(threadId, 'show me');
  await waitFor(() => !org.thread(threadId)!.busy);
  await org.pictures?.idle();
  return org.getThread(threadId)!.entries.filter((e) => e.kind === 'assistant').pop()!;
}

describe('pictures of an org', () => {
  it('flags only answers that name pictures, and serves them over IPC with no path in any value', async () => {
    const { org } = open();
    const entry = await ask(org, 'cos');
    expect(entry).toMatchObject({ pictures: true, text: TEXT });
    expect(org.getThread('cos')!.entries.filter((e) => e.kind !== 'assistant').some((e) => 'pictures' in e)).toBe(false);
    expect(events.some((e) => e.type === 'pictures-changed' && e.entryId === entry.id && e.threadId === 'cos' && e.orgId === 'o1')).toBe(true);

    const views = await call<PictureView[]>('getPictures', 'o1', 'cos', entry.id);
    expect(views).toMatchObject([{ n: 1, name: 'Chart', src: 'pictures/a.png', status: 'ready', hasFile: true }]);
    const url = await call<string>('getPicture', 'o1', 'cos', entry.id, 1, 'full');
    expect(url).toBe(`data:image/png;base64,${png('a').toString('base64')}`);

    const target = path.join(root, 'saved.png');
    fs.symlinkSync(path.join(hq, 'org.yaml'), target); // a link at the chosen name is replaced, not written through
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });
    const saved = await call<PictureSaveResult>('saveAnswerPicture', 'o1', 'cos', entry.id, 1);
    expect(saved).toMatchObject({ status: 'saved', name: 'saved.png' });
    expect(electron.showSaveDialog.mock.calls[0][0]).toEqual({ defaultPath: path.join(root, 'a.png') });
    expect(fs.readFileSync(target)).toEqual(png('a'));
    expect(fs.readFileSync(path.join(hq, 'org.yaml'), 'utf8')).toBe(ORG_YAML);
    expect(await call('revealSaved', (saved as { token: string }).token)).toBe(true);
    expect(electron.showItemInFolder).toHaveBeenLastCalledWith(target);
    expect(await call('revealSaved', target)).toBe(false);

    expect(await call('revealPicture', 'o1', 'cos', entry.id, 1)).toBe(true);
    expect(electron.showItemInFolder).toHaveBeenLastCalledWith(path.join(hq, 'pictures', 'a.png'));
    expect(electron.openPath).not.toHaveBeenCalled();
    expect(JSON.stringify([views, url, saved, events.filter((e) => e.type === 'pictures-changed')])).not.toContain(root);

    electron.showSaveDialog.mockResolvedValue({ canceled: true });
    expect(await call('saveAnswerPicture', 'o1', 'cos', entry.id, 1)).toEqual({ status: 'cancelled' });
    electron.showSaveDialog.mockRejectedValue(new Error('no'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    expect(await call('saveAnswerPicture', 'o1', 'cos', entry.id, 1)).toEqual({ status: 'failed' });
  });

  it('shows a picture of the session’s temporary folder, named by the init message', async () => {
    const folder = scratchpad(path.join(root, 'tmp'));
    const file = path.join(folder, 'shot.png');
    fs.writeFileSync(file, png('shot'));
    const { org } = open(`![shot](${file.split(path.sep).join('/')})`, {}, { FAKE_SID: SESSION_ID, FAKE_SCRATCHPAD: folder });
    const entry = await ask(org, 'cos');
    expect(await call('getPictures', 'o1', 'cos', entry.id)).toMatchObject([{ status: 'ready', hasFile: true }]);
  });

  it('refuses bad arguments and another chat’s entry', async () => {
    const { org } = open();
    const entry = await ask(org, 'cos');
    const tab: ThreadId = `tab:${org.startTab('max').tabId}`;
    const bad: unknown[][] = [
      [7, 'cos', entry.id, 1],
      ['o1', 'nope', entry.id, 1],
      ['o1', 'tab:unknown', entry.id, 1],
      ['o1', tab, entry.id, 1],
      ['o1', 'cos', '../../sessions', 1],
      ['o1', 'cos', 5, 1],
      ['o1', 'cos', entry.id, 0],
      ['o1', 'cos', entry.id, 13],
      ['o1', 'cos', entry.id, '1'],
    ];
    for (const [o, t, e, n] of bad) {
      expect(await call('getPicture', o, t, e, n, 'tile'), JSON.stringify([o, t, e, n])).toBeNull();
      expect(await call('saveAnswerPicture', o, t, e, n)).toEqual({ status: 'failed' });
      expect(await call('revealPicture', o, t, e, n)).toBe(false);
    }
    expect(await call('getPictures', 'o1', tab, entry.id)).toEqual([]);
    expect(await call('getPictures', 'o1', 'cos', { id: 1 })).toEqual([]);
    expect(await call('getPicture', 'o1', 'cos', entry.id, 1, 'original')).toBeNull();
    expect(await call('saveAnswerPicture', 'o1', 'cos', 'live', 1)).toEqual({ status: 'failed' });
    expect(electron.showSaveDialog).not.toHaveBeenCalled();
    expect(electron.showItemInFolder).not.toHaveBeenCalled();
  });

  it('keeps pictures in a department chat too, and drops them with the chat; the person’s message has none', async () => {
    const { org } = open(TEXT, { imageGraceMs: 0 });
    const rec = org.startTab('max');
    const id: ThreadId = `tab:${rec.tabId}`;
    const entry = await ask(org, id);
    expect(entry.pictures).toBe(true);
    org.send(id, '![mine](pictures/a.png)');
    await waitFor(() => !org.thread(id)!.busy);
    expect(org.getThread(id)!.entries.filter((e) => e.kind === 'user').some((e) => e.pictures)).toBe(false);
    await org.pictures!.idle();
    await org.closeTab(rec.tabId);
    await new Promise((r) => setTimeout(r, 20));
    await org.cleanImages();
    await org.cleanImages();
    expect(await call('getPictures', 'o1', id, entry.id)).toEqual([]);
    expect(fs.readdirSync(path.join(data, 'pictures', 'records'))).toEqual([]);
    expect(fs.readdirSync(path.join(data, 'pictures', 'blobs'))).toEqual([]);
  });

  it('writes the log of an answer without pictures as before', async () => {
    const { org } = open('plain answer');
    const entry = await ask(org, 'cos');
    expect(Object.keys(entry).sort()).toEqual(['answers', 'author', 'id', 'kind', 'sessionId', 'text', 'time']);
    expect(fs.existsSync(path.join(data, 'pictures'))).toBe(false);
  });

  it('settles on load what an earlier run left open', async () => {
    const first = open();
    const entry = await ask(first.org, 'cos');
    const file = path.join(data, 'pictures', 'records', `${entry.id}.json`);
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...record, final: false }));
    await first.org.stopAll();
    const { org } = open();
    await org.pictures!.idle();
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).final).toBe(true);
  });

  it('tells the agent which pictures are shown', () => {
    expect(PICTURES_PROMPT).toContain('Only pictures inside the org folder or its registered repos are shown');
  });

  it('tells the agent its rule in the chief of staff’s chat and in department chats only', () => {
    const { org, make } = open();
    org.startTab('max');
    for (const [thread, agent] of [['cos', null], ['tab:x', 'max']] as const) {
      const args = make(thread, null, agent).args as string[];
      expect(args[args.indexOf('--append-system-prompt') + 1].endsWith(` ${PICTURES_PROMPT}`)).toBe(true);
    }
    // No other caller names it, and only these chats have the hook.
    const src = path.join(__dirname, '..', '..', 'src', 'main');
    const naming = (word: RegExp) => (fs.readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && word.test(fs.readFileSync(path.join(src, f), 'utf8'))).map((f) => f.split(path.sep).join('/')).sort();
    expect(naming(/\bPICTURES_PROMPT\b/)).toEqual(['config.ts', 'org/org-session.ts']);
    expect(naming(/\.forThread\(/)).toEqual(['org/org-session.ts']);
  });
});
