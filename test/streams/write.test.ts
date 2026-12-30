import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeStream, createStream, type NewStream } from '../../src/main/hq/stream-write';
import { DIARY_CAP } from '../../src/main/hq/streams';
import { diary, index, openRow, page, TODAY, tempHq, type Hq } from './hq';

let h: Hq;
beforeEach(() => {
  h = tempHq();
});
afterEach(() => h.remove());

const PAGE = 'streams/supplier-renewal/stream.md';
const DIARY = 'streams/supplier-renewal/events.md';
const INDEX = 'streams/README.md';
const EVENT = '- 2026-03-02 delivery: The new offer is ready to read. (see notes/offer.md)';
const STATE = '## Waiting on the CEO\n\n- ACME-A1 [normal] {do}: Sign (due 2026-03-20) (since 2026-03-02; stream supplier-renewal)\n';

const seed = (): void => {
  h.put(PAGE, page('Supplier renewal', { owner_note: 'keep me' }));
  h.put(DIARY, diary('Supplier renewal', EVENT));
  h.put(INDEX, index([openRow('Supplier renewal', 'supplier-renewal'), openRow('Spring menu', 'spring-menu')]));
  h.put('streams/spring-menu/stream.md', page('Spring menu'));
  h.put('streams/spring-menu/events.md', diary('Spring menu'));
  h.put('company/state.md', STATE);
  h.put('notes/offer.md', 'x\n');
};
const snapshot = (): string[] => [PAGE, DIARY, INDEX].map(h.get);
const temps = (): string[] => fs.readdirSync(path.join(h.hq, 'streams'), { recursive: true }).map(String).filter((n) => n.endsWith('.tmp'));

const NEW: NewStream = {
  slug: 'oven-repair',
  title: 'Oven repair',
  question: 'Is the oven fixed?',
  about: 'The old oven: parts and visits; not the new one.',
  line: 'Not yet; you are waiting for a part.',
  keywords: ['oven', 'repair visit'],
  events: [
    { date: '2026-03-01', kind: 'decision', text: 'You chose to repair the oven.', ref: 'decisions/0001-oven.md' },
    { date: '2026-03-03', kind: 'decision', text: 'You accepted the price.', ref: 'decisions/0002-price.md' },
  ],
  similarTo: 'spring-menu',
};

