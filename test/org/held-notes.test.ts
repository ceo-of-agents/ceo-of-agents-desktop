// The notes set aside (`hold: true`): what is listed, how one is read and the question asked about it. Real temp folders
// and the fake claude; no write to a note ever.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heldNoteId, HELD_NOTE_MAX_BYTES, readHeldText } from '../../src/main/hq/held-notes';
import { readInboxNotes } from '../../src/main/hq/inbox';
import { noteTitle } from '../../src/main/org/handoff';
import { OrgSession, type OrgSessionDeps } from '../../src/main/org/org-session';
import { t } from '../../src/shared/strings';
import { fakeFactory, waitFor } from './helpers';

const ORG_YAML = `org:
  id: ACME
  name: Test Org
cos:
  display_name: "Ada"
departments:
  - id: engineering
    agent: max
    display_name: Max
`;
const CLAUDE_MD = `# Test

| Agent | Name | Role | Id | Use for |
|---|---|---|---|---|
| max | Max | Engineering | engineering | Code |
`;

let root: string;
let hq: string;
let data: string;
const orgs: OrgSession[] = [];
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-held-'));
  hq = path.join(root, 'hq');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(hq, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(hq, 'org.yaml'), ORG_YAML);
  fs.writeFileSync(path.join(hq, 'CLAUDE.md'), CLAUDE_MD);
});
afterEach(async () => {
  await Promise.all(orgs.splice(0).map((o) => o.stopAll()));
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const file = (name: string) => path.join(hq, 'inbox', name);
const write = (name: string, text: string | Buffer) => fs.writeFileSync(file(name), text);
const held = (name: string, fields: string, body = '# A finding\n') => write(name, `---\nto: cos\nhold: true\n${fields}---\n${body}`);

function setup(env: Record<string, string> = {}, canStart: () => string | null = () => null) {
  const deps: OrgSessionDeps = {
    claudePath: () => 'claude',
    settings: () => ({ permissionMode: 'default', effort: 'high', cosModel: 'opus' }) as never,
    broker: { register: () => '{}', unregister: () => undefined } as never,
    serverScript: 'server.js',
    nodePath: process.execPath,
    canStart,
    emit: () => undefined,
  };
  const org = new OrgSession('o1', hq, data, deps);
  orgs.push(org);
  const factory = fakeFactory(hq, { FAKE_TOOL_RESULTS: '1', FAKE_LOG: path.join(root, 'claude.log'), ...env });
  (org as any).makeSession = (_t: string, resumeId: string | null) => factory.makeSession(resumeId); // eslint-disable-line @typescript-eslint/no-explicit-any
  return org;
}
const list = (org: OrgSession) => org.cos.state().inboxHeld!;
const sent = (): string[] => {
  try {
    return fs.readFileSync(path.join(root, 'claude.log'), 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => String(JSON.parse(l).message.content));
  } catch {
    return [];
  }
};
const asked = (org: OrgSession) => org.cos.info().entries.filter((e) => e.kind === 'user' && e.heldNote);
const snapshot = (name: string) => ({ bytes: fs.readFileSync(file(name)), mtime: fs.statSync(file(name)).mtimeMs });

describe('the list of notes set aside', () => {
  it('holds only notes on hold addressed to the chief of staff, never a path', () => {
    held('a.md', 'from: max\n');
    write('b.md', '---\nto: cos\n---\n# Not on hold\n');
    write('c.md', '---\nto: max\nhold: true\n---\n# For someone else\n');
    const org = setup();
    expect(list(org)).toEqual([{ id: heldNoteId('a.md'), title: 'A finding', from: 'Max (Engineering)', since: null, version: expect.any(String) }]);
    expect(JSON.stringify(list(org))).not.toContain('inbox');
  });

  it('is empty with no note on hold', () => {
    expect(list(setup())).toEqual([]);
  });

  it('takes the title, the sender and the day from the fields, oldest first and no day last', () => {
    held('n1.md', 'title: "Stated title"\nfrom: engineering\nheld_since: 2026-03-02\ndate: 2026-01-01\n');
    held('n2.md', 'from: Someone Else\ndate: 2026-02-01\n', '## Ask or finding\n\nThe ask line\n');
    held('n3.md', 'held_since: 2026-02-30\ndate: soon\n', 'no heading here\n');
    held('n4.md', 'from: Ma\u202ex\u0007\nheld_since: 2026-04-05T10:00:00Z\n', `# ${'long '.repeat(100)}\n`);
    const all = list(setup());
    expect(all.map((n) => [n.title?.slice(0, 20) ?? null, n.from, n.since])).toEqual([
      ['The ask line', 'Someone Else', '2026-02-01'],
      ['Stated title', 'Max (Engineering)', '2026-03-02'],
      ['long long long long ', 'Max', '2026-04-05'],
      [null, null, null],
    ]);
    expect(Array.from(all[2].title!)).toHaveLength(200);
  });

  it('reads the fields of a CRLF note, and noteTitle takes `title` first', () => {
    write('w.md', '---\r\nto: cos\r\nhold: true\r\ntitle: From Windows\r\n---\r\n# Heading\r\n');
    expect(list(setup())[0].title).toBe('From Windows');
    expect(noteTitle('---\r\ntitle: Stated\r\n---\r\n# Heading\r\n', 'inbox/x.md')).toBe('Stated');
    expect(noteTitle('---\r\nto: cos\r\n---\r\n# Heading\r\n', 'inbox/x.md')).toBe('Heading');
  });
});

describe('the version of a note set aside', () => {
  it('follows the bytes, not the file time, and a change reaches the chat', () => {
    held('a.md', 'from: max\n');
    const org = setup();
    const version = () => list(org)[0].version;
    const first = version();
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(file('a.md'), later, later);
    org.refreshInbox();
    expect(version()).toBe(first);
    fs.appendFileSync(file('a.md'), 'more\n');
    org.refreshInbox();
    expect(version()).not.toBe(first);
  });

  it('is the stamp for a note that cannot be opened', () => {
    held('a.md', 'from: max\n');
    // Only the guarded read asks for the real path.
    const spy = vi.spyOn(fs, 'realpathSync').mockImplementation(() => {
      throw new Error('EACCES');
    });
    try {
      expect(readInboxNotes(hq)[0].version).toBe(readInboxNotes(hq)[0].stamp);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('reading a note set aside', () => {
  it('gives the text without the fields, and leaves the file as it was', () => {
    write('a.md', '---\r\nto: cos\r\nhold: true\r\n---\r\n\r\n# A finding\r\n\r\nBody\r\n');
    const before = snapshot('a.md');
    const org = setup();
    expect(org.readHeldNote(list(org)[0].id)).toEqual({ kind: 'ready', text: '# A finding\n\nBody\n' });
    expect(snapshot('a.md')).toEqual(before);
  });

  it('says empty, unreadable, and cuts a long note without half a character', () => {
    held('empty.md', '', '\n  \n');
    held('binary.md', '', 'a\0b\n');
    const front = '---\nto: cos\nhold: true\n---\n';
    const pad = 'x'.repeat(HELD_NOTE_MAX_BYTES - front.length - 1);
    write('long.md', `${front}${pad}\u20ac and more\n`);
    const org = setup();
    expect(org.readHeldNote(heldNoteId('empty.md'))).toEqual({ kind: 'empty' });
    expect(org.readHeldNote(heldNoteId('binary.md'))).toEqual({ kind: 'unreadable' });
    const long = org.readHeldNote(heldNoteId('long.md'));
    expect(long).toEqual({ kind: 'ready', text: pad, cut: true });
  });

  it('answers gone for any other id, a traversal or a note no longer on hold', () => {
    held('a.md', '');
    write('b.md', '---\nto: cos\n---\nnot on hold\n');
    fs.writeFileSync(path.join(hq, 'secret.md'), '---\nhold: true\n---\nsecret\n');
    const org = setup();
    for (const id of ['../secret.md', 'inbox/a.md', 'a.md', heldNoteId('b.md'), heldNoteId('../secret.md'), heldNoteId('secret.md'), '', undefined, 42]) {
      expect(org.readHeldNote(id)).toEqual({ kind: 'gone' });
    }
    fs.rmSync(file('a.md'));
    expect(org.readHeldNote(heldNoteId('a.md'))).toEqual({ kind: 'gone' });
  });

  it('never follows a link, a folder or a FIFO', () => {
    const outside = path.join(root, 'outside.md');
    fs.writeFileSync(outside, '---\nto: cos\nhold: true\n---\noutside\n');
    fs.symlinkSync(outside, file('link.md'));
    fs.mkdirSync(file('folder.md'));
    if (process.platform !== 'win32') execFileSync('mkfifo', [file('fifo.md')]);
    const org = setup();
    expect(list(org)).toEqual([]);
    for (const name of ['link.md', 'folder.md', 'fifo.md']) {
      expect(org.readHeldNote(heldNoteId(name))).toEqual({ kind: 'gone' });
      expect(readHeldText(hq, name)).toEqual({ kind: 'unreadable' });
    }
  });

  it('refuses a note reached through a linked inbox/', () => {
    const elsewhere = path.join(root, 'elsewhere');
    fs.renameSync(path.join(hq, 'inbox'), elsewhere);
    fs.symlinkSync(elsewhere, path.join(hq, 'inbox'));
    held('a.md', '');
    const org = setup();
    expect(org.readHeldNote(heldNoteId('a.md'))).toEqual({ kind: 'unreadable' });
  });
});

describe('asking about a note set aside', () => {
  it('shows the question, sends the path with it and leaves the file as it was', async () => {
    held('a.md', 'title: "The ACME-A1 rename"\n');
    fs.mkdirSync(path.join(hq, 'company'));
    fs.writeFileSync(path.join(hq, 'company', 'state.md'), '# State\n\n## Waiting on the CEO\n- ACME-A1 [normal] {ok}: **Sign the lease**: sign it (since 2026-01-01)\n');
    const before = snapshot('a.md');
    const org = setup();
    expect(org.askHeldNote(list(org)[0].id)).toEqual({ ok: true });
    await waitFor(() => sent().length === 1 && !org.cos.busy);
    const shown = t('cos.msg.heldStatus', { title: 'The Sign the lease rename' });
    expect(asked(org).map((e) => [e.text, e.heldNote])).toEqual([[shown, heldNoteId('a.md')]]);
    expect(sent()[0]).toContain(`${shown}\n\n${t('cos.msg.heldStatusNote', { path: 'inbox/a.md' })}`);
    expect(snapshot('a.md')).toEqual(before);
    expect(list(org)).toHaveLength(1);
  });

  it('names a note with no title after its sender', async () => {
    held('a.md', 'from: max\n', 'text\n');
    const org = setup();
    org.askHeldNote(heldNoteId('a.md'));
    await waitFor(() => sent().length === 1);
    expect(asked(org)[0].text).toBe(t('cos.msg.heldStatus', { title: t('cos.held.noTitle', { from: 'Max (Engineering)' }) }));
  });

  it('waits its turn while an answer runs, and appears once', async () => {
    held('a.md', '');
    const gate = path.join(root, 'gate');
    const org = setup({ FAKE_GATE: gate });
    org.send('cos', 'work');
    await waitFor(() => sent().length === 1);
    expect(org.askHeldNote(heldNoteId('a.md'))).toEqual({ ok: true });
    expect(asked(org)).toHaveLength(1);
    fs.writeFileSync(gate, '');
    await waitFor(() => !org.cos.busy && sent().length === 2);
    expect(asked(org)).toHaveLength(1);
    expect(sent().filter((m) => m.includes('inbox/a.md'))).toHaveLength(1);
  });

  it('sends nothing for a note that left, a chat that cannot take a message or a closed org', () => {
    held('a.md', '');
    let reason: string | null = 'not signed in';
    const org = setup({}, () => reason);
    const id = heldNoteId('a.md');
    expect(org.askHeldNote(id)).toEqual({ ok: false, reason: 'blocked' });
    reason = null;
    expect(org.askHeldNote('nope')).toEqual({ ok: false, reason: 'gone' });
    fs.writeFileSync(path.join(hq, 'org.yaml'), ORG_YAML.replace('org:\n', 'org:\n  status: closed\n'));
    expect(org.askHeldNote(id)).toEqual({ ok: false, reason: 'closed' });
    expect(org.cos.info().entries).toEqual([]);
    // A closed org still reads.
    expect(org.readHeldNote(id)).toMatchObject({ kind: 'ready' });
  });
});
