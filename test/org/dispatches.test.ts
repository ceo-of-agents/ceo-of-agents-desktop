import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DispatchTracker, endedNotificationText, HOLD_STALE_MS } from '../../src/main/org/dispatches';
import { StreamParser, type ClaudeEvent } from '../../src/main/claude/stream';
import type { Dispatch, DispatchBy } from '../../src/shared/types';

const FIX = path.join(__dirname, '..', 'fixtures', 'claude');
const events = (f: string): ClaudeEvent[] => new StreamParser().feed(fs.readFileSync(path.join(FIX, f), 'utf8'));

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-disp-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const DEPTS = [
  { id: 'engineering', agent: 'max', persona: 'Max' },
  { id: 'ghosts', agent: 'ghost', persona: 'Casper' },
];

function make(depts = DEPTS, agentModel?: (agent: string) => string | null) {
  let ms = Date.UTC(2026, 10, 18, 9, 0, 0);
  const clock = { advance: (by: number) => (ms += by) };
  const changes: Dispatch[][] = [];
  const ended: Dispatch[] = [];
  const file = path.join(dir, 'dispatches.json');
  const tr = new DispatchTracker({ file, departments: () => depts, agentModel, now: () => new Date(ms), onChange: (l) => changes.push(l), onEnded: (d) => ended.push(d) });
  /** Feeds events one by one, two seconds apart. */
  const feed = (evs: ClaudeEvent[], owner?: DispatchBy) => {
    for (const e of evs) {
      clock.advance(2000);
      tr.handle(e, owner);
    }
  };
  return { tr, feed, changes, ended, file, clock };
}

const start = (id: string, extra: Record<string, unknown> = {}, agent = 'max'): ClaudeEvent => ({ kind: 'tool-use', id, name: 'Agent', input: { subagent_type: agent, description: 'Do it', prompt: 'secret prompt', ...extra } });
const resultEv: ClaudeEvent = { kind: 'result', isError: false, text: 'Done.', sessionId: null, numTurns: 2, contextTokens: null };
const emptyResult: ClaudeEvent = { kind: 'result', isError: false, text: '', sessionId: null, numTurns: 1, contextTokens: null };
const noModelResult: ClaudeEvent = { kind: 'result', isError: false, text: '', sessionId: null, numTurns: 0, contextTokens: null };
const taskStarted = (toolUseId: string, taskId: string, background = false, over: { agent?: string; description?: string } = {}): ClaudeEvent => ({ kind: 'task-started', toolUseId, taskId, agent: 'max', description: 'Do it', background, ...over });

describe('DispatchTracker on recorded streams', () => {
  it('foreground: running, then done when the task ends', () => {
    const { tr, feed, ended } = make();
    const evs = events('dispatch-foreground.jsonl');
    const endIdx = evs.findIndex((e) => e.kind === 'task-ended');
    feed(evs.slice(0, endIdx));
    expect(tr.list()).toMatchObject([{ id: 'toolu_01AwMPXkYJjgz2p1HDNRQMvC', agent: 'max', departmentId: 'engineering', name: 'Max', description: 'Say pong', background: false, state: 'running', endedAt: null }]);
    feed(evs.slice(endIdx));
    const [d] = tr.list();
    expect(d.state).toBe('done');
    expect(d.endedAt).not.toBeNull();
    expect(d.lastActivityAt > d.startedAt).toBe(true);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ id: d.id, state: 'done', departmentId: 'engineering' });
  });

  it('background: still running after the first result, done after the notification, one onEnded', () => {
    const { tr, feed, ended } = make();
    const evs = events('dispatch-background.jsonl');
    const firstResult = evs.findIndex((e) => e.kind === 'result');
    feed(evs.slice(0, firstResult + 1));
    expect(tr.list()).toMatchObject([{ state: 'running', background: true, departmentId: 'engineering' }]);
    expect(ended).toHaveLength(0);
    feed(evs.slice(firstResult + 1));
    expect(tr.list()).toMatchObject([{ state: 'done' }]);
    expect(tr.list()[0].endedAt).not.toBeNull();
    expect(ended).toHaveLength(1);
    expect(ended[0].description).toBe('Count to three');
  });

  it('failed: an error tool_result fails the dispatch', () => {
    const { tr, feed, ended } = make();
    feed(events('dispatch-failed.jsonl'));
    expect(tr.list()).toMatchObject([{ agent: 'ghost', departmentId: 'ghosts', name: 'Casper', state: 'failed' }]);
    expect(ended).toHaveLength(1);
    expect(ended[0].state).toBe('failed');
  });

  it('failed: an agent that is no department is shown under its own name and sends no onEnded', () => {
    const { tr, feed, ended } = make([]);
    feed(events('dispatch-failed.jsonl'));
    expect(tr.list()).toMatchObject([{ departmentId: null, name: 'ghost', state: 'failed' }]);
    expect(ended).toHaveLength(0);
  });

  it('parallel: two max dispatches tracked apart, the reader is a helper', () => {
    const { tr, feed, ended } = make();
    const evs = events('dispatch-parallel.jsonl');
    const results = evs.map((e, i) => (e.kind === 'result' ? i : -1)).filter((i) => i >= 0);
    feed(evs.slice(0, results[0] + 1));
    const byDesc = (d: string) => tr.list().find((x) => x.description === d)!;
    expect(byDesc('First job')).toMatchObject({ state: 'running', background: true, departmentId: 'engineering' });
    expect(byDesc('Second job')).toMatchObject({ state: 'running', background: true });
    expect(byDesc('Helper read')).toMatchObject({ state: 'done', departmentId: null, name: 'reader', background: false });
    expect(ended).toHaveLength(0);
    // the second turn: the first job ends (and a later "killed" for it changes nothing)
    feed(evs.slice(results[0] + 1, results[1] + 1));
    expect(byDesc('First job').state).toBe('done');
    expect(byDesc('Second job').state).toBe('running');
    expect(ended.map((d) => d.description)).toEqual(['First job']);
    // then the second job ends, and Claude Code reports it in a turn of its own
    feed(evs.slice(results[1] + 1));
    expect(byDesc('Second job').state).toBe('done');
    expect(tr.list()).toHaveLength(3);
    expect(ended.map((d) => d.description)).toEqual(['First job', 'Second job']);
    expect(ended.every((d) => d.name === 'Max')).toBe(true);
  });
});

