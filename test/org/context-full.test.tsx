// Claude Code stops a turn with "Autocompact is thrashing" when the context refills right after each compaction. The chat
// says it in plain words, keeps the raw text behind a detail and offers to go on in a renewed session behind the same chat.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeEvent } from '../../src/main/claude/stream';
import { CONTINUATION_MARKER } from '../../src/main/org/continuation';
import { OrgSession, type OrgSessionDeps } from '../../src/main/org/org-session';
import { Thread, type ThreadOptions } from '../../src/main/org/thread';
import { Entry } from '../../src/renderer/ThreadView';
import { errorAction } from '../../src/renderer/thread-logic';
import { t } from '../../src/shared/strings';
import type { Settings, ThreadEntry, ThreadId } from '../../src/shared/types';
import { FAKE_ORG, fakeFactory, waitFor } from './helpers';

const RAW =
  'Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row. A file being read or a tool output is likely too large for the context window. Try reading in smaller chunks, or use /clear to start fresh.';

let dir: string;
let fakeLog: string;
const threads: Thread[] = [];
const orgs: OrgSession[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-full-'));
  fakeLog = path.join(dir, 'fake.log');
});
afterEach(async () => {
  await Promise.all(threads.splice(0).map((x) => x.stop()));
  await Promise.all(orgs.splice(0).map((o) => o.stopAll()));
  // Department chats run with their cwd in the hq: Windows frees the folder a moment after they exit (EBUSY), so retry.
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const fakeEnv = (form: string, on = 'BIG'): Record<string, string> => ({ FAKE_LOG: fakeLog, FAKE_FULL: JSON.stringify({ on, form, once: path.join(dir, 'stopped') }) });
/** What the fake claude got on stdin, one text per message. */
const writes = (): Array<{ text: string; blocks: string[] }> =>
  fs
    .readFileSync(fakeLog, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l) as { type: string; message?: { content: unknown } })
    .filter((m) => m.type === 'user')
    .map((m) => {
      const c = m.message!.content;
      if (typeof c === 'string') return { text: c, blocks: [] };
      const list = c as Array<{ type: string; text?: string }>;
      return { text: list.map((b) => b.text ?? '').join(''), blocks: list.map((b) => b.type) };
    });
const spawnArgs = (): string[][] => fs.readFileSync(fakeLog, 'utf8').split('\n').filter((l) => l.startsWith('ARGS ')).map((l) => JSON.parse(l.slice(5)) as string[]);

function thread(over: Partial<ThreadOptions> = {}, form = 'both') {
  const factory = fakeFactory(dir, fakeEnv(form));
  const th = new Thread({
    orgId: 'o1',
    threadId: 'cos',
    title: 'T',
    speaker: 'Ada',
    logFile: path.join(dir, 'log.jsonl'),
    makeSession: factory.makeSession,
    fresh: { idleMs: () => 0, sizeTokens: () => 0 },
    emit: () => undefined,
    ...over,
  });
  threads.push(th);
  return { th, factory };
}
const idle = (th: Thread) => waitFor(() => !th.busy);
const say = async (th: Thread, text: string) => {
  th.enqueue(text, 'user', { kind: 'user', author: 'You', text });
  await idle(th);
};
const entries = (th: Thread) => th.info().entries;
const plate = (th: Thread): ThreadEntry => entries(th).find((e) => e.kind === 'error')!;

describe('the message', () => {
  it.each(['result', 'synthetic', 'both'])('the recorded text (%s) is one error in plain words, the raw text kept as its detail, no reply bubble', async (form) => {
    const { th } = thread({}, form);
    await say(th, 'BIG file please');
    expect(entries(th).filter((e) => e.kind === 'assistant')).toEqual([]);
    expect(entries(th).filter((e) => e.kind === 'system')).toEqual([]);
    expect(entries(th).filter((e) => e.kind === 'error')).toHaveLength(1);
    expect(plate(th)).toMatchObject({ text: t('thread.contextFull'), detail: RAW, action: 'continue' });
  });

  it('a reply of the model that quotes the words is an ordinary reply', async () => {
    const factory = fakeFactory(dir, { FAKE_REPLY: RAW });
    const th = new Thread({ orgId: 'o1', threadId: 'cos', title: 'T', speaker: 'Ada', logFile: path.join(dir, 'log.jsonl'), makeSession: factory.makeSession, emit: () => undefined });
    threads.push(th);
    await say(th, 'what was that error?');
    expect(entries(th).filter((e) => e.kind === 'error')).toEqual([]);
    expect(entries(th).filter((e) => e.kind === 'assistant').map((e) => e.text)).toEqual([RAW]);
  });

  it('offers to continue, never "Try again"', () => {
    const e: ThreadEntry = { id: '1', kind: 'error', author: '', text: 'x', time: '', detail: RAW, action: 'continue' };
    expect(errorAction(e, true, true)).toBe('continue');
    expect(errorAction(e, true, false)).toBeNull();
    expect(errorAction({ ...e, action: undefined }, true, true)).toBeNull();
    expect(errorAction({ ...e, action: undefined, detail: undefined }, true, true)).toBe('retry');
  });

  it('draws the plain words and the button, the raw text only inside the fold', () => {
    const entry: ThreadEntry = { id: '1', kind: 'error', author: '', text: t('thread.contextFull'), time: new Date().toISOString(), detail: RAW, action: 'continue' };
    const noop = () => undefined;
    const html = renderToStaticMarkup(<Entry entry={entry} orgId="o" speaker="Ada" first fresh={false} action="continue" onGo={noop} onRetry={noop} onStart={noop} onAskNote={noop} onContinue={noop} />);
    const fold = html.match(/<details[^>]*>[\s\S]*?<\/details>/)?.[0] ?? '';
    expect(fold).toContain('Autocompact is thrashing');
    expect(html.replace(fold, '')).not.toContain('Autocompact');
    expect(html).toContain(t('thread.contextFull'));
    expect(html).toContain(`>${t('thread.contextFull.continue')}</button>`);
    expect(html).not.toContain(t('activity.retry'));
    expect(`${t('thread.contextFull')} ${t('thread.contextFull.continue')}`).not.toMatch(/new (chat|session|tab|window)/i);
  });
});

describe('continuing in the same chat', () => {
  it('renews the session, keeps the history, sends the request again once and runs no save turn', async () => {
    const save = vi.fn(async () => 'SAVE THE RECORDS');
    const { th, factory } = thread({ beforeRenew: save, fresh: { idleMs: () => 0, sizeTokens: () => 1 } });
    await say(th, 'hello');
    await say(th, 'BIG file please');
    const before = entries(th);
    expect(th.continueAfterFull(plate(th).id)).toBeNull();
    expect(th.continueAfterFull(plate(th).id)).toBeNull();
    await idle(th);
    const after = entries(th);
    expect(th.threadId).toBe('cos');
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length).map((e) => e.kind)).toEqual(['session', 'assistant']);
    expect(factory.resumeIds).toEqual([null, null]);
    const sent = writes().map((w) => w.text);
    expect(sent).toHaveLength(3);
    expect(sent[2].startsWith(CONTINUATION_MARKER)).toBe(true);
    expect(sent[2]).toContain('hello');
    expect(sent[2].endsWith('--- New message ---\nBIG file please')).toBe(true);
    expect(sent.join()).not.toContain('SAVE THE RECORDS');
    expect(sent[2]).not.toContain('Autocompact');
    expect(save).not.toHaveBeenCalled();
  });

  it('a message typed instead also starts a renewed session with no save turn', async () => {
    const save = vi.fn(async () => 'SAVE THE RECORDS');
    const { th, factory } = thread({ beforeRenew: save });
    await say(th, 'hello');
    await say(th, 'BIG file please');
    await say(th, 'something small');
    expect(factory.resumeIds).toEqual([null, null]);
    expect(writes().map((w) => w.text).join()).not.toContain('SAVE THE RECORDS');
    expect(writes().at(-1)!.text.startsWith(CONTINUATION_MARKER)).toBe(true);
  });

  it('cuts the long messages it carries over', async () => {
    const { th } = thread();
    await say(th, `long ${'a'.repeat(50_000)}`);
    await say(th, 'BIG file please');
    th.continueAfterFull(plate(th).id);
    await idle(th);
    expect(writes().at(-1)!.text.length).toBeLessThan(5_000);
  });

  it('does nothing while another message is on its way', async () => {
    const { th } = thread();
    await say(th, 'BIG file please');
    const id = plate(th).id;
    th.enqueue('small', 'user', { kind: 'user', author: 'You', text: 'small' });
    expect(th.continueAfterFull(id)).toBeNull();
    await idle(th);
    expect(writes()).toHaveLength(2);
    expect(th.continueAfterFull(id)).toBeNull();
    await idle(th);
    expect(writes()).toHaveLength(2);
  });

  it('waits while background work lives in the process, and says so', async () => {
    let held = false;
    const { th } = thread({ holdRestart: () => held });
    await say(th, 'BIG file please');
    held = true;
    const before = entries(th).length;
    expect(th.continueAfterFull(plate(th).id)).toBe(t('thread.contextFull.held', { continue: t('thread.contextFull.continue') }));
    expect(entries(th)).toHaveLength(before);
    expect(writes()).toHaveLength(1);
  });

  it('waits while a turn Claude Code started by itself is open', async () => {
    const { th, factory } = thread();
    await say(th, 'BIG file please');
    const ownInit: ClaudeEvent = { kind: 'init', sessionId: 'sid-1', model: null, mcpFailed: [], mcpServers: [], capabilities: [] };
    (factory.sessions[0] as any).handleEvents([ownInit]); // eslint-disable-line @typescript-eslint/no-explicit-any
    const before = entries(th).length;
    expect(th.continueAfterFull(plate(th).id)).toBe(t('thread.contextFull.held', { continue: t('thread.contextFull.continue') }));
    expect(entries(th)).toHaveLength(before);
    expect(factory.sessions).toHaveLength(1);
    expect(writes()).toHaveLength(1);
  });

  it('a turn Claude Code started on its own gets the plain words and no button', async () => {
    const gate = path.join(dir, 'own');
    const factory = fakeFactory(dir, { FAKE_OWN_TURN: JSON.stringify({ gate, endGate: gate }) });
    const th = new Thread({ orgId: 'o1', threadId: 'cos', title: 'T', speaker: 'Ada', logFile: path.join(dir, 'log.jsonl'), makeSession: factory.makeSession, emit: () => undefined });
    threads.push(th);
    await say(th, 'hello');
    factory.sessions[0].emit('aside', { text: '', contextFull: RAW });
    expect(plate(th)).toMatchObject({ text: t('thread.contextFull'), detail: RAW });
    expect(plate(th).action).toBeUndefined();
  });
});

