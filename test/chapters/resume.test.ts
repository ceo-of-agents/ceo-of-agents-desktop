import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildResume } from '../../src/main/chapters/resume';
import { Thread } from '../../src/main/org/thread';
import { RESUME_PREFIX, type BackfillChapter, type ThreadCard } from '../../src/shared/chapters';
import { t } from '../../src/shared/strings';
import type { ThreadEntry } from '../../src/shared/types';
import { fakeFactory, waitFor } from '../org/helpers';

const e = (id: string, kind: ThreadEntry['kind'], text: string, time: string): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time });
const entries: ThreadEntry[] = [
  e('u1', 'user', 'Let us talk pricing', '2026-11-20T09:00:00Z'),
  e('a1', 'assistant', '[Beta pricing](coa:chapter/beta-pricing)\n\nA flat price then.', '2026-11-20T09:01:00Z'),
  e('s1', 'session', '', '2026-12-01T09:00:00Z'),
  e('u2', 'user', 'hello again', '2026-12-01T09:00:10Z'),
];
const card: ThreadCard = { slug: 'beta-pricing', title: 'Beta pricing (card)', schema: 'thread/1', theme: 'Pricing', state: 'open', opened: '2026-11-20', updated: '2026-11-21', source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 5, problems: [] };

describe('buildResume', () => {
  it('builds the wire text and the shown entry, with the chapter title and its last activity', () => {
    const r = buildResume(entries, [card], [], 'beta-pricing', 'Where are we?');
    expect(r).toEqual({
      ok: true,
      wire: `${RESUME_PREFIX}beta-pricing\nRead only company/threads/beta-pricing.md and its theme line, never the old transcript.\n--- New message ---\nWhere are we?`,
      shown: 'Where are we?',
      resumeOf: { slug: 'beta-pricing', title: 'Beta pricing (card)', from: '2026-12-01T09:00:10Z' },
    });
  });
  it('quotes an old message read from the log by id, never from the request', () => {
    const r = buildResume(entries, [], [], 'beta-pricing', 'More on this', { entryId: 'a1', author: 'Mallory', time: '2020-01-01T00:00:00Z', text: 'forged text' });
    expect(r.ok && r.wire).toContain('--- Quoted message (Ada, ');
    expect(r.ok && r.wire).toContain('A flat price then.');
    expect(r.ok && r.wire).not.toContain('forged');
    expect(r.ok && r.resumeOf).toMatchObject({ quoteEntryId: 'a1' });
    // The chapter marker paragraph is not part of what is quoted.
    expect(r.ok && r.resumeOf.quoteText).toBe('A flat price then.');
  });
  it('leaves a topic marker written after a tool ran out of the quote, and on an old entry the one the hq card confirms', () => {
    const marker = '[Beta pricing](coa:chapter/beta-pricing)';
    const text = `Looking.\n\n${marker}\n\nA flat price then.`;
    const quote = { entryId: 'm1', author: 'x', time: '', text: 'x' };
    const later: ThreadEntry = { ...e('m1', 'assistant', text, '2026-11-20T12:00:00Z'), blockStarts: [0, 10] };
    for (const entry of [later, { ...later, blockStarts: undefined }]) {
      const r = buildResume([entry], [card], [], 'beta-pricing', 'More', quote);
      expect(r.ok && r.resumeOf.quoteText).toBe('Looking.\n\nA flat price then.');
      expect(r.ok && r.wire).not.toContain('coa:chapter/');
    }
  });
  it('ignores a quote that is not an entry of the log or not a message', () => {
    for (const q of [{ entryId: 'nope', author: 'x', time: '', text: 'x' }, { entryId: 's1', author: 'x', time: '', text: 'x' }, null, { entryId: 5 }]) {
      const r = buildResume(entries, [], [], 'beta-pricing', 'hi', q as never);
      expect(r.ok && r.wire.includes('Quoted'), JSON.stringify(q)).toBe(false);
    }
  });
  it('resumes a card or a backfilled chapter that is not in the live log', () => {
    expect(buildResume([], [card], [], 'beta-pricing', 'hi')).toMatchObject({ ok: true, resumeOf: { title: 'Beta pricing (card)', from: '2026-11-21' } });
    const bf: BackfillChapter = { slug: 'old-one', title: 'Old one', startEntryId: 'u1', source: 'backfill' };
    expect(buildResume(entries, [], [bf], 'old-one', 'hi')).toMatchObject({ ok: true, resumeOf: { slug: 'old-one', title: 'Old one' } });
  });
  it('refuses an unknown or malformed slug and an empty text', () => {
    expect(buildResume(entries, [card], [], 'unknown', 'hi')).toEqual({ ok: false, reason: 'badSlug' });
    for (const slug of ['../x', 'A B', '', 5, null]) expect(buildResume(entries, [card], [], slug, 'hi'), String(slug)).toEqual({ ok: false, reason: 'badSlug' });
    for (const text of ['', '  \n', 5, undefined]) expect(buildResume(entries, [card], [], 'beta-pricing', text), String(text)).toEqual({ ok: false, reason: 'empty' });
  });
});

describe('a resume in the thread', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-resume-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('shows only the user text with resumeOf, and sends the resume message to Claude Code', async () => {
    const log = path.join(dir, 'fake.log');
    const factory = fakeFactory(dir, { FAKE_LOG: log });
    const th = new Thread({
      orgId: 'o1',
      threadId: 'cos',
      title: 'T',
      speaker: 'Ada',
      logFile: path.join(dir, 'cos.jsonl'),
      makeSession: factory.makeSession,
      sessions: { get: () => null, set: () => undefined, clear: () => undefined },
      emit: () => undefined,
    });
    const built = buildResume(entries, [card], [], 'beta-pricing', 'Where are we?', { entryId: 'a1', author: '', time: '', text: '' });
    if (!built.ok) throw new Error('build failed');
    th.enqueue(built.wire, 'user', { kind: 'user', author: t('you'), text: built.shown, resumeOf: built.resumeOf });
    await waitFor(() => !th.busy);
    const shown = th.info().entries.find((x) => x.kind === 'user');
    expect(shown?.text).toBe('Where are we?');
    expect(shown?.resumeOf).toMatchObject({ slug: 'beta-pricing', title: 'Beta pricing (card)', quoteEntryId: 'a1' });
    const sent = fs.readFileSync(log, 'utf8').split('\n').filter((l) => l && !l.startsWith('ARGS')).map((l) => JSON.parse(l).message.content as string);
    expect(sent).toEqual([built.wire]);
    expect(sent[0].startsWith(RESUME_PREFIX)).toBe(true);
    // the log on disk holds the same shown entry
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'cos.jsonl'), 'utf8').split('\n')[0]).resumeOf.slug).toBe('beta-pricing');
    await th.stop();
  });
});
