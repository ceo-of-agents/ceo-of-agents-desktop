// Operations of the skill detail that are not org writes: deleting a skill waiting to be added (this computer's copy only), turning a
// plugin on or off for the user scope, and the plugins an org needs. Each returns a typed result and never throws. The renderer is not
// trusted: names and plugin ids are checked here, and a plugin id is only ever passed on when it is exactly one the CLI listed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSkillName, parseRef } from '../../shared/skills';
import type { PluginToggleResult, SimpleResult } from '../../shared/skills-api';
import { MAX_SKILLS_YAML, parseSkillsYaml } from '../../shared/skills-yaml';
import { readOrgFacts } from './org-facts';
import { fingerprintOfFolder } from './scan';
import { SkillRecords } from './records';
import { readHqText, realInside } from './safe-fs';
import type { PluginInfo, SkillsEnv } from './sources';
import { SKILLS_YAML_PARTS } from './yaml-store';

/**
 * Deletes `<userData>/skills/pending/<name>/` (the copy on this computer; accounts and org copies are never touched, an org copy that
 * points at `personal/<name>` keeps working). A folder that is a link is refused, never followed. The import record goes with it, and
 * the stored check result of this content when the skill came from a link or a folder (a plugin's or an account's own reference is
 * shared with other skills, so it stays).
 */
export function deletePendingSkill(env: SkillsEnv, name: string): SimpleResult {
  try {
    if (typeof name !== 'string' || !isSkillName(name)) return { ok: false, reason: 'badName' };
    const records = new SkillRecords(env.userDataDir);
    const dir = path.join(records.pendingDir, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(dir);
    } catch {
      return { ok: false, reason: 'unknownSkill' };
    }
    if (st.isSymbolicLink()) return { ok: false, reason: 'symlink' };
    if (!st.isDirectory()) return { ok: false, reason: 'unknownSkill' };
    if (!realInside(records.pendingDir, dir)) return { ok: false, reason: 'symlink' };
    const meta = records.getPendingMeta(name);
    const hash = fingerprintOfFolder(dir);
    fs.rmSync(dir, { recursive: true, force: true });
    if (fs.existsSync(dir)) return { ok: false, reason: 'writeFailed' };
    if (meta) {
      if ((meta.kind === 'link' || meta.kind === 'folder') && hash) records.removeCheck('claude', meta.ref, hash);
      records.setPendingMeta(name, null);
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'writeFailed' };
  }
}

/** The name of the app's own org plugin (`ceo-of-agents` of `ceo-of-agents@ceo-of-agents`). */
export const ownPluginName = (ownPluginId: string): string => ownPluginId.slice(0, ownPluginId.indexOf('@') > 0 ? ownPluginId.indexOf('@') : undefined);

/**
 * The ids of the listed plugins an org needs: the app's own plugin, and every plugin that a registered org's `company/skills.yaml`
 * names in a role's skills (`plugin/<plugin>/<name>`). A closed or unreadable org still counts when its file can be read.
 */
export function requiredPluginIds(env: SkillsEnv, plugins: readonly PluginInfo[], ownPluginId: string): string[] {
  const names = new Set<string>([ownPluginName(ownPluginId)]);
  for (const org of env.orgs()) {
    try {
      const facts = readOrgFacts(org.hqPath);
      if (!facts.ok) continue;
      const r = readHqText(org.hqPath, SKILLS_YAML_PARTS, MAX_SKILLS_YAML);
      if (r.kind !== 'ok') continue;
      const parsed = parseSkillsYaml(r.text, facts.facts.departments.map((d) => d.id));
      if (parsed.fileProblem) continue;
      for (const role of Object.values(parsed.file.roles)) {
        for (const ref of role.skills) {
          const p = parseRef(ref);
          if (p?.kind === 'plugin') names.add(p.plugin);
        }
      }
    } catch {
      // an org that cannot be read adds nothing
    }
  }
  return plugins.filter((p) => names.has(p.name)).map((p) => p.id);
}

/**
 * `claude plugin enable|disable <id> --scope user` through the injected runner (an argument list, no shell). `id` must be exactly one
 * the CLI listed; a plugin an org needs is never turned off.
 */
export async function setPluginEnabled(env: SkillsEnv, plugins: readonly PluginInfo[] | null, id: string, enabled: boolean, ownPluginId: string): Promise<PluginToggleResult> {
  if (typeof id !== 'string' || typeof enabled !== 'boolean') return { ok: false, reason: 'unknownPlugin' };
  const plugin = (plugins ?? []).find((p) => p.id === id);
  if (!plugin) return { ok: false, reason: 'unknownPlugin' };
  if (!enabled && requiredPluginIds(env, plugins ?? [], ownPluginId).includes(plugin.id)) return { ok: false, reason: 'requiredPlugin' };
  try {
    const r = await env.run(env.claudePath(), ['plugin', enabled ? 'enable' : 'disable', plugin.id, '--scope', 'user'], { cwd: os.tmpdir(), timeoutMs: 30000 });
    return r.error || r.code !== 0 ? { ok: false, reason: 'commandFailed' } : { ok: true, enabled };
  } catch {
    return { ok: false, reason: 'commandFailed' };
  }
}
