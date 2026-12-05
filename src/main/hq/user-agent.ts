// A department agent that lives at user level (`~/.claude/agents/<name>.md`, an own agent of the user) instead of in the hq.
// Chats run with `--setting-sources project,local`, so Claude Code does not load it. The app reads that one file and passes
// it with `--agents`, so the user's other settings, agents and skills stay out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter, readCapped } from './org-chart';

/** One entry of the `--agents` JSON. */
export interface AgentDefinition {
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
  /** Session names of the skills assigned to the role (injected by the app, never read from the user's file). */
  skills?: string[];
  disallowedTools?: string[];
}

/** What the app adds to an own agent's definition from `company/skills.yaml`: its skills and, for "Only assigned", `Skill` in `disallowedTools`. */
export interface AgentSkillsInjection {
  skills: readonly string[];
  onlyAssigned: boolean;
}

const safeSegment = (s: string): boolean => /^[\w.-]+$/.test(s) && s !== '.' && s !== '..';
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Claude Code's user config folder: `CLAUDE_CONFIG_DIR` when set, else `~/.claude`. */
export function userConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

/** The `tools:` / `model:` values as Claude Code reads them: a comma string or a list; commas inside parentheses do not split. */
export function toolList(v: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(v)) for (const x of v) parts.push(str(x));
  else if (typeof v === 'string') {
    let depth = 0;
    let cur = '';
    for (const ch of v) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ',' && depth === 0) {
        parts.push(cur);
        cur = '';
      } else cur += ch;
    }
    parts.push(cur);
  }
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

/** Pure: the definition an agent file's text holds (frontmatter `name`, `description`, `tools`, `model`; the body is the prompt), or null when it is not the agent `name` or has no prompt. */
export function parseAgentDefinition(text: string, name: string): AgentDefinition | null {
  const { data, ok } = parseFrontmatter(text);
  if (!ok || str(data.name) !== name) return null;
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/);
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  const prompt = lines.slice(end + 1).join('\n').trim();
  if (!prompt) return null;
  const def: AgentDefinition = { description: str(data.description) || name, prompt };
  const tools = toolList(data.tools);
  if (tools.length > 0) def.tools = tools;
  const model = str(data.model);
  if (model) def.model = model;
  return def;
}

/** The text of the user-level agent file for `agent` (`<agent>.md`, else the file whose frontmatter `name` is the agent), or null. Never throws. */
export function readUserAgentFile(agent: string, configDir: string = userConfigDir()): string | null {
  const dir = path.join(configDir, 'agents');
  const named = (body: string | null): body is string => body !== null && str(parseFrontmatter(body).data.name) === agent;
  if (safeSegment(agent)) {
    try {
      const text = readCapped(path.join(dir, `${agent}.md`));
      if (named(text)) return text;
    } catch {
      // no file called after the agent
    }
  }
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !/\.md$/i.test(ent.name)) continue;
      try {
        const text = readCapped(path.join(dir, ent.name));
        if (named(text)) return text;
      } catch {
        // unreadable: not this one
      }
    }
  } catch {
    // no agents folder
  }
  return null;
}

/**
 * The `--agents` JSON for a user-level agent, or null. With `inject` the definition also gets `skills` (the assigned session names, when
 * there are any) and, for "Only assigned", `disallowedTools` with `Skill` added to what the user's file lists. The file itself is never changed.
 */
export function userAgentsJson(agent: string, text: string, inject?: AgentSkillsInjection | null): string | null {
  const def = parseAgentDefinition(text, agent);
  if (!def) return null;
  if (inject) {
    if (inject.skills.length > 0) def.skills = [...inject.skills];
    if (inject.onlyAssigned) {
      const own = toolList(parseFrontmatter(text).data.disallowedTools);
      def.disallowedTools = [...new Set([...own, 'Skill'])];
    }
  }
  return JSON.stringify({ [agent]: def });
}
