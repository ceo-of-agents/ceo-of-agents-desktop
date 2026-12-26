import { describe, expect, it } from 'vitest';
import { permissionDetails } from '../../src/main/claude/permissions';
import { ruleFor, validateRule } from '../../src/main/claude/rules';
import {
  askOf, canAlwaysAllow, commandError, commandNotes, commandRule, requestPath, saveOf, SCOPE_TEXT, type Ask, type RuleChoice, type SaveView, type Sentence,
} from '../../src/shared/permission-card';
import { t } from '../../src/shared/strings';

const CWD = '/tmp/hq';
const ask = (toolName: string, input: unknown): Ask => askOf({ toolName, input, details: permissionDetails(toolName, input, CWD) });
const say = (s: Sentence): string => {
  expect(t(s.key), s.key).not.toBe(s.key);
  return t(s.key, s.vars);
};
/** The card of step 1 as plain values. */
const card = (toolName: string, input: unknown) => {
  const a = ask(toolName, input);
  return {
    says: a.sentence && say(a.sentence),
    code: Array.isArray(a.code?.text) ? a.code?.text.join('') : a.code?.text,
    label: a.code?.label && t(a.code.label),
    in: a.inText && say(a.inText),
  };
};
const none = { label: undefined, in: undefined };

describe('askOf: every row of step 1', () => {
  it.each([
    ['Bash', { command: 'git status', description: 'not shown' }, 'Run this command', 'git status'],
    ['PowerShell', { command: 'Get-ChildItem' }, 'Run this PowerShell command', 'Get-ChildItem'],
    ['Edit', { file_path: '/tmp/hq/docs/a.md' }, 'Change this file', 'docs/a.md'],
    ['MultiEdit', { file_path: '/other/a.md' }, 'Change this file', '/other/a.md'],
    ['Write', { file_path: '/tmp/hq/a.md' }, 'Create this file, or replace what is in it', 'a.md'],
    ['NotebookEdit', { notebook_path: '/tmp/hq/a.ipynb' }, 'Change this notebook', 'a.ipynb'],
    ['Read', { file_path: '/etc/hosts' }, 'Read this file', '/etc/hosts'],
    ['NotebookRead', { notebook_path: '/tmp/hq/a.ipynb' }, 'Read this file', 'a.ipynb'],
    ['LS', { path: '/tmp/hq/docs' }, 'List this folder', 'docs'],
    ['WebFetch', { url: 'https://example.com/a?b=1' }, 'Open this web address', 'https://example.com/a?b=1'],
    ['WebSearch', { query: 'sample query' }, 'Search the web for this', 'sample query'],
    ['ExitPlanMode', { plan: '1. Do it\n2. Check' }, 'Start work on this plan', '1. Do it\n2. Check'],
  ])('%s', (tool, input, says, code) => {
    expect(card(tool, input)).toEqual({ says, code, ...none });
  });

  it('a search says where', () => {
    expect(card('Grep', { pattern: 'TODO', path: '/tmp/hq/src' })).toEqual({ says: 'Search inside files for this text', code: 'TODO', label: undefined, in: 'In src' });
    expect(card('Glob', { pattern: '**/*.md' })).toEqual({ says: 'Find files with names like this', code: '**/*.md', label: undefined, in: "In the org's folder" });
    expect(card('Grep', { pattern: 'a', file_path: '/x' }).in).toBe("In the org's folder");
  });

  it('a skill, with and without what it is given', () => {
    expect(card('Skill', { skill: 'review', args: 'the draft' })).toEqual({ says: 'Use the skill review', code: 'the draft', label: 'What it is given', in: undefined });
    expect(card('Skill', { name: 'review' })).toEqual({ says: 'Use the skill review', code: undefined, ...none });
    expect(card('Skill', { skill: 'review', args: { n: 1 } }).code).toBe('{\n  "n": 1\n}');
    expect(ask('Skill', { skill: 'review' }).sentence?.codeVars).toEqual(['name']);
  });

  it('a connector', () => {
    expect(card('mcp__tracker__create__item', { title: 'x' })).toEqual({ says: 'Use create__item from the connector tracker', code: '{\n  "title": "x"\n}', label: 'What it sends', in: undefined });
    expect(card('mcp__tracker__list', {}).code).toBeUndefined();
    expect(ask('mcp__tracker__list', {}).sentence?.codeVars).toEqual(['tool', 'server']);
    for (const name of ['mcp__tracker', 'mcp____x', 'mcp__tracker__']) expect(card(name, {}).says).toBe(`Use the tool ${name}`);
  });

  it('anything else, and a request without its main value', () => {
    expect(card('NewTool', { a: 1 })).toEqual({ says: 'Use the tool NewTool', code: '{\n  "a": 1\n}', label: 'What it asks for', in: undefined });
    for (const input of [{}, null, undefined]) expect(ask('NewTool', input).code).toBeUndefined();
    const missing: Array<[string, unknown]> = [
      ['Bash', {}], ['Bash', { command: '' }], ['PowerShell', { command: 1 }], ['Edit', { file_path: '' }], ['Write', {}], ['NotebookEdit', {}], ['Read', {}], ['LS', {}],
      ['Grep', { path: '/x' }], ['Glob', {}], ['WebFetch', {}], ['WebSearch', { query: [] }], ['Skill', {}], ['ExitPlanMode', {}], ['constructor', {}],
    ];
    for (const [tool, input] of missing) {
      const a = ask(tool, input);
      expect(a.sentence, tool).toMatchObject({ key: 'permission.ask.other', vars: { tool } });
    }
  });

  it('keeps the texts the card already has for artifacts, scheduled tasks and questions', () => {
    for (const tool of ['Artifact', 'RemoteTrigger', 'AskUserQuestion']) expect(ask(tool, { action: 'publish' })).toEqual({ sentence: null, notes: [], cut: false });
  });

  it('says the two facts of a command only when strictly true', () => {
    const on = { command: 'a', run_in_background: true, dangerouslyDisableSandbox: true };
    expect(ask('Bash', on).notes.map((k) => t(k))).toEqual(['It keeps running in the background.', "It asks to run outside Claude Code's sandbox."]);
    expect(ask('PowerShell', on).notes).toHaveLength(2);
    expect(ask('Bash', { command: 'a', run_in_background: 'true', dangerouslyDisableSandbox: 1 }).notes).toEqual([]);
    expect(ask('NewTool', on).notes).toEqual([]);
  });

  it('a command is drawn on lines, or as written', () => {
    const command = 'git add docs/guide.md && git commit -m "Update the guide" && git push origin main';
    const text = ask('Bash', { command }).code?.text as string[];
    expect(text).toHaveLength(3);
    expect(text.slice(1).every((p) => p.startsWith('&&'))).toBe(true);
    expect(text.join('')).toBe(command);
    expect(ask('Bash', { command: 'echo "a && b"' }).code?.text).toEqual(['echo "a && b"']);
    for (const c of ['cat <<EOF\na && b\nEOF', 'a &&\nb']) expect(ask('Bash', { command: c }).code?.text).toEqual([c]);
  });

  it('shows unseen characters everywhere, names included, and markup as characters', () => {
    const bad = 'a\u202eb\u200bc\u00a0d\u{e0041}';
    const out = 'a\\u{202e}b\\u{200b}c\\u{a0}d\\u{e0041}';
    expect(card('Bash', { command: bad }).code).toBe(out);
    expect(card('Write', { file_path: bad }).code).toBe(out);
    expect(card('Grep', { pattern: 'x', path: bad }).in).toBe(`In ${out}`);
    expect(card('Skill', { skill: bad }).says).toBe(`Use the skill ${out}`);
    expect(card(`mcp__${bad}__${bad}`, { [bad]: bad }).says).toBe(`Use ${out} from the connector ${out}`);
    expect(card(`mcp__s__t`, { a: bad }).code).toBe(`{\n  "a": "${out}"\n}`);
    expect(card('NewTool', { a: 'x\u2028y' }).code).toBe('{\n  "a": "x\\u{2028}y"\n}');
    expect(card(bad, {}).says).toBe(`Use the tool ${out}`);
    const markup = '<img src=x onerror=alert(1)>';
    expect(card('Bash', { command: markup }).code).toBe(markup);
    expect(card('Skill', { skill: markup }).says).toBe(`Use the skill ${markup}`);
  });

  it('a name too long or with a line break', () => {
    const long = 'n'.repeat(201);
    expect(ask('Skill', { skill: long })).toMatchObject({ sentence: { vars: { tool: 'Skill' } }, cut: false });
    expect(ask('Skill', { skill: 'a\nb' }).sentence?.key).toBe('permission.ask.other');
    expect(ask(`mcp__s__${long}`, {})).toMatchObject({ sentence: { key: 'permission.ask.other' }, cut: true });
    expect(ask('mcp__s__a\nb', {})).toMatchObject({ sentence: { vars: { tool: 'mcp__s__a\\u{a}b' } }, cut: true });
    expect(ask('n'.repeat(200), {}).cut).toBe(false);
    expect(ask(long, {})).toMatchObject({ sentence: { vars: { tool: 'n'.repeat(200) } }, cut: true });
  });

  it('a text that cannot be shown whole is cut and gets no Always allow', () => {
    const command = 'x'.repeat(100_001);
    const a = ask('Bash', { command });
    expect(a.cut).toBe(true);
    expect((a.code?.text as string[])[0]).toHaveLength(100_000);
    expect(ask('NewTool', { a: command }).cut).toBe(true);
    expect(ask('NewTool', { a: 1n }).cut).toBe(true);
    const save = saveOf('NewTool');
    expect(canAlwaysAllow({ rule: 'NewTool' }, a, save)).toBe(false);
    expect(canAlwaysAllow({ rule: 'NewTool' }, ask('NewTool', {}), save)).toBe(true);
    expect(canAlwaysAllow({ rule: '' }, ask('NewTool', {}), save)).toBe(false);
    expect(canAlwaysAllow({ rule: 'x(y)' }, ask('NewTool', {}), null)).toBe(false);
  });
});

