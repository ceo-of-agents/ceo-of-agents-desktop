import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eventLines, eventsId, parseState, STATE_FILE_MAX } from '../../src/main/hq/stream-format';
import { readStream, readStreams } from '../../src/main/hq/streams';
import { classify } from '../../src/main/hq/watch';
import type { StreamDigest } from '../../src/shared/streams';
import { diary, index, page, stateFile, tempHq, type Hq } from './hq';

// The counts and ids were produced by the plugin's `scripts/check-streams.py` (`parse_events`, then `events_id`) on these texts,
// read with universal newlines as the script reads a file. The first one is the example of `schemas/stream.md`.
const FROM_THE_SCRIPT: [name: string, text: string, count: number, id: string][] = [
  [
    'the example of the schema',
    '# Events: Beta launch\n\nNewest first, one line per event.\n\n- 2026-03-04 decision: You chose a flat price for the beta. (see decisions/0007-beta-price.md)\n- 2026-03-02 delivery: The store copy is ready to read. (see departments/engineering/2026-03-02-store-copy.md)\n- 2026-02-24 fact: The store now reviews new apps in two days. (see https://example.com/review-times)\n- 2026-02-20 done: The test accounts are ready.\n',
    4,
    '160630fa',
  ],
  ['accented text and trailing spaces', "# Events: Menù d'été\n\n- 2026-03-02 done: Le menu d'été est prêt – déjà relu.   \n- 2026-03-01 position: Você pediu uma segunda cotação.\t\n", 2, '5751f174'],
  ['CRLF', '# Events: Spring menu\r\n\r\n- 2026-03-02 done: The menu is printed.\r\n- 2026-03-01 position: You asked for a shorter menu.\r\n', 2, '317212d7'],
  ['a day that is not real', '# Events: Spring menu\n\n- 2026-03-02 done: The menu is printed.\n- 2026-02-30 done: No such day.\n', 2, 'b7889d64'],
  [
    'lines that are no events between them',
    '# Events: Spring menu\n\n- 2026-03-02 done: The menu is printed.\n- not an event\nloose text\n- 2026-03-01 idea: Not a kind.\n  - 2026-03-01 done: Indented.\n- 2026-02-20 done: The draft was read.\n',
    2,
    '86c40c60',
  ],
  ['none', '# Events: Spring menu\n\n- none\n', 0, 'da39a3ee'],
];

const E1 = '- 2026-02-16 decision: You chose a flat price. (see decisions/0001-price.md)';
const E2 = '- 2026-02-20 done: The testers form is online.';
const E3 = '- 2026-02-24 fact: The store reviews a new app in two days. (see notes/store.md)';
const E4 = '- 2026-03-02 delivery: The listing draft is ready to read. (see notes/listing.md)';
/** Newest first, as in a diary. */
const EVENTS = [E4, E3, E2, E1];

const SECTIONS = {
  Summary: ['- The beta needs a price and a store listing. (2026-03-02 delivery, 2026-02-20 done)', '- The store sets the date. (2026-02-24 fact)'],
  'Where it stands': ['- Not yet; the store listing is next.', '- The store copy waits for you. (2026-03-02 delivery)'],
  'Open questions': ['- Who are the first testers? (2026-02-20 done)'],
  'Marked items': ['- Approve the listing (ACME-A1)'],
};
type Sections = Record<string, string[]>;

/** A state built on `read` (newest first); `over` replaces frontmatter fields, `sections` whole sections. */
const state = (read: readonly string[] = EVENTS, sections: Sections = {}, over: Record<string, string> = {}): string =>
  stateFile('Beta launch', { events_read: String(read.length), events_id: `"${eventsId(read)}"`, ...over }, { ...SECTIONS, ...sections });

const parse = (text: string, events: readonly string[] = EVENTS): StreamDigest | null => parseState(text, events);

const DIGEST: StreamDigest = {
  asOf: '2026-03-04',
  lines: ['The beta needs a price and a store listing.', 'The store sets the date.'],
  questions: ['Who are the first testers?'],
  newer: 0,
};

describe('the diary lines and their id', () => {
  it.each(FROM_THE_SCRIPT)('counts and hashes %s as the script does', (_name, text, count, id) => {
    const lines = eventLines(text);
    expect([lines.length, eventsId(lines)]).toEqual([count, id]);
  });
  it('splits at every line break the script splits at', () => {
    for (const eol of ['\r', '\v', '\f', '\x1c', '\x1d', '\x1e', '\x85', '\u2028', '\u2029']) expect(eventLines(`# Events${eol}${E2}${eol}${E1}`)).toEqual([E2, E1]);
  });
});

const many = (n: number, line: string): string[] => Array.from({ length: n }, () => line);
const where = SECTIONS['Where it stands'];
const cited = (text: string): string => `- ${text} (2026-02-20 done)`;
const longLine = (length: number): string => `- ${'é'.repeat(length - 2 - ' (2026-02-20 done)'.length)} (2026-02-20 done)`;

