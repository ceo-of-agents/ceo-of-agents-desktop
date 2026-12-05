import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorEditor, type ConnectorEditorDeps } from '../src/main/org/connector-editor';
import { claudeConfigFile, readLocalConnectors } from '../src/main/hq/local-connectors';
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
  it('refuses a claude.ai connector, an unknown server and a timeout is reported', async () => {
    const f = make({ loaded: () => [{ name: 'ai', status: 'needs-auth', source: 'claudeai', chats: [], block: null }] });
    expect((await f.ed.signIn('org1', 'ai')).ok).toBe(false);
    expect((await f.ed.signIn('org1', 'ghost')).ok).toBe(false);
    const slow = make({ run: vi.fn(async () => ({ code: null, stdout: '', stderr: '', error: 'timeout' })) }, [{ name: 'files', transport: 'http', target: 'https://example.com/mcp' }]);
    expect(await slow.ed.signIn('org1', 'files')).toEqual({ ok: false, error: expect.stringContaining('5 minutes') });
    expect(slow.restart).not.toHaveBeenCalled();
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