const ORG_YAML = 'org:\n  id: T\n  name: Test Org\ncos:\n  display_name: "Ada"\ndepartments:\n  - id: engineering\n    agent: max\n    display_name: Max\n';

function org(data = path.join(dir, 'data'), form = 'both'): OrgSession {
  const hq = path.join(dir, 'hq');
  fs.mkdirSync(path.join(hq, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(hq, 'org.yaml'), ORG_YAML);
  fs.writeFileSync(path.join(hq, '.claude', 'agents', 'max.md'), '---\nname: max\ndescription: Engineering\ntools: Read\n---\nYou are Max.\n');
  const deps: OrgSessionDeps = {
    claudePath: () => 'claude',
    spawner: (_c, args, opts) => spawn(process.execPath, [FAKE_ORG, ...args], { ...opts, env: { ...opts.env, ...fakeEnv(form) } }),
    settings: () => ({ permissionMode: 'default', effort: 'medium', cosModel: 'opus' }) as Settings,
    broker: { register: () => '{}', unregister: () => undefined, denyPending: () => 0 } as never,
    serverScript: 'server.js',
    nodePath: process.execPath,
    canStart: () => null,
    emit: () => undefined,
  };
  const o = new OrgSession('o1', hq, data, deps);
  orgs.push(o);
  return o;
}
const PNG = { mediaType: 'image/png' as const, data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]).toString('base64') };
const note = { name: 'note.txt', mediaType: 'text/plain', data: new Uint8Array([104, 105]) };
const chat = (o: OrgSession, id: ThreadId) => o.getThread(id)!;
const lastPlate = (o: OrgSession, id: ThreadId) => chat(o, id).entries.filter((e) => e.kind === 'error').at(-1)!;
const ask = async (o: OrgSession, id: ThreadId, text: string, images = [] as (typeof PNG)[], files = [] as (typeof note)[]) => {
  o.send(id, text, undefined, images, files);
  await waitFor(() => !o.thread(id)!.busy);
};