describe('the details main adds', () => {
  it('the path of a path tool and the parts of a Bash line', () => {
    expect(permissionDetails('Edit', { file_path: '/tmp/hq/a/b.md' }, CWD)).toEqual({ path: 'a/b.md' });
    expect(permissionDetails('Grep', { pattern: 'x', path: '/var/x' }, CWD)).toEqual({ path: '/var/x' });
    expect(permissionDetails('Bash', { command: 'cd a && ls' }, CWD)).toEqual({ parts: ['cd a', 'ls'] });
    for (const [tool, input] of [['Grep', { pattern: 'x' }], ['WebFetch', { url: 'u' }], ['Bash', {}]] as const) expect(permissionDetails(tool, input, CWD)).toBeUndefined();
    expect(requestPath('NotebookEdit', { file_path: 'a', notebook_path: 'b' })).toBe('b');
  });
});

/** What step 2 says for a rule, as plain values. */
const words = (save: SaveView | null) =>
  save && { says: say(save.sentence), code: save.code, wider: save.wider && t(save.wider.key), tone: save.wider?.tone };

describe('saveOf: every row of step 2, from the rule ruleFor writes', () => {
  const later = 'Wider than this request: it covers every later change to this file.';
  const artifact = 'Wider than this request: it covers every artifact.';
  it.each([
    ['Bash', { command: 'git status --short' }, 'Bash(git status *)', 'Always allow commands that start with', 'git status', 'Wider than this request: anything can come after these words.', 'plain'],
    ['Bash', { command: 'git push origin main' }, 'Bash(git push origin main)', 'Always allow only this exact command', 'git push origin main', undefined, undefined],
    ['Edit', { file_path: '/tmp/hq/docs/a.md' }, 'Edit(/docs/a.md)', 'Always allow changes to this file', 'docs/a.md', later, 'plain'],
    ['Write', { file_path: '/var/x/a (1).md' }, 'Edit(//var/x/a (1).md)', 'Always allow changes to this file', '/var/x/a (1).md', later, 'plain'],
    ['WebFetch', { url: 'https://docs.example.com/a' }, 'WebFetch(domain:docs.example.com)', 'Always allow opening any page on this site', 'docs.example.com', 'Wider than this request: it covers every address on this site.', 'plain'],
    ['WebFetch', { url: 'http://[::1]:80/' }, 'WebFetch(domain:[::1])', 'Always allow opening any page on this site', '[::1]', 'Wider than this request: it covers every address on this site.', 'plain'],
    ['WebFetch', { url: 'not a url' }, 'WebFetch', 'Always allow opening any web address', undefined, 'Much wider than this request: it covers every site.', 'warning'],
    ['Skill', { skill: 'ceo-of-agents:review' }, 'Skill(ceo-of-agents:review)', 'Always allow this skill', 'ceo-of-agents:review', 'Wider than this request: it covers every use of this skill.', 'plain'],
    ['Skill', {}, 'Skill', 'Always allow every skill', undefined, 'Much wider than this request: it covers every skill.', 'warning'],
    ['Artifact', { action: 'read' }, 'Artifact(action:read)', 'Always allow reading any artifact', undefined, artifact, 'plain'],
    ['Artifact', { action: 'open' }, 'Artifact(action:open)', 'Always allow opening any artifact', undefined, artifact, 'plain'],
    ['Artifact', { action: 'list' }, 'Artifact(action:list)', 'Always allow listing your artifacts', undefined, undefined, undefined],
    ['mcp__tracker__list', {}, 'mcp__tracker__list', 'Always allow this action of the connector tracker', 'list', 'Much wider than this request: it covers every use of this action, whatever it sends.', 'warning'],
    ['PowerShell', { command: 'dir' }, 'PowerShell', 'Always allow every use of this tool', 'PowerShell', 'Much wider than this request: it covers whatever the tool is asked to do.', 'warning'],
    ['WebSearch', { query: 'x' }, 'WebSearch', 'Always allow every use of this tool', 'WebSearch', 'Much wider than this request: it covers whatever the tool is asked to do.', 'warning'],
  ])('%s %j', (tool, input, rule, says, code, wider, tone) => {
    expect(ruleFor(tool, input, CWD)).toBe(rule);
    expect(words(saveOf(rule))).toEqual({ says, code, wider, tone });
  });

  it('reads the older start form, and a Windows drive only on Windows', () => {
    expect(saveOf('Bash(npm test:*)')).toMatchObject({ code: 'npm test', command: { kind: 'start', text: 'npm test' } });
    expect(saveOf('Edit(//c/Users/x/a.md)', true)?.code).toBe('C:/Users/x/a.md');
    expect(saveOf('Edit(//c/Users/x/a.md)')?.code).toBe('/c/Users/x/a.md');
    expect(ruleFor('Edit', { file_path: 'C:\\Users\\x\\a.md' }, 'C:\\hq', 'win32')).toBe('Edit(//c/Users/x/a.md)');
  });

  it('the edit form of the proposal gives the proposal back', () => {
    for (const command of ['git status', 'git push origin main', 'ls -la src', 'npm run check', 'gh pr list --limit 5', 'rm build.log', 'echo "a && b"', 'cd docs && git add a.md', '  make  ']) {
      const rule = ruleFor('Bash', { command }, CWD);
      expect(rule).not.toBe('');
      expect(commandRule(saveOf(rule)!.command!)).toBe(rule);
    }
  });

  it('has no words for a rule that fits no row', () => {
    for (const rule of [
      '', 'Bash', 'Bash()', 'Bash( *)', 'Bash(*)', 'Bash(git * main)', 'Bash(a:* *)', 'Bash(ls*)', 'Bash(a\nb)', 'Edit', 'Edit(a.md)', 'Edit(~/a.md)', 'Edit(/)', 'Edit(//)',
      'Edit(/docs/)', 'Edit(/../a)', 'Edit(/**)', 'Edit(/a?.md)', 'Edit(/a\nb)', 'Write(/a.md)', 'Read(/a.md)', 'Write', 'MultiEdit', 'NotebookEdit', 'Read', 'Grep', 'Glob', 'LS',
      'NotebookRead', 'Artifact', 'Artifact(action:publish)', 'Artifact(action:*)', 'AskUserQuestion', 'RemoteTrigger', 'RemoteTrigger(x)', 'PowerShell(dir)', 'WebSearch(x)',
      'WebFetch(domain:*)', 'WebFetch(domain:*.example.com)', 'WebFetch(domain:)', 'WebFetch(domain:a b)', 'WebFetch(domain:a_b)', 'WebFetch(https://example.com)',
      'Skill(a:*)', 'Skill(a*)', 'Skill(a(b))', 'Skill(a[0])', 'Skill(a\nb)', 'Skill( a)', 'mcp__tracker', 'mcp__tracker__*', 'mcp__tracker__', `mcp__s__${'n'.repeat(201)}`, 'n'.repeat(201),
      'two words', '1x', 'a\nb',
    ]) expect(saveOf(rule), JSON.stringify(rule)).toBeNull();
    expect(saveOf(ruleFor('Skill', { skill: 'a:*' }, CWD))).toBeNull();
    expect(saveOf(ruleFor('WebFetch', { url: 'https://*/' }, CWD))).toBeNull();
  });

  it('shows unseen characters of a rule', () => {
    expect(saveOf('Edit(/a\u202eb.md)')?.code).toBe('a\\u{202e}b.md');
    expect(saveOf('Skill(a\u200bb)')?.code).toBe('a\\u{200b}b');
    expect(saveOf('Bash(ls\u00a0x)')?.code).toBe('ls\\u{a0}x');
  });

  it('the scope line', () => {
    const labels = Object.fromEntries(Object.entries(SCOPE_TEXT.labels!).map(([k, v]) => [k, t(v)]));
    expect(t(SCOPE_TEXT.key, labels)).toBe('Applies to every chat of this org on this computer. You can remove it in Settings, Permissions.');
  });
});

