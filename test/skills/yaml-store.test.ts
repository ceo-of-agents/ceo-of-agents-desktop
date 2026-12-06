import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseSkillsYaml } from '../../src/shared/skills-yaml';
import { applyCopy, applyRole, applyRoleAdd, applyRoleRemove, updateSkillsYaml } from '../../src/main/skills/yaml-store';
import { mkTmp, read, rm, write } from './helpers';

let tmp: string;
let file: string;
const FP = `sha256:${'a'.repeat(64)}`;
beforeEach(() => {
  tmp = mkTmp();
  file = path.join(tmp, 'company', 'skills.yaml');
});
afterEach(() => rm(tmp));

const COMMENTED = `# Skills of Acme
schema: skills/1
roles:
  # the chief of staff
  cos:
    skills: [org/meeting-notes]   # keep
  engineering:
    mode: only-assigned
    skills:
      - org/code-review
copies: {}
off: [org/old-checklist]
`;

describe('skills.yaml writer', () => {
  it('creates the file with schema skills/1 when absent', () => {
    const r = updateSkillsYaml(tmp, [{ path: ['roles', 'cos', 'skills'], apply: (d) => applyRoleAdd(d, 'cos', 'org/a') }]);
    expect(r).toEqual({ ok: true, created: true });
    const text = read(file);
    expect(text.startsWith('schema: skills/1\n')).toBe(true);
    const p = parseSkillsYaml(text, []);
    expect(p.file.roles.cos.skills).toEqual(['org/a']);
  });
  it('edits one entry and keeps comments, the other roles and other keys', () => {
    write(file, COMMENTED);
    const r = updateSkillsYaml(tmp, [{ path: ['roles', 'engineering', 'skills'], apply: (d) => applyRoleAdd(d, 'engineering', 'org/test-plan') }]);
    expect(r.ok).toBe(true);
    const text = read(file);
    expect(text).toContain('# Skills of Acme');
    expect(text).toContain('# the chief of staff');
    expect(text).toContain('skills: [org/meeting-notes] # keep');
    expect(text).toContain('off: [org/old-checklist]');
    expect(text).toContain('mode: only-assigned');
    expect(parseSkillsYaml(text, ['engineering']).file.roles.engineering.skills).toEqual(['org/code-review', 'org/test-plan']);
  });
  it('adds a role, a copy (quoted fingerprint) and removes entries', () => {
    write(file, COMMENTED);
    const rec = { origin: { kind: 'personal' as const, provider: 'claude' as const, ref: 'personal/brand-review', version: '2026-11-30T10:12:00Z', fingerprint: FP }, copied: '2026-12-05', check: { status: 'passed' as const, date: '2026-12-05', by: 'app-check' as const } };
    const r = updateSkillsYaml(tmp, [
      { path: ['copies', 'brand-review'], apply: (d) => applyCopy(d, 'brand-review', rec) },
      { path: ['roles', 'design-brand'], apply: (d) => applyRole(d, 'design-brand', { skills: ['org/brand-review'], mode: 'only-assigned' }) },
    ]);
    expect(r.ok).toBe(true);
    const text = read(file);
    expect(text).toContain(`fingerprint: "${FP}"`);
    const p = parseSkillsYaml(text, ['design-brand', 'engineering']);
    expect(p.problems).toEqual([]);
    expect(p.file.copies['brand-review']).toMatchObject({ origin: { ref: 'personal/brand-review', version: '2026-11-30T10:12:00Z' }, copied: '2026-12-05', check: { status: 'passed' } });
    expect(p.file.roles['design-brand']).toEqual({ mode: 'only-assigned', skills: ['org/brand-review'] });
    const r2 = updateSkillsYaml(tmp, [
      { path: ['copies', 'brand-review'], apply: (d) => applyCopy(d, 'brand-review', null) },
      { path: ['roles', 'cos', 'skills'], apply: (d) => applyRoleRemove(d, 'cos', 'org/meeting-notes') },
      { path: ['roles', 'design-brand', 'mode'], apply: (d) => applyRole(d, 'design-brand', { mode: null }) },
    ]);
    expect(r2.ok).toBe(true);
    const p2 = parseSkillsYaml(read(file), ['design-brand', 'engineering']);
    expect(Object.keys(p2.file.copies)).toEqual([]);
    expect(p2.file.roles.cos.skills).toEqual([]);
    expect(p2.file.roles['design-brand'].mode).toBeUndefined();
    expect(read(file)).toContain('# Skills of Acme');
  });
  it('never overwrites a file that is invalid, has another schema or is over 64 KB', () => {
    const edit = [{ path: ['roles', 'cos', 'skills'], apply: (d: Parameters<typeof applyRole>[0]) => applyRoleAdd(d, 'cos', 'org/a') }];
    for (const [text, expected] of [
      ['schema: skills/1\nroles: [unclosed\n', 'fileProblem'],
      ['schema: skills/2\nroles: {}\n', 'fileProblem'],
      ['- just\n- a list\n', 'fileProblem'],
      [`schema: skills/1\n# ${'x'.repeat(70 * 1024)}\n`, 'tooLarge'],
    ] as const) {
      write(file, text);
      expect(updateSkillsYaml(tmp, edit)).toEqual({ ok: false, error: expected });
      expect(read(file)).toBe(text);
    }
  });
  it('refuses to write through a symlinked file', () => {
    if (process.platform === 'win32') return;
    write(path.join(tmp, 'real.yaml'), 'schema: skills/1\n');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(path.join(tmp, 'real.yaml'), file);
    expect(updateSkillsYaml(tmp, [{ path: ['roles', 'cos', 'skills'], apply: (d) => applyRoleAdd(d, 'cos', 'org/a') }]).ok).toBe(false);
    expect(read(path.join(tmp, 'real.yaml'))).toBe('schema: skills/1\n');
  });
  it('changed on disk since the read: reads again and applies only the edited entry', () => {
    write(file, COMMENTED);
    let hooked = false;
    const r = updateSkillsYaml(
      tmp,
      [{ path: ['roles', 'engineering', 'skills'], apply: (d) => applyRoleAdd(d, 'engineering', 'org/test-plan') }],
      {
        beforeWrite: () => {
          if (hooked) return;
          hooked = true;
          // someone else adds a skill to the chief of staff after our read
          write(file, read(file).replace('skills: [org/meeting-notes]', 'skills: [org/meeting-notes, org/other]'));
        },
      },
    );
    expect(r.ok).toBe(true);
    const p = parseSkillsYaml(read(file), ['engineering']);
    expect(p.file.roles.cos.skills).toEqual(['org/meeting-notes', 'org/other']); // their change is kept
    expect(p.file.roles.engineering.skills).toEqual(['org/code-review', 'org/test-plan']); // ours is applied
  });
  it('a concurrent change to the same list is kept too (the add happens on the fresh text)', () => {
    write(file, COMMENTED);
    let hooked = false;
    updateSkillsYaml(tmp, [{ path: ['roles', 'cos', 'skills'], apply: (d) => applyRoleAdd(d, 'cos', 'org/mine') }], {
      beforeWrite: () => {
        if (hooked) return;
        hooked = true;
        write(file, read(file).replace('skills: [org/meeting-notes]', 'skills: [org/meeting-notes, org/theirs]'));
      },
    });
    expect(parseSkillsYaml(read(file), []).file.roles.cos.skills).toEqual(['org/meeting-notes', 'org/theirs', 'org/mine']);
  });
  it('the edited entry changed on disk since the caller saw it: a typed conflict, nothing written', () => {
    write(file, COMMENTED);
    const before = read(file);
    const r = updateSkillsYaml(tmp, [{ path: ['roles', 'cos', 'skills'], expected: ['org/something-else'], apply: (d) => applyRoleAdd(d, 'cos', 'org/a') }]);
    expect(r).toEqual({ ok: false, error: 'conflict', path: ['roles', 'cos', 'skills'], current: ['org/meeting-notes'] });
    expect(read(file)).toBe(before);
    expect(updateSkillsYaml(tmp, [{ path: ['roles', 'cos', 'skills'], expected: ['org/something-else'], apply: (d) => applyRoleAdd(d, 'cos', 'org/a') }], { force: true }).ok).toBe(true);
  });
  it('the conflict check sees a change made between the first read and the write too', () => {
    write(file, COMMENTED);
    let hooked = false;
    const r = updateSkillsYaml(tmp, [{ path: ['roles', 'cos', 'skills'], expected: ['org/meeting-notes'], apply: (d) => applyRoleAdd(d, 'cos', 'org/a') }], {
      beforeWrite: () => {
        if (hooked) return;
        hooked = true;
        write(file, read(file).replace('skills: [org/meeting-notes]', 'skills: [org/changed]'));
      },
    });
    expect(r).toMatchObject({ ok: false, error: 'conflict', current: ['org/changed'] });
    expect(read(file)).toContain('org/changed');
    expect(read(file)).not.toContain('org/a');
  });
  it('absent entry as expected null; a role named __proto__ is just a key', () => {
    write(file, COMMENTED);
    expect(updateSkillsYaml(tmp, [{ path: ['roles', 'legal'], expected: null, apply: (d) => applyRole(d, 'legal', { skills: ['org/x'] }) }]).ok).toBe(true);
    expect(updateSkillsYaml(tmp, [{ path: ['roles', 'legal'], expected: null, apply: (d) => applyRole(d, 'legal', { skills: ['org/y'] }) }]).ok).toBe(false);
    expect(updateSkillsYaml(tmp, [{ path: ['roles', '__proto__'], expected: null, apply: () => undefined }]).ok).toBe(true);
  });
});
