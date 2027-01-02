import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorEditor, type ConnectorEditorDeps } from '../src/main/org/connector-editor';
import { claudeConfigFile, readLocalConnectors } from '../src/main/hq/local-connectors';
import { updateHqLocalSettings } from '../src/main/claude/local-settings';
import type { LocalConnector } from '../src/shared/types';

const FILES: LocalConnector = { name: 'files', transport: 'stdio', target: 'node' };

function make(over: Partial<ConnectorEditorDeps> = {}, local: LocalConnector[] = [FILES]) {
  const run = vi.fn(async () => ({ code: 0 as number | null, stdout: '', stderr: '', error: null as string | null }));
  const restart = vi.fn(async () => 'done' as const);
  const changed = vi.fn();
  const deps: ConnectorEditorDeps = {
    claudePath: () => '/bin/claude',
    hqPath: (id) => (id === 'org1' ? '/hq' : null),
    run,
    local: () => local,
    loaded: () => [],
    restart,
    changed,
    claudeVersion: () => '2.1.340',
    openExternal: vi.fn(),
    platform: 'linux',
    ...over,
  };
  return { ed: new ConnectorEditor(deps), run, restart, changed };
}

const SPEC = { name: 'notes', transport: 'http', url: 'https://example.com/mcp', headers: [{ name: 'Authorization', value: 'Bearer secret' }] };

describe('ConnectorEditor.add', () => {
  it('runs claude with an argv array in the org folder, then restarts', async () => {
    const { ed, run, restart, changed } = make();
    const r = await ed.add('org1', SPEC);
    expect(r).toEqual({ ok: true, restart: 'done' });
    expect(run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'add', '--scope', 'local', '--transport', 'http', 'notes', 'https://example.com/mcp', '--header', 'Authorization: Bearer secret'], expect.objectContaining({ cwd: '/hq' }));
    expect(restart).toHaveBeenCalledWith('org1');
    expect(changed).toHaveBeenCalledWith('org1');
  });
  it('refuses an invalid spec, an unknown org, a missing claude and a duplicate without running anything', async () => {
    const a = make();
    expect((await a.ed.add('org1', { ...SPEC, name: 'a;b' })).ok).toBe(false);
    expect((await a.ed.add('nope', SPEC)).ok).toBe(false);
    expect((await a.ed.add(5, SPEC)).ok).toBe(false);
    expect((await a.ed.add('org1', { ...SPEC, name: 'files' })).ok).toBe(false);
    expect((await make({ claudePath: () => undefined }).ed.add('org1', SPEC)).ok).toBe(false);
    expect(a.run).not.toHaveBeenCalled();
  });
  it('reports a CLI failure and does not restart', async () => {
    const f = make({ run: vi.fn(async () => ({ code: 1, stdout: '', stderr: 'boom\nmore', error: null })) });
    const r = await f.ed.add('org1', SPEC);
    expect(r).toEqual({ ok: false, error: expect.stringContaining('boom') });
    expect(f.restart).not.toHaveBeenCalled();
  });
  it('allows one change per org at a time', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((res) => (release = res));
    const f = make({ run: vi.fn(async () => (await gate, { code: 0, stdout: '', stderr: '', error: null })) });
    const first = f.ed.add('org1', SPEC);
    const second = await f.ed.add('org1', { ...SPEC, name: 'other' });
    expect(second.ok).toBe(false);
    release();
    expect((await first).ok).toBe(true);
  });
});

