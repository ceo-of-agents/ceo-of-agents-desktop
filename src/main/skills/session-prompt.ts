// The assigned skills of one role as the text a chat appends to its system prompt (`--append-system-prompt-file`), and the app-side
// `Skill(<name>)` allow rules for the assigned skills that declare `allowed-tools`. `skills:` in an agent file only preloads for a
// department called as a sub-agent; the chief of staff's chats and department chats started with `--agent` get this file instead.
// Pure reads (never throws, never writes into the hq); the one write is the file in the app's data folder (`syncSessionSkillsFile`).
import fs from 'node:fs';
import path from 'node:path';
import { COS_ROLE, parseRef, sessionName, splitToolList } from '../../shared/skills';
import { MAX_SKILLS_YAML, parseSkillsYaml, type RoleMode } from '../../shared/skills-yaml';
import { bodyOf, parseFrontmatter } from './frontmatter';
import { readOrgFacts } from './org-facts';
import { MAX_TEXT_READ, readHqText, readRegularFile, realInside, resolveHqPath, writeFileAtomic } from './safe-fs';
import { SKILLS_YAML_PARTS } from './yaml-store';

/** All the skills text of one role together: more is cut with a note (each SKILL.md is already capped at 256 KB). */
export const MAX_SESSION_SKILLS_BYTES = 512 * 1024;

/** First line of the file: what the text is (generic, the same for every org). */
export const SESSION_SKILLS_HEADER =
  'The skills below are assigned to this role. Their instructions are already loaded here: follow them when a task matches. They can also be invoked by name.';

/** A plugin loaded in the org: its name and where it is installed (its skills are in `<installPath>/skills`). */
export interface PluginRoot {
  name: string;
  installPath: string;
}

export interface RoleSessionSkills {
  /** The role the chat has in `company/skills.yaml` (`cos` or a department id), null when it has none. */
  role: string | null;
  /** `only-assigned` or `assigned-plus-on-demand` when the role's entry sets it. */
  mode: RoleMode | null;
  /** Session names of every assigned skill, in order (found or not): what the agent file's `skills:` holds. */
  assigned: string[];
  /** The file's text, or null when no assigned skill could be read. */
  text: string | null;
  /** `Skill(<session name>)` for each read skill that declares `allowed-tools`. */
  allowRules: string[];
  /** One line per skill left out (not found, not readable, plugin not loaded). */
  warnings: string[];
}

const none = (role: string | null = null): RoleSessionSkills => ({ role, mode: null, assigned: [], text: null, allowRules: [], warnings: [] });

/** A rule is only built from a name made of these characters (no parenthesis, comma or space can reach a rule). */
const RULE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*(:[a-z0-9]+(-[a-z0-9]+)*)?$/;

/** The role a chat has: `cos` for the chief of staff (`agent` null), else the department id of the agent. Null when org.yaml has no such agent. */
export function roleOfAgent(hq: string, agent: string | null): string | null {
  if (agent === null) return COS_ROLE;
  const f = readOrgFacts(hq);
  return f.ok ? (f.facts.departments.find((d) => d.agent === agent)?.id ?? null) : null;
}

interface Resolved {
  name: string;
  dir: string;
  text: string;
}

function readSkill(dir: string, root: string | null): { text: string; truncated: boolean } | null {
  if (root !== null && !realInside(root, dir)) return null;
  const file = readRegularFile(path.join(dir, 'SKILL.md'), MAX_TEXT_READ);
  return file ? { text: file.bytes.toString('utf8'), truncated: file.truncated } : null;
}

const cut = (s: string, bytes: number): string => {
  const b = Buffer.from(s, 'utf8');
  if (b.length <= bytes) return s;
  return b.subarray(0, Math.max(0, bytes)).toString('utf8').replace(/�+$/, '');
};

/**
 * Builds what a role's chats get. `plugins` are the plugins loaded in the org (a skill of another plugin is skipped with a warning).
 * Same input, same bytes: the order is the order of `company/skills.yaml`, nothing varies with time or the machine except the paths.
 */
