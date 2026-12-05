// The servers Claude Code holds at local scope for an org folder, read from its config on this computer
// (`$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`, key `projects[<folder>].mcpServers`). Only the names, the transport
// and the target (the executable of a command, never its arguments, or a URL without its query) are taken: env values, headers
// and arguments never leave the file.
// Read only; the editor changes the config through `claude mcp add|remove`, never by writing this file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactUrl } from '../../shared/connector-spec';
import type { LocalConnector } from '../../shared/types';

const MAX_CONFIG_BYTES = 64 * 1024 * 1024;
const TARGET_MAX = 200;

export function claudeConfigFile(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim();
  return path.join(dir || home, '.claude.json');
}

/** The executable of a command: its first token, as a base name. A command field may hold a whole line, and arguments can carry secrets. */
export function executableOf(command: string): string {
  const first = command.trim().split(/\s+/)[0] ?? '';
  return path.basename(first.replace(/\\/g, '/'));
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The local-scope servers of `folder` (empty when there is no config, it is too big or unreadable). Never throws. */
export function readLocalConnectors(folder: string, file: string = claudeConfigFile()): LocalConnector[] {
  let doc: unknown;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_CONFIG_BYTES) return [];
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  const projects = obj(obj(doc).projects);
  const keys = new Set<string>([folder]);
  try {
    keys.add(fs.realpathSync(folder));
  } catch {
    // a folder that is gone has no real path
  }
  const servers: Record<string, unknown> = {};
  for (const k of keys) Object.assign(servers, obj(obj(projects[k]).mcpServers));
  const out: LocalConnector[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(name)) continue;
    const s = obj(raw);
    const type = typeof s.type === 'string' ? s.type : 'stdio';
    const target = type === 'http' || type === 'sse' ? (typeof s.url === 'string' ? redactUrl(s.url) : '') : typeof s.command === 'string' ? executableOf(s.command) : '';
    out.push({ name, transport: type, target: target.slice(0, TARGET_MAX) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
