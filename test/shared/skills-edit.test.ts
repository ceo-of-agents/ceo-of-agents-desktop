import { describe, expect, it } from 'vitest';
import { accountChecks, composeDescription, newSkillChecks, parseSkillHeader, previewSkillMd } from '../../src/shared/skills-edit';

const keys = (list: Array<{ key: string }>): string[] => list.map((p) => p.key.replace('skills.edit.check.', '').replace('skills.new.check.', 'new.'));
const ok = { name: 'brand-review', description: 'Review a draft against the brand rules.' };

describe('accountChecks', () => {
  it('a good header has no problems; the optional keys the account accepts are fine', () => {
    expect(accountChecks(ok, 'brand-review')).toEqual([]);
    expect(accountChecks({ ...ok, license: 'MIT', compatibility: 'x', metadata: { a: 1 }, 'allowed-tools': 'Read' }, 'brand-review')).toEqual([]);
  });
  it('the name: required, at most 64 characters, lower case letters, digits and hyphens, no reserved words, equal to the folder', () => {
    expect(keys(accountChecks({ description: 'd' }, 'x'))).toEqual(['nameMissing']);
    expect(keys(accountChecks({ ...ok, name: 'a'.repeat(65) }, 'a'.repeat(65)))).toEqual(['nameLength']);
    expect(keys(accountChecks({ ...ok, name: 'a'.repeat(64) }, 'a'.repeat(64)))).toEqual([]);
    expect(keys(accountChecks({ ...ok, name: 'Bad_Name' }, 'Bad_Name'))).toEqual(['nameChars']);
    expect(keys(accountChecks({ ...ok, name: 'my-claude-helper' }, 'my-claude-helper'))).toEqual(['nameReserved']);
    expect(keys(accountChecks({ ...ok, name: 'anthropic-tools' }, 'anthropic-tools'))).toEqual(['nameReserved']);
    expect(keys(accountChecks(ok, 'other-folder'))).toEqual(['nameFolder']);
    expect(accountChecks(ok, 'other-folder')[0].values).toEqual({ folder: 'other-folder' });
  });
  it('the description: required and at most 200 characters', () => {
    expect(keys(accountChecks({ name: 'a' }, 'a'))).toEqual(['descriptionMissing']);
    expect(keys(accountChecks({ name: 'a', description: '   ' }, 'a'))).toEqual(['descriptionMissing']);
    expect(accountChecks({ name: 'a', description: 'd'.repeat(200) }, 'a')).toEqual([]);
    expect(accountChecks({ name: 'a', description: 'd'.repeat(201) }, 'a')).toEqual([{ key: 'skills.edit.check.descriptionLength', values: { max: 200, count: 201 } }]);
  });
  it('the keys: any other key is listed', () => {
    const r = accountChecks({ ...ok, 'argument-hint': 'x', when_to_use: 'y' }, 'brand-review');
    expect(r).toEqual([{ key: 'skills.edit.check.keys', values: { keys: 'argument-hint, when_to_use' } }]);
  });
});

describe('composeDescription', () => {
  it('joins the two fields as "<what it does> Use it when <when>."', () => {
    expect(composeDescription('Reviews a draft against the brand rules.', 'someone asks for a brand review')).toBe('Reviews a draft against the brand rules. Use it when someone asks for a brand review.');
  });
  it('adds the missing full stop, does not double one, collapses white space and keeps the text on one line', () => {
    expect(composeDescription('  Reviews\n a   draft ', 'a draft is ready.')).toBe('Reviews a draft. Use it when a draft is ready.');
    expect(composeDescription('Is it good?', '')).toBe('Is it good?');
    expect(composeDescription('', 'it rains')).toBe('Use it when it rains.');
    expect(composeDescription('', '')).toBe('');
  });
});

