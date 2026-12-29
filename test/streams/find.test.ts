import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SettingsStore } from '../../src/main/settings';
import { instructions, LIST_MAX, readFacts } from '../../src/main/streams/facts';
import { STREAMS_DEFAULT_MODEL, StreamFinder, type StreamFinderDeps } from '../../src/main/streams/find';
import { readStreamsStore, streamsFile } from '../../src/main/streams/store';
import { salvage } from '../../src/main/streams/suggest';
import { diary, index, page, record, TODAY, tempHq, type Hq } from './hq';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-streams.mjs');

let h: Hq;
let data: string;
let callLog: string;
let answers: string;
let emitted: number;
let dismissed: number;
let closed: boolean;

beforeEach(() => {
  h = tempHq();
  data = path.join(h.tmp, 'data');
  callLog = path.join(h.tmp, 'calls.jsonl');
  answers = path.join(h.tmp, 'answers.json');
  fs.mkdirSync(path.join(h.tmp, 'tmpbase'));
  emitted = 0;
  dismissed = 0;
  closed = false;
});
afterEach(() => h.remove());

const answer = (...list: unknown[]): void => fs.writeFileSync(answers, JSON.stringify(list));
const calls = (): Array<{ argv: string[]; prompt: string }> => (fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

function make(over: Partial<StreamFinderDeps> = {}): StreamFinder {
  return new StreamFinder({
    file: streamsFile(data, 'ACME'),
    hqPath: h.hq,
    claudePath: () => FAKE,
    canStart: () => null,
    model: () => null,
    language: () => 'it',
    closed: () => closed,
    spawn: (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], { ...opts, env: { ...opts.env, FAKE_CLAUDE_LOG: callLog, FAKE_STREAMS: answers } }),
    dismissed: () => void dismissed++,
    emit: () => void emitted++,
    tmpRoot: path.join(h.tmp, 'tmpbase'),
    timeoutMs: 30_000,
    today: () => TODAY,
    ...over,
  });
}

/** Six decision records on six days, one topic card and one open item. */
function seed(): void {
  h.put('streams/README.md', index([]));
  for (let i = 1; i <= 6; i++) h.put(`decisions/000${i}-oven-${i}.md`, record(`000${i}`, `Oven choice ${i}`, `2026-03-0${i}`, i === 1 ? 'You chose to repair the oven.' : ''));
  h.put('company/threads/oven.md', '---\ntitle: Oven\nline: You are waiting for a part.\nupdated: 2026-03-07\n---\n');
  h.put('company/state.md', '## Waiting on the CEO\n\n- ACME-A1 [normal] {do}: **Call the repairer**: today (due 2026-03-20) (since 2026-03-02)\n');
}

const IDS = [1, 2, 3, 4, 5, 6].map((i) => `decision:000${i}`);
const proposal = (title: string, facts: string[], over: Record<string, unknown> = {}) => ({ title, question: `Is ${title} done?`, about: `About ${title}.`, line: 'Not yet.', keywords: ['oven'], facts, ...over });
const OVEN = proposal('Oven repair', [...IDS.slice(0, 5), 'topic:oven', 'item:ACME-A1', 'decision:9999', IDS[0]]);
const MENU = proposal('Spring menu', [...IDS.slice(1, 6)]);

const finished = async (f: StreamFinder, opts?: { retry?: boolean }) => {
  expect((await f.start(opts)).ok).toBe(true);
  await f.whenIdle();
  return f.status();
};

