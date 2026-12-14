import { describe, expect, it } from 'vitest';
import { catalogEntry, CONNECTOR_CATALOG, isCatalogConnected, sameUrlKey } from '../src/shared/connector-catalog';
import { validName } from '../src/shared/connector-spec';
import { t } from '../src/shared/strings';

describe('connector catalog', () => {
  it('has the eight services', () => {
    expect(CONNECTOR_CATALOG.map((e) => e.id)).toEqual(['notion', 'linear', 'sentry', 'atlassian', 'stripe', 'figma', 'vercel', 'supabase']);
  });
  it('every address is https, every name is valid and nothing repeats', () => {
    for (const e of CONNECTOR_CATALOG) {
      expect(new URL(e.url).protocol, e.id).toBe('https:');
      expect(validName(e.cliName), e.id).toBe(true);
      expect(t(e.blurbKey), e.id).not.toBe(e.blurbKey);
    }
    for (const k of ['id', 'name', 'cliName', 'url'] as const) expect(new Set(CONNECTOR_CATALOG.map((e) => e[k])).size, k).toBe(CONNECTOR_CATALOG.length);
    expect(new Set(CONNECTOR_CATALOG.map((e) => sameUrlKey(e.url))).size).toBe(CONNECTOR_CATALOG.length);
  });
  it('looks an entry up by id only', () => {
    expect(catalogEntry('linear')?.cliName).toBe('linear');
    expect(catalogEntry('nope')).toBeNull();
    expect(catalogEntry(3)).toBeNull();
  });
  it('compares addresses without a trailing slash, query or case of the host', () => {
    expect(sameUrlKey('https://MCP.Example.com/mcp/?x=1')).toBe(sameUrlKey('https://mcp.example.com/mcp'));
    expect(sameUrlKey('https://mcp.stripe.com/')).toBe(sameUrlKey('https://mcp.stripe.com'));
  });
  it('is connected by the same name or the same address in the local list, or a connected loaded server of that name', () => {
    const stripe = catalogEntry('stripe')!;
    expect(isCatalogConnected(stripe, [])).toBe(false);
    expect(isCatalogConnected(stripe, [{ name: 'stripe', target: '' }])).toBe(true);
    expect(isCatalogConnected(stripe, [{ name: 'pay', target: 'https://mcp.stripe.com/' }])).toBe(true);
    expect(isCatalogConnected(stripe, [{ name: 'pay', target: 'https://mcp.other.com/' }])).toBe(false);
    expect(isCatalogConnected(stripe, [], [{ name: 'stripe', status: 'connected' }])).toBe(true);
    expect(isCatalogConnected(stripe, [], [{ name: 'stripe', status: 'needs-auth' }])).toBe(false);
  });
});
