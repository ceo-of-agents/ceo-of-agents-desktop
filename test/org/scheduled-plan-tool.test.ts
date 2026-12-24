// The chief of staff's scheduled-task tool: which chat gets it, and what the app does with what it is given. Nothing is
// created and no process starts. All data is invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegisterOptions } from '../../src/main/claude/permissions';
import { APP_SESSION_PROMPT, SCHEDULED_COS_PROMPT, SCHEDULED_DEPARTMENT_PROMPT } from '../../src/main/config';
import { ScheduledTasks } from '../../src/main/scheduled/service';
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
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the chats', () => {
  function chats(planTask?: OrgSessionDeps['planTask']) {
    const registered: RegisterOptions[] = [];
    const org = new OrgSession('o1', hq, data, {
      claudePath: () => 'claude',
      settings: () => ({ permissionMode: 'default', effort: 'medium', cosModel: 'opus' }) as Settings,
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
      return { prompt: args[args.indexOf('--append-system-prompt') + 1], allowed: allowed.slice(0, allowed.findIndex((a) => a.startsWith('--'))), onPlan: registered.at(-1)!.onPlan };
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

  it('changes nothing while creating is off', () => {
    const { start } = chats();
    for (const chat of [start('cos', null), start('tab:1', 'max')]) {
      expect(chat.onPlan).toBeUndefined();
      expect(chat.allowed).not.toContain(TOOL);
      expect(chat.prompt).toBe(APP_SESSION_PROMPT);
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
    expect(cards()).toEqual([{ type: 'scheduled-plan', orgId, card: expect.objectContaining({ input: { name: 'Morning digest', what: 'Summarise the notes.', schedule: args.schedule, owner: 'cos' } }) }]);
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
