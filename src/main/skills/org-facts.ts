// What the skill operations need to know about an org: its folder, whether it is closed, its roles and where the agent files are.
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { own } from '../../shared/own';
import { COS_ROLE } from '../../shared/skills';
import { parseFrontmatter, readCapped } from '../hq/org-chart';
import { parseOrgYaml } from '../hq/parse';
import { readHqText, resolveHqPath } from './safe-fs';
import fs from 'node:fs';

export interface OrgDepartment {
  id: string;
  agent: string;
  displayName: string;
  fromCatalog: string;
  catalogId: string;
}

export interface OrgFacts {
  closed: boolean;
  cosName: string;
  departments: OrgDepartment[];
}

export type FactsResult = { ok: true; facts: OrgFacts } | { ok: false };

/** org.yaml of the hq (256 KB cap), for the departments and `org.status`. */
export function readOrgFacts(hq: string): FactsResult {
  const r = readHqText(hq, ['org.yaml'], 256 * 1024);
  if (r.kind !== 'ok') return { ok: false };
  let doc: unknown;
  try {
    doc = parseYaml(r.text);
  } catch {
    return { ok: false };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false };
  const org = parseOrgYaml(r.text);
  const status = own((own(doc as Record<string, unknown>, 'org') ?? {}) as Record<string, unknown>, 'status');
  return {
    ok: true,
    facts: {
      closed: status === 'closed',
      cosName: org.cosName,
      departments: org.departments.map((d) => ({ id: d.id, agent: d.agent, displayName: d.displayName || d.id, fromCatalog: d.fromCatalog, catalogId: d.fromCatalog })),
    },
  };
}

/** True for `cos` and the department ids of the org. */
export const roleExists = (facts: OrgFacts, roleId: string): boolean => roleId === COS_ROLE || facts.departments.some((d) => d.id === roleId);

/** The agent file name (`<agent>.md`, else the file whose frontmatter `name` is the agent) of a department in the hq's `.claude/agents`, or null. */
export function findAgentFile(hq: string, agent: string): string | null {
  if (!/^[\w.-]+$/.test(agent) || agent === '.' || agent === '..') return null;
  const dir = resolveHqPath(hq, ['.claude', 'agents'], false);
  if (!dir?.exists) return null;
  const direct = `${agent}.md`;
  if (resolveHqPath(hq, ['.claude', 'agents', direct], false)?.exists) return direct;
  try {
    for (const ent of fs.readdirSync(dir.abs, { withFileTypes: true })) {
      if (!ent.isFile() || !/\.md$/i.test(ent.name)) continue;
      try {
        const text = readCapped(path.join(dir.abs, ent.name));
        if (text !== null && parseFrontmatter(text).data.name === agent) return ent.name;
      } catch {
        // unreadable: not this one
      }
    }
  } catch {
    // no folder
  }
  return null;
}
