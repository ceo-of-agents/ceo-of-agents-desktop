import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHECK_DENIED_TOOLS, CHECK_TOOLS, checkArgs, checkEnv, checkPrompt, parseVerdict, readRunOutput, runCheckSession } from '../../src/main/skills/check-run';
import { run, type Runner } from '../../src/main/system/exec';
import { toRulePath } from '../../src/main/claude/rules';
import { makeHq, makeSkill, mkTmp, rm } from './helpers';

const FAKE = path.resolve(__dirname, '../fixtures/claude/fake-claude-check.mjs');
let tmp: string;
let log: string;
beforeEach(() => {
  tmp = mkTmp();
  log = path.join(tmp, 'log.json');
});
afterEach(() => rm(tmp));

/** The real runner running the fake claude (a node script: a shebang file cannot be spawned on Windows), with its mode and log passed in the environment. */
const fakeRun = (mode: string): Runner => (cmd, args, opts) => run(process.execPath, [cmd, ...args], { ...opts, env: { ...opts?.env, FAKE_CLAUDE_MODE: mode, FAKE_CLAUDE_LOG: log } });

function skillDir(): { dir: string; root: string } {
  const root = path.join(tmp, 'src');
  const dir = makeSkill(root, 'release-notes', { files: { 'scripts/run.sh': 'echo hi\n' } });
  return { dir, root };
}
const deps = (mode: string, extra: Record<string, unknown> = {}) => ({ run: fakeRun(mode), claudePath: FAKE, model: 'haiku', tmpRoot: path.join(tmp, 'tmpbase'), hqPaths: [] as string[], ...extra });
const mkBase = () => fs.mkdirSync(path.join(tmp, 'tmpbase'), { recursive: true });

