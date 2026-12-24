import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseList, parseTask } from '../../src/main/scheduled/parse';
import { MAX_INSTRUCTIONS } from '../../src/shared/remote-trigger';

const task = { id: 'trig_a', name: 'Digest', cron_expression: '0 7 * * 1-5', enabled: true, next_run_at: '2027-03-05T07:00:00Z' };
const list = (raw: string) => {
  const p = parseList(raw);
  if (!p.ok) throw new Error('not read');
  return p.value;
};

describe('parseList', () => {
  it('accepts a bare array, data, triggers, a status line and lines after the body', () => {
    for (const raw of [JSON.stringify([task]), JSON.stringify({ data: [task] }), JSON.stringify({ triggers: [task] }), `HTTP 200\n${JSON.stringify({ data: [task] })}`, `HTTP 200 OK\n${JSON.stringify([task])}\nView/manage: https://claude.ai/code/routines/trig_a`]) {
      expect(list(raw)).toMatchObject({ tasks: [{ id: 'trig_a', name: 'Digest' }], unreadable: 0, more: false });
    }
  });

  it('reads an empty list as empty, and anything unreadable as a failure', () => {
    expect(list('{"data":[]}')).toEqual({ tasks: [], settings: new Map(), unreadable: 0, more: false });
    for (const raw of ['', 'done', 'HTTP 200\n', '{"data":', '{"data":[{"id":"a"}', 'Here: {"data":[]}', '{"items":[]}', '{"error":{"type":"x"}}', 'HTTP 500\n{"data":[]}', '"text"', '[{"name":"no id"}]']) {
      expect(parseList(raw), raw).toEqual({ ok: false, reason: 'badOutput' });
    }
  });

  it('counts the entries with no id', () => {
    expect(list(JSON.stringify([task, { name: 'No id' }, 7, { id: 'has space' }]))).toMatchObject({ tasks: [{ id: 'trig_a' }], unreadable: 3 });
  });

  it('reads the page facts', () => {
    expect(list(JSON.stringify({ data: [task], next_cursor: 'c2', has_more: true }))).toMatchObject({ nextCursor: 'c2', more: true });
    expect(list(JSON.stringify({ data: [task], has_more: true }))).toMatchObject({ more: true });
    expect(list(JSON.stringify({ data: [task], next_cursor: null, has_more: false }))).toMatchObject({ more: false });
    expect(list(`${JSON.stringify({ data: [task] })}\nthis list continues: call list again with this next_cursor as cursor`).more).toBe(true);
  });

  it('leaves what is missing undefined and ignores unknown fields', () => {
    expect(list('[{"id":"trig_b","surprise":{"a":1}}]').tasks).toEqual([{ id: 'trig_b' }]);
  });

  it('keeps a switched-off task and a never-run one', () => {
    const [off, fresh] = list(JSON.stringify([{ id: 'off', enabled: false, next_run_at: '2027-03-05T07:00:00Z', last_run: { status: 'failed' } }, task])).tasks;
    expect(off).toEqual({ id: 'off', enabled: false, lastRun: { status: 'failed' } });
    expect(fresh.lastRun).toBeUndefined();
    expect(fresh.nextRun).toBe('2027-03-05T07:00:00Z');
  });

  it('cleans one-line text and caps lengths', () => {
    const [t] = list(JSON.stringify([{ id: 'a', name: `Two\nlines\u202e ${'n'.repeat(500)}`, instructions: 'i'.repeat(MAX_INSTRUCTIONS + 5) }])).tasks;
    expect(t.name?.startsWith('Two lines n')).toBe(true);
    expect(t.name).toHaveLength(200);
    expect(t.instructions).toHaveLength(MAX_INSTRUCTIONS);
    expect(t.instructionsCut).toBe(true);
  });
});

describe('the instructions', () => {
  const read = (instructions: string) => list(JSON.stringify([{ id: 'a', instructions }])).tasks[0];
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  it('shows hidden characters as escapes, keeping newlines and tabs', () => {
    expect(read('a\u202eb\r\nc\td\u200b').instructions).toBe('a\\u{202e}b\nc\td\\u{200b}');
  });

  it('fingerprints the raw text, past the cap too', () => {
    const long = 'i'.repeat(MAX_INSTRUCTIONS);
    expect(read(`${long}one`).instructions).toBe(read(`${long}two`).instructions);
    expect(read(`${long}one`).instructionsHash).toBe(sha(`${long}one`));
    expect(read('a\r\nb').instructionsHash).not.toBe(read('a\nb').instructionsHash);
  });
});

describe('parseTask', () => {
  const whole = {
    id: 'trig_once',
    name: 'One-off report',
    run_once_at: '2027-03-04T09:00:00Z',
    enabled: false,
    next_run_at: '2027-03-04T09:00:00Z',
    ended_reason: 'run_once_fired',
    created_kind: 'manual',
    mcp_connections: [{ name: 'Calendar', url: 'https://mcp.example.com/sse' }],
    last_run: { started_at: '2027-03-04T09:00:02Z', finished_at: '2027-03-04T09:03:00Z', status: 'succeeded', url: 'https://claude.ai/code/session_example' },
    job_config: { ccr: { environment_id: 'env_example', session_context: { sources: [{ git_repository: { url: 'https://github.com/example/notes.git' } }] }, events: [{ data: { message: { role: 'user', content: [{ type: 'text', text: 'Write the report.' }] } } }] } },
  };

  it('reads a one-time task that ran, with no next run', () => {
    for (const raw of [JSON.stringify(whole), JSON.stringify({ trigger: whole }), `HTTP 200\n${JSON.stringify({ trigger: whole })}`]) {
      expect(parseTask(raw, 'trig_once')).toEqual({
        ok: true,
        value: {
          id: 'trig_once',
          name: 'One-off report',
          instructions: 'Write the report.',
          instructionsHash: createHash('sha256').update('Write the report.').digest('hex'),
          once: '2027-03-04T09:00:00Z',
          enabled: false,
          lastRun: { startedAt: '2027-03-04T09:00:02Z', finishedAt: '2027-03-04T09:03:00Z', status: 'succeeded', url: 'https://claude.ai/code/session_example' },
          connectors: ['Calendar'],
          connectorsHash: expect.stringMatching(/^[0-9a-f]{64}$/),
          repositories: ['example/notes'],
          endedReason: 'run_once_fired',
          kind: 'manual',
        },
      });
    }
  });

  it('keeps only a claude.ai link and only real times', () => {
    const p = parseTask(JSON.stringify({ ...whole, run_once_at: 'soon', last_run: { started_at: 'yesterday', status: 'x', url: 'https://claude.ai.example.org/s' } }), 'trig_once');
    expect(p.ok && p.value.lastRun).toEqual({ startedAt: undefined, finishedAt: undefined, status: 'x', url: undefined });
    expect(p.ok && p.value.once).toBeUndefined();
  });

  it('refuses an answer about another task', () => {
    expect(parseTask(JSON.stringify(whole), 'trig_other').ok).toBe(false);
  });
});
