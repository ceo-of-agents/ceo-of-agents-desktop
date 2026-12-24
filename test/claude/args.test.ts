import { describe, expect, it } from 'vitest';
import en from '../../src/shared/strings/en.json';
import { buildClaudeArgs, withAskRules } from '../../src/main/claude/args';
import { APP_SESSION_ENV, APP_SESSION_PROMPT, APP_VERSION, appSessionEnv, SCHEDULED_COS_PROMPT } from '../../src/main/config';
import { PLAN_TOOL } from '../../src/shared/remote-trigger-name';
import pkg from '../../package.json';

describe('buildClaudeArgs', () => {
  it('builds the base arguments', () => {
    const a = buildClaudeArgs({ permissionMode: 'default', effort: 'high', mcpConfigJson: '{"mcpServers":{}}', allowedTools: ['Skill(ceo-of-agents:*)'] });
    expect(a).toEqual([
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--append-system-prompt', APP_SESSION_PROMPT,
      '--permission-mode', 'default',
      '--permission-prompt-tool', 'mcp__coa__permission_prompt',
      '--mcp-config', '{"mcpServers":{}}',
      '--setting-sources', 'project,local',
      '--settings', '{"permissions":{"ask":["RemoteTrigger"]}}',
      '--allowedTools', 'Skill(ceo-of-agents:*)',
      '--effort', 'high',
    ]);
  });

  it('passes --strict-mcp-config (the MCP lock) right after the --mcp-config value, before --setting-sources, only when strictMcp is set', () => {
    const base = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{"mcpServers":{"coa":{}}}', allowedTools: ['A'], settingsJson: '{"deniedMcpServers":[]}', agent: 'max' };
    expect(buildClaudeArgs({ ...base, strictMcp: false })).not.toContain('--strict-mcp-config');
    expect(buildClaudeArgs(base)).not.toContain('--strict-mcp-config');
    const a = buildClaudeArgs({ ...base, strictMcp: true });
    const i = a.indexOf('--mcp-config');
    expect(a.slice(i, i + 5)).toEqual(['--mcp-config', '{"mcpServers":{"coa":{}}}', '--strict-mcp-config', '--setting-sources', 'project,local']);
    expect(a.filter((x) => x === '--strict-mcp-config')).toHaveLength(1);
    expect(a).toContain('--permission-prompt-tool');
    // nothing else changes
    expect(a.filter((x) => x !== '--strict-mcp-config')).toEqual(buildClaudeArgs(base));
  });

  it('never passes --strict-mcp-config by default, so a chat loads the servers Claude Code loads in the hq folder', () => {
    const a = buildClaudeArgs({ permissionMode: 'default', effort: 'high', mcpConfigJson: '{}', allowedTools: ['A'], settingsJson: '{"deniedMcpServers":[]}', disallowedTools: ['mcp__x__*'], agent: 'max' });
    expect(a).not.toContain('--strict-mcp-config');
    expect(a.filter((x) => x === '--mcp-config')).toHaveLength(1);
  });

  it('always passes --settings right after --setting-sources, asking for RemoteTrigger and keeping the given keys', () => {
    const base = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{"mcpServers":{"coa":{}}}', allowedTools: ['A'] };
    const ask = { permissions: { ask: ['RemoteTrigger'] } };
    const denied = { deniedMcpServers: [{ serverName: 'example-forbidden' }] };
    for (const [given, want] of [[undefined, ask], ['', ask], [null, ask], [JSON.stringify(denied), { ...denied, ...ask }]] as const) {
      const a = buildClaudeArgs({ ...base, settingsJson: given });
      const i = a.indexOf('--setting-sources');
      expect(a.slice(i, i + 3)).toEqual(['--setting-sources', 'project,local', '--settings']);
      expect(JSON.parse(a[i + 3])).toEqual(want);
      expect(a.filter((x) => x === '--settings')).toHaveLength(1);
    }
  });

  it('withAskRules merges into existing permissions and always gives valid JSON', () => {
    expect(JSON.parse(withAskRules('{"permissions":{"ask":["WebFetch","RemoteTrigger"],"deny":["X"]},"a":1}'))).toEqual({ permissions: { ask: ['WebFetch', 'RemoteTrigger'], deny: ['X'] }, a: 1 });
    for (const bad of ['{ nope', '[1]', '7', 'null']) expect(JSON.parse(withAskRules(bad)), bad).toEqual({ permissions: { ask: ['RemoteTrigger'] } });
  });

  it('--mcp-config is variadic: an option always follows its value', () => {
    for (const settingsJson of [null, '{"deniedMcpServers":[]}']) {
      const a = buildClaudeArgs({ permissionMode: 'default', effort: 'high', mcpConfigJson: '{"mcpServers":{"coa":{}}}', allowedTools: [], settingsJson });
      const i = a.indexOf('--mcp-config');
      expect(a[i + 1]).toBe('{"mcpServers":{"coa":{}}}');
      expect(a[i + 2]).toBe('--setting-sources');
    }
  });

  it('adds the optional flags', () => {
    const a = buildClaudeArgs({
      permissionMode: 'acceptEdits',
      effort: 'medium',
      mcpConfigJson: '{}',
      allowedTools: ['A', 'B'],
      resumeSessionId: 's1',
      agent: 'max',
      model: 'haiku',
      pluginDir: '/p',
    });
    expect(a).toContain('acceptEdits');
    expect(a.join(' ')).toContain('--allowedTools A B');
    expect(a.slice(-10)).toEqual(['--resume', 's1', '--agent', 'max', '--model', 'haiku', '--effort', 'medium', '--plugin-dir', '/p']);
  });

  it('passes each rule as its own argument and adds the deny list', () => {
    const a = buildClaudeArgs({
      permissionMode: 'default',
      effort: 'low',
      mcpConfigJson: '{}',
      allowedTools: ['Bash(git log:*)', 'Edit(a b, c/**)'],
      disallowedTools: ['Bash(rm:*)'],
    });
    const i = a.indexOf('--allowedTools');
    expect(a.slice(i, i + 7)).toEqual(['--allowedTools', 'Bash(git log:*)', 'Edit(a b, c/**)', '--disallowedTools', 'Bash(rm:*)', '--effort', 'low']);
  });

  it('omits empty optionals', () => {
    const a = buildClaudeArgs({ permissionMode: 'plan', effort: 'low', mcpConfigJson: '{}', allowedTools: [], resumeSessionId: null, agent: null });
    for (const f of ['--resume', '--agent', '--model', '--plugin-dir', '--allowedTools', '--disallowedTools']) expect(a).not.toContain(f);
  });

  it('passes --model only when a model resolves, and always --effort', () => {
    const base = { permissionMode: 'default' as const, mcpConfigJson: '{}', allowedTools: [] };
    const none = buildClaudeArgs({ ...base, effort: 'xhigh', model: null });
    expect(none).not.toContain('--model');
    expect(none.slice(-2)).toEqual(['--effort', 'xhigh']);
    const withModel = buildClaudeArgs({ ...base, effort: 'max', model: 'opus' });
    expect(withModel.slice(-4)).toEqual(['--model', 'opus', '--effort', 'max']);
  });

  it('an option always follows the variadic rule lists', () => {
    const base = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{}', allowedTools: ['A', 'B'], disallowedTools: ['Bash(rm:*)', 'mcp__x__*'] };
    for (const agent of [undefined, 'max']) {
      const a = buildClaudeArgs({ ...base, agent });
      for (const flag of ['--allowedTools', '--disallowedTools']) {
        const j = a.indexOf(flag);
        const next = a.findIndex((x, k) => k > j && x.startsWith('--'));
        expect(next).toBeGreaterThan(j);
        expect(a.slice(j + 1, next).every((x) => !x.startsWith('--'))).toBe(true);
      }
    }
  });
});

