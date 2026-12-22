import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChapterBackfill, type BackfillDeps } from '../../src/main/chapters/backfill';
import { CHUNK_TOKENS, ENTRY_MAX_CHARS, PROMPT_TOKENS, backfillRange, chunkEntries, entryBlock } from '../../src/main/chapters/chunker';
import { addChapters, backfillArgs, backfillEnv, backfillPrompt, cleanLine, lastDays, linesPrompt, parseChapters, parseLines, slugify } from '../../src/main/chapters/run';
import { chaptersFile, emptyStore, readStore, writeStore } from '../../src/main/chapters/store';
import { ThreadLog } from '../../src/main/claude/thread-log';
import { readThreadCards, writeBackfillCard } from '../../src/main/hq/threads';
import type { BackfillProgress } from '../../src/shared/chapters';
import type { ThreadEntry } from '../../src/shared/types';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-chapters.mjs');
const NOW = new Date('2026-12-14T12:00:00Z');
const day = (daysAgo: number, minutes = 0) => new Date(NOW.getTime() - daysAgo * 86_400_000 + minutes * 60_000).toISOString();

let tmp: string;
let hq: string;
let data: string;
let logFile: string;
let callLog: string;
let fakeEnv: Record<string, string>;
let events: BackfillProgress[];
let cardsWritten: number;
let entries: ThreadEntry[];
let n = 0;

const entry = (kind: ThreadEntry['kind'], text: string, time: string, id = `e${String(++n).padStart(4, '0')}`): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time });
/** `count` alternating user and assistant entries, `textLen` characters each, one minute apart from `daysAgo`. */
const conversation = (count: number, textLen: number, daysAgo: number): ThreadEntry[] =>
  Array.from({ length: count }, (_, i) => entry(i % 2 === 0 ? 'user' : 'assistant', `${i} `.padEnd(textLen, 'x'), day(daysAgo, i)));

const writeLog = (list: ThreadEntry[]) => {
  entries = list;
  fs.rmSync(logFile, { force: true });
  const log = new ThreadLog(logFile);
  for (const e of list) log.append(e);
};
const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const calls = (): Array<{ argv: string[]; cwd: string; prompt: string; env: { mds?: string; memory?: string } }> =>
  fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];

function make(over: Partial<BackfillDeps> = {}): ChapterBackfill {
  return new ChapterBackfill({
    file: chaptersFile(data, 'ACME'),
    hqPath: hq,
    entries: () => new ThreadLog(logFile).readAll(),
    claudePath: () => FAKE,
    canStart: () => null,
    model: () => null,
    // The fake is a node script: run it with node, passing its mode and log in the environment.
    spawn: (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, ...fakeEnv } }),
    existingSlugs: () => [],
    emit: (s) => events.push(s),
    cardsWritten: () => void cardsWritten++,
    tmpRoot: path.join(tmp, 'tmpbase'),
    timeoutMs: 20_000,
    now: () => NOW,
    ...over,
  });
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-backfill-'));
  hq = path.join(tmp, 'hq');
  data = path.join(tmp, 'data');
  fs.mkdirSync(path.join(hq, 'company', 'threads'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'tmpbase'));
  logFile = path.join(data, 'orgs', 'ACME', 'cos.jsonl');
  callLog = path.join(tmp, 'calls.jsonl');
  fakeEnv = {};
  events = [];
  cardsWritten = 0;
  n = 0;
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('range and chunks', () => {
  it('reads user and assistant entries with text, cut to 4000 characters', () => {
    const list = [entry('user', 'a'.repeat(5000), day(1)), entry('tool', 'x', day(1)), entry('assistant', '  ', day(1)), entry('session', '', day(1)), entry('assistant', 'b', day(1))];
    const r = backfillRange(list, 'all', NOW);
    expect(r.map((x) => x.index)).toEqual([0, 4]);
    expect(r[0].text).toHaveLength(ENTRY_MAX_CHARS);
  });
  it('cap 30d keeps the last 30 days, all keeps everything', () => {
    const list = [entry('user', 'old', day(31)), entry('user', 'edge', day(29.9)), entry('assistant', 'new', day(1))];
    expect(backfillRange(list, '30d', NOW).map((x) => x.text)).toEqual(['edge', 'new']);
    expect(backfillRange(list, 'all', NOW).map((x) => x.text)).toEqual(['old', 'edge', 'new']);
  });
  it('stops before the first live chapter marker', () => {
    const list = [entry('user', 'q', day(3)), entry('assistant', 'a', day(3)), entry('assistant', '[Topic](coa:chapter/topic)\n\nHi', day(2)), entry('user', 'later', day(1))];
    expect(backfillRange(list, 'all', NOW).map((x) => x.text)).toEqual(['q', 'a']);
    // a reference in the middle of a message is not a marker
    const ref = [entry('assistant', 'see [Topic](coa:chapter/topic)', day(3)), entry('user', 'q', day(2))];
    expect(backfillRange(ref, 'all', NOW)).toHaveLength(2);
  });
  it('stops before a marker that opens a later text block', () => {
    const text = 'Let me look.\n\n[Topic](coa:chapter/topic)';
    const later: ThreadEntry = { ...entry('assistant', text, day(2)), blockStarts: [0, 14] };
    expect(backfillRange([entry('user', 'q', day(3)), later, entry('user', 'later', day(1))], 'all', NOW).map((x) => x.text)).toEqual(['q']);
    // The same text saved without block starts is not a marker.
    expect(backfillRange([entry('assistant', text, day(2))], 'all', NOW)).toHaveLength(1);
  });
  it('cuts chunks at about 12k tokens (characters / 4) and never splits an entry', () => {
    const range = backfillRange(conversation(30, ENTRY_MAX_CHARS, 1), 'all', NOW);
    const chunks = chunkEntries(range);
    expect(chunks.flatMap((c) => c.entries.map((e) => e.id))).toEqual(range.map((e) => e.id));
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(CHUNK_TOKENS * 4);
    // a chunk could not take its next entry
    chunks.slice(0, -1).forEach((c, i) => expect(c.text.length + 2 + entryBlock(chunks[i + 1].entries[0]).length).toBeGreaterThan(CHUNK_TOKENS * 4));
    expect(chunks).toHaveLength(3);
    expect(chunks[0].text.startsWith(`--- ${range[0].id} | You | ${range[0].time} ---\n`)).toBe(true);
  });
  it('puts an entry bigger than the budget alone in a chunk, and gives no chunk for no entries', () => {
    const range = backfillRange(conversation(3, 100, 1), 'all', NOW);
    expect(chunkEntries(range, 10).map((c) => c.entries.length)).toEqual([1, 1, 1]);
    expect(chunkEntries([])).toEqual([]);
    expect(chunkEntries(range)).toHaveLength(1);
  });
});

