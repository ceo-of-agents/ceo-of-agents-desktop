import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classify } from '../../src/main/hq/watch';
import { approvedFile, putApproval, readApprovals, type Approval } from '../../src/main/scheduled/approved';
import { freeSlug, MAX_RECORD_BYTES, orgTasksOf, parseRecord, readRecords, setRecordState, updateRecord, writeNewRecord, type NewRecord } from '../../src/main/scheduled/record';
import { SCHEDULED_LIST_URL, taskIdOfLink, taskPage } from '../../src/shared/scheduled-rules';
import { recordWhen } from '../../src/shared/scheduled-when';

let tmp: string;
let hq: string;
const folder = () => path.join(hq, 'company', 'scheduled');
const put = (name: string, text: string) => {
  fs.mkdirSync(folder(), { recursive: true });
  fs.writeFileSync(path.join(folder(), name), text);
};
const record = (id: string, more = '', body = '## Instructions\n\nDo it.\n\n## Results\n') => `---\nschema: scheduled/1\ntitle: Task ${id}\ntask_id: ${id}\nowner: mia\nstatus: "on"\n${more}---\n\n# Task\n\n${body}`;
const fresh: NewRecord = { id: 'trig_new', name: 'Weekly list', owner: 'cos', status: 'on', when: 'every Monday at 08:00', timezone: 'Europe/Rome', connectors: [], approved: '2027-03-01', instructions: 'List the requests.' };
const ids = () => readRecords(hq).tasks.map((t) => t.id);

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-record-'));
  hq = path.join(tmp, 'hq');
  fs.mkdirSync(hq);
});
afterEach(() => {
  for (const p of [folder(), path.join(folder(), 'a.md')]) if (fs.existsSync(p)) fs.chmodSync(p, 0o755);
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('reading the records', () => {
  it('is whole and empty with no folder, with or without company', () => {
    expect(readRecords(hq)).toEqual({ whole: true, tasks: [] });
    fs.mkdirSync(path.join(hq, 'company'));
    expect(readRecords(hq)).toEqual({ whole: true, tasks: [] });
  });

  it('reads every field, a bare `on`, and ignores the README and temporary files', () => {
    put('a.md', record('a', 'when: every day\ntimezone: Europe/Rome\nreads: issues\nupdates: a page\nnever: send\nif_unsure: skip\nconnectors: [one, two]\napproved: 2027-01-02\ninstructions_version: 3\n').replace('status: "on"', 'status: on'));
    put('b.md', record('b', 'connectors: none\n').replace('status: "on"', 'status: true'));
    put('README.md', 'index');
    put('c.md.123.tmp', 'half');
    const { whole, tasks } = readRecords(hq);
    expect(whole).toBe(true);
    expect(tasks[0]).toEqual({ slug: 'a', id: 'a', name: 'Task a', owner: 'mia', status: 'on', when: 'every day', timezone: 'Europe/Rome', reads: 'issues', updates: 'a page', never: 'send', ifUnsure: 'skip', connectors: ['one', 'two'], approved: '2027-01-02', version: 3, instructions: 'Do it.' });
    expect(tasks[1]).toMatchObject({ status: 'on', connectors: [], version: 1 });
    expect(orgTasksOf(hq, [{ id: 'mkt', agent: 'mia' }]).refs[0]).toEqual({ id: 'a', owner: 'mkt', name: 'Task a', when: 'every day' });
    expect(orgTasksOf(hq, []).refs[0].owner).toBe('mia');
  });

  it('leaves a removed record out and stays whole', () => {
    put('a.md', record('a').replace('status: "on"', 'status: removed'));
    put('b.md', record('a'));
    expect(readRecords(hq)).toMatchObject({ whole: true, tasks: [{ slug: 'b' }] });
  });

  const bad: Array<[string, string]> = [
    ['no frontmatter', '# Task\n## Instructions\nx'],
    ['frontmatter not closed', '---\nschema: scheduled/1\ntask_id: z\n'],
    ['invalid YAML', record('z', 'x: [\n')],
    ['another schema', record('z').replace('scheduled/1', 'scheduled/2')],
    ['a bad id', record('has space')],
    ['an unknown status', record('z').replace('"on"', 'maybe')],
    ['no instructions', record('z', '', '## Results\n')],
    ['too large', record('z', '', `## Instructions\n${'x'.repeat(MAX_RECORD_BYTES)}`)],
    ['the same id twice', record('a')],
  ];
  it.each(bad)('is not whole with %s, and keeps the good ones', (_name, text) => {
    put('a.md', record('a'));
    put('z.md', text);
    expect(readRecords(hq)).toMatchObject({ whole: false, tasks: [{ id: 'a' }] });
  });

  it('is not whole with a link, a folder in place of a file, or too many files', () => {
    put('a.md', record('a'));
    fs.symlinkSync(path.join(folder(), 'a.md'), path.join(folder(), 'z.md'));
    expect(readRecords(hq).whole).toBe(false);
    fs.rmSync(path.join(folder(), 'z.md'));
    fs.mkdirSync(path.join(folder(), 'z.md'));
    expect(readRecords(hq).whole).toBe(false);
    fs.rmdirSync(path.join(folder(), 'z.md'));
    for (let i = 0; i < 500; i++) put(`t${i}.md`, record(`t${i}`));
    const many = readRecords(hq);
    expect([many.whole, many.tasks.length]).toEqual([false, 500]);
  });

  it('is not whole when the folder is a link, a file or unreadable, or the hq is not there', () => {
    fs.mkdirSync(path.join(hq, 'company'));
    fs.symlinkSync(tmp, folder());
    expect(readRecords(hq)).toEqual({ whole: false, tasks: [] });
    fs.rmSync(folder());
    fs.writeFileSync(folder(), '');
    expect(readRecords(hq).whole).toBe(false);
    fs.rmSync(folder());
    expect(readRecords(path.join(tmp, 'nowhere')).whole).toBe(false);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is not whole with a file or a folder that cannot be read', () => {
    put('a.md', record('a'));
    fs.chmodSync(path.join(folder(), 'a.md'), 0);
    expect(readRecords(hq).whole).toBe(false);
    fs.chmodSync(path.join(folder(), 'a.md'), 0o644);
    fs.chmodSync(folder(), 0);
    expect(readRecords(hq).whole).toBe(false);
  });
});

describe('writing a record', () => {
  it('names the file from the task and never overwrites', () => {
    put('Elenco-settimanale.md', record('x'));
    expect(freeSlug(hq, 'Élenco  settimanale!')).toBe('elenco-settimanale-2');
    expect(freeSlug(hq, undefined)).toBe('task');
    expect(freeSlug(hq, 'README')).toBe('readme-2');
    expect(freeSlug(hq, 'n'.repeat(80))).toHaveLength(50);
    expect([writeNewRecord(hq, fresh), writeNewRecord(hq, { ...fresh, id: 'trig_two' })]).toEqual(['weekly-list', 'weekly-list-2']);
  });

  it('reads its placeholder title of a nameless task as no name', () => {
    const { name: _name, ...nameless } = fresh;
    writeNewRecord(hq, nameless);
    expect(fs.readFileSync(path.join(folder(), 'task.md'), 'utf8')).toContain('title: Unnamed task');
    expect(readRecords(hq).tasks[0]).not.toHaveProperty('name');
  });

  it('keeps instructions with YAML and Markdown tricks as approved', () => {
    const instructions = '---\nstatus: ended\n---\n## Instructions\non\n## Results\nnot results\n\tindented';
    writeNewRecord(hq, { ...fresh, name: 'on', instructions });
    expect(readRecords(hq)).toMatchObject({ whole: true, tasks: [{ name: 'on', status: 'on', instructions }] });
  });

  it('keeps a change without touching anything else', () => {
    const results = '## Results\r\n\r\n- 2027-03-01 08:00 succeeded;  kept  \r\n';
    put('a.md', record('a', '# a comment\nextra: kept\nwhen: before\ninstructions_version: 2\n', `## Instructions\n\nDo it.\n\n${results}`));
    const change = { id: 'a', approved: '2027-03-02', approval: 'approved in the app', instructions: 'Do it.' };
    expect(updateRecord(hq, 'a', { ...change, id: 'other' })).toBe(false);
    expect(updateRecord(hq, 'a', change)).toBe(true);
    let text = fs.readFileSync(path.join(folder(), 'a.md'), 'utf8');
    expect(text).toContain('# a comment\nextra: kept\nwhen: before\ninstructions_version: 2\n');
    expect(text).toContain(`## Instructions\n\nDo it.\n\n${results}`);
    expect(updateRecord(hq, 'a', { ...change, instructions: 'Do more.', when: 'after', timezone: 'UTC', connectors: ['mail'] })).toBe(true);
    text = fs.readFileSync(path.join(folder(), 'a.md'), 'utf8');
    expect(text).toContain('# a comment\nextra: kept\nwhen: after\ninstructions_version: 3\n');
    expect(text.endsWith(`## Instructions\n\nDo more.\n\n${results}`)).toBe(true);
    expect(readRecords(hq).tasks[0]).toMatchObject({ connectors: ['mail'], timezone: 'UTC', version: 3, instructions: 'Do more.' });
    put('a.md', 'broken');
    expect(updateRecord(hq, 'a', change)).toBe(false);
    expect(ids()).toEqual([]);
  });

  it('never names a file as Windows names a device', () => {
    const reserved = ['con', 'prn', 'aux', 'nul', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])];
    for (const name of reserved) {
      expect(freeSlug(hq, name)).toBe(`${name}-task`);
      expect(freeSlug(hq, name.toUpperCase())).toBe(`${name}-task`);
    }
    expect([freeSlug(hq, 'Console'), freeSlug(hq, 'com10')]).toEqual(['console', 'com10']);
    put('con-task.md', record('x'));
    expect(freeSlug(hq, 'Con')).toBe('con-task-2');
  });

  it('keeps the CRLF endings of a record', () => {
    const file = () => fs.readFileSync(path.join(folder(), 'a.md'), 'utf8');
    const lone = /(?<!\r)\n|\r(?!\n)/;
    const body = '## Instructions\n\nDo it.\nThen stop.\n\n## Results\n\n- kept\n';
    put('a.md', record('a', '# a comment\nextra: kept\n', body).replace(/\n/g, '\r\n'));
    expect(setRecordState(hq, 'a', { id: 'a', status: 'paused' })).toBe(true);
    expect(file()).not.toMatch(lone);
    expect(file().endsWith(body.replace(/\n/g, '\r\n'))).toBe(true);
    expect(readRecords(hq).tasks[0]).toMatchObject({ status: 'paused', version: 1 });
    const change = { id: 'a', approved: '2027-03-02', approval: 'approved in the app', instructions: 'Do it.\nThen stop.' };
    expect(updateRecord(hq, 'a', change)).toBe(true);
    expect(file()).not.toMatch(lone);
    expect(readRecords(hq).tasks[0].version).toBe(1);
    expect(updateRecord(hq, 'a', { ...change, instructions: 'Do more.\r\nThen\nstop.' })).toBe(true);
    expect(file()).not.toMatch(lone);
    expect(file()).toContain('# a comment\r\nextra: kept\r\n');
    expect(file().endsWith('## Instructions\r\n\r\nDo more.\r\nThen\r\nstop.\r\n\r\n## Results\r\n\r\n- kept\r\n')).toBe(true);
    expect(readRecords(hq).tasks[0]).toMatchObject({ version: 2, instructions: 'Do more.\nThen\nstop.' });
    // With no "## Results" yet, the one added has the same endings.
    put('a.md', record('a', '', '## Instructions\n\nDo it.\n').replace(/\n/g, '\r\n'));
    expect(updateRecord(hq, 'a', { ...change, instructions: 'Do more.' })).toBe(true);
    expect(file()).not.toMatch(lone);
    expect(file().endsWith('Do more.\r\n\r\n## Results\r\n')).toBe(true);
  });

  it('says when a task runs, or that the zone is not known', () => {
    const now = new Date('2027-03-01T10:00:00Z');
    expect(recordWhen({ cron: '0 8 * * 1' }, now)).toBe('As written on Claude: 0 8 * * 1');
    expect(recordWhen({ cron: '0 8 * * 1', nextRun: '2027-03-08T08:00:00Z' }, now)).toMatch(/Monday.*\d/);
    expect(recordWhen({ once: new Date(2027, 2, 4, 9, 5).toISOString() }, now)).toBe('2027-03-04 09:05');
    expect(recordWhen({}, now)).toBeUndefined();
  });
});