describe('facts and estimate', () => {
  it('lists topics, open items and records newest first, leaving out filed topics and broken files', () => {
    seed();
    h.put('company/threads/filed.md', '---\ntitle: Filed\nstreams: [menu]\n---\n');
    h.put('company/threads/broken.md', 'no frontmatter\n');
    const facts = readFacts(h.hq, [{ slug: 'menu', toTag: { topics: [], items: [] } }] as never);
    expect(facts.map((f) => f.id)).toEqual(['topic:oven', 'decision:0006', 'decision:0005', 'decision:0004', 'decision:0003', 'item:ACME-A1', 'decision:0002', 'decision:0001']);
    expect(facts[0].line).toBe('topic:oven | 2026-03-07 | Oven: You are waiting for a part.');
    expect(facts[5].line).toBe('item:ACME-A1 | 2026-03-02 | Call the repairer');
  });
  it('leaves out an open item an existing stream lists to be tagged, or its marker names', () => {
    seed();
    h.put('company/todo.md', '## Open\n\n- ACME-T1 [normal]: **Order parts** (since 2026-03-03; stream menu)\n- ACME-T2 [normal]: **Print menus** (since 2026-03-03; stream nowhere)\n');
    const items = (listed: string[]) =>
      readFacts(h.hq, [{ slug: 'menu', toTag: { topics: [], items: listed } }] as never).map((f) => f.id).filter((id) => id.startsWith('item:'));
    expect(items([])).toEqual(['item:ACME-T2', 'item:ACME-A1']);
    expect(items(['ACME-A1'])).toEqual(['item:ACME-T2']);
  });
  it('estimates with no call; nothing is called before start', () => {
    seed();
    const f = make();
    expect(f.estimate()).toMatchObject({ ok: true, estimate: { topics: 1, calls: 1, model: STREAMS_DEFAULT_MODEL } });
    expect(f.status().status).toBe('none');
    expect(calls()).toHaveLength(0);
  });
  it('is refused without streams, in a closed org and without Claude Code', async () => {
    expect(await make().start()).toEqual({ ok: false, reason: 'updateOrg' });
    expect(make().estimate()).toEqual({ ok: false, reason: 'updateOrg' });
    seed();
    closed = true;
    expect(await make().start()).toEqual({ ok: false, reason: 'closedOrg' });
    closed = false;
    expect(await make({ canStart: () => 'no' }).start()).toEqual({ ok: false, reason: 'cantStart' });
    expect(calls()).toHaveLength(0);
  });
});

