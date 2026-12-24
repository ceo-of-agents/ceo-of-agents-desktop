// Which tools of the chosen connectors a trial may run, from what Claude Code answers to `mcp_status`. Pure.
// The answer holds each server's `config`, which may repeat secret headers: only the address is read, and nothing is kept.
import type { ConnectorRef } from './plan';
import type { TrialTool } from './trial-guard';

export type TrialTools =
  /** A server is still loading: ask again. */
  | { state: 'waiting' }
  /** A chosen connector will not be there, or cannot be told apart from another server. */
  | { state: 'missing' }
  /** `silent`: chosen connectors that say of no tool that it only reads. */
  | { state: 'ready'; tools: TrialTool[]; silent: string[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** As Claude Code writes a server or tool name into the full name of a tool. */
const plain = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '_');
const prefixOf = (server: string): string => `mcp__${plain(server)}__`;

const address = (url: string): string | null => {
  try {
    return new URL(url).href.replace(/\/+$/, '');
  } catch {
    return null;
  }
};
const addressOf = (server: Obj): string | undefined => (isObj(server.config) && typeof server.config.url === 'string' ? server.config.url : undefined);

const serversOf = (status: unknown): (Obj & { name: string })[] =>
  isObj(status) && Array.isArray(status.mcpServers) ? (status.mcpServers as unknown[]).filter((s): s is Obj & { name: string } => isObj(s) && typeof s.name === 'string') : [];

/** Each server's real name, by the start of its tools' full names. */
export const serverPrefixes = (status: unknown): Map<string, string> => new Map(serversOf(status).map((s) => [prefixOf(s.name), s.name]));

/** The server of a chosen connector: by its address; by its name only when no claude.ai server gives an address. */
function serverOf(servers: (Obj & { name: string })[], { name, url }: ConnectorRef): (Obj & { name: string }) | 'waiting' | 'missing' {
  const ofClaudeAi = servers.filter((s) => s.scope === 'claudeai' && s.source === 'claudeai');
  const wanted = address(url);
  const there = ofClaudeAi.filter((s) => {
    const given = addressOf(s);
    return wanted !== null && given !== undefined && address(given) === wanted;
  });
  if (there.length > 1) return 'missing';
  if (there.length === 1) return there[0];
  const named = ofClaudeAi.filter((s) => s.name === `claude.ai ${name}`);
  if (named.length > 1 || named.some((s) => addressOf(s) !== undefined)) return 'missing';
  if (named.length === 0) return 'waiting';
  if (ofClaudeAi.every((s) => addressOf(s) === undefined)) return named[0];
  return named[0].status === 'pending' ? 'waiting' : 'missing';
}

export function trialTools(status: unknown, connectors: readonly ConnectorRef[]): TrialTools {
  const servers = serversOf(status);
  const chosen = new Set<Obj>();
  const tools: TrialTool[] = [];
  const silent: string[] = [];
  let waiting = false;
  for (const connector of connectors) {
    const server = serverOf(servers, connector);
    if (server === 'missing') return { state: 'missing' };
    if (server === 'waiting') {
      waiting = true;
      continue;
    }
    // One server for two connectors, or another server whose tools would have the same names.
    if (chosen.has(server) || servers.filter((s) => prefixOf(s.name) === prefixOf(server.name)).length > 1) return { state: 'missing' };
    chosen.add(server);
    if (server.status === 'pending' || (server.status === 'connected' && !Array.isArray(server.tools))) {
      waiting = true;
      continue;
    }
    if (server.status !== 'connected') return { state: 'missing' };
    const listed = (server.tools as unknown[])
      .filter((t): t is Obj & { name: string } => isObj(t) && typeof t.name === 'string' && t.name !== '')
      .map((t) => ({ full: prefixOf(server.name) + plain(t.name), says: isObj(t.annotations) ? t.annotations : {} }));
    const times = new Map<string, number>();
    for (const { full } of listed) times.set(full, (times.get(full) ?? 0) + 1);
    // Only a plain yes to read-only, and nothing but a plain no to destructive.
    const reading = listed.filter(({ full, says }) => times.get(full) === 1 && says.readOnly === true && (says.destructive === undefined || says.destructive === false));
    if (reading.length === 0) silent.push(connector.name);
    tools.push(...reading.map(({ full }) => ({ name: full, server: server.name })));
  }
  return waiting ? { state: 'waiting' } : { state: 'ready', tools, silent };
}
