import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_SESSION_SKILLS_BYTES, SESSION_SKILLS_HEADER, buildRoleSessionSkills, roleOfAgent, syncSessionSkillsFile } from '../../src/main/skills/session-prompt';
import { makeHq, makeSkill, mkTmp, read, rm, write } from './helpers';

let tmp: string;
let hq: string;
beforeEach(() => {
  tmp = mkTmp();
  hq = makeHq(tmp);
});
afterEach(() => rm(tmp));

const yaml = (roles: string): void => write(path.join(hq, 'company', 'skills.yaml'), `schema: skills/1\nroles:\n${roles}`);
const orgDir = (name: string): string => path.join(fs.realpathSync(hq), '.claude', 'skills', name);

describe('roleOfAgent', () => {
  it('cos for no agent, the department id for an agent, null for an unknown one', () => {
    expect(roleOfAgent(hq, null)).toBe('cos');
    expect(roleOfAgent(hq, 'dsgn')).toBe('design-brand');
    expect(roleOfAgent(hq, 'nobody')).toBeNull();
  });
});

describe('buildRoleSessionSkills', () => {
  it('builds the text in the order of the file: name line, base directory line, body without frontmatter, CLAUDE_SKILL_DIR replaced', () => {
    makeSkill(path.join(hq, '.claude', 'skills'), 'alpha', { body: 'Alpha body. Run ${CLAUDE_SKILL_DIR}/run.md and ${CLAUDE_SKILL_DIR}/x.\n' });
    makeSkill(path.join(hq, '.claude', 'skills'), 'beta', { body: 'Beta body.\n' });
    yaml('  cos:\n    skills: [org/beta, org/alpha]\n');
    const r = buildRoleSessionSkills({ hq, agent: null });
    expect(r.assigned).toEqual(['beta', 'alpha']);
    const a = orgDir('alpha');
    const b = orgDir('beta');
    expect(r.text).toBe(`${SESSION_SKILLS_HEADER}\n\nSkill: beta\nBase directory for this skill: ${b}\n\nBeta body.\n\nSkill: alpha\nBase directory for this skill: ${a}\n\nAlpha body. Run ${a}/run.md and ${a}/x.\n`);
    expect(r.text).not.toContain('description:');
    expect(r.text).not.toContain('${CLAUDE_SKILL_DIR}');
    expect(r.allowRules).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('is deterministic: the same input gives the same bytes', () => {
    makeSkill(path.join(hq, '.claude', 'skills'), 'alpha');
    yaml('  cos:\n    skills: [org/alpha]\n');
    expect(buildRoleSessionSkills({ hq, agent: null }).text).toBe(buildRoleSessionSkills({ hq, agent: null }).text);
  });

  it('uses the entry of the department of the agent, and reads the mode', () => {
    makeSkill(path.join(hq, '.claude', 'skills'), 'alpha');
    makeSkill(path.join(hq, '.claude', 'skills'), 'beta');
    yaml('  cos:\n    skills: [org/alpha]\n  design-brand:\n    mode: only-assigned\n    skills: [org/beta]\n');
    const r = buildRoleSessionSkills({ hq, agent: 'dsgn' });
    expect(r.role).toBe('design-brand');
    expect(r.mode).toBe('only-assigned');
    expect(r.text).toContain('Skill: beta');
    expect(r.text).not.toContain('Skill: alpha');
  });

  it('gives nothing when the role has no skills, no file, a bad file or an unknown agent', () => {
    expect(buildRoleSessionSkills({ hq, agent: null }).text).toBeNull();
    yaml('  engineering:\n    skills: []\n');
    expect(buildRoleSessionSkills({ hq, agent: 'engr' })).toMatchObject({ text: null, assigned: [], allowRules: [] });
    write(path.join(hq, 'company', 'skills.yaml'), 'schema: skills/9\nroles: {}\n');
    expect(buildRoleSessionSkills({ hq, agent: null }).text).toBeNull();
    expect(buildRoleSessionSkills({ hq, agent: 'nobody' }).role).toBeNull();
  });

  it('adds Skill(<name>) only for assigned skills that declare allowed-tools', () => {
    makeSkill(path.join(hq, '.claude', 'skills'), 'alpha');
    makeSkill(path.join(hq, '.claude', 'skills'), 'beta', { extra: 'allowed-tools: Read, Bash(echo *)\n' });
    yaml('  cos:\n    skills: [org/alpha, org/beta]\n');
    expect(buildRoleSessionSkills({ hq, agent: null }).allowRules).toEqual(['Skill(beta)']);
  });

  it('skips a skill whose folder is missing, with a warning, and keeps the others (and its name in assigned)', () => {
    makeSkill(path.join(hq, '.claude', 'skills'), 'alpha');
    yaml('  cos:\n    skills: [org/ghost, org/alpha]\n');
    const r = buildRoleSessionSkills({ hq, agent: null });
    expect(r.assigned).toEqual(['ghost', 'alpha']);
    expect(r.text).toContain('Skill: alpha');
    expect(r.text).not.toContain('ghost');
    expect(r.warnings).toHaveLength(1);
  });

  it('refuses a skill folder that is a link', () => {
    const outside = path.join(tmp, 'outside');
    makeSkill(outside, 'alpha', { body: 'SECRET' });
    fs.mkdirSync(path.join(hq, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(path.join(outside, 'alpha'), path.join(hq, '.claude', 'skills', 'alpha'));
    yaml('  cos:\n    skills: [org/alpha]\n');
    const r = buildRoleSessionSkills({ hq, agent: null });
    expect(r.text).toBeNull();
    expect(r.warnings).toHaveLength(1);
  });

  it('resolves a plugin skill through the install path of a plugin loaded in the org, as <plugin>:<name>', () => {
    const install = path.join(tmp, 'plugins', 'acme-kit');
    makeSkill(path.join(install, 'skills'), 'gamma', { body: 'Gamma ${CLAUDE_SKILL_DIR}/ref.md\n', extra: 'allowed-tools: Read\n' });
    yaml('  cos:\n    skills: [plugin/acme-kit/gamma]\n');
    const r = buildRoleSessionSkills({ hq, agent: null, plugins: [{ name: 'acme-kit', installPath: install }] });
    const dir = path.join(install, 'skills', 'gamma');
    expect(r.assigned).toEqual(['acme-kit:gamma']);
    expect(r.text).toContain(`Skill: acme-kit:gamma\nBase directory for this skill: ${dir}\n\nGamma ${dir}/ref.md\n`);
    expect(r.allowRules).toEqual(['Skill(acme-kit:gamma)']);
  });

  it('skips a plugin skill whose plugin is not loaded or whose folder is missing, with a warning, never failing', () => {
    makeSkill(path.join(hq, '.claude', 'skills'), 'alpha');
    const install = path.join(tmp, 'plugins', 'acme-kit');
    fs.mkdirSync(path.join(install, 'skills'), { recursive: true });
    yaml('  cos:\n    skills: [plugin/other/x, plugin/acme-kit/missing, org/alpha]\n');
    const r = buildRoleSessionSkills({ hq, agent: null, plugins: [{ name: 'acme-kit', installPath: install }] });
    expect(r.text).toContain('Skill: alpha');
    expect(r.text).not.toContain('other:x');
    expect(r.warnings).toHaveLength(2);
    expect(buildRoleSessionSkills({ hq, agent: null }).warnings).toHaveLength(2);
  });

  it('cuts one skill at 256 KB with a note, and the whole text at the total cap with a note listing what is left out', () => {
    const big = (n: number): string => 'x'.repeat(n);
    makeSkill(path.join(hq, '.claude', 'skills'), 'one', { body: big(300 * 1024) });
    yaml('  cos:\n    skills: [org/one]\n');
    const single = buildRoleSessionSkills({ hq, agent: null }).text ?? '';
    expect(single).toContain("[This skill's text was cut at 256 KB.]");
    expect(Buffer.byteLength(single)).toBeLessThan(260 * 1024);
    for (const n of ['two', 'three']) makeSkill(path.join(hq, '.claude', 'skills'), n, { body: big(250 * 1024) });
    yaml('  cos:\n    skills: [org/one, org/two, org/three]\n');
    const r = buildRoleSessionSkills({ hq, agent: null });
    expect(Buffer.byteLength(r.text ?? '')).toBeLessThanOrEqual(MAX_SESSION_SKILLS_BYTES + 400);
    expect(r.text).toContain('three is incomplete.]');
    expect(r.warnings.some((w) => w.includes('cut at 512 KB'))).toBe(true);
  });
});

describe('syncSessionSkillsFile', () => {
  it('writes the file, leaves it alone while the content is the same, rewrites on change and removes it when nothing is assigned', () => {
    const dir = path.join(tmp, 'data', 'session-skills');
    const file = syncSessionSkillsFile(dir, 'cos', 'one\n');
    expect(file).toBe(path.join(dir, 'cos.md'));
    expect(read(file!)).toBe('one\n');
    const old = new Date(Date.now() - 3_600_000);
    fs.utimesSync(file!, old, old);
    expect(syncSessionSkillsFile(dir, 'cos', 'one\n')).toBe(file);
    expect(Math.round(fs.statSync(file!).mtimeMs)).toBe(old.getTime());
    expect(syncSessionSkillsFile(dir, 'cos', 'two\n')).toBe(file);
    expect(read(file!)).toBe('two\n');
    expect(fs.readdirSync(dir)).toEqual(['cos.md']);
    expect(syncSessionSkillsFile(dir, 'cos', null)).toBeNull();
    expect(fs.existsSync(file!)).toBe(false);
  });

  it('refuses a role that is not a plain id and survives a missing folder to remove', () => {
    const dir = path.join(tmp, 'data', 'session-skills');
    expect(syncSessionSkillsFile(dir, '../evil', 'x')).toBeNull();
    expect(syncSessionSkillsFile(dir, null, 'x')).toBeNull();
    expect(syncSessionSkillsFile(dir, 'cos', null)).toBeNull();
    expect(fs.existsSync(dir)).toBe(false);
  });
});