describe('close', () => {
  it('writes exactly the changes of a close, and nothing else', () => {
    seed();
    const state = 'streams/supplier-renewal/state.md';
    h.put(state, 'kept as it is  \r\n');
    expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('ok');
    expect(h.get(PAGE)).toBe(page('Supplier renewal', { status: 'closed', line_as_of: TODAY, updated: TODAY, owner_note: 'keep me', closed: TODAY }));
    expect(h.get(DIARY)).toBe(diary('Supplier renewal', `- ${TODAY} position: You closed "Supplier renewal".`, EVENT));
    expect(h.get(INDEX)).toBe(index([openRow('Spring menu', 'spring-menu')], ['- [Supplier renewal](supplier-renewal/stream.md)']));
    expect(h.get('company/state.md')).toBe(STATE);
    expect(temps()).toEqual([]);
    expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('gone');
    expect(createStream(h.hq, NEW, TODAY)).toBe('ok');
    expect(h.get(state)).toBe('kept as it is  \r\n');
  });
  it('leaves "- none" in Open, keeps CRLF and the file mode, and words a second close of one day anew', () => {
    seed();
    const crlf = (s: string): string => s.replace(/\n/g, '\r\n');
    h.put(PAGE, crlf(h.get(PAGE)));
    h.put(DIARY, crlf(diary('Supplier renewal', `- ${TODAY} position: You closed "Supplier renewal".`)));
    h.put(INDEX, crlf(index([openRow('Supplier renewal', 'supplier-renewal')])));
    fs.chmodSync(path.join(h.hq, PAGE), 0o600);
    expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('ok');
    expect(h.get(PAGE)).toBe(crlf(page('Supplier renewal', { status: 'closed', line_as_of: TODAY, updated: TODAY, owner_note: 'keep me', closed: TODAY })));
    expect(h.get(DIARY)).toBe(crlf(diary('Supplier renewal', `- ${TODAY} position: You closed "Supplier renewal" again.`, `- ${TODAY} position: You closed "Supplier renewal".`)));
    expect(h.get(INDEX)).toBe(crlf(index([], ['- [Supplier renewal](supplier-renewal/stream.md)'])));
    if (process.platform !== 'win32') expect(fs.statSync(path.join(h.hq, PAGE)).mode & 0o777).toBe(0o600);
  });
  it('leaves an index that does not follow the format byte for byte', () => {
    for (const bad of [`${index([openRow('Supplier renewal', 'supplier-renewal')])}- loose\n- - x\n`, '# Streams\n\n## Open\n\n- none\n', index([openRow('Supplier renewal', 'supplier-renewal'), '- none'])]) {
      seed();
      h.put(INDEX, bad);
      expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('ok');
      expect(h.get(INDEX)).toBe(bad);
      expect(h.get(PAGE)).toContain('status: closed');
    }
  });
  it('refuses bad slugs, links, files that are not UTF-8 and a missing diary; an hq without streams is gone', () => {
    expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('gone');
    seed();
    for (const slug of ['..', '../company', 'a/b', 'none', 'A', '']) expect(closeStream(h.hq, slug, TODAY)).toBe('gone');
    fs.renameSync(path.join(h.hq, DIARY), path.join(h.tmp, 'events.md'));
    expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('failed');
    fs.symlinkSync(path.join(h.tmp, 'events.md'), path.join(h.hq, DIARY));
    expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('failed');
    fs.rmSync(path.join(h.hq, DIARY));
    fs.writeFileSync(path.join(h.hq, DIARY), Buffer.from([0x23, 0x20, 0xff, 0x0a]));
    expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('failed');
    expect(h.get(PAGE)).toContain('status: open');
    fs.cpSync(path.join(h.hq, 'streams', 'supplier-renewal'), path.join(h.tmp, 'outside'), { recursive: true });
    fs.symlinkSync(path.join(h.tmp, 'outside'), path.join(h.hq, 'streams', 'linked'));
    const before = fs.readFileSync(path.join(h.tmp, 'outside', 'stream.md'));
    expect(closeStream(h.hq, 'linked', TODAY)).toBe('failed');
    expect(fs.readFileSync(path.join(h.tmp, 'outside', 'stream.md'))).toEqual(before);
  });
  it('reads again when a file changed under it, and gives up leaving everything as it was', () => {
    seed();
    let n = 0;
    expect(closeStream(h.hq, 'supplier-renewal', TODAY, { beforeCommit: () => void (n++ === 0 && h.put(DIARY, diary('Supplier renewal', '- 2026-03-09 done: Signed.', EVENT))) })).toBe('ok');
    expect(n).toBe(2);
    expect(h.get(DIARY)).toContain('2026-03-09 done: Signed.');
    expect(h.get(DIARY)).toContain('You closed');

    seed();
    let k = 0;
    const write = (): void => h.put(PAGE, page('Supplier renewal', { note: String(++k) }));
    const [, d, i] = snapshot();
    expect(closeStream(h.hq, 'supplier-renewal', TODAY, { beforeCommit: write })).toBe('changed');
    expect(snapshot()).toEqual([page('Supplier renewal', { note: '2' }), d, i]);
    expect(temps()).toEqual([]);
  });
  it('puts back what it replaced when a rename fails', () => {
    seed();
    const before = snapshot();
    let n = 0;
    const rename = (from: string, to: string): void => {
      if (++n === 3) throw new Error('disk');
      fs.renameSync(from, to);
    };
    expect(closeStream(h.hq, 'supplier-renewal', TODAY, { rename })).toBe('failed');
    expect(snapshot()).toEqual(before);
    expect(temps()).toEqual([]);
  });
});