export function buildRoleSessionSkills(o: { hq: string; agent: string | null; plugins?: readonly PluginRoot[] }): RoleSessionSkills {
  try {
    const role = roleOfAgent(o.hq, o.agent);
    if (role === null) return none();
    const f = readOrgFacts(o.hq);
    const txt = readHqText(o.hq, SKILLS_YAML_PARTS, MAX_SKILLS_YAML);
    if (!f.ok || txt.kind !== 'ok') return none(role);
    const parsed = parseSkillsYaml(txt.text, f.facts.departments.map((d) => d.id));
    const entry = parsed.fileProblem || !Object.hasOwn(parsed.file.roles, role) ? undefined : parsed.file.roles[role];
    if (!entry || entry.skills.length === 0) return none(role);

    const out: RoleSessionSkills = { ...none(role), mode: entry.mode ?? null };
    const resolved: Resolved[] = [];
    for (const ref of entry.skills) {
      const p = parseRef(ref);
      const name = sessionName(ref);
      if (!p || !name || (p.kind !== 'org' && p.kind !== 'plugin')) continue;
      out.assigned.push(name);
      let dir: string | null = null;
      let read: { text: string; truncated: boolean } | null = null;
      if (p.kind === 'org') {
        const r = resolveHqPath(o.hq, ['.claude', 'skills', p.name], false);
        if (r?.exists) {
          dir = r.abs;
          read = readSkill(dir, null);
        }
      } else {
        const plugin = (o.plugins ?? []).find((x) => x.name === p.plugin);
        if (!plugin) {
          out.warnings.push(`skill ${name}: plugin ${p.plugin} is not loaded in this org`);
          continue;
        }
        const root = path.join(plugin.installPath, 'skills');
        dir = path.join(root, p.name);
        read = readSkill(dir, root);
      }
      if (!dir || !read) {
        out.warnings.push(`skill ${name}: folder or SKILL.md not found or not readable`);
        continue;
      }
      const text = read.truncated ? `${read.text}\n\n[This skill's text was cut at ${MAX_TEXT_READ / 1024} KB.]` : read.text;
      resolved.push({ name, dir, text });
      if (splitToolList(parseFrontmatter(read.text).data['allowed-tools']).length > 0) {
        if (RULE_NAME.test(name)) out.allowRules.push(`Skill(${name})`);
        else out.warnings.push(`skill ${name}: name not valid for a rule`);
      }
    }
    if (resolved.length === 0) return out;

    const parts: string[] = [SESSION_SKILLS_HEADER];
    let used = Buffer.byteLength(SESSION_SKILLS_HEADER, 'utf8');
    let cutAt = -1;
    for (let i = 0; i < resolved.length; i++) {
      const s = resolved[i];
      const body = bodyOf(s.text).replace(/\r\n?/g, '\n').split('${CLAUDE_SKILL_DIR}').join(s.dir).trim();
      const block = `Skill: ${s.name}\nBase directory for this skill: ${s.dir}\n\n${body}`;
      const room = MAX_SESSION_SKILLS_BYTES - used - 2;
      if (Buffer.byteLength(block, 'utf8') > room) {
        parts.push(cut(block, room));
        cutAt = i;
        break;
      }
      parts.push(block);
      used += Buffer.byteLength(block, 'utf8') + 2;
    }
    if (cutAt >= 0) {
      const left = resolved.slice(cutAt + 1).map((s) => s.name);
      parts.push(`[Skills text cut at ${MAX_SESSION_SKILLS_BYTES / 1024} KB: ${resolved[cutAt].name} is incomplete${left.length > 0 ? `; not included: ${left.join(', ')}` : ''}.]`);
      out.warnings.push(`skills text cut at ${MAX_SESSION_SKILLS_BYTES / 1024} KB`);
    }
    out.text = parts.join('\n\n') + '\n';
    return out;
  } catch {
    return none();
  }
}

/**
 * Makes `<dir>/<role>.md` hold `text`, rewriting only when the content differs (an unchanged file keeps its date, so nothing else
 * sees a change), or removes a stale file when there is no text. Returns the file's path when the flag should be passed, else null.
 * Never throws; a write that fails gives null (the chat starts without the skills text).
 */
export function syncSessionSkillsFile(dir: string, role: string | null, text: string | null): string | null {
  try {
    if (role === null || !/^[a-z0-9][a-z0-9-]*$/.test(role)) return null;
    const file = path.join(dir, `${role}.md`);
    if (text === null) {
      fs.rmSync(file, { force: true });
      return null;
    }
    const cur = readRegularFile(file, MAX_SESSION_SKILLS_BYTES + 4096);
    if (cur && !cur.truncated && cur.bytes.toString('utf8') === text) return file;
    return writeFileAtomic(file, text) ? file : null;
  } catch {
    return null;
  }
}
