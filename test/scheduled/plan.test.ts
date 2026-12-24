/* eslint-disable @typescript-eslint/no-explicit-any -- requests are bent on purpose here */
// The request that creates a task, its strict check, the lock and the exact call. Pure.
import { describe, expect, it } from 'vitest';
import { callHash, callInput, isAskedCall, type ScheduledCall } from '../../src/main/scheduled/call';
import { lockFor, lockHeld } from '../../src/main/scheduled/lock';
import { createdId, parseTask, settingsOf } from '../../src/main/scheduled/parse';
import { createBody, expectedOf, instructionsFor, isCreateBody, NO_SCOPE, type CreateBody } from '../../src/main/scheduled/plan';
import { reportRequest } from '../../src/main/scheduled/report-request';
import { MAX_PLAN_WHAT } from '../../src/shared/scheduled-plan';
import { parseReport, REPORT_KEYS } from '../../src/shared/scheduled-report';

const body = (): CreateBody =>
  createBody({ name: 'Digest', time: { cron_expression: '0 8 * * *' }, environment: 'env_1', instructions: 'Do it', uuid: '0b7a3f5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', scope: NO_SCOPE });
const altered = (edit: (b: any) => void): unknown => {
  const b = structuredClone(body()) as any;
  edit(b);
  return b;
};
const context = (b: any) => b.job_config.ccr.session_context;
const data = (b: any) => b.job_config.ccr.events[0].data;

describe('the request', () => {
  it('passes its own check, with either time', () => {
    expect(isCreateBody(body())).toBe(true);
    const once = altered((b) => (delete b.cron_expression, (b.run_once_at = '2027-03-09T08:00:00Z')));
    expect(isCreateBody(once)).toBe(true);
  });

  it.each<[string, (b: any) => void]>([
    ['another key', (b) => (b.extra = 1)],
    ['a key inside', (b) => (context(b).extra = 1)],
    ['connectors', (b) => (b.mcp_connections = [])],
    ['connectors not cleared', (b) => (b.clear_mcp_connections = false)],
    ['off', (b) => (b.enabled = false)],
    ['no time', (b) => delete b.cron_expression],
    ['two times', (b) => (b.run_once_at = '2027-03-09T08:00:00Z')],
    ['a bad time', (b) => (b.cron_expression = 'soon')],
    ['a source', (b) => (context(b).sources = [])],
    ['part of the lock', (b) => context(b).disallowed_tools.pop()],
    ['a tool more', (b) => context(b).allowed_tools.push('Bash')],
    ['a long name', (b) => (b.name = 'n'.repeat(101))],
    ['a long text', (b) => (data(b).message.content = 'x'.repeat(9000))],
    ['another uuid', (b) => (data(b).uuid = '0B7A3F5E-1C2D-4E5F-8A9B-0C1D2E3F4A5B')],
    ['a second event', (b) => b.job_config.ccr.events.push(b.job_config.ccr.events[0])],
  ])('is refused with %s', (_name, edit) => expect(isCreateBody(altered(edit))).toBe(false));

  it('has no form yet for a task given anything', () => {
    expect(isCreateBody(body(), { connectors: [{ name: 'mail', url: 'https://example.com' }], repository: null })).toBe(false);
    expect(isCreateBody(body(), { connectors: [], repository: 'a/b' })).toBe(false);
  });

  it('says what the task read back must say', () => {
    expect(expectedOf(body())).toMatchObject({ cron: '0 8 * * *', connectors: [], repositories: [], blockedTools: lockFor(NO_SCOPE) });
  });
});