describe('the headless call', () => {
  it('is hardened like the skill check: no tools, no MCP, no settings, nothing saved', () => {
    const a = backfillArgs('haiku');
    const after = (flag: string): string[] => {
      const out: string[] = [];
      for (let j = a.indexOf(flag) + 1; j < a.length && !a[j].startsWith('--'); j++) out.push(a[j]);
      return out;
    };
    expect(a[0]).toBe('-p');
    expect(after('--tools')).toEqual(['']);
    expect(a).toContain('--strict-mcp-config');
    expect(after('--mcp-config')).toEqual(['{"mcpServers":{}}']);
    expect(after('--setting-sources')).toEqual(['']);
    expect(a).toContain('--no-session-persistence');
    expect(after('--output-format')).toEqual(['json']);
    expect(after('--model')).toEqual(['haiku']);
    expect(after('--disallowedTools')).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write', 'Read', 'WebFetch', 'Skill']));
    expect(backfillEnv().CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe('1');
    expect(backfillEnv().CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe('1');
  });
});

describe('parsing the answer', () => {
  const ids = ['i1', 'i2', 'i3'];
  const ch = (over: Record<string, unknown>) => ({ startEntryId: 'i1', title: 'T', slug: 't', theme: 'X', state: 'closed', summary: 's', whereItStands: 'w', stillOpen: ['o'], ...over });
  it('keeps valid chapters in chunk order and ignores state, theme and summary', () => {
    const r = parseChapters(JSON.stringify({ chapters: [ch({ startEntryId: 'i3', slug: 'c', state: 'weird' }), ch({ slug: 'a' })] }), ids);
    expect(r?.map((c) => [c.slug, c.startEntryId])).toEqual([['a', 'i1'], ['c', 'i3']]);
    expect(Object.keys(r?.[0] ?? {}).sort()).toEqual(['slug', 'startEntryId', 'title']);
  });
  it('drops a start that is not in the chunk, a missing title and a second chapter on the same entry', () => {
    const r = parseChapters(JSON.stringify({ chapters: [ch({ startEntryId: 'zzz' }), ch({ title: '  ' }), ch({ slug: 'a' }), ch({ slug: 'b' })] }), ids);
    expect(r?.map((c) => c.slug)).toEqual(['a']);
  });
  it('makes a slug from the title when the slug is invalid, and cleans a title', () => {
    const r = parseChapters(JSON.stringify({ chapters: [ch({ slug: 'Not Valid!', title: 'Café [pricing]\nplan' })] }), ids);
    expect(r?.[0]).toMatchObject({ title: 'Café pricing plan', slug: 'not-valid' });
    expect(slugify('Café Pricing — Plan!')).toBe('cafe-pricing-plan');
    expect(parseChapters(JSON.stringify({ chapters: [ch({ slug: '', title: '!!!' })] }), ids)).toEqual([]);
  });
  it('reads a fenced answer and refuses text with no chapters list', () => {
    expect(parseChapters(`Sure:\n\`\`\`json\n${JSON.stringify({ chapters: [ch({})] })}\n\`\`\``, ids)).toHaveLength(1);
    expect(parseChapters('nothing here', ids)).toBeNull();
    expect(parseChapters('{"chapters":"no"}', ids)).toBeNull();
    expect(parseChapters(undefined as unknown as string, ids)).toBeNull();
  });
  it('dedupes slugs and lets the first chapter continue the previous one', () => {
    const parsed = parseChapters(JSON.stringify({ chapters: [ch({ slug: 'prev' }), ch({ startEntryId: 'i2', slug: 'dup' }), ch({ startEntryId: 'i3', slug: 'dup' })] }), ids) ?? [];
    const taken = new Set(['dup']);
    const added = addChapters(parsed, { slug: 'prev', title: 'Prev' }, taken);
    expect(added.map((c) => c.slug)).toEqual(['dup-2', 'dup-3']);
    // not the first chapter: it is a new one, so it gets a suffix
    expect(addChapters(parsed, { slug: 'other', title: 'Other' }, new Set()).map((c) => c.slug)).toEqual(['prev', 'dup', 'dup-2']);
    // a suffix keeps a 60 character slug valid
    const long = 'a'.repeat(60);
    expect(addChapters([{ ...parsed[0], slug: long }], null, new Set([long]))[0].slug).toBe(`${'a'.repeat(58)}-2`);
  });
});

describe('the store', () => {
  it('survives a missing, foreign or broken file, and drops bad chapters', () => {
    const f = chaptersFile(data, 'ACME');
    expect(readStore(f)).toEqual(emptyStore());
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '{not json');
    expect(readStore(f)).toEqual(emptyStore());
    fs.writeFileSync(f, JSON.stringify({ schema: 'other/9', chapters: [] }));
    expect(readStore(f)).toEqual(emptyStore());
    fs.writeFileSync(f, JSON.stringify({ schema: 'chapters/1', chapters: [{ slug: 'ok', title: 'T', startEntryId: 'e1', theme: 't', state: 'open', summary: 's', source: 'backfill' }, { slug: 'Bad', title: 'T', startEntryId: 'e1' }, { slug: 'ok', title: 'dup', startEntryId: 'e2' }], backfill: { status: 'nonsense', cap: 'all', chunksDone: -4 } }));
    const s = readStore(f);
    expect(s.chapters.map((c) => c.slug)).toEqual(['ok']);
    expect(s.backfill).toMatchObject({ status: 'none', cap: 'all', chunksDone: 0 });
  });
  it('writes atomically and reads back', () => {
    const f = chaptersFile(data, 'ACME');
    const s = emptyStore();
    s.backfill.status = 'paused';
    expect(writeStore(f, s)).toBe(true);
    expect(readStore(f).backfill.status).toBe('paused');
    expect(fs.readdirSync(path.dirname(f)).filter((x) => x.endsWith('.tmp'))).toEqual([]);
  });
  it('upgrades a chapters/1 file in memory, without the old fields, and writes chapters/2', () => {
    const f = chaptersFile(data, 'ACME');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ schema: 'chapters/1', chapters: [{ slug: 'old', title: 'Old', startEntryId: 'e1', theme: 't', state: 'open', summary: 's', whereItStands: 'w', stillOpen: ['x'], line: 'ignored', source: 'backfill' }], backfill: { status: 'done', cap: '30d' } }));
    const s = readStore(f);
    expect(s.schema).toBe('chapters/2');
    expect(s.chapters).toEqual([{ slug: 'old', title: 'Old', startEntryId: 'e1', source: 'backfill' }]);
    expect(s.backfill.status).toBe('done');
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).schema).toBe('chapters/1'); // not rewritten by a read
    expect(writeStore(f, s)).toBe(true);
    const disk = JSON.parse(fs.readFileSync(f, 'utf8'));
    expect(disk.schema).toBe('chapters/2');
    expect(disk.chapters).toEqual([{ slug: 'old', title: 'Old', startEntryId: 'e1', source: 'backfill' }]);
  });
  it('round-trips line, lineAsOf and resumedFrom of a chapters/2 file and drops bad values', () => {
    const f = chaptersFile(data, 'ACME');
    const s = emptyStore();
    s.chapters = [{ slug: 'a', title: 'A', startEntryId: 'e1', line: 'You parked it.', lineAsOf: '2026-12-01', resumedFrom: 'b', source: 'backfill' }];
    expect(writeStore(f, s)).toBe(true);
    expect(readStore(f)).toEqual(s);
    const bad = (over: Record<string, unknown>) => {
      fs.writeFileSync(f, JSON.stringify({ schema: 'chapters/2', chapters: [{ slug: 'a', title: 'A', startEntryId: 'e1', source: 'backfill', ...over }], backfill: {} }));
      return readStore(f).chapters[0];
    };
    expect(bad({ line: '', lineAsOf: '2026-02-31', resumedFrom: 'Bad Slug' })).toEqual({ slug: 'a', title: 'A', startEntryId: 'e1', source: 'backfill' });
    expect(bad({ line: 'x'.repeat(201) }).line).toBeUndefined();
    expect(bad({ line: 'a\nb' }).line).toBeUndefined();
    expect(bad({ lineAsOf: 'soon' }).lineAsOf).toBeUndefined();
    expect(bad({ line: 'ok', resumedFrom: 'fine-slug' })).toMatchObject({ line: 'ok', resumedFrom: 'fine-slug' });
  });
});

