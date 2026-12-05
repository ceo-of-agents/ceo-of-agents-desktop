import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAgentDefinition, readUserAgentFile, userAgentsJson, userConfigDir } from '../../src/main/hq/user-agent';

const FILE = '---\nname: scout\ndescription: Finds things\ntools: Read, Grep, Agent(a, b)\nmodel: sonnet\n---\n\nYou are a scout.\nBe brief.\n';

describe('parseAgentDefinition', () => {
  it('reads description, tools, model and the body as prompt', () => {
    expect(parseAgentDefinition(FILE, 'scout')).toEqual({ description: 'Finds things', prompt: 'You are a scout.\nBe brief.', tools: ['Read', 'Grep', 'Agent(a, b)'], model: 'sonnet' });
  });
  it('accepts a tools list and omits empty tools and model', () => {
    const d = parseAgentDefinition('---\nname: a\ntools: [Read, Write]\n---\nbody', 'a');
    expect(d).toEqual({ description: 'a', prompt: 'body', tools: ['Read', 'Write'] });
    expect(parseAgentDefinition('---\nname: a\n---\nbody', 'a')).toEqual({ description: 'a', prompt: 'body' });
  });
  it('returns null for another name, no prompt or bad frontmatter', () => {
    expect(parseAgentDefinition(FILE, 'other')).toBeNull();
    expect(parseAgentDefinition('---\nname: a\n---\n  \n', 'a')).toBeNull();
    expect(parseAgentDefinition('---\nname: [\n---\nbody', 'a')).toBeNull();
  });
});

describe('readUserAgentFile and userAgentsJson', () => {
  it('finds the file by name or by frontmatter name, never throws', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-'));
    try {
      expect(readUserAgentFile('scout', dir)).toBeNull();
      fs.mkdirSync(path.join(dir, 'agents'));
      fs.writeFileSync(path.join(dir, 'agents', 'scout.md'), FILE);
      fs.writeFileSync(path.join(dir, 'agents', 'file-name.md'), '---\nname: renamed\n---\nhi');
      expect(readUserAgentFile('scout', dir)).toBe(FILE);
      expect(readUserAgentFile('renamed', dir)).toContain('hi');
      expect(readUserAgentFile('../scout', dir)).toBeNull();
      expect(JSON.parse(userAgentsJson('scout', FILE) ?? '')).toEqual({ scout: { description: 'Finds things', prompt: 'You are a scout.\nBe brief.', tools: ['Read', 'Grep', 'Agent(a, b)'], model: 'sonnet' } });
      expect(userAgentsJson('scout', '')).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('honours CLAUDE_CONFIG_DIR', () => {
    expect(userConfigDir({ CLAUDE_CONFIG_DIR: '/x' })).toBe('/x');
  });
});

describe("userAgentsJson with the role's skills", () => {
  const withDeny = '---\nname: scout\ndescription: Finds things\ntools: Read\ndisallowedTools: Bash, WebFetch\n---\nYou are a scout.';
  it("injects skills, and Skill in disallowedTools for only-assigned, merged with the file's own", () => {
    const only = JSON.parse(userAgentsJson('scout', withDeny, { skills: ['alpha', 'kit:beta'], onlyAssigned: true }) ?? '');
    expect(only.scout).toMatchObject({ description: 'Finds things', prompt: 'You are a scout.', tools: ['Read'], skills: ['alpha', 'kit:beta'], disallowedTools: ['Bash', 'WebFetch', 'Skill'] });
    const plus = JSON.parse(userAgentsJson('scout', FILE, { skills: ['alpha'], onlyAssigned: false }) ?? '');
    expect(plus.scout.skills).toEqual(['alpha']);
    expect(plus.scout).not.toHaveProperty('disallowedTools');
    const noSkills = JSON.parse(userAgentsJson('scout', FILE, { skills: [], onlyAssigned: true }) ?? '');
    expect(noSkills.scout).not.toHaveProperty('skills');
    expect(noSkills.scout.disallowedTools).toEqual(['Skill']);
    expect(JSON.parse(userAgentsJson('scout', withDeny, { skills: ['a'], onlyAssigned: true }) ?? '').scout.disallowedTools.filter((x: string) => x === 'Skill')).toHaveLength(1);
    expect(userAgentsJson('scout', FILE, null)).toBe(userAgentsJson('scout', FILE));
    expect(userAgentsJson('scout', '', { skills: ['a'], onlyAssigned: true })).toBeNull();
  });
});