describe('ConnectorEditor.remove', () => {
  it('removes a local server by name', async () => {
    const { ed, run } = make();
    expect(await ed.remove('org1', 'files')).toEqual({ ok: true, restart: 'done' });
    expect(run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'remove', '--scope', 'local', 'files'], expect.objectContaining({ cwd: '/hq' }));
  });
  it('refuses a name that is not local, or that looks like an option', async () => {
    const { ed, run } = make();
    expect((await ed.remove('org1', 'other')).ok).toBe(false);
    expect((await ed.remove('org1', '--scope')).ok).toBe(false);
    expect((await ed.remove('org1', 'a b')).ok).toBe(false);
    expect((await ed.remove('org1', 3)).ok).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('ConnectorEditor reason redaction', () => {
  it('never lets a spec value in the CLI output reach the error', async () => {
    for (const out of ['error: invalid header Authorization: Bearer s3cr3t-value', 'bad value s3cr3t-value\nmore']) {
      const f = make({ run: vi.fn(async () => ({ code: 1 as number | null, stdout: '', stderr: out, error: null as string | null })) });
      const r = await f.ed.add('org1', { ...SPEC, headers: [{ name: 'Authorization', value: 'Bearer s3cr3t-value' }] });
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain('s3cr3t');
      expect(r).toEqual({ ok: false, error: expect.stringContaining('Claude Code could not add the connector') });
    }
  });
  it('redacts env values, arguments and URL query values as well', async () => {
    const stdio = { name: 'tool', transport: 'stdio', command: 'node', args: ['--token=abc123xyz'], env: [{ key: 'K', value: 'envsecret99' }] };
    for (const out of ['failed: envsecret99', 'unknown option abc123xyz']) {
      const f = make({ run: vi.fn(async () => ({ code: 1 as number | null, stdout: out, stderr: '', error: null as string | null })) });
      expect(JSON.stringify(await f.ed.add('org1', stdio))).not.toMatch(/envsecret99|abc123xyz/);
    }
    const f = make({ run: vi.fn(async () => ({ code: 1 as number | null, stdout: '', stderr: 'bad url ?key=qs-secret-1', error: null as string | null })) });
    expect(JSON.stringify(await f.ed.add('org1', { name: 'r', transport: 'http', url: 'https://example.com/mcp?key=qs-secret-1' }))).not.toContain('qs-secret-1');
  });
  it('still shows a harmless first line', async () => {
    const f = make({ run: vi.fn(async () => ({ code: 1 as number | null, stdout: '', stderr: 'Server already exists\nmore', error: null as string | null })) });
    expect(await f.ed.add('org1', SPEC)).toEqual({ ok: false, error: expect.stringContaining('Server already exists') });
  });
});

describe('ConnectorEditor.signIn', () => {
  it('never offers sign-in for a stdio server', async () => {
    const f = make({ loaded: () => [{ name: 'files', status: 'needs-auth', source: 'local', chats: [], block: null }] });
    expect((await f.ed.signIn('org1', 'files')).ok).toBe(false);
    expect(f.run).not.toHaveBeenCalled();
    const remote = make({}, [{ name: 'api', transport: 'sse', target: 'https://example.com/sse' }]);
    expect((await remote.ed.signIn('org1', 'api')).ok).toBe(true);
    expect(remote.run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'login', 'api'], expect.anything());
  });
  it('logs in to a local or loaded non-claude.ai server', async () => {
    const f = make({ loaded: () => [{ name: 'remote', status: 'needs-auth', source: 'project', chats: [], block: null }] });
    expect((await f.ed.signIn('org1', 'remote')).ok).toBe(true);
    expect(f.run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'login', 'remote'], expect.objectContaining({ cwd: '/hq' }));
  });
  it('refuses a claude.ai name that is not loaded from claude.ai, an unknown server and a timeout is reported', async () => {
    const f = make({ loaded: () => [{ name: 'ai', status: 'needs-auth', source: 'claudeai', chats: [], block: null }] });
    expect((await f.ed.signIn('org1', 'ai')).ok).toBe(false);
    expect((await f.ed.signIn('org1', 'ghost')).ok).toBe(false);
    const slow = make({ run: vi.fn(async () => ({ code: null, stdout: '', stderr: '', error: 'timeout' })) }, [{ name: 'files', transport: 'http', target: 'https://example.com/mcp' }]);
    expect(await slow.ed.signIn('org1', 'files')).toEqual({ ok: false, error: expect.stringContaining('5 minutes'), retry: true });
    expect(slow.restart).not.toHaveBeenCalled();
  });
});

describe('ConnectorEditor.signIn for claude.ai connectors', () => {
  const NAME = 'claude.ai Example Tracker';
  const loaded = (source: string) => () => [{ name: NAME, status: 'needs-auth', source, chats: [], block: null }];
  it('runs the login only for a name the chats loaded from claude.ai', async () => {
    const f = make({ loaded: loaded('claudeai') });
    expect(await f.ed.signIn('org1', NAME)).toEqual({ ok: true, restart: 'done' });
    expect(f.run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'login', NAME], expect.objectContaining({ cwd: '/hq' }));
    const other = make({ loaded: loaded('project') });
    expect((await other.ed.signIn('org1', NAME)).ok).toBe(false);
    const none = make();
    expect((await none.ed.signIn('org1', NAME)).ok).toBe(false);
    expect((await none.ed.signIn('org1', 'claude.ai x;y')).ok).toBe(false);
    expect(other.run).not.toHaveBeenCalled();
    expect(none.run).not.toHaveBeenCalled();
  });
  it('tells the window to connect on claude.ai when the connector is hosted there', async () => {
    const f = make({ loaded: loaded('claudeai'), run: vi.fn(async () => ({ code: 1, stdout: '', stderr: 'This server is Anthropic-hosted', error: null })) });
    expect(await f.ed.signIn('org1', NAME)).toEqual({ ok: false, error: expect.any(String), connectOnClaudeAi: true });
    const g = make({ loaded: loaded('claudeai'), run: vi.fn(async () => ({ code: 1, stdout: "It doesn't support local OAuth", stderr: '', error: null })) });
    expect(await g.ed.signIn('org1', NAME)).toMatchObject({ ok: false, connectOnClaudeAi: true });
    expect(f.restart).not.toHaveBeenCalled();
  });
  it('a plain failure has no connectOnClaudeAi flag', async () => {
    const f = make({ loaded: loaded('claudeai'), run: vi.fn(async () => ({ code: 1, stdout: '', stderr: 'boom', error: null })) });
    const r = await f.ed.signIn('org1', NAME);
    expect(r.ok).toBe(false);
    expect('connectOnClaudeAi' in r).toBe(false);
  });
});