describe('commandNotes', () => {
  const command = 'git add docs/guide.md && git commit -m "Update the guide" && git push origin main';
  const parts = permissionDetails('Bash', { command }, CWD)!.parts!;
  const notes = (kind: RuleChoice['kind'], text: string, edited = true, c = command, p = parts) => commandNotes({ kind, text }, c, p, edited);
  const WIDER = 'permission.wider.start';
  const OTHER = 'permission.note.other';

  it('a start', () => {
    expect(notes('start', 'git add', false)).toEqual([WIDER, 'permission.note.rest']);
    expect(notes('start', 'git')).toEqual([WIDER]);
    expect(notes('start', 'git   status', true, 'git status  -s', ['git status  -s'])).toEqual([WIDER]);
    expect(notes('start', 'git status', true, 'git status', ['git status'])).toEqual([WIDER]);
    expect(notes('start', 'git ad')).toEqual([OTHER]);
    expect(notes('start', 'npm test', false)).toEqual([OTHER]);
    expect(notes('start', 'ls', false, 'ls', [])).toEqual([OTHER]);
  });

  it('one exact command', () => {
    expect(notes('exact', command, false)).toEqual(['permission.note.parts']);
    expect(notes('exact', ` ${command} `)).toEqual(['permission.note.parts']);
    expect(notes('exact', 'git status', false, 'git status', ['git status'])).toEqual([]);
    expect(notes('exact', 'git add docs/guide.md')).toEqual([OTHER]);
    expect(notes('exact', 'ls && pwd')).toEqual(['permission.note.parts', OTHER]);
  });
});

