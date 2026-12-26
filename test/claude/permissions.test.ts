import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addAlwaysAllowRule, defaultSocketPath, PermissionBroker, ruleFor, summarize, type BrokerRequest } from '../../src/main/claude/permissions';
import { denyRead } from '../helpers-unreadable';

const CWD = '/tmp/hq';

describe('ruleFor', () => {
  it('maps tools to rules', () => {
    expect(ruleFor('Bash', { command: 'git status' }, CWD)).toBe('Bash(git status *)');
    expect(ruleFor('Skill', { skill: 'ceo-of-agents:session-start' }, CWD)).toBe('Skill(ceo-of-agents:session-start)');
    expect(ruleFor('WebFetch', { url: 'https://example.com/a/b?c=1' }, CWD)).toBe('WebFetch(domain:example.com)');
    expect(ruleFor('Write', { file_path: '/tmp/hq/inbox/n.md' }, CWD)).toBe('Edit(/inbox/n.md)');
    expect(ruleFor('MultiEdit', { file_path: '/other/x.md' }, CWD)).toBe('Edit(//other/x.md)');
    expect(ruleFor('NotebookEdit', { notebook_path: '/tmp/hq/a.ipynb' }, CWD)).toBe('Edit(/a.ipynb)');
    expect(ruleFor('Edit', { file_path: 'rel.md' }, CWD)).toBe('Edit(/rel.md)');
    expect(ruleFor('Edit', { file_path: 'a/b/c.md' }, CWD)).toBe('Edit(/a/b/c.md)');
    expect(ruleFor('WebSearch', { query: 'x' }, CWD)).toBe('WebSearch');
    expect(ruleFor('Artifact', { action: 'publish', title: 'x' }, CWD)).toBe('');
    expect(ruleFor('Artifact', { action: 'read' }, CWD)).toBe('Artifact(action:read)');
  });
});

describe('summarize', () => {
  it('writes one line', () => {
    expect(summarize('Write', { file_path: '/tmp/hq/inbox/note.md' }, CWD)).toBe('Write inbox/note.md');
    expect(summarize('Bash', { command: 'git status' }, CWD)).toBe('Run: git status');
    expect(summarize('Skill', { skill: 'ceo-of-agents:session-start' }, CWD)).toBe('Use skill ceo-of-agents:session-start');
    expect(summarize('WebFetch', { url: 'https://example.com/' }, CWD)).toBe('Fetch https://example.com/');
    expect(summarize('Grep', { pattern: 'a' }, CWD)).toBe('Grep {"pattern":"a"}');
  });
  it('Artifact: a plain sentence, no raw JSON', () => {
    const publish = summarize('Artifact', { action: 'publish', file_path: '/abs/file.html', title: 'Capture test', icon: 'code', __artifactPublishTarget: 'x' }, CWD);
    expect(publish).toBe('Publish the artifact "Capture test"');
    const del = summarize('Artifact', { action: 'delete', url: 'https://claude.ai/artifact/Xk3m9Qw7RtB2nLp5VdHc4a' }, CWD);
    expect(del).toBe('Delete artifact Xk3m9Qw7RtB2nLp5VdHc4a');
    expect(publish + del).not.toMatch(/[{}]|__artifact|action/);
  });
  it('caps the JSON at 120 characters', () => {
    const s = summarize('Other', { text: 'x'.repeat(500) }, CWD);
    expect(s.startsWith('Other ')).toBe(true);
    expect(s.length - 'Other '.length).toBeLessThanOrEqual(120);
  });
});

