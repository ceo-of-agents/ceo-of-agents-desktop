// The settings an isolated page needs from the whole app, set once before it is ready. The Electron objects are passed in.
import { CHROMIUM_FETCH_URLS, RELEASES_URL_ENV } from '../system/claude-latest';
import { PAGE_SCHEME } from './policy';

/** A plain host name or address: anything else (`*`, a comma) would widen the rule. */
const HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9_-]+(\.[a-z0-9_-]+)*\.?)$/i;

function hostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    return HOST.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** The only hosts Chromium may still look up: those of the app's own requests. */
export function lookupHosts(packaged: boolean, env: NodeJS.ProcessEnv = process.env): string[] {
  const urls = [...CHROMIUM_FETCH_URLS];
  const override = packaged ? undefined : env[RELEASES_URL_ENV];
  if (override) urls.push(override);
  return [...new Set(urls.map(hostOf).filter((h): h is string => h !== null))];
}

export const resolverRules = (hosts: readonly string[]): string => ['MAP * ~NOTFOUND', ...hosts.map((h) => `EXCLUDE ${h}`)].join(', ');

export interface StartupDeps {
  commandLine: { getSwitchValue(name: string): string; appendSwitch(name: string, value?: string): void };
  protocol: { registerSchemesAsPrivileged(schemes: { scheme: string; privileges: { standard: boolean; secure: boolean; corsEnabled: boolean } }[]): void };
  packaged: boolean;
  env?: NodeJS.ProcessEnv;
}

let prepared = false;
/** No page view is made without these settings (view.ts). */
export const pagePreviewsPrepared = (): boolean => prepared;

/** Call once, before the app is ready. */
export function preparePagePreviews({ commandLine, protocol, packaged, env }: StartupDeps): void {
  // A page can send data out inside a name lookup (WebRTC server and candidate names, dns-prefetch links), which nothing set
  // on its session or in its policy stops. So Chromium looks up only the app's own hosts, in the whole app.
  // A switch given twice keeps the last value, so what was there is joined to ours. The first MAP that matches wins: ours.
  const rules = commandLine.getSwitchValue('host-resolver-rules');
  commandLine.appendSwitch('host-resolver-rules', [resolverRules(lookupHosts(packaged, env)), rules].filter(Boolean).join(', '));
  // And no lookup ahead of time for links. In a list of Blink settings the last one wins: ours.
  const blink = commandLine.getSwitchValue('blink-settings');
  commandLine.appendSwitch('blink-settings', [blink, 'dnsPrefetchingEnabled=false'].filter(Boolean).join(','));
  // WebGPU: `webgl: false` on the view leaves it on, and no setting of one view turns it off. So no page of the app gets an
  // adapter (the app's own windows use none). `navigator.gpu` itself stays.
  const off = commandLine.getSwitchValue('disable-features');
  commandLine.appendSwitch('disable-features', [off, 'WebGPUService'].filter(Boolean).join(','));
  // `corsEnabled`: without it module scripts and fonts of a page fail.
  protocol.registerSchemesAsPrivileged([{ scheme: PAGE_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } }]);
  prepared = true;
}