describe('commandError, with the real validateRule', () => {
  const error = (kind: RuleChoice['kind'], text: string) => {
    const accepts = { chosen: validateRule(commandRule({ kind, text }), 'Bash', CWD), exact: validateRule(commandRule({ kind: 'exact', text }), 'Bash', CWD) };
    const found = commandError({ kind, text }, accepts);
    expect(found === null, `${kind} ${text}`).toBe(accepts.chosen);
    return found && t(found.key, Object.fromEntries(Object.entries(found.labels ?? {}).map(([k, v]) => [k, t(v)])));
  };

  it('every row, in order', () => {
    expect(error('start', 'git status')).toBeNull();
    expect(error('exact', 'git push origin main')).toBeNull();
    expect(error('start', '   ')).toBe('Type the command to allow.');
    expect(error('exact', 'ls *.md $x')).toBe('Remove the *. The choice above says whether more words can follow.');
    for (const c of ['$', '`', '\\', '>', '<', '(', ')']) expect(error('exact', `echo ${c}`)).toBe('Remove special characters: $ ` \\ > < ( ) cannot be saved.');
    expect(error('exact', `ls ${'a'.repeat(198)}`)).toBe('This is too long to save. Shorten it.');
    expect(error('exact', `ls ${'a'.repeat(197)}`)).toBeNull();
    expect(error('start', `ls ${'a'.repeat(196)}`)).toBe('This is too long to save. Shorten it.');
    expect(error('start', `ls ${'a'.repeat(195)}`)).toBeNull();
    expect(error('start', 'git push')).toBe('This start is too wide to save. Add more words, or choose "One exact command".');
    expect(error('start', 'python')).toBe('This start is too wide to save. Add more words, or choose "One exact command".');
    const other = 'This command cannot be saved. Change it, or cancel and allow it once.';
    expect(error('exact', 'cat .mcp.json')).toBe(other);
    expect(error('start', 'cat .mcp.json')).toBe(other);
    expect(error('exact', 'X=1 ls')).toBe(other);
    expect(error('exact', 'ls\npwd')).toBe(other);
  });

  it('a character that is not seen is never saved', () => {
    for (const c of ['\u00a0', '\u200b', '\u202e', '\r']) expect(commandError({ kind: 'exact', text: `ls${c}x` }, { chosen: true, exact: true })).toEqual({ key: 'permission.error.other' });
  });

  it('before validateRule has answered only the errors seen here are told', () => {
    expect(commandError({ kind: 'start', text: 'git push' }, null)).toBeNull();
    expect(commandError({ kind: 'start', text: '' }, null)).toEqual({ key: 'permission.error.empty' });
    expect(commandError({ kind: 'start', text: 'a*' }, null)).toEqual({ key: 'permission.error.star' });
  });
});