describe('DispatchTracker rules', () => {
  it('a task killed while running is stopped', () => {
    const { tr, feed, ended } = make();
    feed([start('t1', { run_in_background: true }), taskStarted('t1', 'k1', true), { kind: 'task-ended', toolUseId: null, taskId: 'k1', status: 'killed', notification: true, topLevel: true, background: true }]);
    expect(tr.list()[0].state).toBe('stopped');
    expect(ended.map((d) => d.state)).toEqual(['stopped']);
    // the first end signal wins
    feed([{ kind: 'task-ended', toolUseId: 't1', taskId: 'k1', status: 'completed', notification: true, topLevel: true, background: true }]);
    expect(tr.list()[0].state).toBe('stopped');
    expect(ended).toHaveLength(1);
  });

  it('maps statuses: stopped -> stopped, other final words -> failed', () => {
    const { tr, feed } = make();
    feed([start('a'), start('b'), start('c')]);
    feed([
      { kind: 'task-ended', toolUseId: 'a', taskId: 'x', status: 'stopped', notification: true, topLevel: true, background: true },
      { kind: 'task-ended', toolUseId: 'b', taskId: 'y', status: 'failed', notification: true, topLevel: true, background: true },
      { kind: 'task-ended', toolUseId: 'c', taskId: 'z', status: 'error', notification: true, topLevel: true, background: true },
    ]);
    expect(tr.list().map((d) => d.state)).toEqual(['stopped', 'failed', 'failed']);
  });

  it('maps cancelled and canceled to stopped', () => {
    const { tr, feed } = make();
    feed([start('a'), start('b')]);
    feed([
      { kind: 'task-ended', toolUseId: 'a', taskId: 'x', status: 'cancelled', notification: true, topLevel: true, background: true },
      { kind: 'task-ended', toolUseId: 'b', taskId: 'y', status: 'canceled', notification: false, topLevel: true, background: true },
    ]);
    expect(tr.list().map((d) => d.state)).toEqual(['stopped', 'stopped']);
  });

  it('an end signal for work it does not know (a nested shell task) is ignored', () => {
    const { tr, feed } = make();
    feed([start('t1'), { kind: 'task-ended', toolUseId: 'toolu_bash', taskId: 'bash1', status: 'completed', notification: true, topLevel: true, background: true }]);
    expect(tr.list()[0].state).toBe('running');
  });

  it('a result ends a running foreground dispatch as unknown, not a background one', () => {
    const { tr, feed, ended } = make();
    feed([start('fg'), start('bg', { run_in_background: true }), resultEv]);
    expect(tr.list().map((d) => [d.id, d.state, d.endedAt])).toEqual([
      ['fg', 'unknown', null],
      ['bg', 'running', null],
    ]);
    expect(ended).toHaveLength(0);
  });

  it('an empty result and a result of no model call (num_turns 0) leave a running foreground dispatch running', () => {
    const { tr, feed, ended } = make();
    feed([start('fg'), start('bg', { run_in_background: true }), emptyResult, noModelResult]);
    expect(tr.list().map((d) => [d.id, d.state])).toEqual([
      ['fg', 'running'],
      ['bg', 'running'],
    ]);
    // a result with text but no model call (a leftover notice) says nothing either
    feed([{ ...noModelResult, text: 'notice' }]);
    expect(tr.list().map((d) => d.state)).toEqual(['running', 'running']);
    // an error result is a real end of turn, whatever its text
    feed([{ kind: 'result', isError: true, text: '', sessionId: null, numTurns: 1, contextTokens: null }]);
    expect(tr.list().map((d) => d.state)).toEqual(['unknown', 'running']);
    expect(ended).toHaveLength(0);
  });

  it('a background launch result keeps it running; is_backgrounded on task_started makes it background', () => {
    const { tr, feed } = make();
    feed([start('a'), { kind: 'tool-result', id: 'a', isError: false, async: true }]);
    expect(tr.list()[0]).toMatchObject({ state: 'running', background: true });
    feed([start('b'), taskStarted('b', 't', true)]);
    expect(tr.list()[1].background).toBe(true);
  });

  it('a tool_result without error ends a foreground dispatch as done', () => {
    const { tr, feed } = make();
    feed([start('a'), { kind: 'tool-result', id: 'a', isError: false, async: false }, start('b'), { kind: 'tool-result', id: 'b', isError: true, async: false }]);
    expect(tr.list().map((d) => d.state)).toEqual(['done', 'failed']);
  });

  it('a final task notification ends a dispatch already marked unknown, with its real state and one onEnded', () => {
    const { tr, feed, ended } = make();
    feed([start('t1', { run_in_background: true }), taskStarted('t1', 'k1', true)]);
    tr.sessionExited();
    expect(tr.list()[0].state).toBe('unknown');
    feed([{ kind: 'task-ended', toolUseId: 't1', taskId: 'k1', status: 'completed', notification: true, topLevel: true, background: true }]);
    expect(tr.list()).toMatchObject([{ id: 't1', state: 'done' }]);
    expect(tr.list()[0].endedAt).not.toBeNull();
    expect(ended).toMatchObject([{ id: 't1', state: 'done' }]);
  });

  it('a tool result does not end an unknown dispatch', () => {
    const { tr, feed } = make();
    feed([start('t1', { run_in_background: true })]);
    tr.sessionExited();
    feed([{ kind: 'tool-result', id: 't1', isError: false, async: false }]);
    expect(tr.list()[0].state).toBe('unknown');
  });

  it('sessionExited turns every running dispatch into unknown', () => {
    const { tr, feed, ended } = make();
    feed([start('a'), start('b', { run_in_background: true })]);
    tr.sessionExited();
    expect(tr.list().map((d) => [d.state, d.endedAt])).toEqual([
      ['unknown', null],
      ['unknown', null],
    ]);
    expect(ended).toHaveLength(0);
  });

  it('keeps the list in a file; a reload turns running into unknown', () => {
    const { tr, feed, file } = make();
    feed([start('a'), start('b'), { kind: 'tool-result', id: 'b', isError: false, async: false }]);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toHaveLength(2);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(tr.list().map((d) => d.state)).toEqual(['running', 'done']);
    const again = make();
    expect(again.tr.list().map((d) => [d.id, d.state])).toEqual([
      ['a', 'unknown'],
      ['b', 'done'],
    ]);
    expect(again.tr.list()[0].endedAt).toBeNull();
  });

  it('a damaged file gives an empty list', () => {
    fs.writeFileSync(path.join(dir, 'dispatches.json'), '{nope');
    expect(make().tr.list()).toEqual([]);
  });

  it('ack removes ended and unknown dispatches, not running ones', () => {
    const { tr, feed, changes } = make();
    feed([start('a'), start('b'), start('c'), { kind: 'tool-result', id: 'a', isError: false, async: false }]);
    tr.sessionExited();
    feed([start('d')]);
    tr.ack(['a', 'd', 'missing']);
    expect(tr.list().map((d) => d.id)).toEqual(['b', 'c', 'd']);
    expect(changes[changes.length - 1].map((d) => d.id)).toEqual(['b', 'c', 'd']);
    const n = changes.length;
    tr.ack(['d']);
    expect(changes).toHaveLength(n);
  });

  it('keeps one entry per call id; the description is one short line; prompts are never kept', () => {
    const { tr, feed, file } = make();
    feed([start('a', { description: `  First\n   line ${'x'.repeat(200)}` }), start('a')]);
    const [d] = tr.list();
    expect(tr.list()).toHaveLength(1);
    expect(d.description).toHaveLength(120);
    expect(d.description.startsWith('First line x')).toBe(true);
    expect(JSON.stringify(d)).not.toContain('secret prompt');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('secret prompt');
  });

  it('reads the legacy Task name; ignores other tools and a missing agent type', () => {
    const { tr, feed } = make();
    feed([
      { kind: 'tool-use', id: 't', name: 'Task', input: { subagent_type: 'max', description: 'x' } },
      { kind: 'tool-use', id: 'b', name: 'Bash', input: { subagent_type: 'max' } },
      { kind: 'tool-use', id: 'n', name: 'Agent', input: { description: 'no type' } },
      { kind: 'tool-use', id: 'z', name: 'Agent', input: null },
    ]);
    expect(tr.list().map((d) => d.id)).toEqual(['t']);
  });

  it('activity updates lastActivityAt and tells at most once a second', () => {
    const { tr, changes, clock } = make();
    tr.handle(start('a'));
    const startedAt = tr.list()[0].startedAt;
    const n = changes.length;
    clock.advance(400);
    tr.handle({ kind: 'sub-activity', parentToolUseId: 'a' });
    expect(changes).toHaveLength(n);
    expect(tr.list()[0].lastActivityAt > startedAt).toBe(true);
    clock.advance(1200);
    tr.handle({ kind: 'task-progress', toolUseId: 'a' });
    expect(changes).toHaveLength(n + 1);
    tr.handle({ kind: 'sub-activity', parentToolUseId: 'nobody' });
    expect(changes).toHaveLength(n + 1);
  });

  it('keeps at most 50 entries, dropping the oldest ended ones first', () => {
    const { tr, feed } = make();
    feed([start('keep-running')]);
    for (let i = 0; i < 55; i++) feed([start(`d${i}`), { kind: 'tool-result', id: `d${i}`, isError: false, async: false }]);
    const ids = tr.list().map((d) => d.id);
    expect(ids).toHaveLength(50);
    expect(ids[0]).toBe('keep-running');
    expect(ids).not.toContain('d0');
    expect(ids).toContain('d54');
  });

  it('onChange carries the whole list after each state change', () => {
    const { feed, changes } = make();
    feed([start('a'), { kind: 'tool-result', id: 'a', isError: false, async: false }]);
    expect(changes.map((l) => l.map((d) => d.state))).toEqual([['running'], ['done']]);
  });
});

