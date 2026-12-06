// "Write a new skill": builds `SKILL.md` from the form and creates `<userData>/skills/pending/<name>/` (the waiting list), the same
// place an import lands. The header is made by the YAML serializer, never by joining the user's text into a template, so any text
// (colons, quotes, `---`, `#`) comes back as typed. Nothing is overwritten: an existing name gives a free one to propose.
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { SKILL_NAME_MAX } from '../../shared/skills';
import type { NewSkillRequest, NewSkillResult } from '../../shared/skills-api';
import { composeDescription, newSkillChecks } from '../../shared/skills-edit';
import type { SkillRecords } from './records';
import { writeFileAtomic } from './safe-fs';

/** The text of a new skill's `SKILL.md`: a header with `name` and `description` only, then the body. */
export function buildSkillMd(name: string, description: string, body: string): string {
  const header = stringify({ name, description }, { lineWidth: 0 }).trimEnd();
  const text = body.replace(/\r\n?/g, '\n').trim();
  return `---\n${header}\n---\n${text === '' ? '' : `\n${text}\n`}`;
}

const taken = (dir: string, name: string): boolean => {
  try {
    fs.lstatSync(path.join(dir, name));
    return true;
  } catch {
    return false;
  }
};

/** `<name>-2`, `<name>-3`, ... the first one free in the waiting list (the base is cut so the name stays within 64 characters). */
export function freeName(pendingDir: string, name: string): string {
  for (let n = 2; n < 1000; n++) {
    const suffix = `-${n}`;
    const base = name.slice(0, SKILL_NAME_MAX - suffix.length).replace(/-+$/, '');
    if (!taken(pendingDir, `${base}${suffix}`)) return `${base}${suffix}`;
  }
  return `${name.slice(0, SKILL_NAME_MAX - 5)}-${Date.now().toString(36).slice(-3)}`;
}

export function createNewSkill(records: SkillRecords, req: NewSkillRequest): NewSkillResult {
  try {
    if (!req || typeof req !== 'object') return { ok: false, error: 'invalid', problems: [{ key: 'skills.new.check.nameMissing' }] };
    const input = { name: req.name, whatItDoes: req.whatItDoes, whenToUse: req.whenToUse, body: req.body };
    const problems = newSkillChecks(input);
    if (problems.length > 0) return { ok: false, error: 'invalid', problems };
    const { name } = input;
    const dir = records.pendingDir;
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, name);
    if (taken(dir, name)) return { ok: false, error: 'exists', suggestion: freeName(dir, name) };
    try {
      fs.mkdirSync(target); // not recursive: a folder that appeared meanwhile is `exists`, never reused
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EEXIST' ? { ok: false, error: 'exists', suggestion: freeName(dir, name) } : { ok: false, error: 'writeFailed' };
    }
    const md = buildSkillMd(name, composeDescription(input.whatItDoes, input.whenToUse), input.body);
    if (!writeFileAtomic(path.join(target, 'SKILL.md'), md)) {
      fs.rmSync(target, { recursive: true, force: true });
      return { ok: false, error: 'writeFailed' };
    }
    // A skill the user wrote has no origin record (that is what "Yours" is: no check needed); a stale record of an earlier skill of this name must not stick to it.
    if (records.getPendingMeta(name)) records.setPendingMeta(name, null);
    return { ok: true, name };
  } catch {
    return { ok: false, error: 'writeFailed' };
  }
}
