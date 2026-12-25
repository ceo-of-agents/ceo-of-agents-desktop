// What a trial lets run, by the pure rule and by the hook as the app ships it. All data is invented.
import { spawnSync } from 'node:child_process';
import { buildSync } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowOf, trialAllows, type TrialAllow } from '../../src/main/scheduled/trial-guard';
import { PERMISSION_TOOL } from '../../src/shared/remote-trigger-name';

// The hook tests start a process for each call: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-trial-hook-'));
const folder = path.join(root, 'copy');
const inFolder = (...p: string[]) => path.join(folder, ...p);
const LIST = { name: 'mcp__notes__list_notes', server: 'notes' };
const ALLOW: TrialAllow = { tools: [LIST], folder };

describe('allowOf', () => {
  it('takes a list of exact names and a folder or none', () => {
    expect(allowOf(ALLOW)).toEqual(ALLOW);
    expect(allowOf({ tools: [], folder: null })).toEqual({ tools: [], folder: null });
  });

  it.each<[string, unknown]>([
    ['not an object', null],
    ['a list', []],
    ['no tools', { folder: null }],
    ['no folder', { tools: [] }],
    ['an extra key', { tools: [], folder: null, more: 1 }],
    ['tools not a list', { tools: 'mcp__a__b', folder: null }],
    ['a tool not an object', { tools: ['mcp__a__b'], folder: null }],
    ['a tool with no name', { tools: [{ server: 'a' }], folder: null }],
    ['a tool with no server', { tools: [{ name: 'mcp__a__b' }], folder: null }],
    ['an empty server', { tools: [{ name: 'mcp__a__b', server: '' }], folder: null }],
    ['a tool with an extra key', { tools: [{ name: 'mcp__a__b', server: 'a', more: 1 }], folder: null }],
    ['a built-in tool', { tools: [{ name: 'Bash', server: 'a' }], folder: null }],
    ['the bare prefix', { tools: [{ name: 'mcp__', server: 'a' }], folder: null }],
    ['a wildcard', { tools: [{ name: 'mcp__notes__*', server: 'notes' }], folder: null }],
    ['a tool of the app', { tools: [{ name: 'mcp__coa__permission_prompt', server: 'coa' }], folder: null }],
    ['one bad tool among good ones', { tools: [{ name: 'mcp__a__b', server: 'a' }, { name: 'Write', server: 'a' }], folder: null }],
    ['a relative folder', { tools: [], folder: 'copy' }],
    ['a folder with NUL', { tools: [], folder: `${folder}\0` }],
    ['a folder not a string', { tools: [], folder: 3 }],
  ])('refuses %s', (_name, value) => {
    expect(allowOf(value)).toBeNull();
  });
});