const AGENT_ID = 'a1b2c3d4e5f607182';
const idx = (evs: ClaudeEvent[], from: number, pred: (e: ClaudeEvent) => boolean): number => evs.findIndex((e, i) => i >= from && pred(e));
const sendMessage = (id: string, to = AGENT_ID): ClaudeEvent => ({ kind: 'tool-use', id, name: 'SendMessage', input: { to, message: 'again', summary: 'again' } });

describe('SendMessage resumes', () => {
  /** The positions of the resume in dispatch-resume.jsonl. */
  const resumeParts = () => {
    const evs = events('dispatch-resume.jsonl');
    const send = evs.findIndex((e) => e.kind === 'tool-use' && e.name === 'SendMessage');
    const resumed = idx(evs, send, (e) => e.kind === 'task-started');
    const toolResult = idx(evs, resumed, (e) => e.kind === 'tool-result');
    const turnResult = idx(evs, resumed, (e) => e.kind === 'result');
    const end = idx(evs, resumed, (e) => e.kind === 'task-ended');
    return { evs, send, resumed, toolResult, turnResult, end };
  };

  it('the first launch keeps the agent id (task_started) and the parser gives sub-activity its agent id', () => {
    const { tr, feed } = make();
    const evs = events('dispatch-resume.jsonl');
    expect(evs.find((e) => e.kind === 'sub-activity')).toMatchObject({ parentToolUseId: 'toolu_01Ab3dEf5gH7jK9mN1pQ3rS5', agentId: AGENT_ID });
    feed(evs.slice(0, 5));
    expect(tr.list()).toMatchObject([{ id: 'toolu_01Ab3dEf5gH7jK9mN1pQ3rS5', agentId: AGENT_ID, state: 'running', background: true }]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'dispatches.json'), 'utf8'))[0].agentId).toBe(AGENT_ID);
  });

  it('after the agent finished, a SendMessage to it makes the same dispatch run again; its next end is a second onEnded', () => {
    const { tr, feed, ended } = make();
    const { evs, send, resumed, toolResult, turnResult, end } = resumeParts();
    feed(evs.slice(0, send));
    expect(tr.list()).toMatchObject([{ state: 'done', description: 'Fix the build' }]);
    expect(ended).toHaveLength(1);
    const first = tr.list()[0];
    feed(evs.slice(send, resumed + 1));
    expect(tr.list()).toHaveLength(1);
    expect(tr.list()[0]).toMatchObject({ id: first.id, name: 'Max', description: 'Fix the build', state: 'running', background: true, endedAt: null, agentId: AGENT_ID });
    expect(tr.list()[0].lastActivityAt > first.lastActivityAt).toBe(true);
    expect(tr.list()[0].startedAt > first.startedAt).toBe(true);
    // the answer to the SendMessage and the turn's result do not end it
    feed(evs.slice(resumed + 1, toolResult + 1));
    expect(tr.list()[0].state).toBe('running');
    feed(evs.slice(toolResult + 1, turnResult + 1));
    expect(tr.list()[0].state).toBe('running');
    feed(evs.slice(turnResult + 1, end));
    expect(tr.list()[0].state).toBe('running');
    expect(ended).toHaveLength(1);
    // the sub-agent line of the resumed run carries the original Agent id; the notification carries the SendMessage id
    feed(evs.slice(end));
    expect(tr.list()).toMatchObject([{ id: first.id, state: 'done' }]);
    expect(tr.list()[0].endedAt).not.toBeNull();
    expect(ended).toHaveLength(2);
    expect(ended[1]).toMatchObject({ id: first.id, state: 'done', description: 'Fix the build' });
  });

  it('a SendMessage answer never ends or fails a dispatch', () => {
    const { tr, feed, ended } = make();
    feed([start('a', { run_in_background: true }), taskStarted('a', AGENT_ID, true), sendMessage('S')]);
    feed([{ kind: 'tool-result', id: 'S', isError: false, async: false }, { kind: 'tool-result', id: 'S', isError: true, async: false }]);
    expect(tr.list().map((d) => d.state)).toEqual(['running']);
    // also for a dispatch made from the SendMessage itself
    feed([taskStarted('S2', 'other-agent', true)]);
    expect(tr.list()).toHaveLength(1);
    feed([sendMessage('S3', 'x'), taskStarted('S3', 'x', true), { kind: 'tool-result', id: 'S3', isError: true, async: false }]);
    expect(tr.list().map((d) => [d.id, d.state])).toEqual([['a', 'running'], ['S3', 'running']]);
    expect(ended).toHaveLength(0);
  });

  it('every state revives: done, failed, stopped, unknown (and a description the old one lacked comes from the event)', () => {
    const { tr, feed } = make();
    feed([start('d', { description: 'First' }), taskStarted('d', 'ag-d'), { kind: 'tool-result', id: 'd', isError: false, async: false }]);
    feed([start('f', { description: 'Second' }), taskStarted('f', 'ag-f'), { kind: 'tool-result', id: 'f', isError: true, async: false }]);
    feed([start('s', { description: '' }), taskStarted('s', 'ag-s')]);
    feed([start('u', { description: 'Fourth' }), taskStarted('u', 'ag-u')]);
    tr.sessionExited();
    expect(tr.list().map((d) => d.state)).toEqual(['done', 'failed', 'unknown', 'unknown']);
    for (const [i, a] of ['ag-d', 'ag-f', 'ag-s', 'ag-u'].entries()) feed([sendMessage(`S${i}`, a), taskStarted(`S${i}`, a, true, { description: 'From the event' })]);
    expect(tr.list().map((d) => [d.id, d.state, d.description])).toEqual([
      ['d', 'running', 'First'],
      ['f', 'running', 'Second'],
      ['s', 'running', 'From the event'],
      ['u', 'running', 'Fourth'],
    ]);
    tr.stopRunning();
    feed([sendMessage('Sx', 'ag-d'), taskStarted('Sx', 'ag-d', true)]);
    expect(tr.list().map((d) => d.state)).toEqual(['running', 'stopped', 'stopped', 'stopped']);
  });

  it('after an app restart the dispatch (loaded as unknown) runs again and ends', () => {
    const first = make();
    const evs = events('dispatch-resume.jsonl');
    first.feed(evs.slice(0, 5)); // launched, running
    const again = make(); // the app restarted: the list comes from the file
    expect(again.tr.list()).toMatchObject([{ id: 'toolu_01Ab3dEf5gH7jK9mN1pQ3rS5', state: 'unknown', agentId: AGENT_ID }]);
    const r = events('dispatch-resume-restart.jsonl');
    const started = r.findIndex((e) => e.kind === 'task-started');
    again.feed(r.slice(0, started + 1));
    expect(again.tr.list()).toMatchObject([{ id: 'toolu_01Ab3dEf5gH7jK9mN1pQ3rS5', state: 'running', description: 'Fix the build', background: true, endedAt: null }]);
    const sub = r.findIndex((e) => e.kind === 'sub-activity');
    again.feed(r.slice(started + 1, sub + 1));
    expect(again.tr.list()[0].state).toBe('running');
    again.feed(r.slice(sub + 1));
    expect(again.tr.list()).toMatchObject([{ state: 'done' }]);
    expect(again.ended).toHaveLength(1);
  });

  it('an agent the tracker knows nothing about gets a dispatch of its own (the SendMessage id), then ends', () => {
    const { tr, feed, ended } = make();
    const r = events('dispatch-resume-restart.jsonl');
    const started = r.findIndex((e) => e.kind === 'task-started');
    const sub = r.findIndex((e) => e.kind === 'sub-activity');
    feed(r.slice(0, started + 1));
    expect(tr.list()).toMatchObject([{ id: 'toolu_01Ij2kL4mN6oP8qR0sT2uV4w', agent: 'max', departmentId: 'engineering', name: 'Max', description: 'Fix the build', background: true, state: 'running', agentId: AGENT_ID, endedAt: null }]);
    expect(tr.list()[0].by).toBeUndefined();
    const at = tr.list()[0].lastActivityAt;
    // the sub-agent line names the ORIGINAL Agent call: the agent id finds the dispatch
    feed(r.slice(started + 1, sub + 1));
    expect(tr.list()).toHaveLength(1);
    expect(tr.list()[0].lastActivityAt > at).toBe(true);
    feed(r.slice(sub + 1));
    expect(tr.list()).toMatchObject([{ state: 'done' }]);
    expect(ended).toHaveLength(1);
  });

  it('an unknown agent that is no department is named by its agent type and sends no onEnded', () => {
    const { tr, feed, ended } = make([]);
    feed(events('dispatch-resume-restart.jsonl'));
    expect(tr.list()).toMatchObject([{ agent: 'max', departmentId: null, name: 'max', state: 'done' }]);
    expect(ended).toHaveLength(0);
  });

  it('a task_started with an unknown tool_use_id and no SendMessage seen is ignored', () => {
    const { tr, feed } = make();
    feed([taskStarted('toolu_nobody', 'ag-x', true)]);
    expect(tr.list()).toEqual([]);
    // a SendMessage of another thread does not license it either
    feed([sendMessage('S9')]);
    feed([taskStarted('S9', 'ag-x', true)], { threadId: 'tab:t1', departmentId: 'engineering', name: 'Max' });
    expect(tr.list()).toEqual([]);
    // and a resume needs an agent type
    feed([taskStarted('S9', 'ag-x', true, { agent: '' })]);
    expect(tr.list()).toEqual([]);
  });

  it('sub-activity with only the agent id bumps lastActivityAt; an unknown agent id changes nothing', () => {
    const { tr, feed, changes, clock } = make();
    feed([start('a'), taskStarted('a', 'ag-a')]);
    const before = tr.list()[0].lastActivityAt;
    const n = changes.length;
    clock.advance(1500);
    tr.handle({ kind: 'sub-activity', parentToolUseId: 'toolu_other', agentId: 'ag-a' });
    expect(tr.list()[0].lastActivityAt > before).toBe(true);
    expect(changes).toHaveLength(n + 1);
    clock.advance(1500);
    tr.handle({ kind: 'sub-activity', parentToolUseId: 'toolu_other', agentId: 'ag-zzz' });
    tr.handle({ kind: 'sub-activity', parentToolUseId: 'toolu_other' });
    expect(changes).toHaveLength(n + 1);
  });

  it('a dispatch saved without agentId or by still loads, and keeps none', () => {
    const file = path.join(dir, 'dispatches.json');
    fs.writeFileSync(file, JSON.stringify([{ id: 'old', agent: 'max', departmentId: 'engineering', name: 'Max', description: 'x', background: false, state: 'done', startedAt: '2026-11-01T10:00:00.000Z', lastActivityAt: '2026-11-01T10:00:05.000Z', endedAt: '2026-11-01T10:00:09.000Z' }]));
    const { tr } = make();
    expect(tr.list()).toHaveLength(1);
    expect(tr.list()[0]).not.toHaveProperty('agentId');
    expect(tr.list()[0]).not.toHaveProperty('by');
    expect(tr.list()[0].state).toBe('done');
  });
});

