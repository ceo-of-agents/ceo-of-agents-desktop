// The account's connectors as far as the app knows them, and which of them a new task may be given. A request needs a
// connector's uuid and address, which only the tasks read of the account say; chats say names and states, never either.
// Pure.
import { CLAUDE_AI_NAME } from '../../shared/connector-spec';
import { line } from '../../shared/remote-trigger';
import { PLAN_UUID, type ScheduledConnectorChoice } from '../../shared/scheduled-plan';
import { isForbiddenServer } from '../hq/connectors';
import { toolPrefix } from '../hq/forbidden-connectors';

export interface ConnectorRef {
  uuid: string;
  name: string;
  url: string;
}

/** The connectors of one task read. Kept in memory only. */
export interface TaskConnections {
  /** Those a request can name. */
  refs: ConnectorRef[];
  /** Of the others, the name, else the uuid. */
  other: string[];
  /** Something there gave neither: what the account has is not all known. */
  unread?: true;
}

const MAX_CONNECTOR_NAME = 100;
const MAX_CONNECTOR_URL = 500;

/** What a request can carry as a connector. */
export function isRef({ uuid, name, url }: { uuid: unknown; name: unknown; url: unknown }): boolean {
  if (typeof uuid !== 'string' || !PLAN_UUID.test(uuid)) return false;
  if (typeof name !== 'string' || !name || name.length > MAX_CONNECTOR_NAME || line(name, MAX_CONNECTOR_NAME).text !== name) return false;
  if (typeof url !== 'string' || line(url, MAX_CONNECTOR_URL).text !== url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

const CLAUDE_AI = 'claude.ai ';
const bare = (name: string): string => (name.startsWith(CLAUDE_AI) ? name.slice(CLAUDE_AI.length) : name);
/** Names with the same key are one to a tool's name. */
export const connectorKey = (name: string): string => toolPrefix(bare(name)).toLowerCase();

export interface AccountConnector {
  /** The uuid, or the name when no task gives one. */
  id: string;
  name: string;
  /** None: no task says where it is, so no request can name it. */
  ref?: ConnectorRef;
  /** Another one looks the same, or it was seen two ways. */
  unclear?: true;
  /** Every name it goes by, without `claude.ai `. */
  names: string[];
  /** What the chats say of it. */
  statuses: string[];
}

export interface Catalogue {
  connectors: AccountConnector[];
  /** Every name and uuid seen: what the lock of a task closes, but for what is picked. */
  known: string[];
}

export type LoadedState = { name: string; status: string };

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function catalogue(tasks: Iterable<TaskConnections>, loaded: readonly LoadedState[]): Catalogue {
  const seen = new Map<string, ConnectorRef[]>();
  const nameless: string[] = [];
  for (const task of tasks) {
    for (const ref of task.refs) {
      const same = seen.get(ref.uuid.toLowerCase()) ?? [];
      if (!same.some((r) => r.name === ref.name && r.url === ref.url)) same.push(ref);
      seen.set(ref.uuid.toLowerCase(), same);
    }
    nameless.push(...task.other);
  }
  const connectors: AccountConnector[] = [...seen.values()].map((refs) => ({
    id: refs[0].uuid,
    name: bare(refs[0].name),
    ref: refs[0],
    // A name that itself starts with `claude.ai ` cannot be kept open by the lock.
    ...(refs.length > 1 || refs.some((r) => r.name.startsWith(CLAUDE_AI)) ? { unclear: true as const } : {}),
    names: [...new Set(refs.map((r) => bare(r.name)))],
    statuses: [],
  }));
  const keys = new Map<string, Set<AccountConnector>>();
  for (const c of connectors) {
    for (const k of c.names.map(connectorKey)) keys.set(k, (keys.get(k) ?? new Set()).add(c));
  }
  for (const same of keys.values()) if (same.size > 1) for (const c of same) c.unclear = true;
  /** Those of this name; one more, with no uuid, when there is none. */
  const named = (name: string): AccountConnector[] => {
    const k = connectorKey(name);
    const found = keys.get(k);
    if (found) return [...found];
    const c: AccountConnector = { id: bare(name), name: bare(name), names: [bare(name)], statuses: [] };
    connectors.push(c);
    keys.set(k, new Set([c]));
    return [c];
  };
  // Only the account's own connectors: a server of this computer is not one.
  for (const { name, status } of loaded) if (CLAUDE_AI_NAME.test(name)) for (const c of named(name)) c.statuses.push(status);
  const uuids = new Set(seen.keys());
  for (const name of nameless) if (!PLAN_UUID.test(name)) named(name);
  const known = [...connectors.flatMap((c) => c.names), ...[...seen.values()].map((refs) => refs[0].uuid), ...nameless.map(bare).filter((n) => !uuids.has(n.toLowerCase()))];
  connectors.sort((a, b) => byText(a.name.toLowerCase(), b.name.toLowerCase()) || byText(a.id, b.id));
  return { connectors, known: [...new Set(known)].sort(byText) };
}

/** What says whether a role may be given a connector. */
export interface ConnectorFacts {
  /** What the chats of the org loaded. */
  loaded: readonly LoadedState[];
  /** The forbidden lists of the org and of this computer as deny rules; null when they cannot be read, which forbids all. */
  forbidden: readonly string[] | null;
  /** The `mcp__` entries of the role's tools, or all of them. */
  granted: 'all' | readonly string[];
}

/** Nothing known: everything is forbidden. */
export const NO_FACTS: ConnectorFacts = { loaded: [], forbidden: null, granted: [] };

/** The server names tools of these names can come under: as loaded from the account, and by the name alone. */
const serversOf = (names: readonly string[]): string[] => names.flatMap((n) => [toolPrefix(n), toolPrefix(CLAUDE_AI + n)]).map((p) => p.slice('mcp__'.length));

function isForbidden(c: AccountConnector, forbidden: ConnectorFacts['forbidden']): boolean {
  if (forbidden === null) return true;
  const rules = forbidden.map((r) => r.toLowerCase());
  const names = c.names.flatMap((n) => [n, n.replace(/ /g, '-')]);
  const servers = [...serversOf(names), ...(c.ref ? [c.ref.uuid] : [])];
  return servers.some((s) => isForbiddenServer(rules, s.toLowerCase()));
}

function stateOf(c: AccountConnector, { forbidden, granted }: ConnectorFacts): ScheduledConnectorChoice['state'] {
  if (isForbidden(c, forbidden)) return 'forbidden';
  if (c.unclear) return 'unclear';
  if (!c.ref) return 'noId';
  if (granted !== 'all' && !serversOf(c.names).some((s) => isForbiddenServer(granted, s))) return 'notGiven';
  if (c.statuses.some((s) => s === 'needs-auth' || s === 'failed')) return 'missing';
  return c.statuses.includes('connected') ? 'ready' : 'unknown';
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host || undefined;
  } catch {
    return undefined;
  }
}

/** A connector as offered to a role. */
export function choiceOf(c: AccountConnector, facts: ConnectorFacts): ScheduledConnectorChoice {
  const address = c.ref && !c.unclear ? hostOf(c.ref.url) : undefined;
  return { id: c.id, name: c.name, ...(address === undefined ? {} : { address }), state: stateOf(c, facts) };
}

/** What a role has by its agent file (`agentToolsLine`): a file with no limit per tool has all; no file, nothing. */
export const grantOf = ({ found, lock, mcp }: { found: boolean; lock: unknown; mcp: readonly string[] }): ConnectorFacts['granted'] => (!found ? [] : lock === null ? mcp : 'all');