const VALID: [string, string][] = [
  ['as written', state()],
  ['CRLF', state().replace(/\n/g, '\r\n')],
  ['blank lines in a section', state(EVENTS, { Summary: ['', cited('One.'), '', cited('Two.')] })],
  ['five summary lines', state(EVENTS, { Summary: many(5, cited('One.')) })],
  ['three lines of where it stands', state(EVENTS, { 'Where it stands': [...where, cited('More.')] })],
  ['ten marked items', state(EVENTS, { 'Marked items': many(10, '- Sign (ACME-A1)') })],
  ['no questions and no items', state(EVENTS, { 'Open questions': ['- none'], 'Marked items': ['- none'] })],
  ['many questions', state(EVENTS, { 'Open questions': many(12, cited('Who?')) })],
  ['a line of 300 characters', state(EVENTS, { Summary: [longLine(300)] })],
  ['a first line of where it stands with no events', state(EVENTS, { 'Where it stands': ['- Not yet.'] })],
  ['events changed: nothing is checked against them', state(EVENTS, { Summary: ['- No events here.'] }, { events_id: '"00000000"' })],
  ['nothing read: nothing to cite', state([], { Summary: ['- No events here.'] })],
];

const BROKEN: [string, string][] = [
  ['no frontmatter', '# State: Beta launch\n'],
  ['a byte order mark', `\uFEFF${state()}`],
  ['frontmatter that is no mapping', state().replace(/^---\n[\s\S]*?\n---/, '---\n- a\n---')],
  ['another schema', state(EVENTS, {}, { schema: 'stream-state/2' })],
  ['over the size', state(EVENTS, { 'Open questions': many(20, longLine(200)) })],
  ['no as_of', state(EVENTS, {}, { as_of: '' })],
  ['an as_of that is no day', state(EVENTS, {}, { as_of: '2026-02-30' })],
  ['no events_read', state(EVENTS, {}, { events_read: '' })],
  ['events_read below zero', state(EVENTS, {}, { events_read: '-1' })],
  ['events_read of seven digits', state(EVENTS, {}, { events_read: '1000000' })],
  ['events_id too short', state(EVENTS, {}, { events_id: '"160630f"' })],
  ['events_id in capitals', state(EVENTS, {}, { events_id: '"160630FA"' })],
  ['no H1', state().replace('# State: Beta launch\n', '')],
  ['a section missing', state().replace('## Open questions\n', '')],
  ['sections out of order', state().replace('## Summary', '## Where').replace('## Where it stands', '## Summary').replace('## Where', '## Where it stands')],
  ['a section too many', `${state()}\n## Links\n\n- none\n`],
  ['text that is no list line', state(EVENTS, { Summary: [cited('One.'), 'loose text'] })],
  ['an empty summary', state(EVENTS, { Summary: [] })],
  ['an empty questions section', state(EVENTS, { 'Open questions': [] })],
  ['an empty marked section', state(EVENTS, { 'Marked items': [] })],
  ['none as summary', state(EVENTS, { Summary: ['- none'] })],
  ['none in where it stands', state(EVENTS, { 'Where it stands': ['- none'] })],
  ['six summary lines', state(EVENTS, { Summary: many(6, cited('One.')) })],
  ['four lines of where it stands', state(EVENTS, { 'Where it stands': [...where, cited('More.'), cited('More.')] })],
  ['eleven marked items', state(EVENTS, { 'Marked items': many(11, '- Sign (ACME-A1)') })],
  ['a line of 301 characters', state(EVENTS, { Summary: [longLine(301)] })],
  ['a marked item with no code', state(EVENTS, { 'Marked items': ['- Approve the listing'] })],
  ['a code in the summary', state(EVENTS, { Summary: [cited('Approve ACME-A1.')] })],
  ['a code in where it stands', state(EVENTS, { 'Where it stands': ['- ACME-D2 is next.'] })],
  ['a code in a question', state(EVENTS, { 'Open questions': [cited('Is ACME-T3 done?')] })],
  ['a summary line with no events', state(EVENTS, { Summary: ['- No events here.'] })],
  ['a second line of where it stands with no events', state(EVENTS, { 'Where it stands': ['- Not yet.', '- More.'] })],
  ['a question with no events', state(EVENTS, { 'Open questions': ['- Who?'] })],
  ['a cited event that is not there', state(EVENTS, { Summary: ['- One. (2026-02-21 done)'] })],
  ['a cited event that came after', state(EVENTS.slice(1), { Summary: ['- One. (2026-03-02 delivery)'] })],
];

