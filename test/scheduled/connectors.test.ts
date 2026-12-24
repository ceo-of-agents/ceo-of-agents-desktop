// The account's connectors and what a role may be given of them. All data is invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connectorFactsOf } from '../../src/main/scheduled/connector-facts';
import { catalogue, choiceOf, grantOf, NO_FACTS, type ConnectorFacts, type ConnectorRef, type TaskConnections } from '../../src/main/scheduled/connectors';
import { connectionsIn, parseList } from '../../src/main/scheduled/parse';
import { pickable } from '../../src/shared/scheduled-plan';

const ref = (digit: string, name: string, host = 'drive.example.com'): ConnectorRef => ({ uuid: `${digit.repeat(8)}-2222-3333-4444-555555555555`, name, url: `https://${host}/mcp` });
const DRIVE = ref('a', 'Drive');
const tasks = (...refs: ConnectorRef[]): TaskConnections[] => [{ refs, other: [] }];
const chat = (status: string, name = 'claude.ai Drive') => ({ name, status });
const ALL: ConnectorFacts = { loaded: [], forbidden: [], granted: 'all' };
const states = (t: TaskConnections[], facts: Partial<ConnectorFacts> = {}) => {
  const f = { ...ALL, ...facts };
  return catalogue(t, f.loaded).connectors.map((c) => [c.name, choiceOf(c, f).state]);
};

describe('the catalogue', () => {
  it('is one per uuid, whatever its case, with its name and host', () => {
    const got = catalogue([...tasks(DRIVE), ...tasks({ ...DRIVE, uuid: DRIVE.uuid.toUpperCase() })], []);
    expect(got.connectors).toEqual([expect.objectContaining({ id: DRIVE.uuid, name: 'Drive', ref: DRIVE })]);
    expect(got.known).toEqual(['Drive', DRIVE.uuid].sort());
    expect(choiceOf(got.connectors[0], ALL)).toStrictEqual({ id: DRIVE.uuid, name: 'Drive', address: 'drive.example.com', state: 'unknown' });
  });

  it.each<[string, ConnectorRef]>([
    ['another address', { ...DRIVE, url: 'https://drive.example.org/mcp' }],
    ['another name', { ...DRIVE, name: 'Disk' }],
  ])('is unclear for one uuid with %s', (_name, other) => {
    expect(states(tasks(DRIVE, other))).toEqual([['Drive', 'unclear']]);
  });

  it('is unclear for two a tool writes the same', () => {
    expect(states(tasks(ref('a', 'My Drive'), ref('b', 'my.drive')))).toEqual([
      ['My Drive', 'unclear'],
      ['my.drive', 'unclear'],
    ]);
  });

  it('matches chats without the claude.ai prefix, and leaves other servers out', () => {
    const got = catalogue(tasks(DRIVE), [chat('connected'), chat('connected', 'claude.ai Mail'), chat('connected', 'local-notes')]);
    expect(got.connectors.map((c) => [c.id, c.statuses])).toEqual([
      [DRIVE.uuid, ['connected']],
      ['Mail', ['connected']],
    ]);
    expect(got.known).toEqual(['Drive', 'Mail', DRIVE.uuid].sort());
  });

  it('is unclear when a task names it with the prefix', () => {
    expect(states(tasks(ref('a', 'claude.ai Drive')), { loaded: [chat('connected')] })).toEqual([['Drive', 'unclear']]);
  });

  it('keeps what a task gives only a name or a uuid of', () => {
    const got = catalogue([{ refs: [DRIVE], other: ['Notes', 'bbbbbbbb-2222-3333-4444-555555555555', 'Drive'] }], []);
    expect(got.connectors.map((c) => c.name)).toEqual(['Drive', 'Notes']);
    expect(got.known).toEqual(['Drive', 'Notes', DRIVE.uuid, 'bbbbbbbb-2222-3333-4444-555555555555'].sort());
  });
});

describe('the state', () => {
  it.each<[string, Partial<ConnectorFacts>, string]>([
    ['a chat says connected', { loaded: [chat('connected')] }, 'ready'],
    ['a chat says it needs signing in', { loaded: [chat('needs-auth')] }, 'missing'],
    ['a chat says it failed', { loaded: [chat('failed')] }, 'missing'],
    ['one is pending', { loaded: [chat('pending')] }, 'unknown'],
    ['no chat says', {}, 'unknown'],
    ['not granted, even if not connected', { loaded: [chat('failed')], granted: [] }, 'notGiven'],
    ['forbidden, even if not granted', { forbidden: ['mcp__claude_ai_drive'], granted: [] }, 'forbidden'],
    ['the lists cannot be read', { forbidden: null }, 'forbidden'],
  ])('when %s', (_name, facts, state) => {
    expect(states(tasks(DRIVE), facts)).toEqual([['Drive', state]]);
  });

  it('puts unclear before noId and after forbidden', () => {
    const two = tasks(DRIVE, ref('b', 'drive'));
    expect(states(two, { granted: [] }).map((s) => s[1])).toEqual(['unclear', 'unclear']);
    expect(states(two, { forbidden: [`mcp__${DRIVE.uuid}`] }).map((s) => s[1])).toEqual(['forbidden', 'unclear']);
  });

  it('puts noId before notGiven', () => {
    expect(states([], { loaded: [chat('connected')], granted: [] })).toEqual([['Drive', 'noId']]);
    expect(states([], { loaded: [chat('connected')], forbidden: ['mcp__claude_ai_Drive'] })).toEqual([['Drive', 'forbidden']]);
  });

  it.each(['mcp__claude_ai_My_Drive', 'mcp__My_Drive__*', 'mcp__claude_ai_my_drive__send', 'mcp__claude_ai_*', 'mcp__*', 'mcp__claude_ai_My-Drive', `mcp__${DRIVE.uuid}`])('forbids by %s', (rule) => {
    expect(states(tasks(ref('a', 'My Drive')), { forbidden: [rule] })[0][1]).toBe('forbidden');
  });

  it.each(['mcp__claude_ai_Drive', 'mcp__Drive', 'mcp__claude_ai_Drive__*', 'mcp__Drive__search', 'mcp__claude_ai_*', 'mcp__*'])('is granted by %s', (entry) => {
    expect(states(tasks(DRIVE), { granted: [entry] })[0][1]).toBe('unknown');
  });

  it.each(['mcp__claude_ai_Drive_Two', 'mcp__claude_ai_drive', 'mcp__Mail__*'])('is not granted by %s', (entry) => {
    expect(states(tasks(DRIVE), { granted: [entry] })[0][1]).toBe('notGiven');
  });

  it('lets only ready and unknown be picked', () => {
    expect((['ready', 'unknown', 'missing', 'notGiven', 'forbidden', 'noId', 'unclear'] as const).filter(pickable)).toEqual(['ready', 'unknown']);
  });
});