describe('close with a diary at the cap', () => {
  it('writes nothing when the diary is over it, or would go over it with the new line', () => {
    seed();
    const base = h.get(DIARY);
    // Over the cap already; then 10 bytes under it, so the new line would cross it.
    for (const size of [DIARY_CAP + 1, DIARY_CAP - 10]) {
      h.put(DIARY, `${base}${'x'.repeat(size - base.length - 1)}\n`);
      expect(fs.statSync(path.join(h.hq, DIARY)).size).toBe(size);
      const before = snapshot();
      expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('tooLarge');
      expect(snapshot()).toEqual(before);
      expect(temps()).toEqual([]);
    }
  });
});

describe('to tag', () => {
  const SECTION = '\n## To tag\n\n- topic:flour\n- item:ACME-A1\nstray line\n';
  it('stays byte for byte through a close, with CRLF too', () => {
    for (const eol of ['\n', '\r\n']) {
      seed();
      h.put(PAGE, (page('Supplier renewal') + SECTION).replace(/\n/g, eol));
      expect(closeStream(h.hq, 'supplier-renewal', TODAY)).toBe('ok');
      expect(h.get(PAGE).endsWith(SECTION.replace(/\n/g, eol))).toBe(true);
    }
  });
  it('is written after Links, topics first, each once; nothing to list means no section', () => {
    seed();
    expect(createStream(h.hq, { ...NEW, toTag: ['item:ACME-A1', 'topic:flour', 'item:ACME-A1', 'topic:oven'] }, TODAY)).toBe('ok');
    expect(h.get('streams/oven-repair/stream.md')).toMatch(/\n## Links\n- \[Spring menu\]\(\.\.\/spring-menu\/stream\.md\)\n\n## To tag\n\n- topic:flour\n- topic:oven\n- item:ACME-A1\n$/);
    expect(createStream(h.hq, { ...NEW, slug: 'bare', toTag: [] }, TODAY)).toBe('ok');
    expect(h.get('streams/bare/stream.md')).not.toContain('To tag');
    expect(createStream(h.hq, { ...NEW, slug: 'bad', toTag: ['item:x\n## Links'] }, TODAY)).toBe('failed');
  });
});

describe('create', () => {
  it('writes the page, the diary and the index line', () => {
    seed();
    expect(createStream(h.hq, NEW, TODAY)).toBe('ok');
    expect(h.get('streams/oven-repair/stream.md')).toBe(
      `---\nschema: stream/1\ntitle: Oven repair\nstatus: open\nquestion: Is the oven fixed?\nabout: "The old oven: parts and visits; not the new one."\nline: Not yet; you are waiting for a part.\nline_as_of: ${TODAY}\nkeywords: [oven, repair visit]\nopened: ${TODAY}\nupdated: ${TODAY}\n---\n\n# Oven repair\n\n## Links\n- [Spring menu](../spring-menu/stream.md)\n`,
    );
    expect(h.get('streams/oven-repair/events.md')).toBe(
      diary('Oven repair', '- 2026-03-03 decision: You accepted the price. (see decisions/0002-price.md)', '- 2026-03-01 decision: You chose to repair the oven. (see decisions/0001-oven.md)'),
    );
    expect(h.get(INDEX)).toBe(
      index([openRow('Supplier renewal', 'supplier-renewal'), openRow('Spring menu', 'spring-menu'), '- [Oven repair](oven-repair/stream.md): Is the oven fixed? | The old oven: parts and visits; not the new one. | oven, repair visit']),
    );
    expect(h.get('company/state.md')).toBe(STATE);
    expect(temps()).toEqual([]);
  });
  it('replaces "- none", writes "- none" for an empty diary and leaves a bad index alone', () => {
    h.put(INDEX, index([]));
    expect(createStream(h.hq, { ...NEW, events: [], similarTo: undefined }, TODAY)).toBe('ok');
    expect(h.get('streams/oven-repair/events.md')).toBe(diary('Oven repair'));
    expect(h.get(INDEX)).not.toContain('## Open\n\n- none');
    h.put(INDEX, '# Streams\n\nmine\n');
    expect(createStream(h.hq, { ...NEW, slug: 'second', events: [] }, TODAY)).toBe('ok');
    expect(h.get(INDEX)).toBe('# Streams\n\nmine\n');
  });
  it('never writes over an entry, a slug the index lists, or outside the streams', () => {
    expect(createStream(h.hq, NEW, TODAY)).toBe('failed');
    expect(h.has('streams')).toBe(false);
    seed();
    const before = snapshot();
    expect(createStream(h.hq, { ...NEW, slug: 'supplier-renewal' }, TODAY)).toBe('exists');
    h.put('streams/a-file', 'x');
    fs.symlinkSync(h.tmp, path.join(h.hq, 'streams', 'a-link'));
    fs.mkdirSync(path.join(h.hq, 'streams', 'Oven-Repair'));
    for (const slug of ['a-file', 'a-link', 'oven-repair']) expect(createStream(h.hq, { ...NEW, slug }, TODAY)).toBe('exists');
    for (const slug of ['../up', 'a/b', 'none', '.x']) expect(createStream(h.hq, { ...NEW, slug }, TODAY)).toBe('failed');
    expect(fs.readdirSync(h.tmp)).toEqual(['hq']);
    expect(snapshot()).toEqual(before);
  });
  it('fails on a value that cannot be written validly', () => {
    seed();
    for (const over of [{ title: 'One two three four five' }, { title: 'Is it?' }, { question: 'a | b' }, { line: 'x'.repeat(161) }, { line: 'Do ACME-A2 first.' }, { keywords: ['a,b'] }, { keywords: [] }, { about: 'two\nlines' }]) {
      expect(createStream(h.hq, { ...NEW, ...over }, TODAY)).toBe('failed');
      expect(h.has('streams/oven-repair')).toBe(false);
    }
  });
  it('leaves no half stream when the index keeps changing or cannot be replaced', () => {
    seed();
    let n = 0;
    expect(createStream(h.hq, NEW, TODAY, { beforeCommit: () => h.put(INDEX, index([openRow('Supplier renewal', 'supplier-renewal')], [`- [N${++n}](n/stream.md)`])) })).toBe('changed');
    expect(h.has('streams/oven-repair')).toBe(false);
    expect(createStream(h.hq, NEW, TODAY, { rename: () => { throw new Error('disk'); } })).toBe('failed');
    expect(h.has('streams/oven-repair')).toBe(false);
    expect(temps()).toEqual([]);
  });
});

// The plugin's own check, when a copy of it is at hand: STREAMS_CHECK_DIR names the folder that holds check-streams.py. Skipped without it or python3.
const CHECK = process.env.STREAMS_CHECK_DIR ? path.join(process.env.STREAMS_CHECK_DIR, 'check-streams.py') : null;
const canCheck = !!CHECK && fs.existsSync(CHECK) && spawnSync('python3', ['--version']).status === 0;

describe.skipIf(!canCheck)('the format check of the plugin', () => {
  it('finds no problem after a create and a close', () => {
    h.put(INDEX, index([]));
    h.put('decisions/0001-oven.md', 'x\n');
    h.put('decisions/0002-price.md', 'x\n');
    const check = (): string => execFileSync('python3', ['-B', CHECK!, h.hq, '--today', TODAY], { encoding: 'utf8' });
    expect(createStream(h.hq, { ...NEW, similarTo: undefined }, TODAY)).toBe('ok');
    expect(createStream(h.hq, { ...NEW, slug: 'spring-menu', title: 'Spring menu', events: [], similarTo: 'oven-repair', doneWhen: 'The menu: printed.', keywords: ['a: b', 'menu'], toTag: ['topic:flour', 'item:ACME-A1'] }, TODAY)).toBe('ok');
    expect(check()).toContain('verdict: ok');
    expect(closeStream(h.hq, 'oven-repair', TODAY)).toBe('ok');
    const out = check();
    expect(out).toContain('verdict: ok');
    expect(out).not.toContain('problem:');
  });
});