describe('the format of a state', () => {
  it.each(VALID)('takes %s', (_name, text) => {
    expect(parse(text)).not.toBeNull();
  });
  it.each(BROKEN)('refuses %s', (_name, text) => {
    expect(parse(text)).toBeNull();
  });
  it('refuses a state whose summary shows nothing', () => {
    expect(parse(state(EVENTS, { Summary: ['- (2026-02-20 done)'] }))).toBeNull();
  });
});

describe('freshness', () => {
  it('counts the events that came after', () => {
    expect(parse(state())).toEqual(DIGEST);
    expect(parse(state(EVENTS.slice(1), { Summary: [cited('One.')], 'Where it stands': ['- Not yet.'] }))?.newer).toBe(1);
    expect(parse(state(EVENTS.slice(2), { Summary: [cited('One.')], 'Where it stands': ['- Not yet.'] }))?.newer).toBe(2);
  });
  it('is unknown when the events it read changed', () => {
    for (const events of [
      [E4, E3, E2.replace('online', 'ready'), E1],
      [E4, E3, E2, '- 2026-02-10 done: The idea was written down.', E1],
      [E4, E3, E2],
      [],
    ]) {
      expect(parse(state(), events)).toEqual({ ...DIGEST, newer: null });
    }
  });
  it('with nothing read counts every event', () => {
    expect(parse(state([]), [])?.newer).toBe(0);
    expect(parse(state([]), [E1])?.newer).toBe(1);
  });
});

describe('the texts', () => {
  const texts = (line: string): string | undefined => parse(state(EVENTS, { Summary: [`- ${line}`] }, { events_id: '"00000000"' }))?.lines[0];
  it('loses a final citation and nothing else, then its Markdown', () => {
    expect(texts('One. (2026-02-20 done)')).toBe('One.');
    expect(texts('One. (2026-03-02 delivery, 2026-02-20 done, 2026-02-24 fact)')).toBe('One.');
    expect(texts('**One** and [two](notes/two.md). (2026-02-20 done)')).toBe('One and two.');
    for (const kept of ['One (the second).', 'One (2026-02-20 idea)', 'One (2026-02-20 done) and two.', 'One (2026-02-20 done; 2026-02-24 fact)', 'One (2026-02-20 done,2026-02-24 fact)', 'One(2026-02-20 done)']) {
      expect(texts(kept)).toBe(kept);
    }
  });
  it('gives no question for none', () => {
    expect(parse(state(EVENTS, { 'Open questions': ['- none'] }))?.questions).toEqual([]);
  });
});

describe('a stream that is opened', () => {
  let h: Hq;
  const STATE = 'streams/beta-launch/state.md';
  beforeEach(() => {
    h = tempHq();
    h.put('streams/README.md', index([]));
    h.put('streams/beta-launch/stream.md', page('Beta launch'));
    h.put('streams/beta-launch/events.md', diary('Beta launch', ...EVENTS));
  });
  afterEach(() => h.remove());

  const opened = (slug = 'beta-launch') => {
    const r = readStream(h.hq, slug);
    if (!r.ok) throw new Error(r.reason);
    return r.stream;
  };

  it('has the digest of its state.md, which is left as it is', () => {
    const text = state().replace(/\n/g, '\r\n');
    h.put(STATE, text);
    expect(opened().digest).toEqual(DIGEST);
    expect(h.get(STATE)).toBe(text);
    expect(readStreams(h.hq).open[0]).not.toHaveProperty('digest');
  });
  it('has none without the file, or with a broken one', () => {
    expect(opened()).not.toHaveProperty('digest');
    h.put(STATE, BROKEN[0][1]);
    expect(opened()).not.toHaveProperty('digest');
  });
  it('is still read with a folder, a link or a file too large in its place', () => {
    const file = path.join(h.hq, STATE);
    const still = (): void => {
      expect(opened().events).toHaveLength(EVENTS.length);
      expect(opened()).not.toHaveProperty('digest');
      fs.rmSync(file, { recursive: true });
    };
    fs.mkdirSync(file);
    still();
    h.put('notes/state.md', state());
    fs.symlinkSync(path.join(h.hq, 'notes', 'state.md'), file);
    still();
    h.put(STATE, `${state()}${'\n'.repeat(2 * STATE_FILE_MAX)}`);
    still();
  });
  it('reads the state of the stream it was merged into', () => {
    h.put('streams/old-beta/stream.md', page('Old beta', { status: 'closed', closed: '2026-03-01', merged_into: 'beta-launch' }));
    h.put('streams/old-beta/events.md', diary('Old beta'));
    h.put('streams/old-beta/state.md', state(EVENTS, { Summary: [cited('The old one.')] }));
    h.put(STATE, state());
    expect(opened('old-beta').digest).toEqual(DIGEST);
  });
  it('is reported as a change of the streams', () => {
    expect(classify(STATE)).toBe('streams');
  });
});
