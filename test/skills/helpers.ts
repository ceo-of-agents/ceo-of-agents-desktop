// Fixtures for the skills tests: temp folders only (a user config dir, a data dir, hqs). Nothing here touches the real ~/.claude.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RunResult } from '../../src/main/system/exec';
import type { Runner } from '../../src/main/system/exec';
import type { OrgInfo, SkillsEnv } from '../../src/main/skills/sources';

export const mkTmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'coa-skills-'));
export const rm = (p: string): void => fs.rmSync(p, { recursive: true, force: true });

export function write(file: string, content: string | Buffer, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, mode === undefined ? undefined : { mode });
  if (mode !== undefined) fs.chmodSync(file, mode);
}
export const read = (file: string): string => fs.readFileSync(file, 'utf8');

export const skillMd = (name: string, description = `Does ${name} things for the team`, extra = '', body = 'Do the thing.\n'): string => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n${body}`;

/** A skill folder: SKILL.md plus extra files. */
export function makeSkill(root: string, name: string, opts: { description?: string; extra?: string; body?: string; files?: Record<string, string | Buffer>; exec?: string[] } = {}): string {
  const dir = path.join(root, name);
  write(path.join(dir, 'SKILL.md'), skillMd(name, opts.description, opts.extra, opts.body));
  for (const [rel, content] of Object.entries(opts.files ?? {})) write(path.join(dir, rel), content, opts.exec?.includes(rel) ? 0o755 : undefined);
  return dir;
}

export const ORG_YAML = `org:
  id: ACME
  name: Acme
  status: active
cos:
  display_name: Ada
departments:
  - id: design-brand
    agent: dsgn
    display_name: Design and brand
    from_catalog: design-brand
  - id: engineering
    agent: engr
    display_name: Engineering
    from_catalog: engineering
  - id: legal
    agent: lgl
    display_name: Legal
    from_catalog: legal
`;

export const agentFile = (name: string, tools = 'Read, Grep', extra = ''): string => `---\nname: ${name}\ndescription: The ${name} department. Use it for things.\ntools: ${tools}\nmodel: opus\n${extra}---\nYou are ${name}.\n\nDo the work.\n`;

/** An hq folder with org.yaml and one agent file per department. */
export function makeHq(parent: string, opts: { id?: string; orgYaml?: string; agents?: Record<string, string> } = {}): string {
  const hq = path.join(parent, opts.id ?? 'hq');
  fs.mkdirSync(hq, { recursive: true });
  write(path.join(hq, 'org.yaml'), opts.orgYaml ?? ORG_YAML);
  write(path.join(hq, 'CLAUDE.md'), '# hq\n');
  const agents = opts.agents ?? { dsgn: agentFile('dsgn'), engr: agentFile('engr'), lgl: agentFile('lgl') };
  for (const [n, text] of Object.entries(agents)) write(path.join(hq, '.claude', 'agents', `${n}.md`), text);
  return hq;
}

export interface TestEnv {
  tmp: string;
  configDir: string;
  dataDir: string;
  hqs: OrgInfo[];
  env: SkillsEnv;
  calls: Array<{ cmd: string; args: string[]; cwd?: string }>;
  setRun: (fn: Runner) => void;
}

/** The user config dir and the data dir are temp folders; `run` is a stub that answers nothing unless set. */
export function makeEnv(hqCount = 1): TestEnv {
  const tmp = mkTmp();
  const configDir = path.join(tmp, 'config');
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const hqs: OrgInfo[] = [];
  for (let i = 0; i < hqCount; i++) {
    const id = i === 0 ? 'ACME' : `ORG${i}`;
    hqs.push({ id, name: i === 0 ? 'Acme' : `Org ${i}`, hqPath: makeHq(tmp, { id: `hq${i}`, orgYaml: ORG_YAML.replace('id: ACME', `id: ${id}`) }) });
  }
  const calls: TestEnv['calls'] = [];
  let runner: Runner = async () => ({ code: 1, stdout: '', stderr: '', error: 'not stubbed' } as RunResult);
  const env: SkillsEnv = {
    configDir: () => configDir,
    userDataDir: dataDir,
    run: async (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts?.cwd });
      return runner(cmd, args, opts);
    },
    claudePath: () => 'claude-stub',
    orgs: () => hqs,
    now: () => new Date('2026-12-05T10:00:00Z'),
  };
  return { tmp, configDir, dataDir, hqs, env, calls, setRun: (fn) => (runner = fn) };
}

export const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '', error: null });

// ---- Fakes for checks, imports and Discover ----

import type { Fetcher, FetchResult } from '../../src/main/skills/download';

/** A fetcher that answers from a table of URL to bytes (or a failure) and records every URL asked for. Nothing here reaches the network. */
export function fakeFetcher(table: Record<string, Buffer | string | FetchResult>): { fetcher: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url, opts) => {
    calls.push(url);
    const hit = table[url];
    if (hit === undefined) return { ok: false, reason: 'notFound', status: 404 };
    if (typeof hit === 'object' && !Buffer.isBuffer(hit)) return hit;
    const bytes = Buffer.isBuffer(hit) ? hit : Buffer.from(hit);
    return bytes.length > opts.maxBytes ? { ok: false, reason: 'tooLarge' } : { ok: true, status: 200, bytes, url };
  };
  return { fetcher, calls };
}