describe('composeDescription with an answer that starts with "when"', () => {
  it('does not repeat the word, whatever its case or leading white space', () => {
    expect(composeDescription('Reviews a draft.', 'when the user asks for a review')).toBe('Reviews a draft. Use it when the user asks for a review.');
    expect(composeDescription('Reviews a draft.', 'When the user asks for a review.')).toBe('Reviews a draft. Use it when the user asks for a review.');
    expect(composeDescription('Reviews a draft.', '  WHEN the user asks for a review')).toBe('Reviews a draft. Use it when the user asks for a review.');
  });
  it('keeps an answer that does not start with the word "when", "whenever" included', () => {
    expect(composeDescription('Reviews a draft.', 'someone asks for a review')).toBe('Reviews a draft. Use it when someone asks for a review.');
    expect(composeDescription('Reviews a draft.', 'whenever a draft is ready')).toBe('Reviews a draft. Use it when whenever a draft is ready.');
  });
  it('an answer of only "when" gives no second sentence', () => {
    expect(composeDescription('Reviews a draft.', 'When')).toBe('Reviews a draft.');
  });
});

describe('newSkillChecks', () => {
  const input = { name: 'brand-review', whatItDoes: 'Reviews a draft.', whenToUse: 'a draft is ready', body: '# Steps' };
  it('a complete form has no problems', () => {
    expect(newSkillChecks(input)).toEqual([]);
  });
  it('names: missing, not kebab-case, reserved', () => {
    expect(keys(newSkillChecks({ ...input, name: '' }))).toEqual(['new.nameMissing']);
    for (const bad of ['Brand', 'a_b', 'a--b', '-a', 'a-', 'a b', '../x', 'x'.repeat(65)]) expect(keys(newSkillChecks({ ...input, name: bad })), bad).toEqual(['new.nameInvalid']);
    expect(keys(newSkillChecks({ ...input, name: 'claude-notes' }))).toEqual(['nameReserved']);
  });
  it('what it does is required; a description over 200 characters is refused; a body over 256 KB is refused', () => {
    expect(keys(newSkillChecks({ ...input, whatItDoes: '  ' }))).toEqual(['new.whatMissing']);
    expect(keys(newSkillChecks({ ...input, whatItDoes: 'd'.repeat(250) }))).toEqual(['descriptionLength']);
    expect(keys(newSkillChecks({ ...input, body: 'x'.repeat(256 * 1024 + 1) }))).toEqual(['new.bodyLarge']);
  });
  it('never throws on hostile input', () => {
    expect(newSkillChecks({ name: 5, whatItDoes: null, whenToUse: {}, body: [] } as never).length).toBeGreaterThan(0);
  });
});

describe('previewSkillMd', () => {
  const md = (fm: string) => `---\n${fm}\n---\nBody\n`;
  it('finds what a scan finds: header not valid, no name, name not kebab-case, name and folder differ, no description', () => {
    expect(previewSkillMd(md('name: brand\ndescription: d'), 'brand', false)).toEqual({ problems: [], account: [] });
    expect(previewSkillMd(md('name: [unclosed'), 'brand', false).problems).toEqual(['invalidFrontmatter', 'missingName', 'missingDescription']);
    expect(previewSkillMd('No header at all', 'brand', false).problems).toEqual(['missingName', 'missingDescription']);
    expect(previewSkillMd(md('name: Brand_X\ndescription: d'), 'brand', false).problems).toEqual(['notKebab']);
    expect(previewSkillMd(md('name: other\ndescription: d'), 'brand', false).problems).toEqual(['nameMismatch']);
  });
  it('adds the account checks only for a skill waiting to be added', () => {
    const text = md('name: brand\ndescription: d\nargument-hint: x');
    expect(previewSkillMd(text, 'brand', false).account).toEqual([]);
    expect(keys(previewSkillMd(text, 'brand', true).account)).toEqual(['keys']);
    expect(keys(previewSkillMd(md('name: other\ndescription: d'), 'brand', true).account)).toEqual(['nameFolder']);
  });
  it('parseSkillHeader handles a BOM and CRLF', () => {
    expect(parseSkillHeader('﻿---\r\nname: a\r\n---\r\nx').data).toEqual({ name: 'a' });
  });
});