describe('ConnectorEditor.connectCatalog', () => {
  const ADD = ['mcp', 'add', '--scope', 'local', '--transport', 'http', 'linear', 'https://mcp.linear.app/mcp'];
  it('adds the server then signs in, then restarts', async () => {
    const f = make();
    expect(await f.ed.connectCatalog('org1', 'linear')).toEqual({ ok: true, restart: 'done' });
    expect(f.run).toHaveBeenNthCalledWith(1, '/bin/claude', ADD, expect.objectContaining({ cwd: '/hq', timeoutMs: 30_000, input: '' }));
    expect(f.run).toHaveBeenNthCalledWith(2, '/bin/claude', ['mcp', 'login', 'linear'], expect.objectContaining({ cwd: '/hq', timeoutMs: 5 * 60_000 }));
    expect(f.restart).toHaveBeenCalledWith('org1');
  });
  it('skips the add when a local server has the same name or the same address', async () => {
    const f = make({}, [{ name: 'linear', transport: 'stdio', target: 'node' }]);
    expect((await f.ed.connectCatalog('org1', 'linear')).ok).toBe(true);
    expect(f.run).toHaveBeenCalledTimes(1);
    expect(f.run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'login', 'linear'], expect.anything());
  });
  it('signs in to the existing server when the address is already added under another name', async () => {
    const f = make({}, [{ name: 'my-notion', transport: 'http', target: 'https://mcp.notion.com/mcp/' }]);
    expect((await f.ed.connectCatalog('org1', 'notion')).ok).toBe(true);
    expect(f.run).toHaveBeenCalledTimes(1);
    expect(f.run).toHaveBeenCalledWith('/bin/claude', ['mcp', 'login', 'my-notion'], expect.anything());
  });
  it('refuses an unknown id, a bad org and anything that is not a string without running', async () => {
    const f = make();
    expect((await f.ed.connectCatalog('org1', 'nope')).ok).toBe(false);
    expect((await f.ed.connectCatalog('org1', { id: 'linear' })).ok).toBe(false);
    expect((await f.ed.connectCatalog('zzz', 'linear')).ok).toBe(false);
    expect(f.run).not.toHaveBeenCalled();
  });
  it('an add failure is reported and nothing else runs', async () => {
    const run = vi.fn(async () => ({ code: 1, stdout: '', stderr: 'add broke', error: null as string | null }));
    const f = make({ run });
    expect(await f.ed.connectCatalog('org1', 'linear')).toEqual({ ok: false, error: expect.stringContaining('add broke') });
    expect(run).toHaveBeenCalledTimes(1);
    expect(f.restart).not.toHaveBeenCalled();
  });
  it('a sign-in failure says the service was added and keeps it', async () => {
    const run = vi.fn()
      .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '', error: null })
      .mockResolvedValueOnce({ code: null, stdout: '', stderr: '', error: 'timeout' });
    const f = make({ run });
    const r = await f.ed.connectCatalog('org1', 'linear');
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/Linear was added.*sign in later/s), retry: true });
    expect(run).toHaveBeenCalledTimes(2);
    expect(f.changed).toHaveBeenCalledWith('org1');
  });
});