describe('estimate', () => {
  it('counts entries, characters, tokens and calls without calling the model', () => {
    const list = conversation(10, 400, 2);
    writeLog(list);
    const r = make().estimate('30d');
    const range = backfillRange(list, '30d', NOW);
    const chars = chunkEntries(range).reduce((s, c) => s + c.text.length, 0);
    expect(r).toEqual({ ok: true, estimate: { cap: '30d', entries: 10, chars, inputTokens: Math.ceil(chars / 4) + PROMPT_TOKENS, outputTokens: 600, calls: 1, model: 'haiku', from: list[0].time, to: list[9].time } });
    expect(calls()).toHaveLength(0);
  });
  it('estimates several calls, the 30 day cap against all, and the model override', () => {
    writeLog([...conversation(4, 100, 60), ...conversation(30, ENTRY_MAX_CHARS, 3)]);
    const b = make({ model: () => 'sonnet' });
    const thirty = b.estimate('30d');
    const all = b.estimate('all');
    expect(thirty.ok && thirty.estimate).toMatchObject({ entries: 30, calls: 3, outputTokens: 1800, model: 'sonnet' });
    expect(all.ok && all.estimate).toMatchObject({ entries: 34, calls: 3 });
    expect(all.ok && all.estimate.inputTokens).toBeGreaterThan(thirty.ok ? thirty.estimate.inputTokens : 0);
  });
  it('is not offered without company/threads/', () => {
    fs.rmSync(path.join(hq, 'company', 'threads'), { recursive: true });
    writeLog(conversation(4, 100, 1));
    expect(make().estimate('30d')).toEqual({ ok: false, reason: 'updateOrg' });
  });
  it('shows nothing left to read once done', async () => {
    writeLog(conversation(4, 100, 1));
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    expect(b.estimate('30d')).toMatchObject({ ok: true, estimate: { entries: 0, calls: 0, inputTokens: 0 } });
  });
});