describe('what a change of a task writes', () => {
  const change = { id: 'a', approved: '2027-02-01', approval: 'approved in the app', instructions: 'Do it.' };
  const at = () => path.join(folder(), 'a.md');

  it('takes a name and the places, keeping the line endings', () => {
    put('a.md', record('a', 'reads: issues\n').replace(/\n/g, '\r\n'));
    expect(updateRecord(hq, 'a', { ...change, name: 'New name', reads: 'none', updates: 'see the instructions', owner: 'cos' })).toBe(true);
    expect(readRecords(hq).tasks[0]).toMatchObject({ name: 'New name', reads: 'none', updates: 'see the instructions', owner: 'cos' });
    expect(fs.readFileSync(at(), 'utf8').replace(/\r\n/g, '')).not.toContain('\n');
  });

  it.each([
    ['a name that reads back as none', { name: 'Unnamed task' }],
    ['a value that would be cut', { reads: 'x'.repeat(501) }],
    ['a value that would be cleaned', { updates: 'a\nb' }],
  ])('writes nothing with %s', (_name, value) => {
    put('a.md', record('a'));
    const before = fs.readFileSync(at(), 'utf8');
    expect(updateRecord(hq, 'a', { ...change, ...value })).toBe(false);
    expect(fs.readFileSync(at(), 'utf8')).toBe(before);
  });
});