describe('app session signal', () => {
  it('names the UI labels as they are in en.json', () => {
    const labels = en as Record<string, string>;
    const keys = ['plugin.update', 'settings.apply', 'menu.chat', 'menu.newSession', 'orgchart.menu.chat', 'settings.section.connectors'];
    for (const k of keys) {
      expect(labels[k], k).toBeTruthy();
      expect(APP_SESSION_PROMPT, k).toContain(labels[k]);
    }
  });

  it('passes the exact append-system-prompt text once, whatever the other options', () => {
    const a = buildClaudeArgs({ permissionMode: 'plan', effort: 'low', mcpConfigJson: '{}', allowedTools: ['A'], agent: 'x', resumeSessionId: 's' });
    expect(a.filter((x) => x === '--append-system-prompt')).toHaveLength(1);
    expect(a[a.indexOf('--append-system-prompt') + 1]).toBe(APP_SESSION_PROMPT);
    expect(APP_SESSION_PROMPT).toBe(
      `[ceo-of-agents] app session (app ${pkg.version}): this chat runs inside the CEO of Agents desktop app. Write pending items as [title](coa:item/<code>) and decisions as [summary](coa:decision/<number>). Open a reply with [title](coa:chapter/<slug>) when the topic changes: a chapter link goes only on the first line of a reply, alone in its paragraph, never further down, and never in place of a quote line. Only when one reply answers two or more messages you received since your last reply, put a line [a few words of that message](coa:quote/<n>) on its own line directly above the part that answers it, n being that message's number in the order the messages were sent, from 1, a handoff note counting as a message; for example: [the login bug](coa:quote/1), the answer to it, then [the price question](coa:quote/2), the answer to it. Every answered message gets its quote line, and two quote lines never sit together. The user cannot type slash commands here. A message the user starts with ! runs as a shell command in the hq folder after the user confirms. The app restarts chats itself: the Update button in the top bar updates the plugin and restarts the chats, Settings > Apply now restarts them after a settings change, and Chat > New Session starts a fresh session. Connectors are listed in Settings > Connectors. A department chat opens from the org chart (Open chat). Never ask the user to restart Claude Code or to run /plugin, /mcp or claude --agent.`,
    );
    expect(APP_SESSION_PROMPT.startsWith('[ceo-of-agents] app session')).toBe(true);
    expect(APP_SESSION_PROMPT.startsWith(`[ceo-of-agents] app session (app ${pkg.version}): `)).toBe(true);
    expect(APP_VERSION).toBe(pkg.version);
  });

  it('is the same on every call (a constant, so it never triggers a restart)', () => {
    const o = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{}', allowedTools: ['A'] };
    expect(buildClaudeArgs(o)).toEqual(buildClaudeArgs({ ...o }));
  });

  it('sets CEO_OF_AGENTS_APP=1 and the app version in the session env', () => {
    expect(APP_SESSION_ENV).toBe('CEO_OF_AGENTS_APP');
    expect(appSessionEnv()).toEqual({ CEO_OF_AGENTS_APP: '1', CEO_OF_AGENTS_APP_VERSION: pkg.version });
  });
  it('adds each extra folder after one --add-dir, before the next option', () => {
    const base = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{}', allowedTools: [] };
    expect(buildClaudeArgs(base)).not.toContain('--add-dir');
    const a = buildClaudeArgs({ ...base, addDirs: ['/Users/me/Notes'] });
    expect(a[a.indexOf('--add-dir') + 1]).toBe('/Users/me/Notes');
    expect(a[a.indexOf('--add-dir') + 2]).toBe('--effort');
  });
});

