import { describe, expect, it } from 'vitest';
import { buildAddArgv, buildAddWebArgv, buildLoginArgv, buildRemoveArgv, CLAUDE_AI_CONNECTORS_URL, CLAUDE_AI_NAME, cleanUrl, redactUrl, validateSpec, validateWebSpec, validName } from '../src/shared/connector-spec';
import { emptyConnectorForm, formToSpec } from '../src/renderer/connector-form';

const ok = (v: ReturnType<typeof validateSpec>) => {
  if (!v.ok) throw new Error(v.error);
  return v.spec;
};

describe('validName', () => {
  it('accepts plain names and refuses dots, options, spaces and long names', () => {
    expect(validName('my-server_2')).toBe(true);
    for (const n of ['', 'a.b', '-x', '--scope', 'a b', 'a/b', 'a;b', 'x'.repeat(65), 5, null]) expect(validName(n)).toBe(false);
  });
});

describe('cleanUrl', () => {
  it('takes https, and http only for this computer', () => {
    expect(cleanUrl('https://example.com/mcp')).toBe('https://example.com/mcp');
    expect(cleanUrl('http://localhost:3000/sse')).toBe('http://localhost:3000/sse');
    expect(cleanUrl('http://example.com/mcp')).toBeNull();
    expect(cleanUrl('ftp://example.com')).toBeNull();
    expect(cleanUrl('javascript:alert(1)')).toBeNull();
    expect(cleanUrl('https://user:pw@example.com/')).toBeNull();
    expect(cleanUrl('not a url')).toBeNull();
    expect(cleanUrl('https://example.com/\nx')).toBeNull();
  });
  it('redacts the query, fragment and credentials for display', () => {
    expect(redactUrl('https://example.com/mcp?token=abc#frag')).toBe('https://example.com/mcp');
  });
});

describe('validateSpec', () => {
  it('rejects non-objects, bad names and unknown transports', () => {
    expect(validateSpec(null).ok).toBe(false);
    expect(validateSpec([]).ok).toBe(false);
    expect(validateSpec({ name: 'a b', transport: 'stdio', command: 'x' }).ok).toBe(false);
    expect(validateSpec({ name: 'a', transport: 'ws', url: 'https://x.io' }).ok).toBe(false);
  });
  it('checks a stdio spec and drops unknown fields (a scope included)', () => {
    const s = ok(validateSpec({ name: 'files', transport: 'stdio', command: ' npx ', args: ['-y', 'pkg'], env: [{ key: 'API_KEY', value: 'x' }], scope: 'user' }));
    expect(s).toEqual({ name: 'files', transport: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: [{ key: 'API_KEY', value: 'x' }] });
    expect(validateSpec({ name: 'f', transport: 'stdio', command: '' }).ok).toBe(false);
    expect(validateSpec({ name: 'f', transport: 'stdio', command: 'a\nb' }).ok).toBe(false);
    expect(validateSpec({ name: 'f', transport: 'stdio', command: 'x', args: ['a\0'] }).ok).toBe(false);
    expect(validateSpec({ name: 'f', transport: 'stdio', command: 'x', args: 'a' }).ok).toBe(false);
    expect(validateSpec({ name: 'f', transport: 'stdio', command: 'x', env: [{ key: '1X', value: 'v' }] }).ok).toBe(false);
    expect(validateSpec({ name: 'f', transport: 'stdio', command: 'x', env: [{ key: 'A', value: '1' }, { key: 'A', value: '2' }] }).ok).toBe(false);
  });
  it('checks an http spec', () => {
    const s = ok(validateSpec({ name: 'r', transport: 'http', url: 'https://example.com/mcp', headers: [{ name: 'X-Api-Key', value: 'k' }] }));
    expect(s.headers).toEqual([{ name: 'X-Api-Key', value: 'k' }]);
    expect(validateSpec({ name: 'r', transport: 'sse', url: 'http://example.com' }).ok).toBe(false);
    expect(validateSpec({ name: 'r', transport: 'http', url: 'https://x.io', headers: [{ name: 'Bad Name', value: 'k' }] }).ok).toBe(false);
    expect(validateSpec({ name: 'r', transport: 'http', url: 'https://x.io', headers: [{ name: 'A', value: 'k\r\nB: c' }] }).ok).toBe(false);
    expect(validateSpec({ name: 'r', transport: 'http', url: 'https://x.io', headers: [{ name: 'A', value: '1' }, { name: 'a', value: '2' }] }).ok).toBe(false);
  });
});