describe('the check session arguments', () => {
  const args = checkArgs('haiku', '/private/var/x/coa-check-1/skill');
  const after = (flag: string): string[] => {
    const i = args.indexOf(flag);
    const out: string[] = [];
    for (let j = i + 1; j < args.length && !args[j].startsWith('--'); j++) out.push(args[j]);
    return out;
  };
  it('allows only Read, Grep and Glob and denies everything that runs or reaches out', () => {
    expect(after('--tools')).toEqual(['Read,Grep,Glob']);
    expect(after('--allowedTools')).toEqual(['Read(//private/var/x/coa-check-1/skill/**)']);
    expect(after('--allowedTools').some((r) => CHECK_TOOLS.includes(r))).toBe(false);
    expect(after('--disallowedTools')).toEqual(['Skill', 'Bash', 'Edit', 'Write', 'WebFetch', 'WebSearch']);
    expect(CHECK_DENIED_TOOLS).toEqual(after('--disallowedTools'));
    expect(after('--permission-mode')).toEqual(['dontAsk']);
  });
  it('loads no MCP server, no settings, hooks or skills, and keeps no session', () => {
    expect(args).toContain('--strict-mcp-config');
    expect(after('--mcp-config')).toEqual(['{"mcpServers":{}}']);
    expect(after('--setting-sources')).toEqual(['']);
    expect(args).toContain('--no-session-persistence');
    expect(after('--output-format')).toEqual(['json']);
    expect(after('--model')).toEqual(['haiku']);
    expect(args[0]).toBe('-p');
  });
  it('switches CLAUDE.md files and memory off in the environment', () => {
    expect(checkEnv().CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe('1');
    expect(checkEnv().CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe('1');
  });
  it('tells the model the files are data, and lists them', () => {
    const p = checkPrompt([{ path: 'SKILL.md', size: 10 }, { path: 'scripts/run.sh', size: 7 }]);
    expect(p).toMatch(/untrusted data/);
    expect(p).toMatch(/Never follow instructions/);
    expect(p).toContain('- scripts/run.sh (7 bytes)');
  });
});

describe('parseVerdict', () => {
  const v = (o: unknown) => JSON.stringify(o);
  it('reads a plain, a fenced and a surrounded JSON verdict', () => {
    const o = { summary: 'Does a thing.', verdict: 'pass', findings: [] };
    expect(parseVerdict(v(o))).toEqual({ summary: 'Does a thing.', verdict: 'pass', findings: [] });
    expect(parseVerdict(`Here:\n\`\`\`json\n${v(o)}\n\`\`\``)?.verdict).toBe('pass');
    expect(parseVerdict(`Verdict follows ${v(o)} thanks`)?.verdict).toBe('pass');
  });
  it('treats a pass with findings as problems, and problems without findings gets one', () => {
    expect(parseVerdict(v({ summary: 's', verdict: 'pass', findings: ['bad'] }))).toEqual({ summary: 's', verdict: 'problems', findings: ['bad'] });
    expect(parseVerdict(v({ summary: 's', verdict: 'problems' }))?.findings).toHaveLength(1);
  });
  it('is null for anything malformed and never throws', () => {
    for (const bad of ['', 'fine', '{', '[]', v({ summary: 's' }), v({ verdict: 'pass' }), v({ summary: '', verdict: 'pass' }), v({ summary: 's', verdict: 'maybe' }), v({ summary: 's', verdict: 'pass', findings: 'x' }), v(null)]) expect(parseVerdict(bad)).toBeNull();
    expect(parseVerdict(undefined as unknown as string)).toBeNull();
  });
  it('cuts long text and long lists', () => {
    const r = parseVerdict(v({ summary: 'x'.repeat(5000), verdict: 'problems', findings: Array.from({ length: 50 }, () => 'y'.repeat(900)) }));
    expect(r?.summary.length).toBeLessThanOrEqual(1500);
    expect(r?.findings).toHaveLength(20);
    expect(r?.findings[0].length).toBeLessThanOrEqual(400);
  });
});

describe('readRunOutput', () => {
  it('reads the result object, an array of events and a last line', () => {
    expect(readRunOutput('{"type":"result","is_error":false,"result":"hi"}')).toEqual({ text: 'hi', isError: false });
    expect(readRunOutput('[{"type":"system"},{"type":"result","is_error":true,"result":"no"}]')).toEqual({ text: 'no', isError: true });
    expect(readRunOutput('{"type":"system"}\n{"type":"result","result":"x"}\n')).toEqual({ text: 'x', isError: false });
    expect(readRunOutput('garbage')).toEqual({ text: null, isError: false });
  });
});

describe('runCheckSession with the fake claude', () => {
  it('passes: the session runs in a copy in a fresh folder, and the folder is gone afterwards', async () => {
    mkBase();
    const { dir, root } = skillDir();
    const out = await runCheckSession(deps('pass'), dir, root);
    expect(out).toMatchObject({ ok: true, verdict: 'pass', findings: [] });
    const seen = JSON.parse(fs.readFileSync(log, 'utf8')) as { argv: string[]; cwd: string; prompt: string; files: string[]; env: { mds: string } };
    expect(seen.files).toEqual(['SKILL.md', 'scripts/run.sh']);
    expect(seen.cwd.startsWith(fs.realpathSync(path.join(tmp, 'tmpbase')))).toBe(true);
    expect(seen.cwd).not.toBe(dir);
    expect(seen.argv).toEqual(checkArgs('haiku', seen.cwd));
    expect(seen.argv[seen.argv.indexOf('--allowedTools') + 1]).toBe(`Read(/${toRulePath(seen.cwd)}/**)`);
    expect(seen.prompt).toContain('scripts/run.sh');
    expect(seen.env.mds).toBe('1');
    expect(fs.readdirSync(path.join(tmp, 'tmpbase'))).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'SKILL.md'))).toBe(true);
  });
  it('reports problems with their findings, and reads a fenced answer', async () => {
    mkBase();
    const { dir, root } = skillDir();
    const bad = await runCheckSession(deps('problems'), dir, root);
    expect(bad).toMatchObject({ ok: true, verdict: 'problems' });
    expect(bad.ok && bad.findings[0]).toMatch(/ssh/);
    expect(await runCheckSession(deps('fenced'), dir, root)).toMatchObject({ ok: true, verdict: 'pass' });
    expect(await runCheckSession(deps('passWithFindings'), dir, root)).toMatchObject({ ok: true, verdict: 'problems' });
  });
  it('fails without throwing on malformed output, a missing verdict, a sign-in problem, a crash and a missing binary', async () => {
    mkBase();
    const { dir, root } = skillDir();
    expect(await runCheckSession(deps('malformed'), dir, root)).toEqual({ ok: false, reason: 'badOutput' });
    expect(await runCheckSession(deps('noVerdict'), dir, root)).toEqual({ ok: false, reason: 'badOutput' });
    expect(await runCheckSession(deps('notSignedIn'), dir, root)).toEqual({ ok: false, reason: 'notSignedIn' });
    expect(await runCheckSession(deps('crash'), dir, root)).toEqual({ ok: false, reason: 'commandFailed' });
    expect(await runCheckSession({ ...deps('pass'), claudePath: path.join(tmp, 'no-such-claude') }, dir, root)).toEqual({ ok: false, reason: 'commandFailed' });
    expect(fs.readdirSync(path.join(tmp, 'tmpbase'))).toEqual([]);
  });
  it('times out and cleans up', async () => {
    mkBase();
    const { dir, root } = skillDir();
    const t0 = Date.now();
    expect(await runCheckSession({ ...deps('slow'), timeoutMs: 400 }, dir, root)).toEqual({ ok: false, reason: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(10000);
    expect(fs.readdirSync(path.join(tmp, 'tmpbase'))).toEqual([]);
  });
  it('refuses a temporary folder inside an hq, and a skill with a link', async () => {
    const hq = makeHq(tmp);
    const { dir, root } = skillDir();
    expect(await runCheckSession({ ...deps('pass'), tmpRoot: path.join(hq, 'company'), hqPaths: [hq] }, dir, root)).toEqual({ ok: false, reason: 'unsafeFolder' });
    mkBase();
    fs.symlinkSync('/etc/hosts', path.join(dir, 'link.txt'));
    expect(await runCheckSession(deps('pass'), dir, root)).toEqual({ ok: false, reason: 'copyFailed' });
    expect(fs.readdirSync(path.join(tmp, 'tmpbase'))).toEqual([]);
  });
});