describe('ConnectorEditor.addToClaudeAi', () => {
  const INPUT = { name: ' My Tool ', url: 'https://example.com/mcp' };
  const ARGV = ['mcp', 'add', '--web', 'My Tool', 'https://example.com/mcp'];
  it('runs the exact argv and opens the claude.ai confirmation link', async () => {
    const openExternal = vi.fn();
    const run = vi.fn(async () => ({ code: 0 as number | null, stdout: 'Open https://claude.ai/customize/connectors?add=abc to confirm\n', stderr: '', error: null as string | null }));
    const f = make({ openExternal, run });
    expect(await f.ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: true, confirmUrl: 'https://claude.ai/customize/connectors?add=abc' });
    expect(run).toHaveBeenCalledWith('/bin/claude', ARGV, expect.objectContaining({ cwd: '/hq', timeoutMs: 60_000, input: '' }));
    expect(openExternal).toHaveBeenCalledWith('https://claude.ai/customize/connectors?add=abc');
  });
  it('opens nothing that is not a claude.ai link', async () => {
    const openExternal = vi.fn();
    const f = make({ openExternal, run: vi.fn(async () => ({ code: 0, stdout: 'see https://evil.example/x and http://claude.ai/y', stderr: '', error: null })) });
    expect(await f.ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: true, confirmUrl: null });
    expect(openExternal).not.toHaveBeenCalled();
  });
  it('needs Claude Code 2.1.330 or later; an unknown version is refused', async () => {
    for (const v of [null, '2.1.329', '2.0.9']) {
      const f = make({ claudeVersion: () => v });
      expect(await f.ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: false, error: expect.stringContaining('2.1.330'), claude: 'old' });
      expect(f.run).not.toHaveBeenCalled();
    }
    expect((await make({ claudeVersion: () => '2.1.330' }).ed.addToClaudeAi('org1', INPUT)).ok).toBe(true);
  });
  it('says Claude Code is missing with a code the window can act on', async () => {
    const f = make({ claudePath: () => undefined });
    expect(await f.ed.addToClaudeAi('org1', INPUT)).toMatchObject({ ok: false, claude: 'missing' });
    expect(await f.ed.remove('org1', 'x')).toMatchObject({ ok: false, claude: 'missing' });
    expect(f.run).not.toHaveBeenCalled();
  });
  it('refuses http, a bad name and a bad org before running', async () => {
    const f = make();
    expect((await f.ed.addToClaudeAi('org1', { name: 'x', url: 'http://example.com' })).ok).toBe(false);
    expect((await f.ed.addToClaudeAi('org1', { name: 'x', url: 'http://localhost:3000' })).ok).toBe(false);
    expect((await f.ed.addToClaudeAi('org1', { name: '-x', url: 'https://example.com' })).ok).toBe(false);
    expect((await f.ed.addToClaudeAi('org1', { name: 'a;b', url: 'https://example.com' })).ok).toBe(false);
    expect((await f.ed.addToClaudeAi('zzz', INPUT)).ok).toBe(false);
    expect(f.run).not.toHaveBeenCalled();
  });
  it('sorts failures: secret, account, timeout, other', async () => {
    const fail = (stderr: string, error: string | null = null) => make({ run: vi.fn(async () => ({ code: 1, stdout: '', stderr, error })) });
    expect(await fail('This connector needs a client secret').ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: false, error: expect.stringContaining('secret'), connectOnClaudeAi: true });
    expect(await fail('You need a Pro plan').ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: false, error: expect.stringContaining('paid claude.ai plan'), connectOnClaudeAi: true });
    expect(await fail('Not logged in').ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: false, error: expect.stringContaining('paid claude.ai plan'), connectOnClaudeAi: true });
    expect(await fail('', 'timeout').ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: false, error: expect.stringContaining('minute') });
    expect(await fail('weird failure\nsecond line').ed.addToClaudeAi('org1', INPUT)).toEqual({ ok: false, error: expect.stringContaining('weird failure') });
  });
  it('does not restart the chats', async () => {
    const f = make();
    await f.ed.addToClaudeAi('org1', INPUT);
    expect(f.restart).not.toHaveBeenCalled();
  });
});