describe('addAlwaysAllowRule', () => {
  let hq: string;
  beforeEach(() => {
    hq = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-hq-'));
  });
  afterEach(() => fs.rmSync(hq, { recursive: true, force: true }));
  const file = () => path.join(hq, '.claude', 'settings.local.json');

  it('creates the file', () => {
    addAlwaysAllowRule(hq, 'Bash(ls)');
    expect(fs.readFileSync(file(), 'utf8')).toBe(JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }, null, 2) + '\n');
  });

  it('keeps other keys and does not duplicate', () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify({ env: { A: '1' }, permissions: { allow: ['X'], deny: ['Y'], defaultMode: 'plan' }, other: [1] }));
    addAlwaysAllowRule(hq, 'Bash(ls)');
    addAlwaysAllowRule(hq, 'Bash(ls)');
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({
      env: { A: '1' },
      permissions: { allow: ['X', 'Bash(ls)'], deny: ['Y'], defaultMode: 'plan' },
      other: [1],
    });
  });

  const put = (text: string) => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), text);
  };
  const untouched = (text: string) => {
    expect(fs.readFileSync(file(), 'utf8')).toBe(text);
    expect(fs.readdirSync(path.dirname(file()))).toEqual(['settings.local.json']);
  };

  it('writes over an empty or blank file', () => {
    for (const text of ['', ' \n ']) {
      put(text);
      addAlwaysAllowRule(hq, 'Bash(ls)');
      expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({ permissions: { allow: ['Bash(ls)'] } });
    }
  });

  it('leaves damaged JSON and JSON that is not an object alone', () => {
    for (const text of ['{ "permissions": ', '[]', '["Bash(ls)"]', '"x"', '7', 'null']) {
      put(text);
      expect(() => addAlwaysAllowRule(hq, 'Bash(ls)')).toThrow(/settings\.local\.json is not valid JSON.*did not change it/);
      untouched(text);
    }
  });

  it('leaves a file that cannot be read alone, with a plain error', () => {
    const text = '{"env":{"A":"1"}}';
    put(text);
    const spy = denyRead(file());
    let message = '';
    try {
      addAlwaysAllowRule(hq, 'Bash(ls)');
    } catch (e) {
      message = (e as Error).message;
    } finally {
      spy.mockRestore();
    }
    expect(message).toBe('settings.local.json could not be read; the app did not change it.');
    untouched(text);
  });

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('leaves a file without read permission alone (chmod)', () => {
    const text = '{"env":{"A":"1"}}';
    put(text);
    fs.chmodSync(file(), 0o000);
    try {
      expect(() => addAlwaysAllowRule(hq, 'Bash(ls)')).toThrow(/could not be read/);
    } finally {
      fs.chmodSync(file(), 0o600);
    }
    untouched(text);
  });
});

describe('defaultSocketPath', () => {
  it('is a named pipe on Windows', () => {
    const a = defaultSocketPath('win32');
    expect(a).toMatch(/^\\\\\.\\pipe\\coa-perm-\d+-[0-9a-f]{16}$/);
    expect(defaultSocketPath('win32')).not.toBe(a);
  });
  it('stays short', () => {
    expect(defaultSocketPath()).toContain('coa-perm-');
    expect(defaultSocketPath().length).toBeLessThan(104);
  });
});

describe('the broker checks and saves an edited rule', () => {
  let hq: string;
  let broker: PermissionBroker;
  let token: string;
  let socketPath: string;
  const socks: net.Socket[] = [];
  const file = () => path.join(hq, '.claude', 'settings.local.json');

  beforeEach(async () => {
    hq = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-hq-'));
    broker = new PermissionBroker();
    socketPath = process.platform === 'win32' ? defaultSocketPath() : path.join(hq, 's.sock');
    await broker.start(socketPath);
    token = JSON.parse(broker.register('cos', { serverScript: 's.js', nodePath: 'node', cwd: hq })).mcpServers.coa.env.COA_PERM_TOKEN;
  });
  afterEach(async () => {
    for (const s of socks.splice(0)) s.destroy();
    await broker.stop();
    fs.rmSync(hq, { recursive: true, force: true });
  });

  const request = (tool_name: string, input: unknown): Promise<BrokerRequest> =>
    new Promise((resolve) => {
      broker.once('request', resolve);
      const sock = net.connect(socketPath, () => sock.write(JSON.stringify({ token, tool_name, input }) + '\n'));
      socks.push(sock);
    });

  it('hands over the details, also for a request still waiting', async () => {
    const r = await request('Bash', { command: 'git add a.md && git push' });
    expect(r.details).toEqual({ parts: ['git add a.md', 'git push'] });
    expect(broker.pending('cos')[0].details).toEqual(r.details);
  });

  it('checkRule neither writes nor answers', async () => {
    const r = await request('Bash', { command: 'git status' });
    let resolved = 0;
    broker.on('resolved', () => resolved++);
    expect(broker.checkRule(r.requestId, 'Bash(git *)')).toBe(false);
    expect(broker.checkRule(r.requestId, 'Bash(git log *)')).toBe(true);
    expect(broker.checkRule(r.requestId, 'Edit(/a.md)')).toBe(false);
    expect(broker.checkRule('nope', 'Bash(git log *)')).toBe(false);
    expect(resolved).toBe(0);
    expect(broker.pending('cos')).toHaveLength(1);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('checkRule is false without a proposal', async () => {
    const r = await request('Bash', { command: 'echo $HOME' });
    expect(r.rule).toBe('');
    expect(broker.checkRule(r.requestId, 'Bash(ls)')).toBe(false);
  });

  it('writes exactly the edited rule that was accepted', async () => {
    const r = await request('Bash', { command: 'git status --short' });
    const rule = 'Bash(git status --short)';
    expect(broker.checkRule(r.requestId, rule)).toBe(true);
    broker.respond(r.requestId, 'always', rule);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({ permissions: { allow: [rule] } });
    expect(broker.checkRule(r.requestId, rule)).toBe(false);
  });
});