describe('in an org', () => {
  it('after an app restart, one click sends the request once, with its attachments and the recent messages', async () => {
    const data = path.join(dir, 'data');
    const first = org(data);
    await ask(first, 'cos', 'hello');
    await ask(first, 'cos', 'BIG read this', [PNG], [note]);
    const id = lastPlate(first, 'cos').id;
    await first.cos.stop();
    const o = org(data);
    expect(o.continueAfterFull('cos', id)).toBeNull();
    expect(o.continueAfterFull('cos', id)).toBeNull();
    await waitFor(() => !o.cos.busy);
    const sent = writes();
    expect(sent).toHaveLength(3);
    expect(sent[2].blocks).toContain('image');
    expect(sent[2].text).toContain(CONTINUATION_MARKER);
    expect(sent[2].text).toContain('hello');
    expect(sent[2].text).toContain('BIG read this');
    expect(sent[2].text).toContain('note.txt');
  });

  it('an attachment that is gone is said, and nothing is sent', async () => {
    const data = path.join(dir, 'data');
    const o = org(data);
    await ask(o, 'cos', 'BIG read this', [], [note]);
    fs.rmSync(path.join(data, 'files'), { recursive: true, force: true });
    expect(o.continueAfterFull('cos', lastPlate(o, 'cos').id)).toBe(t('thread.contextFull.attachmentGone'));
    expect(writes()).toHaveLength(1);
  });

  it('a department chat stays the same chat and its stored session is not resumed', async () => {
    const o = org();
    const tab = o.startTab('max');
    const id: ThreadId = `tab:${tab.tabId}`;
    await ask(o, id, 'hello');
    await ask(o, id, 'BIG file please');
    expect(lastPlate(o, id)).toMatchObject({ text: t('thread.contextFull'), action: 'continue' });
    expect(o.continueAfterFull(id, lastPlate(o, id).id)).toBeNull();
    await waitFor(() => !o.thread(id)!.busy);
    expect(o.listTabs()).toHaveLength(1);
    expect(chat(o, id).entries.map((e) => e.kind)).toEqual(['user', 'assistant', 'user', 'error', 'session', 'assistant']);
    expect(spawnArgs()).toHaveLength(2);
    expect(spawnArgs()[1]).not.toContain('--resume');
    expect(writes().at(-1)!.text).toContain(CONTINUATION_MARKER);
  });
});