describe('ConnectorEditor.refresh', () => {
  it('restarts the chats and tells the window', async () => {
    const f = make();
    expect(await f.ed.refresh('org1')).toEqual({ ok: true, restart: 'done' });
    expect(f.changed).toHaveBeenCalledWith('org1');
    expect((await f.ed.refresh('zzz')).ok).toBe(false);
  });
});

describe('ConnectorEditor.setClaudeAiOff', () => {
  const NAME = 'claude.ai Example Tracker';
  const LOADED = () => [{ name: NAME, status: 'connected', source: 'claudeai', chats: [], block: null }];
  let dir: string;
  const file = () => path.join(dir, '.claude', 'settings.local.json');
  const read = () => JSON.parse(fs.readFileSync(file(), 'utf8'));
  const write = (o: unknown) => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), typeof o === 'string' ? o : JSON.stringify(o));
  };
  const ed = (over: Partial<ConnectorEditorDeps> = {}) => make({ hqPath: (id) => (id === 'org1' ? dir : null), loaded: LOADED, updateLocalSettings: updateHqLocalSettings, ...over });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-claudeai-off-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('turns a loaded connector off, keeping every other key and entry, and restarts', async () => {
    write({ permissions: { allow: ['Read'] }, deniedMcpServers: [{ serverName: 'other' }] });
    const f = ed();
    expect(await f.ed.setClaudeAiOff('org1', NAME, true)).toEqual({ ok: true, restart: 'done' });
    expect(read()).toEqual({ permissions: { allow: ['Read'] }, deniedMcpServers: [{ serverName: 'other' }, { serverName: NAME }] });
    expect(f.restart).toHaveBeenCalledWith('org1');
  });
  it('creates the file when there is none, and is idempotent', async () => {
    const f = ed();
    await f.ed.setClaudeAiOff('org1', NAME, true);
    await f.ed.setClaudeAiOff('org1', NAME, true);
    expect(read()).toEqual({ deniedMcpServers: [{ serverName: NAME }] });
  });
  it('turning on removes only the exact entry, and the key when it empties', async () => {
    write({ keep: 1, deniedMcpServers: [{ serverName: NAME }, { serverName: NAME, extra: true }, { serverName: 'other' }, 'text'] });
    const f = ed({ loaded: () => [] });
    expect((await f.ed.setClaudeAiOff('org1', NAME, false)).ok).toBe(true);
    expect(read()).toEqual({ keep: 1, deniedMcpServers: [{ serverName: NAME, extra: true }, { serverName: 'other' }, 'text'] });
    write({ keep: 1, deniedMcpServers: [{ serverName: NAME }] });
    await f.ed.setClaudeAiOff('org1', NAME, false);
    expect(read()).toEqual({ keep: 1 });
  });
  it('turning off a name that is neither loaded nor already listed is refused', async () => {
    const f = ed({ loaded: () => [] });
    expect((await f.ed.setClaudeAiOff('org1', NAME, true)).ok).toBe(false);
    expect(fs.existsSync(file())).toBe(false);
    write({ deniedMcpServers: [{ serverName: NAME }] });
    expect((await f.ed.setClaudeAiOff('org1', NAME, true)).ok).toBe(true);
  });
  it('turning on a name that is not listed changes nothing but still succeeds', async () => {
    write({ a: 1 });
    const before = fs.readFileSync(file(), 'utf8');
    expect((await ed().ed.setClaudeAiOff('org1', NAME, false)).ok).toBe(true);
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
  });
  it('refuses a list that is not an array, and a file that is not JSON, without writing', async () => {
    write({ deniedMcpServers: { serverName: NAME } });
    const before = fs.readFileSync(file(), 'utf8');
    const f = ed();
    expect(await f.ed.setClaudeAiOff('org1', NAME, true)).toEqual({ ok: false, error: expect.stringContaining('not a list') });
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
    write('{ nope');
    expect((await f.ed.setClaudeAiOff('org1', NAME, true)).ok).toBe(false);
    expect(fs.readFileSync(file(), 'utf8')).toBe('{ nope');
    expect(f.restart).not.toHaveBeenCalled();
  });
  it('rejects bad names and a non-boolean flag', async () => {
    const f = ed();
    for (const n of ['files', 'claude.ai ', 'claude.ai x;y', 7, undefined]) expect((await f.ed.setClaudeAiOff('org1', n, true)).ok).toBe(false);
    expect((await f.ed.setClaudeAiOff('org1', NAME, 'yes')).ok).toBe(false);
    expect((await f.ed.setClaudeAiOff('zzz', NAME, true)).ok).toBe(false);
    expect(fs.existsSync(file())).toBe(false);
  });
});