describe('the search', () => {
  it('suggests, most facts first, with the format rules applied', async () => {
    seed();
    answer({
      proposals: [
        proposal('Spring | menu', IDS.slice(1, 6), { line: `${'long '.repeat(60)}(ACME-A1)`, keywords: ['a,b', 'menu', 'Menu'] }),
        OVEN,
        proposal('Too few', IDS.slice(0, 4)),
      ],
    });
    const s = await finished(make());
    expect(s).toMatchObject({ status: 'ready', done: 1, total: 1, error: null, incomplete: false });
    expect(s.suggestions.map((x) => [x.id, x.title, x.facts])).toEqual([['s1', 'Oven repair', 7], ['s2', 'Spring / menu', 5]]);
    expect(s.suggestions[1].line.length).toBeLessThanOrEqual(160);
    expect(s.suggestions[1].line).not.toContain('ACME');
    expect(emitted).toBeGreaterThan(0);
    expect(calls()).toHaveLength(1);
    expect(calls()[0].prompt).toContain('the language "it"');
    expect(calls()[0].argv).toContain(STREAMS_DEFAULT_MODEL);
    expect(readStreamsStore(streamsFile(data, 'ACME')).snapshot).toBeNull();
    // done: a second start does nothing
    await finished(make());
    expect(calls()).toHaveLength(1);
  });
  it('gives nothing when nothing meets the rule', async () => {
    seed();
    answer({ proposals: [] });
    expect(await finished(make())).toMatchObject({ status: 'nothing', suggestions: [], incomplete: false });
  });
  it('fails on an unreadable answer and continues from that part', async () => {
    seed();
    answer({ raw: 'I cannot.' }, { proposals: [OVEN] });
    const f = make();
    expect(await finished(f)).toMatchObject({ status: 'failed', error: 'badOutput', done: 0, total: 1 });
    expect(await finished(make())).toMatchObject({ status: 'ready', done: 1 });
  });
  it('keeps the complete proposals of a cut answer; retry reads that part again', async () => {
    seed();
    answer({ raw: `{"proposals": [${JSON.stringify(OVEN)}, {"title": "Spr` }, { proposals: [OVEN, MENU] });
    const f = make();
    const s = await finished(f);
    expect(s).toMatchObject({ status: 'ready', incomplete: true });
    expect(s.suggestions.map((x) => x.title)).toEqual(['Oven repair']);
    await finished(f);
    expect(calls()).toHaveLength(1);
    const again = await finished(make(), { retry: true });
    expect(again).toMatchObject({ status: 'ready', incomplete: false });
    expect(again.suggestions).toHaveLength(2);
  });
  it('a proposal that cannot be written marks the list incomplete; with none left it fails', async () => {
    seed();
    answer({ proposals: [proposal('Is it done?', IDS)] }, { proposals: [proposal('!!', IDS, { title: 'Ωμέγα' })] });
    const f = make();
    expect(await finished(f)).toMatchObject({ status: 'failed', error: 'badOutput', done: 0 });
    expect(await finished(f)).toMatchObject({ status: 'ready', incomplete: false });
    expect(f.create(['s1'])).toEqual({ created: ['stream-1'], failed: [], existing: [] });
  });
  it('leaves out what the write would refuse, so nothing offered fails when ticked', async () => {
    seed();
    answer({ proposals: [OVEN, proposal('Spring menu', IDS, { line: 'You have 3 pending quotes.' })] });
    const f = make();
    const s = await finished(f);
    expect(s).toMatchObject({ status: 'ready', incomplete: true });
    expect(s.suggestions.map((x) => x.title)).toEqual(['Oven repair']);
    expect(f.create(s.suggestions.map((x) => x.id)).failed).toEqual([]);
  });
  it('tells the model how long the line and the about may be, so they are not cut', () => {
    expect(instructions('en')).toContain("today's answer to the question, at most 160 characters");
    expect(instructions('en')).toContain('what does not, at most 160 characters');
    expect(instructions('en')).toContain('Each text is on one line and within its limit.');
    expect(instructions('en')).toContain('keywords: 1 to 8, each at most 40 characters, with no commas.');
    expect(instructions('en')).toContain('done_when: at most 160 characters.');
  });

  it('asks for no split, which the app never does', async () => {
    seed();
    answer({ proposals: [] });
    await finished(make());
    expect(calls()[0].prompt).not.toContain('split_');
    expect(calls()[0].prompt).toContain('similar_to');
  });
  it('reads a long history in parts, pauses, survives a restart and continues with the same parts', async () => {
    seed();
    for (let i = 10; i < 510; i++) h.put(`decisions/0${i}-n.md`, record(`0${i}`, `Choice ${'x'.repeat(150)}`, '2026-01-02'));
    answer({ proposals: [OVEN] }, { slow: true }, { proposals: [OVEN, MENU] });
    const f = make();
    await f.start();
    for (let i = 0; i < 600 && calls().length < 2; i++) await new Promise((r) => setTimeout(r, 25));
    expect(f.status()).toMatchObject({ status: 'running', done: 1 });
    expect(f.pause().status).toBe('paused');
    await f.whenIdle();
    const total = f.status().total;
    expect(total).toBeGreaterThan(1);
    expect(Buffer.byteLength(calls()[0].prompt)).toBeLessThanOrEqual(LIST_MAX);
    expect(calls()[1].prompt).toContain('Subjects found so far');
    // the history changes; the run keeps the parts it started with
    h.put('decisions/0999-later.md', record('0999', 'Later', '2026-03-09'));
    const g = make();
    const est = g.estimate();
    expect(est.ok && est.estimate.calls).toBe(total - 1);
    expect(await finished(g)).toMatchObject({ status: 'ready', done: total, total });
    expect(calls()).toHaveLength(total + 1);
    expect(calls().some((c) => c.prompt.includes('decision:0999'))).toBe(false);
  });
  it('a run found running at start is paused', () => {
    const file = streamsFile(data, 'ACME');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ schema: 'stream-find/1', status: 'running', done: 1, total: 3 }));
    expect(make().status()).toMatchObject({ status: 'paused', done: 1, total: 3 });
    fs.writeFileSync(file, '{nope');
    expect(make().status().status).toBe('none');
  });
  it('salvages only what is complete', () => {
    expect(salvage('Sure: {"proposals": []} done')).toEqual({ found: [], cut: false });
    expect(salvage('{"proposals": [1]}')).toEqual({ found: null, cut: false });
    expect(salvage('{"proposals": [{"a": "}"}, {"b":')).toEqual({ found: [{ a: '}' }], cut: true });
    expect(salvage('{"proposals": [{"a":')).toEqual({ found: null, cut: true });
  });
});