describe('a run', () => {
  it('finds chapters chunk by chunk, writes the cards when done, and leaves the log untouched', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const before = sha(logFile);
    const b = make();
    const started = await b.start('30d');
    expect(started).toMatchObject({ ok: true, status: { status: 'running', cap: '30d', chunksTotal: 3, chunksDone: 0 } });
    await b.whenIdle();
    expect(sha(logFile)).toBe(before);
    const s = b.status();
    expect(s).toMatchObject({ status: 'done', chunksDone: 3, chunksTotal: 3, error: null, cursorEntryId: entries[29].id, fromEntryId: entries[0].id });
    expect(s.finishedAt).toBe(NOW.toISOString());
    // chunk 1: first-topic + topic; chunks 2 and 3 continue "topic" and add the new "topic" chapters with a suffix
    expect(b.chapters().map((c) => c.slug)).toEqual(['first-topic', 'topic', 'topic-2', 'topic-3']);
    expect(calls()).toHaveLength(3);
    expect(events.at(-1)?.status).toBe('done');
    expect(events.filter((e) => e.status === 'running').length).toBeGreaterThanOrEqual(3);
    // each card exists, with the date of the chapter's start entry
    const cards = readThreadCards(hq);
    expect(cards.map((c) => c.slug).sort()).toEqual(['first-topic', 'topic', 'topic-2', 'topic-3']);
    expect(cards.every((c) => c.source === 'backfill' && c.problems.length === 0 && c.schema === 'thread/2' && c.state === undefined)).toBe(true);
    expect(cards.find((c) => c.slug === 'first-topic')).toMatchObject({ opened: day(3).slice(0, 10) });
    expect(cardsWritten).toBe(1);
    expect(sha(logFile)).toBe(before);
  });
  it('sends the hardened command, a prompt with the chunk and the previous chapter, from a temporary folder outside the hq', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    const [c1, c2] = calls();
    expect(c1.argv).toEqual(backfillArgs('haiku'));
    expect(c1.env).toEqual({ mds: '1', memory: '1' });
    expect(c1.cwd.startsWith(fs.realpathSync(path.join(tmp, 'tmpbase')) + path.sep)).toBe(true);
    expect(c1.cwd.startsWith(fs.realpathSync(hq))).toBe(false);
    expect(fs.readdirSync(path.join(tmp, 'tmpbase'))).toEqual([]); // the temporary folders are gone
    expect(c1.prompt).toContain('no earlier chapter');
    expect(c1.prompt).toContain(`--- ${entries[0].id} | You | ${entries[0].time} ---`);
    expect(c1.prompt).not.toContain(entries[29].id);
    expect(c2.prompt).toContain('slug "topic", title "Topic"');
    expect(c2.prompt).toContain('- first-topic: First topic'); // the chapters found so far
    expect(c2.prompt).not.toContain(entries[0].id);
  });
  it('uses COA_MODEL when set', async () => {
    writeLog(conversation(4, 100, 1));
    const b = make({ model: () => 'sonnet' });
    await b.start('30d');
    await b.whenIdle();
    expect(calls()[0].argv[calls()[0].argv.indexOf('--model') + 1]).toBe('sonnet');
  });
  it('reads only entries before the first live marker and within the cap', async () => {
    const list = [...conversation(4, 100, 60), ...conversation(4, 100, 3), entry('assistant', '[Live topic](coa:chapter/live-topic)\n\nHello', day(2)), entry('user', 'after marker', day(2, 1))];
    writeLog(list);
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    expect(calls()).toHaveLength(1);
    const p = calls()[0].prompt;
    expect(p).toContain(list[4].id);
    expect(p).not.toContain(list[0].id); // older than 30 days
    expect(p).not.toContain(list[8].id); // the marker
    expect(p).not.toContain(list[9].id);
    expect(b.status().fromEntryId).toBe(list[4].id);
    // "all" reads the old ones too
    fs.rmSync(chaptersFile(data, 'ACME'));
    fs.rmSync(callLog);
    const b2 = make();
    await b2.start('all');
    await b2.whenIdle();
    expect(calls()[0].prompt).toContain(list[0].id);
  });
  it('does nothing a second time, and never reads an entry twice', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    const chapters = b.chapters();
    const seen = calls().length;
    const again = await b.start('all');
    await b.whenIdle();
    expect(again).toMatchObject({ ok: true, status: { status: 'done' } });
    expect(calls()).toHaveLength(seen);
    expect(b.chapters()).toEqual(chapters);
    // a fresh instance reading the same store does nothing either
    const b2 = make();
    await b2.start('30d');
    await b2.whenIdle();
    expect(calls()).toHaveLength(seen);
    const prompts = calls().map((c) => c.prompt);
    for (const e of entries) expect(prompts.filter((p) => p.includes(`--- ${e.id} |`))).toHaveLength(1);
  });
  it('resumes from the cursor after a crash, without re-reading what is done', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    fakeEnv = { FAKE_FAIL_AT: '2' };
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    expect(b.status()).toMatchObject({ status: 'failed', error: 'commandFailed', chunksDone: 1, chunksTotal: 3 });
    const cursor = b.status().cursorEntryId;
    expect(cursor).not.toBeNull();
    expect(b.chapters().map((c) => c.slug)).toEqual(['first-topic', 'topic']);
    // the app restarts: a new instance reads the store; the user continues
    fakeEnv = {};
    const b2 = make();
    expect(b2.status().status).toBe('failed');
    const est = b2.estimate('30d');
    expect(est.ok && est.estimate.calls).toBe(2);
    await b2.start('30d');
    await b2.whenIdle();
    expect(b2.status()).toMatchObject({ status: 'done', chunksDone: 3, chunksTotal: 3, error: null });
    expect(b2.chapters().map((c) => c.slug)).toEqual(['first-topic', 'topic', 'topic-2', 'topic-3']);
    const idx = entries.findIndex((e) => e.id === cursor);
    const lastRun = calls().slice(2); // the failed call is logged too: calls 1 (ok), 2 (crashed), then 2 more
    expect(calls()).toHaveLength(4);
    for (const c of lastRun) for (const e of entries.slice(0, idx + 1)) expect(c.prompt.includes(`--- ${e.id} |`)).toBe(false);
  });
  it('turns a run found as running at app start into paused, and continues it from its cursor', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const f = chaptersFile(data, 'ACME');
    const cursor = entries[10].id; // 11 entries are done: the first chunk
    writeStore(f, {
      schema: 'chapters/2',
      chapters: [{ slug: 'first-topic', title: 'First topic', startEntryId: entries[0].id, source: 'backfill' }],
      backfill: { status: 'running', mode: 'find', cap: '30d', fromEntryId: entries[0].id, cursorEntryId: cursor, chunksDone: 1, chunksTotal: 3, startedAt: day(3), finishedAt: null, error: null },
    });
    const b = make();
    expect(b.status().status).toBe('paused');
    expect(readStore(f).backfill.status).toBe('paused'); // saved, so a second restart sees it too
    await b.start('all'); // the stored cap wins on a continue
    await b.whenIdle();
    expect(b.status()).toMatchObject({ status: 'done', cap: '30d', chunksDone: 3 });
    expect(calls()).toHaveLength(2);
    expect(calls()[0].prompt).toContain('slug "first-topic"');
    expect(calls()[0].prompt).not.toContain(`--- ${entries[10].id} |`);
    expect(calls()[0].prompt).toContain(`--- ${entries[11].id} |`);
  });
  it('pauses by killing the call in flight and keeps the cursor; start continues', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    fakeEnv = { FAKE_CLAUDE_MODE: 'slow' };
    const b = make();
    await b.start('30d');
    for (let i = 0; i < 100 && calls().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(calls()).toHaveLength(1);
    const t0 = Date.now();
    expect(b.pause().status).toBe('paused');
    await b.whenIdle();
    expect(Date.now() - t0).toBeLessThan(10_000); // the 20 s call was killed
    expect(b.status()).toMatchObject({ status: 'paused', chunksDone: 0, cursorEntryId: null });
    expect(b.chapters()).toEqual([]);
    expect(readStore(chaptersFile(data, 'ACME')).backfill.status).toBe('paused');
    fakeEnv = {};
    await b.start('30d');
    await b.whenIdle();
    expect(b.status()).toMatchObject({ status: 'done', chunksDone: 3 });
  });
  it('runs one at a time per org', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const b = make();
    const [a, c] = await Promise.all([b.start('30d'), b.start('30d')]);
    expect(a.ok && c.ok).toBe(true);
    await b.whenIdle();
    expect(calls()).toHaveLength(3);
  });
  it('dedupes against the slugs of the hq cards', async () => {
    writeLog(conversation(4, 100, 1));
    fs.writeFileSync(path.join(hq, 'company', 'threads', 'topic.md'), 'mine\n');
    const b = make({ existingSlugs: () => ['first-topic'] });
    await b.start('30d');
    await b.whenIdle();
    expect(b.chapters().map((c) => c.slug)).toEqual(['first-topic-2', 'topic']); // 'first-topic' is taken by a card in the hq
  });
  it('does not overwrite an existing card file', async () => {
    writeLog(conversation(4, 100, 1));
    fs.writeFileSync(path.join(hq, 'company', 'threads', 'topic.md'), 'mine\n');
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    expect(b.chapters().map((c) => c.slug)).toEqual(['first-topic', 'topic']);
    expect(fs.readFileSync(path.join(hq, 'company', 'threads', 'topic.md'), 'utf8')).toBe('mine\n');
    expect(fs.existsSync(path.join(hq, 'company', 'threads', 'first-topic.md'))).toBe(true);
  });
  it('writes a card with no state, theme or pending whatever the model said', async () => {
    writeLog(conversation(4, 100, 1));
    fakeEnv = { FAKE_STATE: 'waiting' };
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    const card = readThreadCards(hq).find((c) => c.slug === 'topic');
    expect(card).toMatchObject({ schema: 'thread/2', source: 'backfill', problems: [] });
    expect(card?.state).toBeUndefined();
    expect(card?.pending).toBeUndefined();
  });
  it('is refused with updateOrg when company/threads/ is missing, and starts no call', async () => {
    fs.rmSync(path.join(hq, 'company', 'threads'), { recursive: true });
    writeLog(conversation(4, 100, 1));
    expect(await make().start('30d')).toEqual({ ok: false, reason: 'updateOrg' });
    expect(calls()).toHaveLength(0);
    expect(fs.existsSync(chaptersFile(data, 'ACME'))).toBe(false);
  });
  it('is refused when Claude Code cannot start', async () => {
    writeLog(conversation(4, 100, 1));
    expect(await make({ canStart: () => 'Claude Code is not signed in.' }).start('30d')).toEqual({ ok: false, reason: 'cantStart' });
    expect(await make({ claudePath: () => null }).start('30d')).toEqual({ ok: false, reason: 'cantStart' });
    expect(calls()).toHaveLength(0);
  });
  it('fails with a reason when the answer cannot be read or Claude is not signed in, and can be continued', async () => {
    writeLog(conversation(4, 100, 1));
    for (const [mode, reason] of [['malformed', 'badOutput'], ['badIds', null], ['notSignedIn', 'notSignedIn'], ['crash', 'commandFailed']] as const) {
      fs.rmSync(chaptersFile(data, 'ACME'), { force: true });
      fakeEnv = { FAKE_CLAUDE_MODE: mode };
      const b = make();
      await b.start('30d');
      await b.whenIdle();
      if (reason) expect(b.status(), mode).toMatchObject({ status: 'failed', error: reason, chunksDone: 0 });
      else expect(b.status(), mode).toMatchObject({ status: 'done' }); // chapters outside the chunk are dropped: nothing added, still done
      expect(b.chapters(), mode).toEqual([]);
    }
  });
  it('writes no card when the folder disappears during the run', async () => {
    writeLog(conversation(4, 100, 1));
    const b = make({ spawn: (cmd, args, opts) => {
      fs.rmSync(path.join(hq, 'company', 'threads'), { recursive: true, force: true });
      return spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog } });
    } });
    await b.start('30d');
    await b.whenIdle();
    expect(b.status().status).toBe('done');
    expect(fs.existsSync(path.join(hq, 'company', 'threads'))).toBe(false);
  });
});

