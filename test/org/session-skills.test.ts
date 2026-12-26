import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_SESSION_PROMPT, RESULTS_PROMPT } from '../../src/main/config';
import { OrgSession } from '../../src/main/org/org-session';
import type { PluginInfo } from '../../src/main/skills/sources';
import type { Settings } from '../../src/shared/types';

const ORG_YAML = `org:
  id: T
  name: Test Org
cos:
  display_name: "Ada"
departments:
  - id: engineering
    agent: max
    display_name: Max
  - id: design-brand
    agent: bea
    display_name: Bea
    from_catalog: own
`;
const CLAUDE_MD = `# Test

| Agent | Name | Role | Id | Use for |
|---|---|---|---|---|
| max | Max | Engineering | engineering | Code |
| bea | Bea | Design and brand | design-brand | Identity |
`;

let root: string;
let hq: string;
let data: string;
let org: OrgSession;
let plugins: PluginInfo[] | null;
let oldConfigDir: string | undefined;
let renewAt = 100_000;

const write = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const skill = (dir: string, name: string, body = 'Do it.\n', extra = ''): void => write(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: Does ${name} for the team\n${extra}---\n${body}`);
const roles = (text: string): void => write(path.join(hq, 'company', 'skills.yaml'), `schema: skills/1\nroles:\n${text}`);
const argsOf = (threadId: string, agent: string | null): string[] => (org as any).makeSession(threadId, null, agent).args; // eslint-disable-line @typescript-eslint/no-explicit-any
const pair = (args: string[], flag: string): string => args[args.indexOf(flag) + 1];
const list = (args: string[], flag: string): string[] => {
  const i = args.indexOf(flag);
  const out: string[] = [];
  for (let j = i + 1; i >= 0 && j < args.length && !args[j].startsWith('--'); j++) out.push(args[j]);
  return out;
};
const pending = (threadId: string, agent: string | null): boolean => (org as any).runPending(threadId, agent); // eslint-disable-line @typescript-eslint/no-explicit-any
const cosFile = (): string => path.join(data, 'session-skills', 'cos.md');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-sskills-'));
  hq = path.join(root, 'hq');
  data = path.join(root, 'data');
  fs.mkdirSync(hq, { recursive: true });
  write(path.join(hq, 'org.yaml'), ORG_YAML);
  write(path.join(hq, 'CLAUDE.md'), CLAUDE_MD);
  write(path.join(hq, '.claude', 'agents', 'max.md'), '---\nname: max\ndescription: Engineering\ntools: Read\nmodel: opus\n---\nYou are Max.\n');
  oldConfigDir = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'config');
  plugins = null;
  renewAt = 100_000;
  org = new OrgSession('o1', hq, data, {
    claudePath: () => 'claude',
    settings: () => ({ permissionMode: 'default', effort: 'medium', cosModel: 'opus' }) as Settings,
    skillPlugins: () => plugins,
    broker: { register: () => '{}', unregister: () => undefined, denyPending: vi.fn(() => 0) } as never,
    serverScript: 'server.js',
    nodePath: process.execPath,
    canStart: () => null,
    emit: () => undefined,
    renewSessionAtTokens: () => renewAt,
  });
});
afterEach(async () => {
  if (oldConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = oldConfigDir;
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('connected skills in chat processes', () => {
  it('passes no flag, no file and no rule while the role has no assigned skills', () => {
    const a = argsOf('cos', null);
    expect(a).not.toContain('--append-system-prompt-file');
    expect(list(a, '--allowedTools').some((r) => r.startsWith('Skill(') && r !== 'Skill(ceo-of-agents:*)')).toBe(false);
    expect(fs.existsSync(path.join(data, 'session-skills'))).toBe(false);
  });

  it('the chief of staff gets its file after --append-system-prompt, with the skills text inside; sessions keep --setting-sources project,local', () => {
    skill(path.join(hq, '.claude', 'skills'), 'alpha', 'Alpha body.\n');
    roles('  cos:\n    skills: [org/alpha]\n');
    const a = argsOf('cos', null);
    const i = a.indexOf('--append-system-prompt');
    expect(a.slice(i, i + 4)).toEqual(['--append-system-prompt', APP_SESSION_PROMPT, '--append-system-prompt-file', cosFile()]);
    expect(fs.readFileSync(cosFile(), 'utf8')).toContain('Skill: alpha\nBase directory for this skill: ');
    expect(fs.readFileSync(cosFile(), 'utf8')).toContain('Alpha body.');
    expect(pair(a, '--setting-sources')).toBe('project,local');
  });

  it('a department chat gets the file of its own role, not the chief of staff\'s', () => {
    skill(path.join(hq, '.claude', 'skills'), 'alpha');
    skill(path.join(hq, '.claude', 'skills'), 'beta');
    roles('  cos:\n    skills: [org/alpha]\n  engineering:\n    skills: [org/beta]\n');
    const a = argsOf('tab:1', 'max');
    expect(pair(a, '--append-system-prompt-file')).toBe(path.join(data, 'session-skills', 'engineering.md'));
    expect(fs.readFileSync(path.join(data, 'session-skills', 'engineering.md'), 'utf8')).toContain('Skill: beta');
    expect(pair(a, '--setting-sources')).toBe('project,local');
    expect(argsOf('tab:2', 'bea')).not.toContain('--append-system-prompt-file');
  });

  it('adds Skill(<name>) to --allowedTools only for assigned skills with allowed-tools, and writes nothing into the hq settings', () => {
    skill(path.join(hq, '.claude', 'skills'), 'alpha');
    skill(path.join(hq, '.claude', 'skills'), 'beta', 'B\n', 'allowed-tools: Read\n');
    roles('  cos:\n    skills: [org/alpha, org/beta]\n');
    const allow = list(argsOf('cos', null), '--allowedTools');
    expect(allow).toContain('Skill(beta)');
    expect(allow).not.toContain('Skill(alpha)');
    expect(allow[0]).toBe('Skill(ceo-of-agents:*)');
    expect(fs.existsSync(path.join(hq, '.claude', 'settings.json'))).toBe(false);
    expect(fs.existsSync(path.join(hq, '.claude', 'settings.local.json'))).toBe(false);
  });

  it('a plugin skill resolves through a plugin listed as loaded in the org; one that is not listed is skipped and the session still starts', () => {
    const install = path.join(root, 'plugins', 'kit');
    skill(path.join(install, 'skills'), 'gamma', 'G\n', 'allowed-tools: Read\n');
    skill(path.join(hq, '.claude', 'skills'), 'alpha');
    roles('  cos:\n    skills: [plugin/kit/gamma, org/alpha]\n');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const without = argsOf('cos', null);
      expect(fs.readFileSync(cosFile(), 'utf8')).not.toContain('kit:gamma');
      expect(list(without, '--allowedTools')).not.toContain('Skill(kit:gamma)');
      expect(warn).toHaveBeenCalled();
      plugins = [{ id: 'kit@m', name: 'kit', marketplace: 'm', installPath: install, scope: 'project', enabled: true, projectPath: hq, official: false }];
      const withIt = argsOf('cos', null);
      expect(fs.readFileSync(cosFile(), 'utf8')).toContain('Skill: kit:gamma');
      expect(list(withIt, '--allowedTools')).toContain('Skill(kit:gamma)');
      // a user-scope plugin does not load in app chats: skipped
      plugins = [{ ...plugins[0], scope: 'user', projectPath: undefined }];
      argsOf('cos', null);
      expect(fs.readFileSync(cosFile(), 'utf8')).not.toContain('kit:gamma');
    } finally {
      warn.mockRestore();
    }
  });

  it('rewrites the file only when the content changed, and removes it when the role has no skills any more', () => {
    skill(path.join(hq, '.claude', 'skills'), 'alpha', 'One.\n');
    roles('  cos:\n    skills: [org/alpha]\n');
    argsOf('cos', null);
    const old = new Date(Date.now() - 3_600_000);
    fs.utimesSync(cosFile(), old, old);
    argsOf('cos', null);
    expect(Math.round(fs.statSync(cosFile()).mtimeMs)).toBe(old.getTime());
    skill(path.join(hq, '.claude', 'skills'), 'alpha', 'Two.\n');
    argsOf('cos', null);
    expect(fs.readFileSync(cosFile(), 'utf8')).toContain('Two.');
    roles('  cos:\n    skills: []\n');
    expect(argsOf('cos', null)).not.toContain('--append-system-prompt-file');
    expect(fs.existsSync(cosFile())).toBe(false);
  });

  it('a change of the assigned skills makes the next message restart the process (runPending), like any rule change', () => {
    skill(path.join(hq, '.claude', 'skills'), 'alpha', 'One.\n');
    skill(path.join(hq, '.claude', 'skills'), 'beta', 'B\n', 'allowed-tools: Read\n');
    roles('  cos:\n    skills: [org/alpha]\n');
    argsOf('cos', null);
    expect(pending('cos', null)).toBe(false);
    skill(path.join(hq, '.claude', 'skills'), 'alpha', 'Edited.\n');
    expect(pending('cos', null)).toBe(true);
    argsOf('cos', null);
    expect(pending('cos', null)).toBe(false);
    roles('  cos:\n    skills: [org/alpha, org/beta]\n');
    expect(pending('cos', null)).toBe(true);
    argsOf('cos', null);
    expect(pending('cos', null)).toBe(false);
    roles('  cos:\n    skills: []\n');
    expect(pending('cos', null)).toBe(true);
    argsOf('cos', null);
    expect(pending('cos', null)).toBe(false);
  });

  it('an own user-level agent gets skills and Skill disallowed (only-assigned) in the --agents JSON; its file is untouched', () => {
    const agentFile = path.join(root, 'config', 'agents', 'bea.md');
    const text = '---\nname: bea\ndescription: Design\ntools: Read\ndisallowedTools: WebFetch\n---\nYou are Bea.\n';
    write(agentFile, text);
    skill(path.join(hq, '.claude', 'skills'), 'alpha');
    roles('  design-brand:\n    mode: only-assigned\n    skills: [org/alpha]\n');
    const a = argsOf('tab:1', 'bea');
    const def = JSON.parse(pair(a, '--agents')).bea;
    expect(def).toMatchObject({ skills: ['alpha'], disallowedTools: ['WebFetch', 'Skill'], tools: ['Read'] });
    expect(pair(a, '--append-system-prompt-file')).toBe(path.join(data, 'session-skills', 'design-brand.md'));
    expect(fs.readFileSync(agentFile, 'utf8')).toBe(text);
    expect(pending('tab:1', 'bea')).toBe(false);
    roles('  design-brand:\n    skills: [org/alpha]\n');
    expect(pending('tab:1', 'bea')).toBe(true);
    const plus = JSON.parse(pair(argsOf('tab:1', 'bea'), '--agents')).bea;
    expect(plus.skills).toEqual(['alpha']);
    expect(plus).not.toHaveProperty('disallowedTools');
  });

  it('a department with an agent file in the hq gets no --agents JSON (its file carries skills and disallowedTools)', () => {
    skill(path.join(hq, '.claude', 'skills'), 'alpha');
    roles('  engineering:\n    mode: only-assigned\n    skills: [org/alpha]\n');
    expect(argsOf('tab:1', 'max')).not.toContain('--agents');
  });
});

describe('mid-turn compaction in chat processes', () => {
  const envOf = (threadId: string, agent: string | null): NodeJS.ProcessEnv => (org as any).makeSession(threadId, null, agent).o.env; // eslint-disable-line @typescript-eslint/no-explicit-any
  const KEYS = ['CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT'];
  let saved: Record<string, string | undefined>;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('the child env of the chief of staff and of a department chat carries the window: limit + 33000', () => {
    expect(envOf('cos', null).CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe('133000');
    expect(envOf('t1', 'max').CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe('133000');
    renewAt = 50_000;
    expect(envOf('cos', null).CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe('100000');
  });

  it('a limit of 0 or the user own variable leaves it unset or as it is', () => {
    renewAt = 0;
    expect(envOf('cos', null).CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined();
    renewAt = 100_000;
    process.env.DISABLE_AUTO_COMPACT = '1';
    expect(envOf('cos', null).CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBeUndefined();
    delete process.env.DISABLE_AUTO_COMPACT;
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '250000';
    expect(envOf('cos', null).CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe('250000');
  });

  it('a changed limit shows as a pending restart for a process already running', () => {
    (org as any).makeSession('cos', null, null); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(pending('cos', null)).toBe(false);
    renewAt = 200_000;
    expect(pending('cos', null)).toBe(true);
  });
});

describe('the mark of a finished result', () => {
  const lineOf = (threadId: string, agent: string | null): string => pair(argsOf(threadId, agent), '--append-system-prompt');

  it('leaves the session line as it is while the preview is off', () => {
    expect(lineOf('cos', null)).toBe(APP_SESSION_PROMPT);
    expect(lineOf('tab:1', 'max')).toBe(APP_SESSION_PROMPT);
  });

  it('names coa:result with the preview on, in the chief of staff and department chats, the same every time', () => {
    (org as any).deps.resultPreview = true; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(RESULTS_PROMPT).toContain('[title](coa:result/<path>)');
    for (const [threadId, agent] of [['cos', null], ['tab:1', 'max']] as const) {
      expect(lineOf(threadId, agent)).toBe(`${APP_SESSION_PROMPT} ${RESULTS_PROMPT}`);
      expect(lineOf(threadId, agent)).toBe(lineOf(threadId, agent));
    }
  });
});

