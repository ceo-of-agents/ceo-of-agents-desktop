// The newest Claude Code version for one install method. None of these endpoints is documented as a version API: they are
// what each installer reads today, so any of them may change shape or move. Every failure is just {ok:false}.
import type { ClaudeInstallMethod, ClaudeUpdateChannel } from '../../shared/claude-update';

export const NATIVE_RELEASES_URL = 'https://downloads.claude.ai/claude-code-releases';
export const NPM_DIST_TAGS_URL = 'https://registry.npmjs.org/-/package/@anthropic-ai/claude-code/dist-tags';
export const BREW_CASK_URL = 'https://formulae.brew.sh/api/cask';
export const WINGET_VERSIONS_URL = 'https://api.github.com/repos/microsoft/winget-pkgs/contents/manifests/a/Anthropic/ClaudeCode';
/** Development runs only: replaces the native base URL. */
export const RELEASES_URL_ENV = 'COA_CLAUDE_RELEASES_URL';
/**
 * Every address above: all the app asks for through Chromium's network (`net.fetch` in index.ts). While result pages are
 * switched on, Chromium can look up only these hosts (preview/startup.ts), so a new address MUST be added here.
 */
export const CHROMIUM_FETCH_URLS: readonly string[] = [NATIVE_RELEASES_URL, NPM_DIST_TAGS_URL, BREW_CASK_URL, WINGET_VERSIONS_URL];

const TIMEOUT_MS = 10_000;
/** The WinGet listing, the largest answer, is about 320 KB. */
const MAX_BYTES = 2 * 1024 * 1024;
/** GitHub cuts a folder listing at this many entries: a listing that long may be missing the newest version. */
const GITHUB_LIST_LIMIT = 1000;
const VERSION = /^\d+\.\d+\.\d+$/;
/** Generic on purpose: the default would name the app. GitHub refuses a request with none. */
const HEADERS = { 'User-Agent': 'version-check', Accept: '*/*' };

export type Fetcher = (url: string, init: { signal: AbortSignal; headers: Record<string, string>; credentials: 'omit' }) => Promise<Response>;

export interface LatestQuery {
  method: ClaudeInstallMethod;
  /** Followed by the native and npm installs; Homebrew casks and WinGet have their own. */
  channel: ClaudeUpdateChannel;
  /** Homebrew only. */
  cask?: string;
}

export type LatestResult = { ok: true; version: string } | { ok: false };

export interface LatestDeps {
  fetcher: Fetcher;
  packaged: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxBytes?: number;
}

function urlFor(q: LatestQuery, d: LatestDeps): string {
  if (q.method === 'npm') return NPM_DIST_TAGS_URL;
  if (q.method === 'winget') return WINGET_VERSIONS_URL;
  if (q.method === 'brew') return `${BREW_CASK_URL}/${q.cask === 'claude-code@latest' ? 'claude-code@latest' : 'claude-code'}.json`;
  const override = d.packaged ? undefined : (d.env ?? process.env)[RELEASES_URL_ENV];
  return `${(override || NATIVE_RELEASES_URL).replace(/\/+$/, '')}/${q.channel}`;
}

/** Compares two strictly valid versions part by part, as numbers. */
function newer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
}

function pick(q: LatestQuery, body: string): unknown {
  if (q.method === 'native') return body.trim();
  const doc = JSON.parse(body) as unknown;
  if (q.method === 'npm') return (doc as Record<string, unknown> | null)?.[q.channel];
  if (q.method === 'brew') return (doc as { version?: unknown } | null)?.version;
  if (!Array.isArray(doc) || doc.length >= GITHUB_LIST_LIMIT) return null;
  let best: string | null = null;
  for (const e of doc) {
    const name = (e as { name?: unknown } | null)?.name;
    if (typeof name === 'string' && VERSION.test(name) && (best === null || newer(name, best))) best = name;
  }
  return best;
}

async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      throw new Error('too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Never throws. */
export async function findLatest(q: LatestQuery, d: LatestDeps): Promise<LatestResult> {
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  // A race as well as the signal: a fetcher that ignores the signal must not hang the check.
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error('timeout'));
    }, d.timeoutMs ?? TIMEOUT_MS);
  });
  try {
    const body = await Promise.race([
      (async () => {
        const res = await d.fetcher(urlFor(q, d), { signal: abort.signal, headers: HEADERS, credentials: 'omit' });
        if (!res.ok) throw new Error(`status ${res.status}`);
        return readCapped(res, d.maxBytes ?? MAX_BYTES);
      })(),
      timedOut,
    ]);
    const version = pick(q, body);
    return typeof version === 'string' && VERSION.test(version) ? { ok: true, version } : { ok: false };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}
