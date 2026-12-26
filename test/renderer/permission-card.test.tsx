// @vitest-environment jsdom
// The permission card in a DOM. Proposals, details and the check of an edited rule are the app's real ones.
import fs from 'node:fs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { permissionDetails, summarize } from '../../src/main/claude/permissions';
import { ruleFor, validateRule } from '../../src/main/claude/rules';
import { RunView } from '../../src/renderer/create-org/RunView';
import { PermissionCard } from '../../src/renderer/PermissionCard';
import { useDismiss } from '../../src/renderer/ui/hooks';
import { useEscapeBack } from '../../src/renderer/use-escape-back';
import { EMPTY_FACTS } from '../../src/shared/setup';
import { t } from '../../src/shared/strings';
import type { PermissionRequest } from '../../src/shared/types';

const CWD = '/work/acme';
const THREE_PARTS = 'git add docs/guide.md && git commit -m "Update the guide" && git push origin main';

let host: HTMLDivElement;
let root: Root;
const respondPermission = vi.fn((..._args: unknown[]) => Promise.resolve());
let tool = 'Bash';
const real = (_id: string, rule: string) => Promise.resolve(validateRule(rule, tool, CWD));
const checkPermissionRule = vi.fn(real);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  respondPermission.mockClear();
  checkPermissionRule.mockReset();
  checkPermissionRule.mockImplementation(real);
  (window as unknown as { coa: unknown }).coa = { respondPermission, checkPermissionRule };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

let ids = 0;
/** A request as main builds it. */
function request(toolName: string, input: unknown, over: Partial<PermissionRequest> = {}): PermissionRequest {
  tool = toolName;
  return {
    requestId: `r${++ids}`, orgId: 'o', threadId: 'cos', toolName, input,
    summary: summarize(toolName, input, CWD), rule: ruleFor(toolName, input, CWD), details: permissionDetails(toolName, input, CWD), ...over,
  } as PermissionRequest;
}
const bash = (command: string, extra: Record<string, unknown> = {}) => request('Bash', { command, ...extra });

const render = (node: ReactNode) => act(() => root.render(node));
const show = (r: PermissionRequest, setup = false) => render(<PermissionCard request={r} setup={setup} onOpenSettings={() => undefined} />);
const buttons = () => [...host.querySelectorAll('button')];
const button = (label: string) => buttons().find((b) => b.textContent === label);
const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
async function click(label: string): Promise<void> {
  const b = button(label);
  expect(b, label).toBeDefined();
  act(() => b!.click());
  await tick();
}
const sentence = () => host.querySelector('.ds-permission-card__text')?.textContent;
const codes = () => [...host.querySelectorAll('.ds-permission-code__text')].map((c) => c.textContent);
const notes = () => [...host.querySelectorAll('.ds-permission-card__note')].map((n) => n.textContent);
const field = () => host.querySelector('input:not([type="radio"])') as HTMLInputElement;
const radio = (value: string) => host.querySelector(`input[value="${value}"]`) as HTMLInputElement;
const fieldError = () => host.querySelector('.ds-field__error')?.textContent ?? null;
async function type(value: string): Promise<void> {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await tick();
}
const key = (target: Element, name: string) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })));
async function openEdit(): Promise<void> {
  await click(t('permission.always'));
  await click(t('permission.edit'));
}
const save = () => click(t('permission.save.confirm'));

/** A check that answers only when the test says so. */
function held(): Array<(ok: boolean) => void> {
  const answers: Array<(ok: boolean) => void> = [];
  checkPermissionRule.mockImplementation(() => new Promise<boolean>((resolve) => answers.push(resolve)));
  return answers;
}