describe('buildClaudeArgs --agents', () => {
  const base = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{}', allowedTools: ['A'] };
  it('passes --agents right before --agent, only when set', () => {
    expect(buildClaudeArgs({ ...base, agent: 'x' })).not.toContain('--agents');
    const json = '{"x":{"description":"d","prompt":"p"}}';
    const a = buildClaudeArgs({ ...base, agent: 'x', agentsJson: json });
    expect(a[a.indexOf('--agents') + 1]).toBe(json);
    expect(a.indexOf('--agents') + 2).toBe(a.indexOf('--agent'));
    expect(a).toContain('--setting-sources');
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('project,local');
  });

  it('passes --append-system-prompt-file right after --append-system-prompt, only when set; nothing else changes', () => {
    const base = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{"mcpServers":{}}', allowedTools: ['A', 'Skill(x)'], disallowedTools: ['B'], agent: 'max', agentsJson: '{"max":{}}', addDirs: ['/d'] };
    const none = buildClaudeArgs(base);
    expect(none).not.toContain('--append-system-prompt-file');
    expect(buildClaudeArgs({ ...base, appendSystemPromptFile: null })).toEqual(none);
    expect(buildClaudeArgs({ ...base, appendSystemPromptFile: '' })).toEqual(none);
    const a = buildClaudeArgs({ ...base, appendSystemPromptFile: '/data/session-skills/cos.md' });
    const i = a.indexOf('--append-system-prompt');
    expect(a.slice(i, i + 5)).toEqual(['--append-system-prompt', APP_SESSION_PROMPT, '--append-system-prompt-file', '/data/session-skills/cos.md', '--permission-mode']);
    expect(a.filter((x) => x === '--append-system-prompt-file')).toHaveLength(1);
    expect(a.filter((x) => x !== '--append-system-prompt-file' && x !== '/data/session-skills/cos.md')).toEqual(none);
    // it never ends up inside a variadic flag: the value before it is single-valued and the flag after it starts with --
    expect(a[a.indexOf('--append-system-prompt-file') + 2].startsWith('--')).toBe(true);
    expect(a.slice(a.indexOf('--allowedTools') + 1, a.indexOf('--allowedTools') + 3)).toEqual(['A', 'Skill(x)']);
    expect(a).toContain('--setting-sources');
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('project,local');
  });

  it('adds the extra sentence to the same argument; without one the text is the same as before', () => {
    const base = { permissionMode: 'default' as const, effort: 'high' as const, mcpConfigJson: '{}', allowedTools: ['A'] };
    expect(buildClaudeArgs({ ...base, appPromptExtra: null })).toEqual(buildClaudeArgs(base));
    const a = buildClaudeArgs({ ...base, appPromptExtra: SCHEDULED_COS_PROMPT });
    expect(a[a.indexOf('--append-system-prompt') + 1]).toBe(`${APP_SESSION_PROMPT} ${SCHEDULED_COS_PROMPT}`);
    expect(a).toHaveLength(buildClaudeArgs(base).length);
    expect(SCHEDULED_COS_PROMPT).toContain(PLAN_TOOL);
  });
});