describe('trialAllows', () => {
  it.each<[string, unknown]>([
    ['mcp__notes__list_notes', {}],
    ['Read', { file_path: inFolder('a.md') }],
    ['Read', { file_path: inFolder('a', '..', 'b.md'), offset: 2 }],
    ['Read', { file_path: inFolder('..notes') }],
    ['Glob', { pattern: '**/*.md' }],
    ['Glob', { pattern: 'company/{a,b}/*.{md,txt}', path: folder }],
    ['Glob', { pattern: '*', path: 'company' }],
    ['Grep', { pattern: '../etc|^/' }],
    ['Grep', { pattern: 'x', path: inFolder('company'), glob: '*.{ts,tsx}', output_mode: 'content' }],
  ])('allows %s %j', (tool, input) => {
    expect(trialAllows(tool, input, ALLOW)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['mcp__notes__delete_note', {}],
    ['mcp__notes__LIST_NOTES', {}],
    ['mcp__notes', {}],
    ['Bash', { command: 'ls' }],
    ['Write', { file_path: inFolder('a') }],
    ['WebFetch', { url: 'https://example.com' }],
    ['Skill', {}],
    ['Agent', {}],
    ['RemoteTrigger', { action: 'list' }],
    ['', {}],
    ['read', { file_path: inFolder('a') }],
    ['Read', null],
    ['Read', {}],
    ['Read', { file_path: 3 }],
    ['Read', { file_path: 'a.md' }],
    ['Read', { file_path: path.join(root, 'secret') }],
    ['Read', { file_path: `${folder}-other/a` }],
    ['Read', { file_path: `${folder}/../secret` }],
    ['Read', { file_path: `${folder}/.. ` }],
    ['Read', { file_path: `${folder}/a\0` }],
    ['Read', { file_path: '~/a' }],
    ['Glob', {}],
    ['Glob', { pattern: 1 }],
    ['Glob', { pattern: '*', path: 1 }],
    ['Glob', { pattern: '*', path: null }],
    ['Glob', { pattern: '*', path: '..' }],
    ['Glob', { pattern: '*', path: root }],
    ['Glob', { pattern: '*', path: '~' }],
    ['Glob', { pattern: '*', path: ' /etc' }],
    ['Glob', { pattern: '/etc/*' }],
    ['Glob', { pattern: '\\\\host\\share\\*' }],
    ['Glob', { pattern: '~/*' }],
    ['Glob', { pattern: '../*' }],
    ['Glob', { pattern: 'a/../../*' }],
    ['Glob', { pattern: 'a\\..\\*' }],
    ['Glob', { pattern: '\\.\\./*' }],
    ['Glob', { pattern: '[.][.]/*' }],
    ['Glob', { pattern: '@(..)/*' }],
    ['Glob', { pattern: 'C:/*' }],
    ['Glob', { pattern: 'c:secret' }],
    ['Glob', { pattern: '{/etc,a}/*' }],
    ['Glob', { pattern: '{a,..}/*' }],
    ['Glob', { pattern: '{a,~}/*' }],
    ['Glob', { pattern: '{a,D:}/*' }],
    ['Glob', { pattern: '.{.,x}/*' }],
    ['Glob', { pattern: '{a..c}' }],
    ['Glob', { pattern: '{a,b}'.repeat(12) }],
    ['Glob', { pattern: 'a\0' }],
    ['Grep', {}],
    ['Grep', { pattern: 'x\0' }],
    ['Grep', { pattern: 'x', path: path.join(root, 'secret') }],
    ['Grep', { pattern: 'x', glob: 1 }],
    ['Grep', { pattern: 'x', glob: '../*' }],
    ['Grep', { pattern: 'x', glob: '!/etc/*' }],
    ['Grep', { pattern: 'x', glob: '*.md ../*' }],
    ['Grep', { pattern: 'x', glob: '*.md,/etc/*' }],
  ])('refuses %s %j', (tool, input) => {
    expect(trialAllows(tool, input, ALLOW)).toBe(false);
  });

  it('refuses reading with no folder', () => {
    const none = { tools: [], folder: null };
    expect(trialAllows('Read', { file_path: inFolder('a') }, none)).toBe(false);
    expect(trialAllows('Glob', { pattern: '*' }, none)).toBe(false);
    expect(trialAllows('Grep', { pattern: 'x' }, none)).toBe(false);
  });

  it('refuses a tool of the app even when listed', () => {
    expect(trialAllows('mcp__coa__other', {}, { tools: [{ name: 'mcp__coa__other', server: 'coa' }], folder })).toBe(false);
  });

  it('wants the listed server when one is named', () => {
    expect(trialAllows(LIST.name, {}, ALLOW, 'notes')).toBe(true);
    expect(trialAllows(LIST.name, {}, ALLOW, 'other')).toBe(false);
    expect(trialAllows(LIST.name, {}, ALLOW, '')).toBe(false);
  });
});

describe('the hook as shipped', () => {
  const HOOK = path.join(root, 'scheduled-trial-hook.js');
  buildSync({ entryPoints: [path.resolve(__dirname, '../../src/main/scheduled/trial-hook.ts')], outfile: HOOK, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error' });
  const allowFile = path.join(root, 'allow.json');
  const log = path.join(root, 'log.jsonl');

  const ask = (stdin: string, args = [allowFile, log]) => {
    const r = spawnSync(process.execPath, [HOOK, ...args], { input: stdin, encoding: 'utf8' });
    expect(r.status).toBe(0);
    if (!r.stdout) return null;
    const out = (JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }).hookSpecificOutput;
    expect(out.permissionDecision).toBe('deny');
    return out.permissionDecisionReason;
  };
  const call = (tool_name: string, tool_input: unknown = {}) => JSON.stringify({ tool_name, tool_input });
  const logged = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string) : []);

  beforeEach(() => {
    fs.rmSync(log, { recursive: true, force: true });
    fs.writeFileSync(allowFile, JSON.stringify(ALLOW));
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('says nothing for an allowed tool and notes it', () => {
    expect(ask(call('mcp__notes__list_notes'))).toBeNull();
    expect(ask(call('Read', { file_path: inFolder('a') }))).toBeNull();
    expect(logged()).toEqual(['mcp__notes__list_notes', 'Read']);
  });

  it('passes ToolSearch and the permission prompt without an allow file', () => {
    fs.rmSync(allowFile);
    expect(ask(call('ToolSearch'))).toBeNull();
    expect(ask(call(PERMISSION_TOOL))).toBeNull();
    expect(logged()).toEqual([]);
  });

  it('denies another tool, and says why', () => {
    expect(ask(call('Bash', { command: 'ls' }))).toMatch(/trial.*only reads.*Do not try another way.*what would be changed/s);
    expect(logged()).toEqual([]);
  });

  it('denies with no allow file, a broken one or one not as expected', () => {
    for (const content of [null, '{', JSON.stringify({ tools: [{ name: 'mcp__notes__*', server: 'notes' }], folder: null })]) {
      if (content === null) fs.rmSync(allowFile);
      else fs.writeFileSync(allowFile, content);
      expect(ask(call('mcp__notes__list_notes'))).not.toBeNull();
    }
    expect(logged()).toEqual([]);
  });

  it('takes the server the call names only when it is the listed one', () => {
    const from = (mcp_server: unknown) => ask(JSON.stringify({ tool_name: LIST.name, tool_input: {}, mcp_server }));
    expect(from({ name: 'notes', source: 'claudeai' })).toBeNull();
    for (const other of [{ name: 'other' }, {}, { name: 3 }, 'notes', null, []]) expect(from(other)).not.toBeNull();
    expect(logged()).toEqual([LIST.name]);
  });

  it('reads the allow file afresh at each call', () => {
    expect(ask(call('mcp__notes__list_notes'))).toBeNull();
    fs.writeFileSync(allowFile, JSON.stringify({ tools: [], folder: null }));
    expect(ask(call('mcp__notes__list_notes'))).not.toBeNull();
  });

  it('denies unreadable input, missing arguments and a log that cannot be written', () => {
    expect(ask('not json')).not.toBeNull();
    expect(ask('')).not.toBeNull();
    expect(ask('null')).not.toBeNull();
    expect(ask(call('mcp__notes__list_notes'), [])).not.toBeNull();
    expect(ask(call('mcp__notes__list_notes'), [allowFile])).not.toBeNull();
    fs.mkdirSync(log);
    expect(ask(call('mcp__notes__list_notes'))).not.toBeNull();
  });
});