// ---------- lines, redo, resumedFrom ----------

describe('the prompt and the line rules', () => {
  const chunk = chunkEntries(backfillRange(conversation(4, 100, 1), 'all', NOW))[0];
  it('asks for a second-person line, the 14 day rule, broad topics and no state', () => {
    const p = backfillPrompt(chunk, null, []);
    expect(p).toContain('second person');
    expect(p).toContain('at most 160 characters');
    expect(p).toContain('14 or more days of silence');
    expect(p).toContain('"resumedFrom"');
    expect(p).toContain('few, broad chapters');
    expect(p).not.toContain('"state"');
    expect(p).not.toContain('"theme"');
    expect(p).not.toContain('"summary"');
    expect(p).not.toContain('stillOpen');
    expect(linesPrompt([{ slug: 'a', title: 'A', text: 'x' }])).toContain('second person');
  });
  it('lists the 40 most recent chapters found so far', () => {
    const known = Array.from({ length: 50 }, (_, i) => ({ slug: `c${i}`, title: `Title ${i}` }));
    const p = backfillPrompt(chunk, known[49], known);
    expect(p).toContain('- c49: Title 49');
    expect(p).toContain('- c10: Title 10');
    expect(p).not.toContain('- c9: Title 9\n');
    expect(p.match(/^- c\d+: /gm)).toHaveLength(40);
  });
  it('keeps a valid line, drops a too long or multi-line one, and keeps resumedFrom only for a known slug', () => {
    const ids = ['i1', 'i2', 'i3'];
    const ch = (over: Record<string, unknown>) => ({ startEntryId: 'i1', title: 'T', slug: 't', ...over });
    const parse = (list: unknown[], known: string[] = []) => parseChapters(JSON.stringify({ chapters: list }), ids, known) ?? [];
    expect(parse([ch({ line: '  You   decided\tto ship.  ' })])[0].line).toBe('You decided to ship.');
    expect(parse([ch({ line: 'x'.repeat(160) })])[0].line).toHaveLength(160);
    expect(parse([ch({ line: 'x'.repeat(161) })])[0].line).toBeUndefined();
    expect(parse([ch({ line: 'one\ntwo' })])[0].line).toBeUndefined();
    expect(parse([ch({ line: '   ' })])[0].line).toBeUndefined();
    expect(parse([ch({ line: 5 })])[0].line).toBeUndefined();
    expect(cleanLine('You are here.')).toBe('You are here.');
    const r = parse([ch({ slug: 'a', resumedFrom: 'old' }), ch({ startEntryId: 'i2', slug: 'b', resumedFrom: 'a' }), ch({ startEntryId: 'i3', slug: 'c', resumedFrom: 'zzz' }), ch({ startEntryId: 'i1', slug: 'd' })], ['old']);
    expect(r.map((c) => [c.slug, c.resumedFrom])).toEqual([['a', 'old'], ['b', 'a'], ['c', undefined]]);
    // not its own slug, not an invalid slug, and a later chapter of the answer is not "earlier"
    expect(parse([ch({ slug: 'a', resumedFrom: 'a' })])[0].resumedFrom).toBeUndefined();
    expect(parse([ch({ slug: 'a', resumedFrom: 'b' }), ch({ startEntryId: 'i2', slug: 'b' })])[0].resumedFrom).toBeUndefined();
    expect(parse([ch({ resumedFrom: 'Bad Slug' })], ['Bad Slug'])[0].resumedFrom).toBeUndefined();
  });
  it('dates a line by the last entry of its chapter in the chunk, and carries line and resumedFrom to the stored chapter', () => {
    const entries3 = [{ id: 'i1', time: day(20) }, { id: 'i2', time: day(19) }, { id: 'i3', time: day(1) }];
    const parsed = parseChapters(JSON.stringify({ chapters: [{ startEntryId: 'i1', title: 'A', slug: 'a', line: 'You start.' }, { startEntryId: 'i3', title: 'B', slug: 'b', line: 'You return.', resumedFrom: 'a' }] }), ['i1', 'i2', 'i3'], []) ?? [];
    const days = lastDays(parsed, entries3);
    const local = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    expect(days).toEqual([local(day(19)), local(day(1))]);
    const added = addChapters(parsed, null, new Set(), days);
    expect(added[0]).toMatchObject({ slug: 'a', line: 'You start.', lineAsOf: days[0] });
    expect(added[1]).toMatchObject({ slug: 'b', line: 'You return.', lineAsOf: days[1], resumedFrom: 'a' });
    expect(parseLines('{"lines":[{"slug":"a","line":"You wait."},{"slug":"zzz","line":"No."},{"slug":"b","line":"x\\ny"}]}', ['a', 'b'])).toEqual(new Map([['a', 'You wait.']]));
    expect(parseLines('nothing', ['a'])).toBeNull();
  });
});

