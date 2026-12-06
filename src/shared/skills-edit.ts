// Pure rules for editing a skill and for writing a new one: the account checks of a skill waiting to be added to the account (the
// name, the description, the header keys), how the description of a new skill is composed from the two form fields, and the limits
// of an edit. No file access here; `main/skills/edit.ts` and `create.ts` read and write.
import { parse as parseYaml } from 'yaml';
import { SKILL_NAME_MAX, isSkillName } from './skills';
import { accountChecks, type SkillCheckProblem } from './skills-import';

/** A text file of a skill is edited up to this size (the editor is a plain text box, not meant for big files). */
export const SKILL_EDIT_MAX_BYTES = 256 * 1024;

export { accountChecks, type SkillCheckProblem };

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * The description of a new skill from the form: "<what it does> Use it when <when to use it>." on one line. A missing final full stop
 * after the first part is added; a final stop on the second part is not doubled; a leading "when" in the second part is not repeated. Either part may be empty.
 */
export function composeDescription(whatItDoes: string, whenToUse: string): string {
  const what = oneLine(whatItDoes);
  // An answer that already starts with the word "when" is not given a second one ("whenever" is a different word and stays whole).
  const when = oneLine(whenToUse).replace(/[.!?]+$/, '').replace(/^when(?:\s+|$)/i, '');
  const first = what === '' ? '' : /[.!?]$/.test(what) ? what : `${what}.`;
  const second = when === '' ? '' : `Use it when ${when}.`;
  return [first, second].filter((p) => p !== '').join(' ');
}

export interface NewSkillInput {
  name: string;
  whatItDoes: string;
  whenToUse: string;
  body: string;
}

/** What is wrong with a new skill's form as it stands (the live checks of the form, and the validation before main writes anything). Empty: it can be created. */
export function newSkillChecks(input: NewSkillInput): SkillCheckProblem[] {
  const name = typeof input.name === 'string' ? input.name : '';
  const out: SkillCheckProblem[] = [];
  if (name === '') out.push({ key: 'skills.new.check.nameMissing' });
  else if (!isSkillName(name)) out.push({ key: 'skills.new.check.nameInvalid', values: { max: SKILL_NAME_MAX } });
  if (oneLine(typeof input.whatItDoes === 'string' ? input.whatItDoes : '') === '') out.push({ key: 'skills.new.check.whatMissing' });
  const description = composeDescription(typeof input.whatItDoes === 'string' ? input.whatItDoes : '', typeof input.whenToUse === 'string' ? input.whenToUse : '');
  const body = typeof input.body === 'string' ? input.body : '';
  if (new TextEncoder().encode(body).length > SKILL_EDIT_MAX_BYTES) out.push({ key: 'skills.new.check.bodyLarge' });
  // The account rules that a name or description can still break once the form's own checks passed.
  for (const p of accountChecks({ name, description }, name)) if (p.key === 'skills.edit.check.nameReserved' || p.key === 'skills.edit.check.descriptionLength') out.push(p);
  return out;
}

/** The header of a SKILL.md text: the YAML between the first two `---` lines. `ok` is false when it is not valid YAML; no header gives no data. */
export function parseSkillHeader(source: string): { data: Record<string, unknown>; ok: boolean } {
  const lines = (source.charCodeAt(0) === 0xfeff ? source.slice(1) : source).split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { data: {}, ok: true };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) return { data: {}, ok: true };
  try {
    const v: unknown = parseYaml(lines.slice(1, end).join('\n'));
    return { data: v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}, ok: true };
  } catch {
    return { data: {}, ok: false };
  }
}

/**
 * The live preview of a SKILL.md while it is edited: the problem codes (`skills.problem.*`, the ones a scan finds in the header) and, for a
 * skill waiting to be added, the account checks. A name that no longer equals the folder name is shown as a problem; nothing is renamed.
 */
export function previewSkillMd(source: string, folder: string, forAccount: boolean): { problems: string[]; account: SkillCheckProblem[] } {
  const fm = parseSkillHeader(source);
  const problems: string[] = [];
  if (!fm.ok) problems.push('invalidFrontmatter');
  const name = text(fm.data.name).replace(/\s+/g, ' ').trim();
  const description = text(fm.data.description).replace(/\s+/g, ' ').trim();
  if (!name) problems.push('missingName');
  else if (!isSkillName(name)) problems.push('notKebab');
  else if (name !== folder) problems.push('nameMismatch');
  if (!description) problems.push('missingDescription');
  return { problems, account: forAccount && fm.ok ? accountChecks(fm.data, folder) : [] };
}
