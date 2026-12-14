// Well-known services the Connectors settings can connect in one step (a remote MCP server at local scope, then sign-in).
// Rule for this list: only a service whose own official documentation gives a streamable-HTTP remote MCP server with OAuth
// sign-in belongs here, and every URL must come from the vendor's own docs (cited next to it, fetched 2026-12-14).
// GitHub's remote server is left out on purpose: Claude Code needs a personal access token in a header for it, not a sign-in.
export interface CatalogEntry {
  /** Stable key used between the window and main. */
  id: string;
  /** Name shown to the user. */
  name: string;
  /** The server name given to `claude mcp add` (passes `validName`: lowercase, no dot). */
  cliName: string;
  /** The vendor's remote MCP address (https). */
  url: string;
  /** Key in en.json of the one-line description. */
  blurbKey: string;
}

export const CONNECTOR_CATALOG: readonly CatalogEntry[] = [
  // https://developers.notion.com/guides/mcp/get-started-with-mcp
  { id: 'notion', name: 'Notion', cliName: 'notion', url: 'https://mcp.notion.com/mcp', blurbKey: 'settings.connectors.catalog.notion' },
  // https://linear.app/docs/mcp
  { id: 'linear', name: 'Linear', cliName: 'linear', url: 'https://mcp.linear.app/mcp', blurbKey: 'settings.connectors.catalog.linear' },
  // https://mcp.sentry.dev/
  { id: 'sentry', name: 'Sentry', cliName: 'sentry', url: 'https://mcp.sentry.dev/mcp', blurbKey: 'settings.connectors.catalog.sentry' },
  // https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/
  { id: 'atlassian', name: 'Atlassian (Jira and Confluence)', cliName: 'atlassian', url: 'https://mcp.atlassian.com/v2/mcp', blurbKey: 'settings.connectors.catalog.atlassian' },
  // https://docs.stripe.com/mcp
  { id: 'stripe', name: 'Stripe', cliName: 'stripe', url: 'https://mcp.stripe.com', blurbKey: 'settings.connectors.catalog.stripe' },
  // https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/
  { id: 'figma', name: 'Figma', cliName: 'figma', url: 'https://mcp.figma.com/mcp', blurbKey: 'settings.connectors.catalog.figma' },
  // https://vercel.com/docs/agent-resources/vercel-mcp
  { id: 'vercel', name: 'Vercel', cliName: 'vercel', url: 'https://mcp.vercel.com', blurbKey: 'settings.connectors.catalog.vercel' },
  // https://supabase.com/docs/guides/getting-started/mcp
  { id: 'supabase', name: 'Supabase', cliName: 'supabase', url: 'https://mcp.supabase.com/mcp', blurbKey: 'settings.connectors.catalog.supabase' },
];

export function catalogEntry(id: unknown): CatalogEntry | null {
  return typeof id === 'string' ? (CONNECTOR_CATALOG.find((e) => e.id === id) ?? null) : null;
}

/** An address without trailing slashes, query or fragment, lowercase host: for comparing two addresses of the same server. */
export function sameUrlKey(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return raw.replace(/\/+$/, '').toLowerCase();
  }
}

/** True when a catalog entry already exists in a list of local connectors (same name or same address) or a loaded server has its name. */
export function isCatalogConnected(entry: CatalogEntry, local: ReadonlyArray<{ name: string; target: string }>, loaded: ReadonlyArray<{ name: string; status: string }> = []): boolean {
  const key = sameUrlKey(entry.url);
  return local.some((c) => c.name === entry.cliName || (c.target !== '' && sameUrlKey(c.target) === key)) || loaded.some((c) => c.name === entry.cliName && c.status === 'connected');
}