describe('argv', () => {
  it('stdio: scope local, env after the name, command after --', () => {
    const s = ok(validateSpec({ name: 'files', transport: 'stdio', command: 'node', args: ['-v', '--flag', 'a b; rm -rf /'], env: [{ key: 'A', value: '1' }, { key: 'B', value: 'x y' }] }));
    expect(buildAddArgv(s)).toEqual(['mcp', 'add', '--scope', 'local', 'files', '--env', 'A=1', '--env', 'B=x y', '--', 'node', '-v', '--flag', 'a b; rm -rf /']);
  });
  it('http and sse: transport, name, url, then headers', () => {
    const s = ok(validateSpec({ name: 'r', transport: 'http', url: 'https://example.com/mcp', headers: [{ name: 'Authorization', value: 'Bearer t' }] }));
    expect(buildAddArgv(s)).toEqual(['mcp', 'add', '--scope', 'local', '--transport', 'http', 'r', 'https://example.com/mcp', '--header', 'Authorization: Bearer t']);
    expect(buildAddArgv(ok(validateSpec({ name: 'e', transport: 'sse', url: 'https://example.com/sse' })))).toEqual(['mcp', 'add', '--scope', 'local', '--transport', 'sse', 'e', 'https://example.com/sse']);
  });
  it('remove and login', () => {
    expect(buildRemoveArgv('files')).toEqual(['mcp', 'remove', '--scope', 'local', 'files']);
    expect(buildLoginArgv('files')).toEqual(['mcp', 'login', 'files']);
  });
});

describe('formToSpec', () => {
  it('turns lines into arguments, variables and headers', () => {
    const f = { ...emptyConnectorForm(), name: ' files ', command: 'npx', args: '-y\n\n@scope/pkg\n', env: 'TOKEN=a=b\nX=' };
    expect(ok(formToSpec(f))).toEqual({ name: 'files', transport: 'stdio', command: 'npx', args: ['-y', '@scope/pkg'], env: [{ key: 'TOKEN', value: 'a=b' }, { key: 'X', value: '' }] });
    const h = { ...emptyConnectorForm(), name: 'r', transport: 'http' as const, url: ' https://example.com/mcp ', headers: 'Authorization: Bearer abc\nX-A:b' };
    expect(ok(formToSpec(h)).headers).toEqual([{ name: 'Authorization', value: 'Bearer abc' }, { name: 'X-A', value: 'b' }]);
  });
  it('refuses a line without its separator', () => {
    expect(formToSpec({ ...emptyConnectorForm(), name: 'f', command: 'x', env: 'NOEQUALS' }).ok).toBe(false);
    expect(formToSpec({ ...emptyConnectorForm(), name: 'r', transport: 'sse', url: 'https://x.io', headers: 'nocolon' }).ok).toBe(false);
  });
});

import { looksLikeSecret as looksLikeSecretFn } from '../src/shared/connector-spec';
describe('looksLikeSecret', () => {
  it('flags tokens, keys, assignments and bearer values', () => {
    expect(looksLikeSecretFn('node', ['server.js', '--token=abc123'])).toBe(true);
    expect(looksLikeSecretFn('node', ['--api-key', 'abc123'])).toBe(true);
    expect(looksLikeSecretFn('npx -y pkg --password hunter22', [])).toBe(true);
    expect(looksLikeSecretFn('node', ['API_KEY=abc123'])).toBe(true);
    expect(looksLikeSecretFn('node', ['--header', 'Authorization: Bearer abcdef123456'])).toBe(true);
    expect(looksLikeSecretFn('node', ['x', 'sk-abcdefghijklmnopqrstuvwx'])).toBe(true);
  });
  it('leaves ordinary command lines alone', () => {
    expect(looksLikeSecretFn('npx', ['-y', '@scope/server', '--port=3000', '--verbose'])).toBe(false);
    expect(looksLikeSecretFn('node', ['server.js', '--token'])).toBe(false);
    expect(looksLikeSecretFn('uvx', ['mcp-server-git', '--repository', '/tmp/repo'])).toBe(false);
    expect(looksLikeSecretFn('', [])).toBe(false);
  });
});

describe('claude.ai helpers', () => {
  it('points at the claude.ai connectors page', () => {
    expect(CLAUDE_AI_CONNECTORS_URL).toBe('https://claude.ai/customize/connectors');
  });
  it('knows a claude.ai connector name', () => {
    expect(CLAUDE_AI_NAME.test('claude.ai Example Tracker')).toBe(true);
    expect(CLAUDE_AI_NAME.test('claude.ai Jira (Cloud) & more')).toBe(true);
    expect(CLAUDE_AI_NAME.test('claude.ai ')).toBe(false);
    expect(CLAUDE_AI_NAME.test('claude.ai x;y')).toBe(false);
    expect(CLAUDE_AI_NAME.test('files')).toBe(false);
    expect(CLAUDE_AI_NAME.test('-claude.ai x')).toBe(false);
  });
  it('validates the add-to-claude.ai input: a trimmed name, https only', () => {
    expect(validateWebSpec({ name: ' My Tool ', url: 'https://example.com/mcp' })).toEqual({ ok: true, name: 'My Tool', url: 'https://example.com/mcp' });
    expect(validateWebSpec({ name: '-x', url: 'https://example.com' }).ok).toBe(false);
    expect(validateWebSpec({ name: 'a;b', url: 'https://example.com' }).ok).toBe(false);
    expect(validateWebSpec({ name: 'ok', url: 'http://example.com' }).ok).toBe(false);
    expect(validateWebSpec({ name: 'ok', url: 'http://localhost:3000' }).ok).toBe(false);
    expect(validateWebSpec('x').ok).toBe(false);
  });
  it('builds the argv list', () => {
    expect(buildAddWebArgv('My Tool', 'https://example.com/mcp')).toEqual(['mcp', 'add', '--web', 'My Tool', 'https://example.com/mcp']);
  });
});