describe('create and dismiss', () => {
  const ready = async (): Promise<StreamFinder> => {
    seed();
    answer({ proposals: [OVEN, MENU] });
    const f = make();
    await finished(f);
    return f;
  };
  it('creates the ticked ones: only decisions are events, each in one diary; the unticked leave nothing', async () => {
    const f = await ready();
    const before = h.get('company/state.md');
    const card = h.get('company/threads/oven.md');
    expect(f.create(['s1'])).toEqual({ created: ['oven-repair'], failed: [], existing: [] });
    const events = h.get('streams/oven-repair/events.md');
    expect(events.match(/^- /gm)).toHaveLength(5);
    expect(events).toContain('- 2026-03-01 decision: You chose to repair the oven. (see decisions/0001-oven-1.md)');
    expect(events).not.toContain('part');
    expect(h.has('streams/spring-menu')).toBe(false);
    expect(h.get('company/state.md')).toBe(before);
    expect(h.get('company/threads/oven.md')).toBe(card);
    expect(f.status()).toMatchObject({ status: 'none', suggestions: [] });
  });
  it('keeps a failed one, and does not file a decision twice', async () => {
    seed();
    answer({ proposals: [OVEN, MENU] });
    let broken = true;
    const f = make({ writeHooks: { rename: (from, to) => { if (broken && fs.readFileSync(from, 'utf8').includes('oven-repair/')) { throw new Error('disk'); } fs.renameSync(from, to); } } });
    await finished(f);
    expect(f.create(['s1', 's2', 'zz'])).toEqual({ created: ['spring-menu'], failed: ['zz', 's1'], existing: [] });
    expect(f.status()).toMatchObject({ status: 'ready', suggestions: [{ id: 's1' }] });
    broken = false;
    expect(f.create(['s1'])).toEqual({ created: ['oven-repair'], failed: [], existing: [] });
    expect(h.get('streams/oven-repair/events.md').match(/^- /gm)).toHaveLength(1);
  });
  it('skips a record with no day, a future day or gone, and one already in a diary', async () => {
    const f = await ready();
    h.put('decisions/0001-oven-1.md', record('0001', 'Oven choice 1', 'soon'));
    h.put('decisions/0002-oven-2.md', record('0002', 'Oven choice 2', '2026-12-01'));
    fs.rmSync(path.join(h.hq, 'decisions', '0003-oven-3.md'));
    h.put('streams/other/stream.md', page('Other'));
    h.put('streams/other/events.md', diary('Other', '- 2026-03-04 decision: Taken. (see decisions/0004-oven-4.md)'));
    expect(f.create(['s1']).created).toEqual(['oven-repair']);
    expect(h.get('streams/oven-repair/events.md').match(/\(see [^)]+\)/g)).toEqual(['(see decisions/0005-oven-5.md)']);
  });
  it('creates nothing in a closed org', async () => {
    const f = await ready();
    closed = true;
    expect(f.create(['s1', 's2'])).toEqual({ created: [], failed: ['s1', 's2'], existing: [] });
    expect(h.has('streams/oven-repair')).toBe(false);
  });
  it('dismiss drops everything and is kept by the settings across a restart', async () => {
    const f = await ready();
    f.dismiss();
    expect(dismissed).toBe(1);
    expect(make().status()).toMatchObject({ status: 'none', suggestions: [] });
    const file = path.join(data, 'orgs', 'a', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"tips": false}');
    const settings = () => new SettingsStore({ dataDir: data } as never);
    expect(settings().streamsIntroDismissed('a')).toBe(false);
    settings().dismissStreamsIntro('a');
    expect(settings().streamsIntroDismissed('a')).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ tips: false, streamsIntroDismissed: true });
  });
});

