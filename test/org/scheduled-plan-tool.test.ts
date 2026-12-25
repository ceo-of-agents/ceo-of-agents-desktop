// The chief of staff's scheduled-task tool: which chat gets it, and what the app does with what it is given. Nothing is
// created and no process starts. All data is invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegisterOptions } from '../../src/main/claude/permissions';
import { APP_SESSION_PROMPT, SCHEDULED_COS_PROMPT, SCHEDULED_DEPARTMENT_PROMPT } from '../../src/main/config';
import { proposeTask, type ProposeHost } from '../../src/main/scheduled/propose';
import { ScheduledTasks } from '../../src/main/scheduled/service';
import type { ScheduledConnectorState, ScheduledPlanCard, ScheduledPlanResult } from '../../src/shared/scheduled-plan';
import { OrgSession, type OrgSessionDeps } from '../../src/main/org/org-session';
import type { AppEvent, Settings } from '../../src/shared/types';

vi.mock('../../src/main/system/prereqs', () => ({ checkPrereqs: vi.fn() }));

import { OrgManager, type OrgManagerDeps } from '../../src/main/org/org-manager';

const TOOL = 'mcp__coa__propose_scheduled_task';
const ORG_YAML = `org:
  id: T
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

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-plan-')));
  hq = path.join(root, 'hq');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(hq, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(hq, 'org.yaml'), ORG_YAML);
  fs.writeFileSync(path.join(hq, 'CLAUDE.md'), CLAUDE_MD);
  fs.writeFileSync(path.join(hq, '.claude', 'agents', 'max.md'), '---\nname: max\ndescription: Engineering\ntools: Read\n---\nYou are Max.\n');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('the chats', () => {
  function chats(planTask?: OrgSessionDeps['planTask'], permissionMode: Settings['permissionMode'] = 'default') {
    const registered: RegisterOptions[] = [];
    const org = new OrgSession('o1', hq, data, {
      claudePath: () => 'claude',
      settings: () => ({ permissionMode, effort: 'medium', cosModel: 'opus' }) as Settings,
      broker: { register: (_key: string, o: RegisterOptions) => (registered.push(o), '{}'), unregister: () => undefined } as never,
      serverScript: 'server.js',
      nodePath: process.execPath,
      canStart: () => null,
      emit: () => undefined,
      planTask,
    });
    const start = (threadId: string, agent: string | null) => {
      const args: string[] = (org as any).makeSession(threadId, null, agent).args; // eslint-disable-line @typescript-eslint/no-explicit-any
      const allowed = args.slice(args.indexOf('--allowedTools') + 1);
      const settings = JSON.parse(args[args.indexOf('--settings') + 1]) as { permissions?: { ask?: string[] } };
      return { ask: settings.permissions?.ask, scheduledChat: registered.at(-1)!.scheduledChat, prompt: args[args.indexOf('--append-system-prompt') + 1], allowed: allowed.slice(0, allowed.findIndex((a) => a.startsWith('--'))), onPlan: registered.at(-1)!.onPlan };
    };
    const pending = (threadId: string, agent: string | null): boolean => (org as any).runPending(threadId, agent); // eslint-disable-line @typescript-eslint/no-explicit-any
    return { start, pending };
  }
  const planTask = async () => ({ ok: true, message: 'Shown.' });

  it('gives the tool, its allow rule and its sentence to the chief of staff only', () => {
    const { start, pending } = chats(planTask);
    const cos = start('cos', null);
    expect(cos.onPlan).toBe(planTask);
    expect(cos.allowed).toContain(TOOL);
    expect(cos.prompt).toBe(`${APP_SESSION_PROMPT} ${SCHEDULED_COS_PROMPT}`);
    const max = start('tab:1', 'max');
    expect(max.onPlan).toBeUndefined();
    expect(max.allowed).not.toContain(TOOL);
    expect(max.prompt).toBe(`${APP_SESSION_PROMPT} ${SCHEDULED_DEPARTMENT_PROMPT}`);
    // The run record agrees with what was passed: no restart loop.
    expect(pending('cos', null)).toBe(false);
    expect(pending('tab:1', 'max')).toBe(false);
  });

  it('has every chat ask about RemoteTrigger, and the broker knows whose chat it is', () => {
    for (const permissionMode of ['default', 'auto', 'acceptEdits'] as const) {
      const { start } = chats(planTask, permissionMode);
      expect([start('cos', null), start('tab:1', 'max')].map((c) => [c.scheduledChat, c.ask])).toEqual([['cos', ['RemoteTrigger']], ['department', ['RemoteTrigger']]]);
    }
  });

  it('changes nothing while creating is off', () => {
    const { start } = chats();
    for (const chat of [start('cos', null), start('tab:1', 'max')]) {
      expect(chat.onPlan).toBeUndefined();
      expect(chat.allowed).not.toContain(TOOL);
      expect(chat.prompt).toBe(APP_SESSION_PROMPT);
      expect(chat.scheduledChat).toBeUndefined();
      expect(chat.ask).toEqual(['RemoteTrigger']);
    }
  });
});

describe('what the app does with a proposal', () => {
  let events: AppEvent[];
  function manager(over: Partial<OrgManagerDeps> = {}) {
    events = [];
    const m = new OrgManager({
      dataDir: data,
      settings: { get: () => ({}), userDenyRules: () => [] } as never,
      broker: {} as never,
      serverScript: 's',
      nodePath: 'node',
      emit: (e) => events.push(e),
      scheduledEnabled: true,
      scheduledCreateEnabled: true,
      ...over,
    });
    const orgId = m.registry.add(hq).id;
    const planTask = (m.session(orgId) as unknown as { deps: OrgSessionDeps }).deps.planTask;
    return { orgId, planTask };
  }
  const args = { name: 'Morning digest', instructions: 'Summarise the notes.', schedule: { kind: 'daily', at: '09:00' } };
  const cards = () => events.filter((e) => e.type === 'scheduled-plan');

  it('shows the card, in the charge of the chief of staff unless told, and creates nothing', async () => {
    const create = vi.spyOn(ScheduledTasks.prototype, 'create');
    const { orgId, planTask } = manager();
    const answer = await planTask!(args);
    expect(answer.ok).toBe(true);
    expect(answer.message).toContain('Nothing has been created');
    // No account is known here: the card is blocked, and the model is told.
    expect(answer.message).toContain('the card says why');
    expect(cards()).toEqual([{ type: 'scheduled-plan', orgId, card: expect.objectContaining({ input: { name: 'Morning digest', what: 'Summarise the notes.', schedule: args.schedule, owner: 'cos', updates: '', knows: 'instructions' } }) }]);
    expect((await planTask!({ ...args, in_charge: 'engineering' })).ok).toBe(true);
    expect(cards().at(-1)).toMatchObject({ card: { input: { owner: 'engineering' } } });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing', undefined, 'name is missing'],
    ['no instructions', { ...args, instructions: ' ' }, 'instructions is missing'],
    ['too long a name', { ...args, name: 'n'.repeat(101) }, 'name takes 100'],
    ['a time that is not one', { ...args, schedule: { kind: 'daily', at: '9' } }, 'schedule is not one'],
    ['an unknown role', { ...args, in_charge: 'sales' }, 'Use one of: cos, engineering.'],
    ['a passed time', { ...args, schedule: { kind: 'once', date: '2000-01-01', at: '09:00' } }, 'That time has passed.'],
  ])('says what to fix for %s, with no card', async (_name, input, said) => {
    const answer = await manager().planTask!(input);
    expect(answer.ok).toBe(false);
    expect(answer.message).toContain(said);
    expect(answer.message).not.toContain('Summarise the notes.');
    expect(cards()).toEqual([]);
  });

  it('gives the chats no handler while creating is off', () => {
    expect(manager({ scheduledCreateEnabled: false }).planTask).toBeUndefined();
    expect(manager({ scheduledEnabled: false }).planTask).toBeUndefined();
  });
});

describe('what is taken from the model', () => {
  const base = { name: 'Digest', instructions: 'Summarise.', schedule: { kind: 'daily', at: '09:00' } };
  const id = (i: number) => `${String(i).padStart(8, '0')}-2222-3333-4444-555555555555`;
  const choice = (i: number, name: string, state: ScheduledConnectorState = 'ready') => ({ id: id(i), name, state });
  const CHOICES = [choice(1, 'Drive'), choice(2, 'Team Mail', 'unknown'), choice(3, 'Notes', 'notGiven'), choice(4, 'Twin', 'unclear'), choice(5, 'Twin', 'unclear'), choice(6, 'Odd\u202e\nname')];

  async function propose(more: object, { onGithub = false, choices = CHOICES } = {}) {
    const inputs: Record<string, unknown>[] = [];
    const connectors = vi.fn((_owner: string) => ({ choices, complete: true }));
    const host: ProposeHost = {
      plan: async (input) => (inputs.push(input as Record<string, unknown>), { ok: true, card: { blocked: [], scope: { trial: 'missing' } } as unknown as ScheduledPlanCard } as ScheduledPlanResult),
      departments: ['engineering'],
      connectors,
      orgAccess: async () => ({ state: onGithub ? 'ready' : 'notOnGithub', account: null }),
      show: () => undefined,
    };
    const answer = await proposeTask({ ...base, ...more }, host);
    return { answer, input: inputs[0], connectors };
  }

  it('matches names whatever the case and the space around them, of the one in charge', async () => {
    const { input, connectors, answer } = await propose({ connectors: [' drive ', 'TEAM MAIL', 'Drive'], in_charge: 'engineering', reads: 'the inbox', updates: 'the board' });
    expect(connectors).toHaveBeenCalledWith('engineering');
    expect(input).toMatchObject({ connectors: [id(1), id(2)], reads: 'the inbox', updates: 'the board', owner: 'engineering' });
    expect(answer.message).toContain('asks for a trial');
  });

  it.each([
    ['unknown', ['SECRET-NAME']],
    ['not given to the role', ['Notes']],
    ['ambiguous', ['Twin']],
    ['one unknown among good ones', ['Drive', 'SECRET-NAME']],
  ])('refuses the whole proposal for a name that is %s, and says which can be used', async (_why, connectors) => {
    const { answer, input } = await propose({ connectors });
    expect(input).toBeUndefined();
    expect(answer).toEqual({ ok: false, message: 'A name in connectors is not one that can be used. The names that can be used: Drive, Team Mail, Odd name. Nothing was created.' });
  });

  it('refuses more than the limit, and anything that is not of its type', async () => {
    const many = Array.from({ length: 11 }, (_, i) => choice(i, `C${i}`));
    expect((await propose({ connectors: many.map((c) => c.name) }, { choices: many })).answer.message).toContain('at most 10');
    for (const more of [{ connectors: 'Drive' }, { connectors: [1] }, { reads: 3 }, { updates: ['a'] }]) {
      const { answer, input } = await propose(more);
      expect([answer.ok, input]).toEqual([false, undefined]);
      expect(answer.message).toContain('must be');
    }
  });

  it('never takes that only the user uses it, nor what the task knows', async () => {
    const { input } = await propose({ only_me: true, onlyMe: true, knows: 'org', updates: 'the board', reads: 'a channel' }, { onGithub: true });
    expect(input).not.toHaveProperty('onlyMe');
    expect(input.knows).toBe('instructions');
    expect((await propose({ knows: 'instructions' }, { onGithub: true })).input.knows).toBe('org');
  });

  it.each([undefined, '', '  ', '\u200b'])('with a connector, takes %j as not stated, so it counts as writing where others look', async (value) => {
    const { input } = await propose({ connectors: ['Drive'], updates: value, reads: value }, { onGithub: true });
    expect(input).not.toHaveProperty('updates');
    expect(input).not.toHaveProperty('reads');
    expect(input.knows).toBe('instructions');
  });

  it('with no connector, says that a missing "updates" is nothing', async () => {
    const { input } = await propose({ updates: '' });
    expect(input).toMatchObject({ updates: '', knows: 'instructions' });
    expect(input).not.toHaveProperty('connectors');
    expect(input).not.toHaveProperty('reads');
  });
});