describe('department chat dispatches', () => {
  const maxTab: DispatchBy = { threadId: 'tab:t1', departmentId: 'engineering', name: 'Max' };
  const otherTab: DispatchBy = { threadId: 'tab:t2', departmentId: null, name: 'Nina' };

  it('a tab stream gives "Max → worker" running, then done, attributed to the tab; no onEnded', () => {
    const { tr, feed, ended } = make();
    const evs = events('dispatch-tab.jsonl');
    const taskStart = evs.findIndex((e) => e.kind === 'task-started');
    feed(evs.slice(0, taskStart + 1), maxTab);
    expect(tr.list()).toMatchObject([{ agent: 'worker', departmentId: null, name: 'Max → worker', description: 'Check the docs', background: false, state: 'running', by: maxTab }]);
    const end = evs.findIndex((e) => e.kind === 'task-ended');
    feed(evs.slice(taskStart + 1, end), maxTab);
    expect(tr.list()[0].state).toBe('running');
    feed(evs.slice(end), maxTab);
    expect(tr.list().map((d) => [d.agent, d.name, d.state, d.background])).toEqual([
      ['worker', 'Max → worker', 'done', false],
      ['reader', 'Max → reader', 'done', true],
    ]);
    expect(tr.list().every((d) => d.by?.threadId === 'tab:t1')).toBe(true);
    expect(ended).toHaveLength(0);
  });

  it('a tab dispatch to a department agent keeps that department as target and still sends no onEnded', () => {
    const { tr, feed, ended } = make();
    feed([start('x', {}, 'max'), taskStarted('x', 'ag-x'), { kind: 'task-ended', toolUseId: 'x', taskId: 'ag-x', status: 'completed', notification: true, topLevel: true, background: false }], otherTab);
    expect(tr.list()).toMatchObject([{ departmentId: 'engineering', name: 'Nina → max', state: 'done', by: otherTab }]);
    expect(ended).toHaveLength(0);
  });

  it('a result and a process exit touch only their own thread', () => {
    const { tr, feed } = make();
    feed([start('c')]); // the chief of staff's, foreground
    feed([start('w'), start('wb', { run_in_background: true })], maxTab);
    feed([start('n')], otherTab);
    tr.handle(resultEv); // the chief of staff's turn is over
    expect(tr.list().map((d) => [d.id, d.state])).toEqual([['c', 'unknown'], ['w', 'running'], ['wb', 'running'], ['n', 'running']]);
    tr.handle(resultEv, maxTab);
    expect(tr.list().map((d) => [d.id, d.state])).toEqual([['c', 'unknown'], ['w', 'unknown'], ['wb', 'running'], ['n', 'running']]);
    tr.sessionExited('tab:t1');
    expect(tr.list().map((d) => [d.id, d.state])).toEqual([['c', 'unknown'], ['w', 'unknown'], ['wb', 'unknown'], ['n', 'running']]);
    tr.sessionExited(); // the chief of staff's
    expect(tr.list().find((d) => d.id === 'n')?.state).toBe('running');
    tr.sessionExited('tab:t2');
    expect(tr.list().find((d) => d.id === 'n')?.state).toBe('unknown');
  });

  it('lookups are per thread: the same call id in two threads is two dispatches', () => {
    const { tr, feed } = make();
    feed([start('same'), taskStarted('same', 'ag-1', true)]);
    feed([start('same'), taskStarted('same', 'ag-2', true)], maxTab);
    expect(tr.list()).toHaveLength(2);
    feed([{ kind: 'tool-result', id: 'same', isError: true, async: false }], maxTab);
    expect(tr.list().map((d) => [d.by?.threadId ?? 'cos', d.state])).toEqual([['cos', 'running'], ['tab:t1', 'failed']]);
    feed([{ kind: 'task-ended', toolUseId: null, taskId: 'ag-1', status: 'completed', notification: false, topLevel: true, background: true }], maxTab);
    expect(tr.list()[0].state).toBe('running');
    feed([{ kind: 'task-ended', toolUseId: null, taskId: 'ag-1', status: 'completed', notification: false, topLevel: true, background: true }]);
    expect(tr.list()[0].state).toBe('done');
  });

  it('a SendMessage resume inside a tab revives that tab dispatch, and creates one for an unknown agent', () => {
    const { tr, feed, ended } = make();
    feed([start('a', { run_in_background: true }, 'worker'), taskStarted('a', 'ag-a', true), { kind: 'task-ended', toolUseId: 'a', taskId: 'ag-a', status: 'completed', notification: true, topLevel: true, background: true }], maxTab);
    expect(tr.list()[0].state).toBe('done');
    feed([sendMessage('S', 'ag-a'), taskStarted('S', 'ag-a', true, { agent: 'worker' })], maxTab);
    expect(tr.list()).toMatchObject([{ id: 'a', state: 'running', by: maxTab }]);
    feed([sendMessage('S2', 'ag-new'), taskStarted('S2', 'ag-new', true, { agent: 'reader', description: 'Read it' })], maxTab);
    expect(tr.list()[1]).toMatchObject({ id: 'S2', name: 'Max → reader', agent: 'reader', description: 'Read it', state: 'running', by: maxTab, agentId: 'ag-new' });
    expect(ended).toHaveLength(0);
  });

  it('hasRunningBackground asks per thread; running() and stopRunning() stay org-wide', () => {
    const { tr, feed, clock } = make();
    feed([start('c')]);
    feed([start('wb', { run_in_background: true }, 'reader')], maxTab);
    expect(tr.hasRunningBackground()).toBe(true);
    expect(tr.hasRunningBackground('tab:t1')).toBe(true);
    expect(tr.hasRunningBackground('tab:t2')).toBe(false);
    expect(tr.hasRunningBackground('cos')).toBe(false);
    expect(tr.running().map((d) => d.id)).toEqual(['c', 'wb']);
    clock.advance(16 * 60_000);
    expect(tr.hasRunningBackground('tab:t1')).toBe(false); // silent for too long
    expect(tr.hasRunningBackground('tab:t1', 60 * 60_000)).toBe(true);
    expect(tr.hasRunningBackground('tab:t1', Infinity)).toBe(true); // however long it has been silent
    const stopped = tr.stopRunning();
    expect(stopped.map((d) => [d.id, d.state, d.by?.threadId])).toEqual([['c', 'stopped', undefined], ['wb', 'stopped', 'tab:t1']]);
  });

  it('dropThread stops what ran in the thread, then removes all of its dispatches; the others stay', () => {
    const { tr, feed, changes, ended, file } = make();
    feed([start('c')]);
    feed([start('w'), start('d'), { kind: 'tool-result', id: 'd', isError: false, async: false }], maxTab);
    feed([start('n')], otherTab);
    const n = changes.length;
    const stopped = tr.dropThread('tab:t1');
    expect(stopped.map((d) => [d.id, d.state])).toEqual([['w', 'stopped']]);
    expect(stopped[0].endedAt).not.toBeNull();
    expect(tr.list().map((d) => d.id)).toEqual(['c', 'n']);
    expect(changes).toHaveLength(n + 1);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).map((d: Dispatch) => d.id)).toEqual(['c', 'n']);
    expect(ended).toHaveLength(0);
    expect(tr.dropThread('tab:t1')).toEqual([]);
    expect(changes).toHaveLength(n + 1);
    // the dropped thread's call ids are free again
    feed([start('w')], maxTab);
    expect(tr.list().map((d) => d.id)).toEqual(['c', 'n', 'w']);
  });

  it('`by` is kept in the file and read back (loaded running ones are unknown); a malformed one is dropped', () => {
    const { feed, file } = make();
    feed([start('w', {}, 'worker'), taskStarted('w', 'ag-w')], maxTab);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))[0].by).toEqual(maxTab);
    const again = make();
    expect(again.tr.list()).toMatchObject([{ id: 'w', state: 'unknown', by: maxTab, agentId: 'ag-w' }]);
    // the loaded dispatch still belongs to its tab: a resume in that tab revives it, in the chief of staff thread it does not
    again.feed([sendMessage('S', 'ag-w'), taskStarted('S', 'ag-w', true, { agent: 'worker' })]);
    expect(again.tr.list().map((d) => [d.id, d.state, d.by?.threadId])).toEqual([['w', 'unknown', 'tab:t1'], ['S', 'running', undefined]]);
    again.feed([sendMessage('S2', 'ag-w'), taskStarted('S2', 'ag-w', true, { agent: 'worker' })], maxTab);
    expect(again.tr.list().find((d) => d.id === 'w')?.state).toBe('running');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw[0].by = { threadId: 'tab:t1', departmentId: 7 };
    raw.push({ ...raw[0], id: 'k', by: { threadId: 'tab:t3', departmentId: null, name: 'Nina' } });
    fs.writeFileSync(file, JSON.stringify(raw));
    const bad = make();
    expect(bad.tr.list().find((d) => d.id === 'w')).not.toHaveProperty('by');
    expect(bad.tr.list().find((d) => d.id === 'k')?.by).toEqual({ threadId: 'tab:t3', departmentId: null, name: 'Nina' });
  });
});