describe('what the org says', () => {
  let hq: string;
  const write = (file: string, text: string) => fs.writeFileSync(path.join(hq, file), text);
  const agent = (tools: string) => write('.claude/agents/mia.md', `---\nname: mia\n${tools}---\nHi\n`);
  const facts = (owner = 'mkt') => connectorFactsOf(hq, [{ id: 'mkt', agent: 'mia' }], owner, []);
  beforeEach(() => {
    hq = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-facts-'));
    fs.mkdirSync(path.join(hq, '.claude', 'agents'), { recursive: true });
    write('org.yaml', 'accounts:\n  forbidden_connectors:\n    - mcp__claude_ai_Mail\n');
  });
  afterEach(() => fs.rmSync(hq, { recursive: true, force: true }));

  it('gives the forbidden rules of both lists, and the tools of the agent file', () => {
    write('accounts.local.yaml', 'forbidden_connectors:\n  - pattern: mcp__claude.ai Notes__*\n');
    agent('tools: Read, mcp__claude_ai_Drive__*\n');
    expect(facts()).toEqual({ loaded: [], forbidden: ['mcp__claude_ai_Mail', 'mcp__claude_ai_Notes__*'], granted: ['mcp__claude_ai_Drive__*'] });
    expect(facts('cos').granted).toBe('all');
    expect(facts('sales').granted).toEqual([]);
  });

  it('forbids one turned off for this org, by the same names', () => {
    write('.claude/settings.local.json', JSON.stringify({ deniedMcpServers: [{ serverName: 'claude.ai My Drive' }, { serverName: 'local-notes' }] }));
    const got = facts('cos');
    expect(got.forbidden).toEqual(['mcp__claude_ai_Mail', 'mcp__claude_ai_My_Drive']);
    expect(states(tasks(ref('a', 'My Drive'), ref('b', 'Notes', 'notes.example.com')), got)).toEqual([
      ['My Drive', 'forbidden'],
      ['Notes', 'unknown'],
    ]);
  });

  it('turns none off with a settings file that cannot be read', () => {
    write('.claude/settings.local.json', '{ not json');
    expect(facts().forbidden).toEqual(['mcp__claude_ai_Mail']);
  });

  it.each(['', 'tools: "*"\n'])('gives all with a tools line of %j', (tools) => {
    agent(tools);
    expect(facts().granted).toBe('all');
  });

  it('gives nothing with no agent file', () => {
    expect(facts().granted).toEqual([]);
    expect(grantOf({ found: false, lock: 'no-tools-line', mcp: [] })).toEqual([]);
  });

  it.each([
    ['org.yaml', 'accounts: [\n'],
    ['org.yaml', 'accounts:\n  forbidden_connectors: Mail\n'],
    ['accounts.local.yaml', 'forbidden_connectors:\n  - Mail\n'],
  ])('forbids all when %s is not a list of patterns: %j', (file, text) => {
    write(file, text);
    expect(facts().forbidden).toBeNull();
    expect(NO_FACTS.forbidden).toBeNull();
  });
});

describe('the connectors of a task read', () => {
  const entry = { connector_uuid: DRIVE.uuid, name: DRIVE.name, url: DRIVE.url };
  const task = { id: 't', mcp_connections: [entry, { name: 'Mail' }], job_config: { ccr: { mcp_connections: [{ connector_uuid: 'x-1' }, { ...entry, url: 'http://drive.example.com/mcp' }] } } };
  const want = { refs: [DRIVE], other: ['Mail', 'x-1', 'Drive'] };

  it('are read from both places, in a list and by id', () => {
    const list = parseList(JSON.stringify({ data: [task, { id: 'u' }] }));
    expect(list.ok && [...list.value.connections]).toEqual([['t', want]]);
    expect(connectionsIn(JSON.stringify(task), 't')).toEqual(want);
    expect(connectionsIn(JSON.stringify(task), 'u')).toBeNull();
  });

  it.each([[{}], [[{}]]])('say when something gives nothing to go by: %j', (mcp_connections) => {
    expect(connectionsIn(JSON.stringify({ id: 't', mcp_connections }), 't')).toMatchObject({ unread: true });
  });
});