describe('readLocalConnectors', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-localconn-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('lists names, transports and targets only, never env, headers or arguments', () => {
    const file = path.join(dir, '.claude.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        projects: {
          [dir]: {
            mcpServers: {
              zeta: { type: 'http', url: 'https://example.com/mcp?token=SECRET', headers: { Authorization: 'Bearer SECRET' } },
              first: { type: 'stdio', command: 'node', args: ['--key=SECRET'], env: { K: 'SECRET' } },
              'bad name': { command: 'x' },
            },
          },
          '/elsewhere': { mcpServers: { other: { command: 'y' } } },
        },
      }),
    );
    const list = readLocalConnectors(dir, file);
    expect(list).toEqual([
      { name: 'first', transport: 'stdio', target: 'node' },
      { name: 'zeta', transport: 'http', target: 'https://example.com/mcp' },
    ]);
    expect(JSON.stringify(list)).not.toContain('SECRET');
  });
  it('shows only the executable of a stdio command, never its arguments', () => {
    const file = path.join(dir, '.claude.json');
    fs.writeFileSync(file, JSON.stringify({ projects: { [dir]: { mcpServers: { a: { command: '/usr/local/bin/mytool --token=SECRET', args: ['--key', 'SECRET'] }, b: { command: 'npx -y pkg API_KEY=SECRET' } } } } }));
    const list = readLocalConnectors(dir, file);
    expect(list.map((c) => c.target)).toEqual(['mytool', 'npx']);
    expect(JSON.stringify(list)).not.toContain('SECRET');
  });
  it('is empty for a missing or broken config', () => {
    expect(readLocalConnectors(dir, path.join(dir, 'none.json'))).toEqual([]);
    fs.writeFileSync(path.join(dir, 'bad.json'), '{');
    expect(readLocalConnectors(dir, path.join(dir, 'bad.json'))).toEqual([]);
  });
  it('finds the config in CLAUDE_CONFIG_DIR, else the home folder', () => {
    expect(claudeConfigFile({ CLAUDE_CONFIG_DIR: '/cfg' }, '/home/u')).toBe(path.join('/cfg', '.claude.json'));
    expect(claudeConfigFile({}, '/home/u')).toBe(path.join('/home/u', '.claude.json'));
  });
});