describe('the report asked of a run', () => {
  const lines = reportRequest().split('\n');
  const open = lines.indexOf('```');
  const block = lines.slice(open, lines.lastIndexOf('```') + 1);

  it('is the last rule, with every key in order', () => {
    expect(instructionsFor('Do it', 'Mia').endsWith(reportRequest())).toBe(true);
    expect(block.slice(2, -1).map((l) => l.split(': ')[0])).toEqual([...REPORT_KEYS]);
  });

  it('does not read as a report while the placeholders are there', () => {
    expect(parseReport(block.join('\n'))).toBeNull();
    expect(parseReport(reportRequest())).toBeNull();
    expect(parseReport(instructionsFor('Do it', 'Mia'))).toBeNull();
  });

  it('says what a source that cannot be read is', () => {
    expect(reportRequest()).toContain('the outcome is failed, never nothing-to-do');
  });

  it('fits in a request with the longest text and owner', () => {
    const instructions = instructionsFor('w'.repeat(MAX_PLAN_WHAT), 'o'.repeat(100));
    const full = createBody({ name: 'Digest', time: { cron_expression: '0 8 * * *' }, environment: 'env_1', instructions, uuid: '0b7a3f5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', scope: NO_SCOPE });
    expect(isCreateBody(full)).toBe(true);
  });
});

describe('the lock', () => {
  it('holds only as the same set', () => {
    const lock = lockFor(NO_SCOPE);
    expect(lock).toHaveLength(24);
    expect(new Set(lock).size).toBe(24);
    expect(lockHeld([...lock].reverse(), lock)).toBe(true);
    expect(lockHeld(lock.slice(1), lock)).toBe(false);
    expect(lockHeld([...lock, 'Read'], lock)).toBe(false);
    expect(lockHeld(undefined, lock)).toBe(false);
  });
});

describe('the exact call', () => {
  const call: ScheduledCall = { action: 'create', body: body() };
  const input = callInput(call);
  const hash = callHash(input);

  it('is the action and the body, as an object or as the same text', () => {
    expect(input).toStrictEqual({ action: 'create', body: body() });
    for (const ok of [input, { action: 'create', body: JSON.stringify(body()) }]) {
      expect(isAskedCall(ok, call)).toBe(true);
      expect(callHash(ok)).toBe(hash);
    }
  });

  it('is nothing else', () => {
    for (const bad of [{ ...input, name: 'x' }, { ...input, action: 'update' }, { ...input, body: altered((b) => (b.name = 'Other')) }, { ...input, body: `${JSON.stringify(body())} ` }, { action: 'create', body: 'no' }]) {
      expect(isAskedCall(bad, call)).toBe(false);
      expect(callHash(bad)).not.toBe(hash);
    }
  });
});

describe('what an answer says', () => {
  const made = { id: 'trig_1', job_config: { ccr: { environment_id: 'env_1', session_context: { model: 'claude-x', disallowed_tools: ['Bash'] } } } };

  it('names the task made, or the one its links name', () => {
    expect(createdId(`HTTP 200\n${JSON.stringify({ trigger: made })}`)).toBe('trig_1');
    expect(createdId('HTTP 200\nSee https://claude.ai/code/scheduled/trig_2.')).toBe('trig_2');
    expect(createdId('HTTP 200\nhttps://claude.ai/code/scheduled/trig_2 and https://claude.ai/code/scheduled/trig_3')).toBeNull();
    expect(createdId('HTTP 200\nhttps://example.com/trig_2')).toBeNull();
  });

  it('reads the tools removed and where it runs', () => {
    const raw = JSON.stringify(made);
    expect(parseTask(raw, 'trig_1')).toMatchObject({ ok: true, value: { blockedTools: ['Bash'] } });
    expect(settingsOf(raw, 'trig_1')).toEqual({ environment: 'env_1', model: 'claude-x' });
    expect(settingsOf(raw, 'other')).toBeNull();
    const odd = JSON.stringify({ ...made, job_config: { ccr: { environment_id: 'a b', session_context: { disallowed_tools: ['Bash', 1] } } } });
    expect(parseTask(odd, 'trig_1')).not.toHaveProperty('value.blockedTools');
    expect(settingsOf(odd, 'trig_1')).toBeNull();
  });
});
