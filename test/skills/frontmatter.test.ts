import { describe, expect, it } from 'vitest';
import { bodyOf, editAgentFrontmatter, readAgentSkillFields, renameSkillInFrontmatter, toolsAllowSkill, withSkillToolBlocked } from '../../src/main/skills/frontmatter';

const BODY = '\nYou are dsgn.\r\n\n  Keep   odd   spacing.\n---\nA rule line in the body.\n\ttabbed\n';

describe('agent frontmatter edit', () => {
  const FILE = `---
name: dsgn
description: >-
  A folded description that is
  long and spans lines.
# a comment
tools: Read, Grep
model: opus
---${BODY}`;

  it('adds skills and keeps every other key, the comment and the body byte for byte', () => {
    const r = editAgentFrontmatter(FILE, { skills: ['brand-review', 'ceo-of-agents:intake'] });
    expect(r.ok && r.changed).toBe(true);
    if (!r.ok) return;
    expect(r.text).toBe(FILE.replace('model: opus\n---', 'model: opus\nskills:\n  - brand-review\n  - ceo-of-agents:intake\n---'));
    expect(r.text.endsWith(BODY)).toBe(true);
    expect(readAgentSkillFields(r.text).skills).toEqual(['brand-review', 'ceo-of-agents:intake']);
  });
  it('replaces an existing skills list in place (block and flow forms) and removes it with null', () => {
    const block = FILE.replace('model: opus\n', 'skills:\n  - old-one\n  - old-two\nmodel: opus\n');
    const a = editAgentFrontmatter(block, { skills: ['new-one'] });
    expect(a.ok && a.text).toBe(FILE.replace('model: opus\n', 'skills:\n  - new-one\nmodel: opus\n'));
    const flow = FILE.replace('model: opus\n', 'skills: [old-one]\nmodel: opus\n');
    const b = editAgentFrontmatter(flow, { skills: ['x', 'y'] });
    expect(b.ok && b.text).toBe(FILE.replace('model: opus\n', 'skills:\n  - x\n  - y\nmodel: opus\n'));
    const c = editAgentFrontmatter(block, { skills: null });
    expect(c.ok && c.text).toBe(FILE);
  });
  it('edits skills and disallowedTools together, leaving tools alone', () => {
    const r = editAgentFrontmatter(FILE, { skills: ['a'], disallowedTools: ['Skill'] });
    expect(r.ok && r.text).toBe(FILE.replace('model: opus\n---', 'model: opus\nskills:\n  - a\ndisallowedTools: Skill\n---'));
    if (!r.ok) return;
    expect(readAgentSkillFields(r.text)).toEqual({ skills: ['a'], disallowedTools: ['Skill'], tools: ['Read', 'Grep'] });
  });
  it('keeps the form of an existing disallowedTools (comma text or list)', () => {
    const text = FILE.replace('model: opus\n', 'disallowedTools: Bash, Write\nmodel: opus\n');
    const r = withSkillToolBlocked(text, true);
    expect(r.ok && r.text).toBe(FILE.replace('model: opus\n', 'disallowedTools: Bash, Write, Skill\nmodel: opus\n'));
    const list = FILE.replace('model: opus\n', 'disallowedTools:\n  - Bash\nmodel: opus\n');
    const l = withSkillToolBlocked(list, true);
    expect(l.ok && l.text).toBe(FILE.replace('model: opus\n', 'disallowedTools:\n  - Bash\n  - Skill\nmodel: opus\n'));
  });
  it('unblocking removes Skill and drops the key when nothing is left; entries like Skill(x) stay', () => {
    const only = FILE.replace('model: opus\n', 'disallowedTools: Skill\nmodel: opus\n');
    const r = withSkillToolBlocked(only, false);
    expect(r.ok && r.text).toBe(FILE);
    const other = FILE.replace('model: opus\n', 'disallowedTools: Skill(x), Skill\nmodel: opus\n');
    const o = withSkillToolBlocked(other, false);
    expect(o.ok && o.text).toBe(FILE.replace('model: opus\n', 'disallowedTools: Skill(x)\nmodel: opus\n'));
    expect(withSkillToolBlocked(FILE, false)).toEqual({ ok: true, text: FILE, changed: false });
    expect(withSkillToolBlocked(only, true)).toEqual({ ok: true, text: only, changed: false });
  });
  it('is CRLF and BOM tolerant and keeps them', () => {
    const crlf = '﻿' + FILE.replace(/\n/g, '\r\n');
    const r = editAgentFrontmatter(crlf, { skills: ['a', 'b'] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.text.startsWith('﻿---\r\n')).toBe(true);
    expect(r.text).toBe(crlf.replace('model: opus\r\n---', 'model: opus\r\nskills:\r\n  - a\r\n  - b\r\n---'));
    const tail = (x: string) => x.slice(x.indexOf('\r\n---', 5) + 2);
    expect(tail(r.text)).toBe(tail(crlf)); // from the closing --- line on, the bytes are the original ones
  });
  it('the body is untouched even when it has its own --- lines', () => {
    const r = editAgentFrontmatter(FILE, { skills: ['a'] });
    expect(r.ok && r.text.slice(r.text.lastIndexOf('model: opus'))).toContain('A rule line in the body.\n\ttabbed\n');
  });
  it('a file with no frontmatter or an invalid one is refused and not changed', () => {
    expect(editAgentFrontmatter('just text\n', { skills: ['a'] })).toEqual({ ok: false, error: 'noFrontmatter' });
    expect(editAgentFrontmatter('---\nname: x\nno close\n', { skills: ['a'] })).toEqual({ ok: false, error: 'noFrontmatter' });
    expect(editAgentFrontmatter('---\nname: [unclosed\n---\nbody\n', { skills: ['a'] })).toEqual({ ok: false, error: 'invalidFrontmatter' });
  });
  it('an empty frontmatter gets the key; no edit means no change', () => {
    const r = editAgentFrontmatter('---\n---\nbody\n', { skills: ['a'] });
    expect(r.ok && r.text).toBe('---\nskills:\n  - a\n---\nbody\n');
    expect(editAgentFrontmatter(FILE, {})).toEqual({ ok: true, text: FILE, changed: false });
  });
  it('tools: a missing list means every tool; a list without Skill does not allow it', () => {
    expect(toolsAllowSkill(null)).toBe(true);
    expect(toolsAllowSkill(['Read', 'Grep'])).toBe(false);
    expect(toolsAllowSkill(['Read', 'Skill'])).toBe(true);
    expect(toolsAllowSkill(['Read', 'Skill(x)'])).toBe(true);
    expect(toolsAllowSkill(['*'])).toBe(true);
    expect(readAgentSkillFields('---\nname: a\n---\n').tools).toBeNull();
  });
});

describe('skill file helpers', () => {
  it('bodyOf drops the frontmatter and a BOM', () => {
    expect(bodyOf('---\nname: a\n---\nHello\n')).toBe('Hello\n');
    expect(bodyOf('﻿---\r\nname: a\r\n---\r\nHello')).toBe('Hello');
    expect(bodyOf('No header\n')).toBe('No header\n');
  });
  it('renameSkillInFrontmatter changes only the name line', () => {
    const t = '---\nname: brand-review\ndescription: Review: a name: here\n---\nname: not this one\n';
    expect(renameSkillInFrontmatter(t, 'brand-review-2')).toBe('---\nname: brand-review-2\ndescription: Review: a name: here\n---\nname: not this one\n');
    expect(renameSkillInFrontmatter('no header', 'x')).toBe('no header');
  });
});