describe('to tag', () => {
  const card = (slug: string, extra = '') => h.put(`company/threads/${slug}.md`, `---\ntitle: ${slug}\nupdated: 2026-03-07\n${extra}---\n`);
  const tagged = (slug: string) => h.get(`streams/${slug}/stream.md`).split('## To tag\n')[1];
  const item = (code: string, marker = '') => `- ${code} [normal] {do}: **${code}**: now (due 2026-03-20) (since 2026-03-02${marker})`;
  const items = (...lines: string[]) => h.put('company/state.md', `## Waiting on the CEO\n\n${lines.join('\n')}\n`);
  const TOPICS = ['topic:oven'];
  const searched = async (...list: unknown[]): Promise<StreamFinder> => {
    answer({ proposals: list });
    const f = make();
    await finished(f);
    return f;
  };

  it('lists the topics and open items of the proposal, topics first, and writes no card or item', async () => {
    seed();
    const f = await searched(OVEN);
    const state = h.get('company/state.md');
    expect(f.create(['s1']).created).toEqual(['oven-repair']);
    expect(h.get('streams/oven-repair/stream.md')).toMatch(/\n# Oven repair\n\n## To tag\n\n- topic:oven\n- item:ACME-A1\n$/);
    expect(h.get('company/state.md')).toBe(state);
    expect(h.get('company/threads/oven.md')).not.toContain('streams');
  });
  it('reads the hq again: a card or an item that is gone is left out, and with none there is no section', async () => {
    seed();
    const f = await searched(OVEN);
    fs.rmSync(path.join(h.hq, 'company/threads/oven.md'));
    items(item('ACME-A2'));
    expect(f.create(['s1']).created).toEqual(['oven-repair']);
    expect(h.get('streams/oven-repair/stream.md')).not.toContain('To tag');
  });
  it('gives an item one stream at most, a topic as many as name it', async () => {
    seed();
    card('menu');
    items(item('ACME-A1'), item('ACME-A2', '; stream other'), item('ACME-A3'), item('ACME-A4', '; stream gone'));
    h.put('streams/other/stream.md', `${page('Other')}\n## To tag\n\n- item:ACME-A3\n`);
    h.put('streams/other/events.md', diary('Other'));
    const facts = [...IDS.slice(0, 5), ...TOPICS, 'item:ACME-A1', 'item:ACME-A2', 'item:ACME-A3', 'item:ACME-A4'];
    const f = await searched(proposal('Oven repair', facts), proposal('Spring menu', [...IDS.slice(1), ...TOPICS, 'item:ACME-A1', 'topic:menu']));
    expect(f.create(['s2', 's1']).created).toEqual(['oven-repair', 'spring-menu']);
    expect(tagged('oven-repair')).toBe('\n- topic:oven\n- item:ACME-A1\n- item:ACME-A4\n');
    expect(tagged('spring-menu')).toBe('\n- topic:oven\n- topic:menu\n');
  });
});

describe('a suggestion whose stream is there by now', () => {
  const two = async (): Promise<StreamFinder> => {
    seed();
    answer({ proposals: [OVEN, MENU] });
    const f = make();
    await finished(f);
    return f;
  };
  it('is not offered: a folder in any case, or an index line', async () => {
    const f = await two();
    fs.mkdirSync(path.join(h.hq, 'streams', 'Oven-Repair'));
    expect(f.status().suggestions.map((s) => s.title)).toEqual(['Spring menu']);
    h.put('streams/README.md', index([], ['- [Spring menu](spring-menu/stream.md)']));
    const written = h.get('streams/README.md');
    emitted = 0;
    expect(f.status()).toMatchObject({ status: 'none', suggestions: [] });
    expect(emitted).toBe(0);
    expect(readStreamsStore(streamsFile(data, 'ACME')).status).toBe('none');
    expect(h.get('streams/README.md')).toBe(written);
    // An open list may still ask for them.
    expect(f.create(['s1', 's2'])).toEqual({ created: [], failed: [], existing: ['s1', 's2'] });
  });
  it('is not a failure on create: the unticked stay when nothing was made', async () => {
    const f = await two();
    fs.mkdirSync(path.join(h.hq, 'streams', 'oven-repair'));
    expect(f.create(['s1'])).toEqual({ created: [], failed: [], existing: ['s1'] });
    expect(f.status()).toMatchObject({ status: 'ready', suggestions: [{ id: 's2' }] });
    expect(f.create(['s1', 's2'])).toEqual({ created: ['spring-menu'], failed: [], existing: ['s1'] });
    expect(f.status().status).toBe('none');
  });
});