describe('latest progress line', () => {
  it('comes from a sub-agent tool call only, never from Claude Code text, and is not saved; dropped at the end', () => {
    const { tr, feed, file } = make();
    feed([start('t1', { description: 'Read the code' }, 'reader'), taskStarted('t1', 'a1', true, { agent: 'reader' })]);
    expect(tr.list()[0].latest).toBeUndefined();
    feed([{ kind: 'sub-tool-use', parentToolUseId: 't1', name: 'Read', input: { file_path: '/x/y/notes.md', secret: 'never stored' } }]);
    expect(tr.list()[0].latest).toBe('Reading notes.md');
    const before = tr.list()[0].lastActivityAt;
    feed([{ kind: 'task-progress', toolUseId: 't1', description: 'Running TOKEN=abc npm test' }, { kind: 'nested-activity', taskId: 'a1', description: 'TOKEN=abc npm test' }]);
    expect(tr.list()[0].latest).toBe('Reading notes.md');
    expect(tr.list()[0].lastActivityAt > before).toBe(true);
    feed([{ kind: 'sub-tool-use', parentToolUseId: 't1', name: 'mcp__coa__permission_prompt', input: {} }]);
    expect(tr.list()[0].latest).toBe('Reading notes.md');
    feed([{ kind: 'sub-tool-use', parentToolUseId: 'other', name: 'Read', input: { file_path: 'z.md' } }]);
    expect(tr.list()[0].latest).toBe('Reading notes.md');
    const saved = fs.readFileSync(file, 'utf8');
    for (const never of ['never stored', 'latest', 'Reading notes.md', 'TOKEN']) expect(saved).not.toContain(never);
    feed([{ kind: 'task-ended', toolUseId: 't1', taskId: 'a1', status: 'completed', notification: true, topLevel: true, background: true }]);
    expect(tr.list()[0]).toMatchObject({ state: 'done' });
    expect(tr.list()[0].latest).toBeUndefined();
  });
  it('a helper that runs a command with a path and a token shows nothing of it, in memory or in the file', () => {
    const { tr, feed, file } = make();
    const command = 'cd /Users/x/y && TOKEN=abc npm test';
    feed([
      start('a', { run_in_background: true }), taskStarted('a', 'P', true),
      { kind: 'nested-started', taskId: 'h', parentTaskId: 'P', toolUseId: 'c', agent: 'max-worker', description: 'Run the tests', background: false },
      { kind: 'sub-tool-use', parentToolUseId: 'c', id: 'b', name: 'Bash', input: { command, description: command } },
      { kind: 'task-progress', toolUseId: 'c', taskId: 'h', description: `Running ${command}` },
      { kind: 'nested-activity', taskId: 'h', description: command },
    ]);
    expect(tr.list()[0].helpers![0].latest).toBe('Running the tests');
    for (const text of [JSON.stringify(tr.list()), fs.readFileSync(file, 'utf8')]) for (const never of ['/Users', 'TOKEN', 'abc', 'npm']) expect(text).not.toContain(never);
  });
  it('an earlier file with a saved step is written again without it as soon as it loads', () => {
    const { file } = make();
    fs.writeFileSync(file, JSON.stringify([{ id: 'x', agent: 'reader', departmentId: null, name: 'reader', description: 'd', background: true, state: 'done', startedAt: '2026-11-18T09:00:00.000Z', lastActivityAt: '2026-11-18T09:00:00.000Z', endedAt: null, latest: 'TOKEN=abc npm test' }]));
    new DispatchTracker({ file, departments: () => DEPTS, onChange: () => undefined, onEnded: () => undefined });
    const saved = fs.readFileSync(file, 'utf8');
    expect(saved).not.toContain('latest');
    expect(saved).not.toContain('TOKEN');
    expect(JSON.parse(saved)).toMatchObject([{ id: 'x', state: 'done' }]);
  });
  it('a top level sub-agent has its model from the call or the agent file at once, and keeps it beside the first answer', () => {
    const { tr, feed } = make(DEPTS, (agent) => (agent === 'worker' ? 'sonnet' : null));
    feed([start('w', {}, 'worker'), start('c', { model: 'haiku' }, 'reader'), start('n', {}, 'reader')]);
    expect(tr.list().map((d) => d.model)).toEqual(['sonnet', 'haiku', undefined]);
    feed([{ kind: 'sub-activity', parentToolUseId: 'w', model: 'claude-sonnet-5-5' }, { kind: 'sub-activity', parentToolUseId: 'w', model: 'claude-opus-5-5' }]);
    expect(tr.list()[0]).toMatchObject({ model: 'sonnet', modelId: 'claude-sonnet-5-5' });
  });
  it('a resumed agent keeps the model it was asked to use, also after it left the list', () => {
    for (const ack of [false, true]) {
      fs.rmSync(path.join(dir, 'dispatches.json'), { force: true });
      const { tr, feed } = make();
      feed([start('a', { model: 'haiku' }, 'reader'), taskStarted('a', 'ag', true, { agent: 'reader' }), { kind: 'task-ended', toolUseId: 'a', taskId: 'ag', status: 'completed', notification: true, topLevel: true, background: true }]);
      if (ack) tr.ack(['a']);
      feed([sendMessage('S', 'ag'), taskStarted('S', 'ag', true, { agent: 'reader' })]);
      expect(tr.list()[0]).toMatchObject({ state: 'running', model: 'haiku' });
    }
  });
  it('an older dispatches.json without latest still loads, and a saved latest is not read back', () => {
    const { file } = make();
    fs.writeFileSync(file, JSON.stringify([{ id: 'x', agent: 'reader', departmentId: null, name: 'reader', description: 'd', background: true, state: 'running', startedAt: '2026-11-18T09:00:00.000Z', lastActivityAt: '2026-11-18T09:00:00.000Z', endedAt: null, latest: 'stale' }]));
    const tr = new DispatchTracker({ file, departments: () => DEPTS, onChange: () => undefined, onEnded: () => undefined });
    expect(tr.list()).toMatchObject([{ id: 'x', state: 'unknown' }]);
    expect(tr.list()[0].latest).toBeUndefined();
  });
});

