import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { RESULT_PREVIEW, resultPagesSupported, resultPreviewEnabled } from '../../src/main/config';
import * as latest from '../../src/main/system/claude-latest';
import { lookupHosts, preparePagePreviews, resolverRules } from '../../src/main/preview/startup';

const MAIN = path.resolve(__dirname, '../../src/main');
const source = (file: string) => fs.readFileSync(path.join(MAIN, file), 'utf8');

const prepare = (given: Record<string, string> = {}, packaged = true, env: NodeJS.ProcessEnv = {}) => {
  const switches = { ...given };
  const registerSchemesAsPrivileged = vi.fn();
  preparePagePreviews({
    commandLine: { getSwitchValue: (n) => switches[n] ?? '', appendSwitch: (n, v = '') => void (switches[n] = v) },
    protocol: { registerSchemesAsPrivileged },
    packaged,
    env,
  });
  return { switches, registerSchemesAsPrivileged };
};

describe('the only hosts Chromium may look up', () => {
  const HOSTS = ['downloads.claude.ai', 'registry.npmjs.org', 'formulae.brew.sh', 'api.github.com'];

  it('come from the addresses of the update check', () => {
    expect(lookupHosts(true, {})).toEqual(HOSTS);
    expect(resolverRules(HOSTS)).toBe('MAP * ~NOTFOUND, EXCLUDE downloads.claude.ai, EXCLUDE registry.npmjs.org, EXCLUDE formulae.brew.sh, EXCLUDE api.github.com');
  });

  // A failure here means: a new address that Chromium would be asked for. Add it to CHROMIUM_FETCH_URLS, or result pages break it.
  it('every address written in claude-latest.ts is in the list', () => {
    const exported = Object.values<unknown>(latest).filter((v): v is string => typeof v === 'string' && /^https?:/.test(v));
    const written = [...source('system/claude-latest.ts').matchAll(/['"`](https?:\/\/[^'"`]+)['"`]/g)].map((m) => m[1]);
    expect(written.length).toBeGreaterThanOrEqual(4);
    for (const url of [...exported, ...written]) expect(latest.CHROMIUM_FETCH_URLS, url).toContain(url);
  });

  // A failure here means: a new user of Chromium's network. Its hosts must go in CHROMIUM_FETCH_URLS, then in this test.
  it('the update check is the only user of Chromium network in the main process', () => {
    const users: string[] = [];
    for (const file of fs.readdirSync(MAIN, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))) {
      const text = source(file);
      const electronImports = [...text.matchAll(/import\s*\{([^}]*)\}\s*from 'electron'/g)].flatMap((m) => m[1].split(',').map((s) => s.trim()));
      const chromiumNet = electronImports.some((n) => /^(type )?net\b/.test(n));
      const sessionFetch = /(defaultSession|session|ses|own)\.(fetch|preconnect|downloadURL)\s*\(|\.downloadURL\s*\(/.test(text);
      if (chromiumNet || sessionFetch) users.push(file.replaceAll('\\', '/'));
    }
    expect(users).toEqual(['index.ts']);
    expect(source('index.ts').match(/\bnet\.\w+/g)).toEqual(['net.fetch']);
    expect(source('index.ts')).toContain('findLatest(q, { fetcher: (url, init) => net.fetch(url, init), packaged })');
  });

  it('adds the development override in an unpackaged run only', () => {
    const env = { [latest.RELEASES_URL_ENV]: 'http://127.0.0.1:8080/releases' };
    expect(lookupHosts(false, env)).toEqual([...HOSTS, '127.0.0.1']);
    expect(lookupHosts(true, env)).toEqual(HOSTS);
  });

  it('never takes a host that would widen the rule', () => {
    for (const url of ['http://*/x', 'http://a,EXCLUDE/x', 'not a url', 'file:///x']) {
      expect(lookupHosts(false, { [latest.RELEASES_URL_ENV]: url }), url).toEqual(HOSTS);
    }
  });
});

describe('preparePagePreviews', () => {
  it('closes name lookups, takes WebGPU away and registers the scheme', () => {
    const { switches, registerSchemesAsPrivileged } = prepare();
    expect(switches).toEqual({ 'host-resolver-rules': resolverRules(lookupHosts(true, {})), 'blink-settings': 'dnsPrefetchingEnabled=false', 'disable-features': 'WebGPUService' });
    expect(registerSchemesAsPrivileged).toHaveBeenCalledExactlyOnceWith([{ scheme: 'coa-preview', privileges: { standard: true, secure: true, corsEnabled: true } }]);
  });

  it('keeps what the command line already had, with ours in force', () => {
    const { switches } = prepare({ 'host-resolver-rules': 'MAP a.test 127.0.0.1', 'blink-settings': 'dnsPrefetchingEnabled=true', 'disable-features': 'Other' });
    expect(switches['disable-features']).toBe('Other,WebGPUService');
    // The first MAP that matches wins; in a list of Blink settings the last one does.
    expect(switches['host-resolver-rules']).toBe(`${resolverRules(lookupHosts(true, {}))}, MAP a.test 127.0.0.1`);
    expect(switches['blink-settings']).toBe('dnsPrefetchingEnabled=true,dnsPrefetchingEnabled=false');
  });
});

describe('the flag', () => {
  it('is off', () => {
    expect(RESULT_PREVIEW).toBe(false);
    expect(resultPreviewEnabled(true, {})).toBe(false);
    expect(resultPreviewEnabled(false, {})).toBe(false);
  });

  it('can be switched on in a development run only', () => {
    expect(resultPreviewEnabled(false, { COA_RESULT_PREVIEW: '1' })).toBe(true);
    expect(resultPreviewEnabled(false, { COA_RESULT_PREVIEW: 'true' })).toBe(false);
    expect(resultPreviewEnabled(true, { COA_RESULT_PREVIEW: '1' })).toBe(false);
  });

  it('pages are shown on the Mac only', () => {
    expect((['darwin', 'win32', 'linux'] as const).map(resultPagesSupported)).toEqual([true, false, false]);
  });

  it('the app changes its start settings only behind the flag, before it is ready', () => {
    const index = source('index.ts');
    expect(index.match(/preparePagePreviews\(/g)).toHaveLength(1);
    expect(index).toContain('const resultPreview = resultPreviewEnabled(packaged);');
    expect(index).toContain('if (resultPreview && resultPagesSupported(process.platform)) preparePagePreviews(');
    // Top level of the module: nothing of it runs after an await.
    expect(index.indexOf('preparePagePreviews({')).toBeLessThan(index.indexOf('async function main()'));
  });
});