describe('lines in a run', () => {
  const NAMES = ['first-topic', 'topic', 'topic-2', 'topic-3'];
  it('stores line, lineAsOf and writes them in the cards; a continued chapter gets its line updated', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    fakeEnv = { FAKE_LINE: 'You decided it.' };
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    expect(b.chapters().map((c) => c.slug)).toEqual(NAMES);
    expect(b.chapters().every((c) => c.line === 'You decided it.' && /^\d{4}-\d{2}-\d{2}$/.test(c.lineAsOf ?? ''))).toBe(true);
    const card = readThreadCards(hq).find((c) => c.slug === 'topic');
    expect(card).toMatchObject({ line: 'You decided it.', problems: [] });
    // "topic" is continued by chunk 2 and 3: its line date is the day of its last entry (all entries are on the same day here)
    expect(card?.lineAsOf).toBe(b.chapters()[1].lineAsOf);
  });
  it('updates the stored previous chapter line when the next chunk continues it', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const f = chaptersFile(data, 'ACME');
    writeStore(f, {
      schema: 'chapters/2',
      chapters: [{ slug: 'first-topic', title: 'First topic', startEntryId: entries[0].id, line: 'Old line.', lineAsOf: '2020-01-01', source: 'backfill' }],
      backfill: { ...emptyStore().backfill, status: 'paused', cap: '30d', fromEntryId: entries[0].id, cursorEntryId: entries[10].id, chunksDone: 1, chunksTotal: 3, startedAt: day(3) },
    });
    fakeEnv = { FAKE_LINE: 'You moved on.' };
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    const first = b.chapters()[0];
    expect(first.slug).toBe('first-topic');
    expect(first.line).toBe('You moved on.');
    expect(first.lineAsOf).not.toBe('2020-01-01');
  });
  it('stores resumedFrom from the answer when the slug is known', async () => {
    writeLog(conversation(4, 100, 1));
    fakeEnv = { FAKE_RESUMED: 'first-topic' };
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    expect(b.chapters().find((c) => c.slug === 'topic')?.resumedFrom).toBe('first-topic');
    expect(readThreadCards(hq).find((c) => c.slug === 'topic')?.resumedFrom).toBe('first-topic');
  });
  it('an old store without a mode reads as find', () => {
    const f = chaptersFile(data, 'ACME');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ schema: 'chapters/2', chapters: [], backfill: { status: 'done', cap: 'all' } }));
    expect(readStore(f).backfill.mode).toBe('find');
    fs.writeFileSync(f, JSON.stringify({ schema: 'chapters/2', chapters: [], backfill: { status: 'paused', mode: 'bogus' } }));
    expect(readStore(f).backfill.mode).toBe('find');
    fs.writeFileSync(f, JSON.stringify({ schema: 'chapters/2', chapters: [], backfill: { status: 'paused', mode: 'lines' } }));
    expect(readStore(f).backfill.mode).toBe('lines');
  });
});