describe('endedNotificationText', () => {
  it('names who and how it ended, never the task description (a notification can show on a locked screen)', () => {
    expect(endedNotificationText({ name: 'Max', state: 'done' })).toBe('Max finished');
    expect(endedNotificationText({ name: 'Max', state: 'failed' })).toBe('Max failed');
    expect(endedNotificationText({ name: 'Max', state: 'stopped' })).toBe('Max stopped');
  });
});

describe('helpers (sub-agents of a dispatched agent)', () => {
  const nested = (taskId: string, toolUseId: string, over: Partial<Extract<ClaudeEvent, { kind: 'nested-started' }>> = {}): ClaudeEvent => ({ kind: 'nested-started', taskId, parentTaskId: 'P', toolUseId, agent: 'builder-reader', description: 'Read', background: false, runId: `run-${toolUseId}`, ...over });
  const ends = (taskId: string, toolUseId: string | null, runId?: string): ClaudeEvent => ({ kind: 'task-ended', toolUseId, taskId, status: 'completed', notification: toolUseId !== null, topLevel: false, background: false, ...(runId ? { runId } : {}) });
  const subUse = (parentToolUseId: string, id: string, name: string, input: unknown): ClaudeEvent => ({ kind: 'sub-tool-use', parentToolUseId, id, name, input });
  /** A running background dispatch `a` of task `P`, in a tracker with no saved list. */
  const launched = (depts = DEPTS, agentModel?: (agent: string) => string | null) => {
    fs.rmSync(path.join(dir, 'dispatches.json'), { force: true });
    const m = make(depts, agentModel);
    m.feed([start('a', { run_in_background: true }), taskStarted('a', 'P', true)]);
    return m;
  };
  const helpers = (tr: DispatchTracker) => tr.list()[0].helpers ?? [];
  const until = (evs: ClaudeEvent[], test: (e: ClaudeEvent) => boolean, nth = 1) => {
    let seen = 0;
    return evs.findIndex((e) => test(e) && ++seen === nth) + 1;
  };

  it('recorded: two parallel helpers, told apart by their task, gone when they end; progress text is never their step', () => {
    const { tr, feed, ended } = make([{ id: 'engineering', agent: 'builder', persona: 'Max' }]);
    const evs = events('dispatch-nested.jsonl');
    const stepped = until(evs, (e) => e.kind === 'task-progress' && e.taskId === 'agent03' && /w1/.test(e.description ?? ''));
    feed(evs.slice(0, stepped));
    expect(helpers(tr)).toMatchObject([
      { id: 'agent02', agent: 'builder-reader', description: 'Read job', background: false },
      { id: 'agent03', agent: 'builder-worker', description: 'Work job', background: false },
    ]);
    for (const h of helpers(tr)) expect(h).not.toHaveProperty('latest');
    expect(tr.list()[0].modelId).toBe('claude-haiku-5-5');
    expect(tr.list()).toHaveLength(1);
    const firstEnd = until(evs, (e) => e.kind === 'task-ended' && e.taskId === 'agent02');
    feed(evs.slice(stepped, firstEnd));
    expect(helpers(tr).map((h) => h.id)).toEqual(['agent03']);
    const firstDone = until(evs, (e) => e.kind === 'background-tasks' && e.taskIds.length === 0);
    feed(evs.slice(firstEnd, firstDone));
    expect(tr.list()[0]).toMatchObject({ state: 'done' });
    expect(tr.list()[0]).not.toHaveProperty('helpers');
    expect(ended).toHaveLength(1);
  });

  it('recorded: a resumed agent runs again, and its background helper outlives it until its own end', () => {
    const { tr, feed, ended } = make([{ id: 'engineering', agent: 'builder', persona: 'Max' }]);
    const evs = events('dispatch-nested.jsonl');
    const resumed = until(evs, (e) => e.kind === 'task-started', 2);
    feed(evs.slice(0, resumed));
    expect(tr.list()).toMatchObject([{ id: 'toolu_n01', state: 'running', background: true }]);
    const parentEnd = until(evs, (e) => e.kind === 'task-ended' && e.taskId === 'agent01' && e.runId === 'run10' && e.notification);
    feed(evs.slice(resumed, parentEnd));
    expect(tr.list()).toMatchObject([{ state: 'done', helpers: [{ id: 'agent04', agent: 'builder-worker', background: true }] }]);
    expect(ended).toHaveLength(2);
    expect(ended[1].helpers).toHaveLength(1);
    expect(tr.hasRunningBackground()).toBe(true);
    tr.ack(['toolu_n01']);
    expect(tr.list()).toHaveLength(1);
    const first = until(evs, (e) => e.kind === 'task-progress' && /x1/.test(e.description ?? ''));
    feed(evs.slice(parentEnd, first));
    expect(helpers(tr)[0].latest).toBe('Sleep 4 seconds then echo x1');
    const step = until(evs, (e) => e.kind === 'task-progress' && /x2/.test(e.description ?? ''));
    feed(evs.slice(first, step));
    expect(helpers(tr)[0].latest).toBe('Sleep 4 seconds then echo x2');
    expect(helpers(tr)[0].modelId).toBe('claude-haiku-5-5');
    feed(evs.slice(step));
    expect(tr.list()[0]).not.toHaveProperty('helpers');
    expect(tr.hasRunningBackground()).toBe(false);
    tr.ack(['toolu_n01']);
    expect(tr.list()).toEqual([]);
  });

  it('recorded: a foreground agent resumed, resuming its own finished helper, which outlives it', () => {
    const { tr, feed } = make([{ id: 'engineering', agent: 'builder', persona: 'Max' }]);
    const evs = events('dispatch-nested-resume.jsonl');
    const firstDone = until(evs, (e) => e.kind === 'result');
    feed(evs.slice(0, firstDone));
    expect(tr.list()).toMatchObject([{ state: 'done', background: false }]);
    expect(tr.list()[0]).not.toHaveProperty('helpers');
    const turnDone = until(evs, (e) => e.kind === 'result', 2);
    feed(evs.slice(firstDone, turnDone));
    expect(tr.list()).toMatchObject([{ state: 'running', background: true }]);
    // the sub-agent's SendMessage answer does not remove the helper it just resumed
    const answered = until(evs, (e) => e.kind === 'sub-tool-result' && e.id === 'toolu_n04');
    feed(evs.slice(turnDone, answered));
    expect(helpers(tr)).toMatchObject([{ id: 'agent02', background: true }]);
    const parentEnd = until(evs, (e) => e.kind === 'task-ended' && e.runId === 'run03' && e.notification);
    feed(evs.slice(answered, parentEnd));
    expect(tr.list()).toMatchObject([{ state: 'done', helpers: [{ id: 'agent02', latest: 'Sleep 6 seconds then echo z1' }] }]);
    feed(evs.slice(parentEnd));
    expect(tr.list()[0]).not.toHaveProperty('helpers');
  });

  it('model: the call input, else the agent file, and beside it the id of the first answer; inherit and synthetic give none', () => {
    const { tr, feed } = launched(DEPTS, (agent) => (agent === 'filed' ? 'opus' : agent === 'same' ? 'inherit' : null));
    feed([subUse('a', 'c1', 'Agent', { subagent_type: 'filed', model: 'haiku' })]);
    feed([nested('h1', 'c1', { agent: 'filed' }), nested('h2', 'c2', { agent: 'filed' }), nested('h3', 'c3', { agent: 'same' }), nested('h4', 'c4', { agent: 'none' })]);
    expect(helpers(tr).map((h) => h.model)).toEqual(['haiku', 'opus', undefined, undefined]);
    feed([{ kind: 'sub-activity', parentToolUseId: 'c1', agentId: 'h1', model: 'claude-full-1' }, { kind: 'sub-activity', parentToolUseId: 'c2', agentId: 'h2', model: '<synthetic>' }]);
    expect(helpers(tr).map((h) => [h.model, h.modelId])).toEqual([['haiku', 'claude-full-1'], ['opus', undefined], [undefined, undefined], [undefined, undefined]]);
    expect(tr.list()[0].modelId).toBeUndefined();
    feed([{ kind: 'sub-activity', parentToolUseId: 'a', agentId: 'P', model: 'claude-own-1' }, { kind: 'sub-activity', parentToolUseId: 'a', model: '<synthetic>' }]);
    expect(tr.list()[0].modelId).toBe('claude-own-1');
  });

  it('a helper with no end event leaves by its call result, the background list, its agent ending or the process ending', () => {
    const byResult = launched();
    byResult.feed([nested('h1', 'c1'), nested('h2', 'c2', { background: true })]);
    byResult.feed([{ kind: 'sub-tool-result', parentToolUseId: 'a', id: 'c2', isError: false, async: true }]);
    expect(helpers(byResult.tr)).toHaveLength(2);
    byResult.feed([{ kind: 'sub-tool-result', parentToolUseId: 'a', id: 'c1', isError: false, async: false }]);
    expect(helpers(byResult.tr).map((h) => h.id)).toEqual(['h2']);

    const byList = launched();
    byList.feed([nested('h1', 'c1'), nested('h2', 'c2', { background: true })]);
    byList.feed([{ kind: 'background-tasks', taskIds: ['P'] }]);
    expect(helpers(byList.tr).map((h) => h.id)).toEqual(['h1']);

    const byParent = launched();
    byParent.feed([nested('h1', 'c1'), nested('h2', 'c2', { background: true }), { kind: 'task-ended', toolUseId: 'a', taskId: 'P', status: 'completed', notification: true, topLevel: true, background: true }]);
    expect(helpers(byParent.tr).map((h) => h.id)).toEqual(['h2']);

    for (const stop of [(t: DispatchTracker) => t.sessionExited(), (t: DispatchTracker) => void t.stopRunning()]) {
      const m = launched();
      m.feed([nested('h2', 'c2', { background: true }), { kind: 'task-ended', toolUseId: 'a', taskId: 'P', status: 'completed', notification: true, topLevel: true, background: true }]);
      stop(m.tr);
      expect(m.tr.list()[0]).toMatchObject({ state: 'done' });
      expect(m.tr.list()[0]).not.toHaveProperty('helpers');
    }
  });

  it('a result that turns a foreground agent unknown drops its foreground helpers; dropThread drops everything', () => {
    const { tr, feed } = make();
    feed([start('a'), taskStarted('a', 'P'), nested('h1', 'c1'), resultEv]);
    expect(tr.list()[0].state).toBe('unknown');
    expect(tr.list()[0]).not.toHaveProperty('helpers');
    const owner = { threadId: 'tab:t1', departmentId: 'engineering', name: 'Max' };
    feed([start('b', { run_in_background: true }), taskStarted('b', 'Q', true), nested('h2', 'c2', { parentTaskId: 'Q' })], owner);
    expect(tr.dropThread('tab:t1')[0]).not.toHaveProperty('helpers');
  });

  it('a resumed helper replaces its entry, keeps matching its first call id, and ignores the end of its earlier run', () => {
    const { tr, feed } = launched();
    feed([nested('h1', 'c1'), ends('h1', 'c1', 'run-c1')]);
    expect(helpers(tr)).toEqual([]);
    feed([subUse('a', 's1', 'SendMessage', { to: 'h1' }), nested('h1', 's1', { background: true }), nested('h1', 's1', { background: true })]);
    expect(helpers(tr)).toHaveLength(1);
    feed([ends('h1', 'c1', 'run-c1'), ends('h1', null, 'run-c1')]);
    expect(helpers(tr)).toHaveLength(1);
    feed([subUse('c1', 'b1', 'Read', { file_path: 'a.md' })]);
    expect(helpers(tr)[0].latest).toBeTruthy();
    feed([ends('h1', null, 'run-s1')]);
    expect(helpers(tr)).toEqual([]);
  });

  it('a third level is not listed, it only shows its helper at work; an unknown parent is ignored', () => {
    const { tr, feed } = launched();
    feed([nested('h1', 'c1'), nested('x', 'cx', { parentTaskId: 'nobody' })]);
    const at = helpers(tr)[0].lastActivityAt;
    feed([nested('h9', 'c9', { parentTaskId: 'h1' }), { kind: 'nested-activity', taskId: 'h9', description: 'Listing files' }]);
    feed([{ kind: 'task-progress', toolUseId: 'c9', taskId: 'h9', description: 'Deep work' }, ends('h9', 'c9', 'run-c9')]);
    expect(helpers(tr).map((h) => h.id)).toEqual(['h1']);
    expect(helpers(tr)[0].lastActivityAt > at).toBe(true);
    expect(helpers(tr)[0]).not.toHaveProperty('latest');
  });

  it('any helper event refreshes its agent, never the agent latest line; a silent background helper stops holding', () => {
    const { tr, feed, clock } = launched();
    feed([nested('h1', 'c1', { background: true })]);
    clock.advance(HOLD_STALE_MS - 1000);
    feed([{ kind: 'sub-tool-use', parentToolUseId: 'c1', id: 'b1', name: 'Bash', input: { command: 'npm test' } }]);
    expect(tr.list()[0].lastActivityAt).toBe(helpers(tr)[0].lastActivityAt);
    expect(tr.list()[0]).not.toHaveProperty('latest');
    expect(helpers(tr)[0].latest).toBe('Running the tests');
    feed([{ kind: 'task-ended', toolUseId: 'a', taskId: 'P', status: 'completed', notification: true, topLevel: true, background: true }]);
    expect(tr.hasRunningBackground()).toBe(true);
    clock.advance(HOLD_STALE_MS);
    expect(tr.hasRunningBackground()).toBe(false);
  });

  it('a new step is told within the same second, a sign of life alone is not; copies share no helper array', () => {
    const { tr, changes, clock } = launched();
    tr.handle(nested('h1', 'c1'));
    const n = changes.length;
    clock.advance(100);
    const read = (id: string, parent: string, file: string): ClaudeEvent => ({ kind: 'sub-tool-use', parentToolUseId: parent, id, name: 'Read', input: { file_path: file } });
    tr.handle(read('r0', 'a', 'plan.md'));
    tr.handle(read('r1', 'c1', 'a.md'));
    expect(changes).toHaveLength(n + 2);
    tr.handle(read('r2', 'c1', 'a.md'));
    tr.handle({ kind: 'task-progress', toolUseId: 'c1', taskId: 'h1', description: 'Still reading' });
    expect(changes).toHaveLength(n + 2);
    const copy = tr.list()[0].helpers!;
    copy[0].latest = 'changed';
    copy.pop();
    tr.running()[0].helpers!.pop();
    expect(helpers(tr)).toMatchObject([{ latest: 'Reading a.md' }]);
    expect(changes[changes.length - 1][0].helpers).toHaveLength(1);
  });

  it('helpers are not read back from the file; the agent model is', () => {
    const { tr, feed, file } = launched();
    feed([{ kind: 'sub-activity', parentToolUseId: 'a', model: 'claude-own-1' }, nested('h1', 'c1', { background: true })]);
    expect(tr.list()[0].helpers).toHaveLength(1);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('helpers');
    const again = make().tr.list()[0];
    expect(again).not.toHaveProperty('helpers');
    expect(again.modelId).toBe('claude-own-1');
  });
});