describe('the approvals', () => {
  const approval: Approval = { id: 'a', slug: 'a', owner: 'cos', approvedOn: '2027-03-01', account: 'a'.repeat(64), instructionsHash: 'b'.repeat(64), textHash: 'c'.repeat(64), connectors: [] };

  it('are read field by field, and a broken file is put aside, not written over', () => {
    const file = approvedFile(tmp, 'ACME');
    expect(putApproval(file, 'a', approval)).toBe(true);
    expect([...readApprovals(file).values()]).toEqual([approval]);
    fs.writeFileSync(file, '{half');
    expect(readApprovals(file).size).toBe(0);
    expect(putApproval(file, 'a', approval)).toBe(true);
    expect(fs.readFileSync(`${file}.bad`, 'utf8')).toBe('{half');
    expect(putApproval(file, 'a', undefined)).toBe(true);
    expect(readApprovals(file).size).toBe(0);
  });
});

describe('links and changes on disk', () => {
  it('takes a task id from a claude.ai link only', () => {
    for (const link of ['https://claude.ai/code/routines/trig_a-1', ' https://claude.ai/trig_a-1?x=1#y ']) expect(taskIdOfLink(link)).toBe('trig_a-1');
    for (const link of [
      'http://claude.ai/trig_a',
      'https://example.com/trig_a',
      'https://claude.ai.example.com/trig_a',
      'https://www.claude.ai/trig_a',
      'https://user@claude.ai/trig_a',
      'https://claude.ai:8443/trig_a',
      'https://claude.ai/code/routines',
      'https://claude.ai/code/trig_a/trig_b',
      `https://claude.ai/trig_${'a'.repeat(91)}`,
      'trig_a',
    ])
      expect(taskIdOfLink(link), link).toBeNull();
  });

  it('gives a task its own page only for an id that the link gives back', () => {
    expect(taskPage('trig_a-1')).toBe('https://claude.ai/code/routines/trig_a-1');
    for (const id of ['a', 'trig_a/trig_b', 'trig_a?x=1', 'trig_a#y', '../trig_a', '']) expect(taskPage(id), id).toBe(SCHEDULED_LIST_URL);
  });

  it('watches the records', () => {
    for (const p of ['company/scheduled', 'company/scheduled/a.md', 'company\\scheduled\\a.md']) expect(classify(p)).toBe('scheduled');
    expect(classify('company/scheduled.md')).toBeNull();
  });
});

describe('a withdrawn approval', () => {
  const read = (approval: string) => parseRecord('a', `---\nschema: scheduled/1\ntask_id: trig_1\nstatus: paused\napproved: 2027-03-01\n${approval}---\n\n## Instructions\n\nDo it.\n`)!;
  it('is read from the exact form; one with no readable day still counts', () => {
    expect(read('approval: withdrawn 2027-03-09\n')).toMatchObject({ withdrawn: '2027-03-09', approved: '2027-03-01' });
    for (const value of ['withdrawn', 'withdrawn 2027-02-30', 'withdrawn yesterday', 'withdrawn 2027-03-09 by me']) expect(read(`approval: ${value}\n`).withdrawn, value).toBe('');
  });
  it('is nothing for any other value, or none', () => {
    for (const line of ['', 'approval: added in the app\n', 'approval: not withdrawn\n', 'approval: 3\n']) expect(read(line), line).not.toHaveProperty('withdrawn');
  });
});