describe('redo and lines passes (T16)', () => {
  const cardPath = (slug: string) => path.join(hq, 'company', 'threads', `${slug}.md`);
  const doneRun = async (): Promise<ChapterBackfill> => {
    const b = make();
    await b.start('30d');
    await b.whenIdle();
    return b;
  };

  it('nothing runs without start: a new instance and the estimates make no call', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const b = make();
    expect(b.status().status).toBe('none');
    const redo = b.estimate('30d', 'redo');
    const lines = b.estimate('30d', 'lines');
    expect(redo).toMatchObject({ ok: true, estimate: { entries: 30, calls: 3, model: 'haiku' } });
    expect(lines).toMatchObject({ ok: true, estimate: { entries: 0, calls: 0 } }); // no chapter yet
    await new Promise((r) => setTimeout(r, 50));
    expect(calls()).toHaveLength(0);
    expect(b.status().status).toBe('none');
    expect(fs.existsSync(chaptersFile(data, 'ACME'))).toBe(false);
  });

  it('estimates redo on a done backfill (the whole range) and lines (only chapters without a line) with no model call', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const b = await doneRun();
    const seen = calls().length;
    expect(b.estimate('30d')).toMatchObject({ ok: true, estimate: { entries: 0, calls: 0 } }); // find: nothing left
    const redo = b.estimate('all', 'redo');
    expect(redo).toMatchObject({ ok: true, estimate: { cap: 'all', entries: 30, calls: 3, outputTokens: 1800 } });
    expect(redo.ok && redo.estimate.inputTokens).toBeGreaterThan(30 * ENTRY_MAX_CHARS / 4);
    // every chapter has a line: nothing for the lines pass
    expect(b.estimate('30d', 'lines')).toMatchObject({ ok: true, estimate: { entries: 0, calls: 0, inputTokens: 0 } });
    // after removing the lines of two chapters
    const f = chaptersFile(data, 'ACME');
    const s = readStore(f);
    s.chapters = s.chapters.map(({ line, lineAsOf, ...c }, i) => (i < 2 ? c : { ...c, line, lineAsOf }));
    writeStore(f, s);
    const b2 = make();
    const l = b2.estimate('30d', 'lines');
    expect(l.ok && l.estimate.calls).toBe(1);
    expect(l.ok && l.estimate.entries).toBeGreaterThan(0);
    expect(l.ok && l.estimate.chars).toBeLessThanOrEqual(2 * 8_000 + 4_000);
    expect(l.ok && l.estimate.from).not.toBeNull();
    expect(calls()).toHaveLength(seen);
  });

  it('redo works when done: replaces the store chapters, overwrites a backfill card and never a chat card', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    fakeEnv = { FAKE_LINE: 'You decided the old way.' };
    const b = await doneRun();
    expect(readThreadCards(hq).find((c) => c.slug === 'first-topic')?.line).toBe('You decided the old way.');
    // a chat card appears for "topic", and an old backfill card whose chapter will not come back
    const chat = '---\nschema: thread/1\ntitle: Mine\ntheme: x\nstate: open\nopened: 2026-12-01\nupdated: 2026-12-01\nsource: chat\n---\n\n## Links\n\n- None.\n';
    fs.writeFileSync(cardPath('topic'), chat);
    const noSource = '---\nschema: thread/1\ntitle: No source\n---\n';
    fs.writeFileSync(cardPath('topic-2'), noSource);
    fs.writeFileSync(cardPath('gone'), fs.readFileSync(cardPath('first-topic'), 'utf8'));
    const goneBefore = fs.readFileSync(cardPath('gone'), 'utf8');
    fakeEnv = { FAKE_LINE: 'You decided the new way.' };
    const seen = calls().length;
    const started = await b.start('30d', 'redo');
    expect(started).toMatchObject({ ok: true, status: { status: 'running', mode: 'redo' } });
    await b.whenIdle();
    expect(b.status()).toMatchObject({ status: 'done', mode: 'redo', chunksDone: 3 });
    expect(calls().length).toBe(seen + 3);
    // the store was started again: the chat card slugs are taken, so the new chapters get a suffix; backfill slugs are reused
    const slugs = b.chapters().map((c) => c.slug);
    expect(slugs[0]).toBe('first-topic');
    expect(slugs).not.toContain('topic');
    expect(b.chapters().every((c) => c.line === 'You decided the new way.')).toBe(true);
    expect(fs.readFileSync(cardPath('topic'), 'utf8')).toBe(chat);
    expect(fs.readFileSync(cardPath('topic-2'), 'utf8')).toBe(noSource);
    expect(readThreadCards(hq).find((c) => c.slug === 'first-topic')).toMatchObject({ line: 'You decided the new way.', source: 'backfill', problems: [] });
    expect(fs.readFileSync(cardPath('gone'), 'utf8')).toBe(goneBefore); // never deleted, never touched
    expect(fs.readdirSync(path.join(hq, 'company', 'threads')).filter((x) => x.endsWith('.tmp'))).toEqual([]);
    expect(cardsWritten).toBeGreaterThanOrEqual(2);
  });

  it('redo overwrites a backfill card with the same slug and cannot follow a link', async () => {
    writeLog(conversation(4, 100, 1));
    const b = await doneRun();
    const f = cardPath('first-topic');
    const before = fs.readFileSync(f, 'utf8');
    fakeEnv = { FAKE_LINE: 'You changed your mind.' };
    await b.start('30d', 'redo');
    await b.whenIdle();
    expect(fs.readFileSync(f, 'utf8')).not.toBe(before);
    expect(fs.readFileSync(f, 'utf8')).toContain('You changed your mind.');
    // a link in place of a card is never followed or replaced
    const outside = path.join(tmp, 'outside.md');
    fs.writeFileSync(outside, 'outside\n');
    fs.rmSync(f);
    fs.symlinkSync(outside, f);
    expect(writeBackfillCard(hq, { slug: 'first-topic', title: 'X', date: '2026-12-01' }, { replaceBackfill: true })).toBe('failed');
    expect(fs.readFileSync(outside, 'utf8')).toBe('outside\n');
  });

  it('a redo can be paused and continued with its mode and cursor', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    const b = await doneRun();
    fakeEnv = { FAKE_CLAUDE_MODE: 'slow' };
    await b.start('30d', 'redo');
    for (let i = 0; i < 100 && calls().length < 4; i++) await new Promise((r) => setTimeout(r, 50));
    expect(b.pause().status).toBe('paused');
    await b.whenIdle();
    expect(b.status()).toMatchObject({ status: 'paused', mode: 'redo', chunksDone: 0 });
    fakeEnv = {};
    const b2 = make(); // a restart keeps the mode
    expect(b2.status()).toMatchObject({ status: 'paused', mode: 'redo' });
    await b2.start('30d'); // Continue: plain find asks continue the stored mode
    await b2.whenIdle();
    expect(b2.status()).toMatchObject({ status: 'done', mode: 'redo', chunksDone: 3 });
  });

  it('lines fills only chapters without a line, writes no card, and leaves a chapter that had one alone', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    await doneRun();
    const f = chaptersFile(data, 'ACME');
    const s = readStore(f);
    // "first-topic" keeps its line; the others lose theirs
    s.chapters = s.chapters.map((c) => (c.slug === 'first-topic' ? { ...c, line: 'You wrote this yourself.', lineAsOf: '2026-01-01' } : { slug: c.slug, title: c.title, startEntryId: c.startEntryId, source: 'backfill' as const }));
    writeStore(f, s);
    const cardsBefore = new Map(fs.readdirSync(path.join(hq, 'company', 'threads')).map((n) => [n, fs.readFileSync(path.join(hq, 'company', 'threads', n), 'utf8')] as const));
    const b2 = make();
    const seen = calls().length;
    fakeEnv = { FAKE_LINE: 'You are done with it.' };
    expect(await b2.start('30d', 'lines')).toMatchObject({ ok: true, status: { status: 'running', mode: 'lines' } });
    await b2.whenIdle();
    expect(b2.status()).toMatchObject({ status: 'done', mode: 'lines', error: null });
    expect(calls().length).toBe(seen + 1); // one batch
    const p = calls()[seen].prompt;
    expect(p).toContain('=== CHAPTER topic: Topic ===');
    expect(p).not.toContain('=== CHAPTER first-topic');
    expect(p).toContain('second person');
    const out = b2.chapters();
    expect(out[0]).toMatchObject({ slug: 'first-topic', line: 'You wrote this yourself.', lineAsOf: '2026-01-01' });
    expect(out.slice(1).every((c) => c.line === 'You are done with it.' && /^\d{4}-\d{2}-\d{2}$/.test(c.lineAsOf ?? ''))).toBe(true);
    expect(out.map((c) => c.slug)).toEqual(NAMES4);
    // no card written or edited
    const cardsAfter = new Map(fs.readdirSync(path.join(hq, 'company', 'threads')).map((n) => [n, fs.readFileSync(path.join(hq, 'company', 'threads', n), 'utf8')] as const));
    expect(cardsAfter).toEqual(cardsBefore);
    expect(readStore(f).backfill.mode).toBe('lines');
  });

  it('lines sends only the end of a long chapter (about 8000 characters) and a second start has nothing left', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    await doneRun();
    const f = chaptersFile(data, 'ACME');
    const s = readStore(f);
    s.chapters = s.chapters.map((c) => ({ slug: c.slug, title: c.title, startEntryId: c.startEntryId, source: 'backfill' as const }));
    writeStore(f, s);
    const b2 = make();
    const seen = calls().length;
    await b2.start('30d', 'lines');
    await b2.whenIdle();
    const p = calls()[seen].prompt;
    for (const slug of NAMES4) {
      const body = p.split(`=== CHAPTER ${slug}: `)[1]?.split('\n=== ')[0] ?? '';
      expect(body.length, slug).toBeGreaterThan(0);
      expect(body.length, slug).toBeLessThanOrEqual(8_000 + 100);
    }
    expect(b2.chapters().every((c) => !!c.line)).toBe(true);
    const n = calls().length;
    expect(b2.estimate('30d', 'lines')).toMatchObject({ ok: true, estimate: { calls: 0 } });
    await b2.start('30d', 'lines');
    await b2.whenIdle();
    expect(calls()).toHaveLength(n);
  });

  it('lines pauses and continues from the last finished batch, and a chapter left without a line stays so', async () => {
    writeLog(conversation(30, ENTRY_MAX_CHARS, 3));
    await doneRun();
    const f = chaptersFile(data, 'ACME');
    const s = readStore(f);
    s.chapters = s.chapters.map((c) => ({ slug: c.slug, title: c.title, startEntryId: c.startEntryId, source: 'backfill' as const }));
    writeStore(f, s);
    fakeEnv = { FAKE_NO_LINE: 'topic-2' };
    const b = make();
    await b.start('30d', 'lines');
    await b.whenIdle();
    expect(b.chapters().map((c) => [c.slug, !!c.line])).toEqual([['first-topic', true], ['topic', true], ['topic-2', false], ['topic-3', true]]);
    // a failed call keeps what was saved and continues with its own mode
    fs.rmSync(callLog);
    const t = readStore(f);
    t.chapters = t.chapters.map((c) => ({ slug: c.slug, title: c.title, startEntryId: c.startEntryId, source: 'backfill' as const }));
    writeStore(f, t);
    fakeEnv = { FAKE_FAIL_AT: '1' };
    const b2 = make();
    await b2.start('30d', 'lines');
    await b2.whenIdle();
    expect(b2.status()).toMatchObject({ status: 'failed', mode: 'lines', error: 'commandFailed', chunksDone: 0 });
    fakeEnv = {};
    await b2.start('30d'); // continue
    await b2.whenIdle();
    expect(b2.status()).toMatchObject({ status: 'done', mode: 'lines' });
    expect(b2.chapters().every((c) => !!c.line)).toBe(true);
  });

  it('is refused without company/threads/, and the mode of a call from the renderer falls back to find', async () => {
    writeLog(conversation(4, 100, 1));
    fs.rmSync(path.join(hq, 'company', 'threads'), { recursive: true });
    const b = make();
    expect(await b.start('30d', 'redo')).toEqual({ ok: false, reason: 'updateOrg' });
    expect(await b.start('30d', 'lines')).toEqual({ ok: false, reason: 'updateOrg' });
    expect(b.estimate('30d', 'lines')).toEqual({ ok: false, reason: 'updateOrg' });
    expect(calls()).toHaveLength(0);
  });
});

const NAMES4 = ['first-topic', 'topic', 'topic-2', 'topic-3'];