describe('a resumed agent stays running', () => {
  const end = (toolUseId: string | null, runId?: string): ClaudeEvent => ({ kind: 'task-ended', toolUseId, taskId: 'P', status: 'completed', notification: toolUseId !== null, topLevel: true, background: true, ...(runId ? { runId } : {}) });
  const run = (toolUseId: string, runId?: string): ClaudeEvent => ({ kind: 'task-started', toolUseId, taskId: 'P', agent: 'max', description: 'Do it', background: false, ...(runId ? { runId } : {}) });
  const resumed = (withRunIds: boolean, ack = false) => {
    fs.rmSync(path.join(dir, 'dispatches.json'), { force: true });
    const m = make();
    m.feed([start('a'), run('a', withRunIds ? 'r1' : undefined), end('a', withRunIds ? 'r1' : undefined)]);
    if (ack) m.tr.ack(['a']);
    m.feed([sendMessage('S', 'P'), run('S', withRunIds ? 'r2' : undefined), resultEv]);
    return m;
  };

  it('as a background one, acked or not, whatever is_backgrounded says', () => {
    expect(resumed(true).tr.list()).toMatchObject([{ id: 'a', state: 'running', background: true }]);
    expect(resumed(true, true).tr.list()).toMatchObject([{ id: 'S', state: 'running', background: true }]);
  });

  it('a late end of the earlier run is ignored, with run ids and without (older Claude Code)', () => {
    for (const ids of [true, false]) {
      for (const ack of [false, true]) {
        const { tr, feed } = resumed(ids, ack);
        feed([end('a', ids ? 'r1' : undefined), ...(ids ? [end(null, 'r1')] : [])]);
        expect(tr.list()[0].state).toBe('running');
        feed([end('S', ids ? 'r2' : undefined)]);
        expect(tr.list()[0].state).toBe('done');
      }
    }
  });

  it('a progress line that names the SendMessage call finds it by task id', () => {
    const { tr, feed } = resumed(true);
    const before = tr.list()[0].lastActivityAt;
    feed([{ kind: 'task-progress', toolUseId: 'S', taskId: 'P', description: 'Back at work' }]);
    expect(tr.list()[0].lastActivityAt > before).toBe(true);
    expect(tr.list()[0]).not.toHaveProperty('latest');
  });
});