const KINDS: Array<[string, unknown, string]> = [
  ['Bash', { command: THREE_PARTS }, t('permission.ask.bash')],
  ['PowerShell', { command: 'Get-ChildItem' }, t('permission.ask.powershell')],
  ['Edit', { file_path: `${CWD}/docs/guide.md` }, t('permission.ask.edit')],
  ['Write', { file_path: `${CWD}/company/vision.md` }, t('permission.ask.write')],
  ['NotebookEdit', { notebook_path: `${CWD}/a.ipynb` }, t('permission.ask.notebook')],
  ['Read', { file_path: '/elsewhere/notes.md' }, t('permission.ask.read')],
  ['LS', { path: `${CWD}/docs` }, t('permission.ask.list')],
  ['Grep', { pattern: 'TODO' }, t('permission.ask.grep')],
  ['Glob', { pattern: '**/*.md', path: `${CWD}/docs` }, t('permission.ask.glob')],
  ['WebFetch', { url: 'https://example.com/page' }, t('permission.ask.web')],
  ['WebSearch', { query: 'release notes' }, t('permission.ask.webSearch')],
  ['Skill', { skill: 'weekly-brief', args: 'this week' }, t('permission.ask.skill', { name: 'weekly-brief' })],
  ['mcp__example-mail__send_message', { to: 'sam@example.com' }, t('permission.ask.connector', { tool: 'send_message', server: 'example-mail' })],
  ['ExitPlanMode', { plan: 'Write the guide.' }, t('permission.ask.plan')],
  ['Artifact', { action: 'read', url: 'https://example.com/a' }, ''],
  ['Artifact', { action: 'publish', title: 'Weekly report' }, ''],
  ['RemoteTrigger', { action: 'list' }, ''],
  ['SomethingNew', { a: 1 }, t('permission.ask.other', { tool: 'SomethingNew' })],
];

describe('no rule syntax in either step', () => {
  const SYNTAX = /Bash\(|Edit\(|WebFetch\(|Skill\(|Artifact\(|mcp__/;
  it.each(KINDS)('%s %j', async (name, input, words) => {
    show(request(name, input));
    if (words) expect(sentence()).toBe(words);
    expect(host.textContent).not.toMatch(SYNTAX);
    if (button(t('permission.always'))) {
      await click(t('permission.always'));
      expect(button(t('permission.save.confirm'))).toBeDefined();
      expect(host.textContent).not.toMatch(SYNTAX);
    } else {
      expect(host.textContent).toContain(t('permission.onceOnly'));
    }
    expect(respondPermission).not.toHaveBeenCalled();
  });
});

describe('step 1', () => {
  it('draws the parts of a command without adding a character', () => {
    show(bash(THREE_PARTS));
    expect(host.querySelectorAll('.ds-permission-code__line')).toHaveLength(3);
    expect(codes()).toEqual([THREE_PARTS]);
    expect(button(t('permission.settingsLink'))).toBeDefined();
  });

  it('shows a command of several lines as written, not as one indented part', () => {
    show(bash('cat notes.md\nrm notes.md'));
    expect(host.querySelectorAll('.ds-permission-code__line')).toHaveLength(0);
    expect(codes()).toEqual(['cat notes.md\nrm notes.md']);
  });

  it('says where a search looks, and puts a very long path inside the block', () => {
    show(request('Grep', { pattern: 'TODO', path: `${CWD}/docs` }));
    expect(codes()).toEqual(['TODO']);
    expect(host.textContent).toContain(t('permission.ask.in', { path: 'docs' }));
    const long = `/elsewhere/${'folder/'.repeat(40)}`;
    show(request('Grep', { pattern: 'TODO', path: long }));
    expect(codes()).toEqual([`TODO\n\n${t('permission.ask.in', { path: long })}`]);
  });

  it('notes a background command and one outside the sandbox', () => {
    show(bash('npm test', { run_in_background: true, dangerouslyDisableSandbox: true }));
    expect(host.textContent).toContain(t('permission.background'));
    expect(host.textContent).toContain(t('permission.noSandbox'));
  });

  it('a text that is cut says so and has no Always allow', () => {
    show(bash(`echo ${'a'.repeat(100_100)}`));
    expect(host.textContent).toContain(t('task.textCut'));
    expect(button(t('permission.always'))).toBeUndefined();
  });

  it.each([
    ['multi-line command', 'Bash', { command: 'cat notes.md\nrm notes.md' }, 'rm notes.md'],
    ['scheduled task', 'RemoteTrigger', { action: 'create', body: { name: 'Digest' } }, 'Digest'],
    ['artifact publish', 'Artifact', { action: 'publish', title: 'Capture test' }, 'Capture test'],
  ])('%s: allow once, with the line that says so', (_n, name, input, shown) => {
    show(request(name, input));
    expect(host.textContent).toContain(shown);
    expect(button(t('permission.always'))).toBeUndefined();
    expect(button(t('permission.allow'))).toBeDefined();
    expect(button(t('permission.deny'))).toBeDefined();
    expect(host.textContent).toContain(t('permission.onceOnly'));
  });

  it.each([
    ['unseen characters written out', 'Weekly \u202Ereport\u200B', 'Weekly \\u{202e}report\\u{200b}'],
    ['a normal title unchanged', 'Weekly report', 'Weekly report'],
  ])('the title of an artifact publish: %s', (_n, title, shown) => {
    const r = request('Artifact', { action: 'publish', title });
    show(r);
    expect(host.textContent).toContain(r.summary.replace(title, shown));
    expect(host.textContent).not.toMatch(/[\u202E\u200B]/);
  });

  it('a question that could not be shown has one button and no once-only line', () => {
    show(request('AskUserQuestion', { questions: [] }, { rule: '' }));
    expect(host.textContent).toContain(t('permission.question.unreadableNote'));
    expect(buttons().map((b) => b.textContent)).toEqual([t('permission.question.askInChat')]);
    expect(host.textContent).not.toContain(t('permission.onceOnly'));
  });

  it('markup from a request stays text, and a placeholder in a name is not filled again', () => {
    show(bash('echo "<img src=x onerror=alert(1)>"'));
    expect(host.querySelector('img')).toBeNull();
    expect(codes()).toEqual(['echo "<img src=x onerror=alert(1)>"']);
    show(request('mcp__<b>x</b>__{server}$&{path}', { a: '<i>y</i>' }));
    expect(host.querySelector('b, i')).toBeNull();
    expect([...host.querySelectorAll('.ds-permission-card__text code')].map((c) => c.textContent)).toEqual(['{server}$&{path}', '<b>x</b>']);
  });
});

describe('step 2', () => {
  it('Always allow sends nothing, and pressing again where focus went sends nothing', async () => {
    show(bash(THREE_PARTS));
    button(t('permission.always'))!.focus();
    await click(t('permission.always'));
    const focused = document.activeElement as HTMLElement;
    expect(focused.hasAttribute('data-permission-step')).toBe(true);
    key(focused, 'Enter');
    act(() => focused.click());
    await tick();
    expect(respondPermission).not.toHaveBeenCalled();
    expect(codes()).toEqual([THREE_PARTS, 'git add']);
    expect(notes()).toEqual([t('permission.wider.start'), t('permission.note.rest')]);
    expect(host.textContent).toContain(t('permission.scope', { settings: t('sidebar.settings'), permissions: t('settings.section.permissions') }));
  });

  it('Save and allow sends the proposed rule, once, as before', async () => {
    const r = bash(THREE_PARTS);
    show(r);
    await click(t('permission.always'));
    await save();
    act(() => button(t('permission.save.confirm'))!.click());
    expect(respondPermission.mock.calls).toEqual([[r.requestId, 'always', r.rule]]);
    expect(checkPermissionRule).not.toHaveBeenCalled();
  });

  it('a connector is named and warned about, with no Edit', async () => {
    const r = request('mcp__example-mail__send_message', { to: 'sam@example.com' });
    show(r);
    await click(t('permission.always'));
    expect(host.textContent).toContain(t('permission.save.connector', { server: 'example-mail' }));
    expect(host.querySelector('.ds-permission-card__note.is-warning')?.textContent).toBe(t('permission.wider.connector'));
    expect(button(t('permission.edit'))).toBeUndefined();
    await save();
    expect(respondPermission.mock.calls).toEqual([[r.requestId, 'always', r.rule]]);
  });

  it('an unchanged edit saves the same start', async () => {
    const r = bash('gh workflow run build.yml');
    show(r);
    await openEdit();
    expect(field().value).toBe('gh workflow run');
    await save();
    expect(respondPermission.mock.calls).toEqual([[r.requestId, 'always', r.rule]]);
  });

  it('the radio changes the rule and the notes; each choice keeps its own text', async () => {
    const r = bash('gh workflow run build.yml');
    show(r);
    await openEdit();
    await type('gh workflow');
    act(() => radio('exact').click());
    await tick();
    expect(field().value).toBe('gh workflow run build.yml');
    expect(notes()).toEqual([]);
    act(() => radio('start').click());
    expect(field().value).toBe('gh workflow');
    act(() => radio('exact').click());
    await tick();
    await save();
    expect(respondPermission.mock.calls).toEqual([[r.requestId, 'always', 'Bash(gh workflow run build.yml)']]);
  });

  it('an exact proposal holds the whole command in both choices', async () => {
    show(bash('python3 report.py'));
    await openEdit();
    expect(radio('exact').checked).toBe(true);
    held();
    act(() => radio('start').click());
    expect(field().value).toBe('python3 report.py');
    expect(fieldError()).toBeNull(); // the answer of the check has not arrived
  });

  it.each([
    ['empty', '   ', t('permission.error.empty')],
    ['a star', 'gh *', t('permission.error.star')],
    ['a special character', 'gh $(x)', t('permission.error.chars')],
    ['too long', `gh ${'a'.repeat(200)}`, t('permission.error.long')],
    ['too wide as a start', 'python3', t('permission.error.start', { exact: t('permission.edit.exact') })],
    ['refused either way', 'A=1 ls', t('permission.error.other')],
  ])('%s: says why, and nothing is sent', async (_n, text, error) => {
    show(bash('gh workflow run build.yml'));
    await openEdit();
    await type(text);
    expect(fieldError()).toBe(error);
    expect(notes()).toEqual([]);
    expect(button(t('permission.save.confirm'))!.getAttribute('aria-disabled')).toBe('true');
    await save();
    expect(document.activeElement).toBe(field());
    key(field(), 'Enter');
    expect(respondPermission).not.toHaveBeenCalled();
  });

  it('the whole command as "One exact command" may be refused: the card says so and sends nothing', async () => {
    show(bash('gh workflow run build.yml | tail -5'));
    await openEdit();
    act(() => radio('exact').click());
    await tick();
    expect(field().value).toBe('gh workflow run build.yml | tail -5');
    expect(fieldError()).toBe(t('permission.error.other'));
    await save();
    expect(respondPermission).not.toHaveBeenCalled();
  });

  it('a start that is too wide does not point to "One exact command" when the whole command is refused there', async () => {
    show(bash('gh workflow run build.yml | tail -5'));
    await openEdit();
    await type('python3');
    expect(fieldError()).toBe(t('permission.error.other'));
  });

  it('checks again on Save: a text refused by then is not sent', async () => {
    show(bash('gh workflow run build.yml'));
    await openEdit();
    checkPermissionRule.mockImplementation(() => Promise.resolve(false));
    await save();
    expect(fieldError()).toBe(t('permission.error.other'));
    expect(respondPermission).not.toHaveBeenCalled();
  });

  it('a call that fails counts as refused', async () => {
    show(bash('gh workflow run build.yml'));
    await openEdit();
    checkPermissionRule.mockImplementation(() => Promise.reject(new Error('closed')));
    await save();
    expect(fieldError()).toBe(t('permission.error.other'));
    expect(respondPermission).not.toHaveBeenCalled();
  });

  it.each(['Cancel', 'Esc', 'a change of the text', 'the card going'])('%s while Save is checking: nothing is saved', async (how) => {
    show(bash('gh workflow run build.yml'));
    await openEdit();
    const answers = held();
    act(() => button(t('permission.save.confirm'))!.click());
    expect(answers).toHaveLength(1);
    if (how === 'Cancel') act(() => button(t('permission.save.cancel'))!.click());
    else if (how === 'Esc') key(field(), 'Escape');
    else if (how === 'the card going') render(null);
    else await type('gh pr');
    await act(async () => answers.forEach((a) => a(true)));
    await tick();
    expect(respondPermission).not.toHaveBeenCalled();
  });

  it('an answer about an older text is ignored', async () => {
    show(bash('gh workflow run build.yml'));
    await openEdit();
    const answers = held();
    await type('gh pr');
    await type('gh workflow');
    await act(async () => {
      answers[1](true); // the newer text
      answers[0](false); // the older one, later
    });
    await tick();
    await act(async () => answers.slice(2).forEach((a) => a(false)));
    await tick();
    expect(fieldError()).toBeNull();
  });

  it('Cancel drops the edit and goes back to Always allow', async () => {
    show(bash('gh workflow run build.yml'));
    await openEdit();
    await type('gh *');
    await click(t('permission.save.cancel'));
    expect(document.activeElement).toBe(button(t('permission.always')));
    await openEdit();
    expect(field().value).toBe('gh workflow run');
    expect(fieldError()).toBeNull();
  });

  it("Esc is Cancel and reaches none of the app's Escape handlers", async () => {
    const back = vi.fn();
    const dismiss = vi.fn();
    const onWindow = vi.fn();
    const r = bash(THREE_PARTS);
    function App() {
      useEscapeBack(back);
      useDismiss(true, dismiss);
      return <PermissionCard request={r} />;
    }
    window.addEventListener('keydown', onWindow);
    render(<App />);
    await click(t('permission.always'));
    key(document.activeElement!, 'Escape');
    window.removeEventListener('keydown', onWindow);
    expect([back, dismiss, onWindow].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    expect(button(t('permission.save.confirm'))).toBeUndefined();
    expect(respondPermission).not.toHaveBeenCalled();
  });

  it('never moves to another request', async () => {
    show(bash(THREE_PARTS));
    await openEdit();
    show(bash('gh pr list'));
    expect(button(t('permission.save.confirm'))).toBeUndefined();
    expect(button(t('permission.always'))).toBeDefined();
  });
});

describe('setup, and one card for both screens', () => {
  it('setup: its own line, no settings link, no Always allow, even with a rule', () => {
    show(bash('git init'), true);
    expect(host.textContent).toContain(t('permission.onceOnly.setup'));
    expect(button(t('permission.always'))).toBeUndefined();
    expect(button(t('permission.settingsLink'))).toBeUndefined();
  });

  it('the setup run draws that card', () => {
    render(<RunView name="ACME" phase="working" startedAt={0} facts={EMPTY_FACTS} thread={undefined} message={null} permissions={[bash('git init')]} onSend={() => undefined} onStop={() => undefined} />);
    expect(host.textContent).toContain(t('permission.onceOnly.setup'));
    expect(codes()).toEqual(['git init']);
  });

  it('the thread and the setup run import the same component', () => {
    for (const [file, from] of [['ThreadView.tsx', './PermissionCard'], ['create-org/RunView.tsx', '../PermissionCard']]) {
      const source = fs.readFileSync(`src/renderer/${file}`, 'utf8');
      expect(source).toContain(`import { PermissionCard } from '${from}';`);
      expect(source).not.toContain('PermissionCardView');
    }
  });
});
