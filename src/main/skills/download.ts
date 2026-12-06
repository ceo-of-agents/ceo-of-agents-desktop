// Downloads for the Skills area. Main is the only place that fetches; every fetch goes through a `Fetcher`, which tests replace
// with a fake (no test ever reaches the network). Rules for the real one: https only, public host names only (no IP addresses, no
// credentials in the URL, default port), and the name must resolve only to public addresses (a mix of public and private answers is
// refused). The connection is pinned to the address that was checked (custom `lookup`; the certificate is still checked against the
// host name). Redirects are followed by hand and every hop is checked the same way before connecting, a size cap on the body, a
// timeout, no cookies and no tokens. Endpoints used by the Skills area (also listed in CLAUDE.md): `codeload.github.com` for zips of a
// GitHub repository at a ref, `raw.githubusercontent.com` for a marketplace file, and the address of a `.zip` or `.skill` the user pasted.
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import type net from 'node:net';
import { IMPORT_MAX_BYTES, IMPORT_MAX_FILES, githubZipUrl, isFetchableUrl, parseImportLink, type ParsedLink } from '../../shared/skills-import';
import type { DownloadReason } from '../../shared/skills-api';
import { pickPinnedAddress, pinnedLookup, type PinnedTarget } from './address-guard';
import { ArchiveFailure, extractEntries, listEntryPaths, readZip, type ArchiveInfo } from './archive';

export type FetchFailReason = 'network' | 'timeout' | 'notFound' | 'badStatus' | 'tooLarge' | 'redirect' | 'notHttps' | 'badHost';
export type FetchResult = { ok: true; status: number; bytes: Buffer; url: string } | { ok: false; reason: FetchFailReason; status?: number };
export interface FetchOptions {
  maxBytes: number;
  timeoutMs: number;
}
export type Fetcher = (url: string, opts: FetchOptions) => Promise<FetchResult>;

export const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_REDIRECTS = 4;
/** What a zip may unpack to before it is refused as a bomb (the extraction itself is capped at 20 MB of chosen files). */
export const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

/** What one network hop returns: the status line, the headers the loop needs and the body (read up to the cap). */
export type HopResult = { kind: 'response'; status: number; location?: string; bytes?: Buffer } | { kind: 'tooLarge' };
export type HopFn = (u: URL, pinned: PinnedTarget, opts: { maxBytes: number; signal: AbortSignal }) => Promise<HopResult>;
export type ResolveFn = (host: string) => Promise<Array<{ address: string; family: number }>>;

const defaultResolve: ResolveFn = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

/** The options of the real request: the connection goes to the pinned address (custom `lookup`) while `hostname` stays the original name, so SNI and certificate checks use it. */
export function hopRequestOptions(u: URL, pinned: PinnedTarget, signal: AbortSignal): https.RequestOptions {
  return {
    hostname: u.hostname,
    port: 443,
    path: u.pathname + u.search,
    method: 'GET',
    agent: false,
    lookup: pinnedLookup(pinned.address, pinned.family) as unknown as net.LookupFunction,
    signal,
    headers: { 'user-agent': 'ceo-of-agents-desktop', accept: '*/*', 'accept-encoding': 'identity' },
  };
}

const realHop: HopFn = (u, pinned, opts) =>
  new Promise<HopResult>((resolve, reject) => {
    const req = https.request(hopRequestOptions(u, pinned, opts.signal), (res) => {
      const status = res.statusCode ?? 0;
      const location = typeof res.headers.location === 'string' ? res.headers.location : undefined;
      if (status < 200 || status >= 300) {
        res.destroy();
        resolve({ kind: 'response', status, location });
        return;
      }
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > opts.maxBytes) {
        res.destroy();
        resolve({ kind: 'tooLarge' });
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (c: Buffer) => {
        total += c.length;
        if (total > opts.maxBytes) {
          res.destroy();
          resolve({ kind: 'tooLarge' });
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve({ kind: 'response', status, location, bytes: Buffer.concat(chunks) }));
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('aborted')));
    });
    req.on('error', reject);
    req.end();
  });

/** Builds a fetcher. Per hop, in order: URL rules, then the host is resolved and every answer must be public, then the connection is pinned to the first answer. A redirect target goes through all of it before anything connects to it. */
export function createHttpsFetcher(deps: { resolve?: ResolveFn; hop?: HopFn } = {}): Fetcher {
  const resolveHost = deps.resolve ?? defaultResolve;
  const hopFn = deps.hop ?? realHop;
  return async (url, opts) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs);
    try {
      let cur = url;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        let u: URL;
        try {
          u = new URL(cur);
        } catch {
          return { ok: false, reason: 'network' };
        }
        if (u.protocol !== 'https:') return { ok: false, reason: 'notHttps' };
        if (!isFetchableUrl(u)) return { ok: false, reason: 'badHost' };
        let answers: Array<{ address: string; family: number }>;
        try {
          answers = await resolveHost(u.hostname);
        } catch {
          return { ok: false, reason: ctl.signal.aborted ? 'timeout' : 'network' };
        }
        const pinned = pickPinnedAddress(answers);
        if (!pinned.ok) return { ok: false, reason: 'badHost' };
        const res = await hopFn(u, { address: pinned.address, family: pinned.family }, { maxBytes: opts.maxBytes, signal: ctl.signal });
        if (res.kind === 'tooLarge') return { ok: false, reason: 'tooLarge' };
        if (res.status >= 300 && res.status < 400) {
          if (!res.location) return { ok: false, reason: 'redirect' };
          cur = new URL(res.location, u).toString();
          continue;
        }
        if (res.status === 404 || res.status === 410) return { ok: false, reason: 'notFound', status: res.status };
        if (res.status < 200 || res.status >= 300) return { ok: false, reason: 'badStatus', status: res.status };
        return { ok: true, status: res.status, bytes: res.bytes ?? Buffer.alloc(0), url: u.toString() };
      }
      return { ok: false, reason: 'redirect' };
    } catch {
      return { ok: false, reason: ctl.signal.aborted ? 'timeout' : 'network' };
    } finally {
      clearTimeout(timer);
    }
  };
}

/** The real fetcher: `node:https` with manual redirects and a pinned connection. */
export const httpsFetcher: Fetcher = createHttpsFetcher();

export const toDownloadReason = (r: FetchFailReason): DownloadReason => r;

export interface Downloaded {
  info: ArchiveInfo;
  /** A GitHub archive's files sit in one folder: strip it. A plain zip is stripped only when it has a single top folder. */
  strip: number;
  /** The commit the content is pinned to: the id in a GitHub zip's comment, else `sha256:<hex>` of the downloaded file. */
  commit: string;
  /** True when `commit` is a real commit id read from the archive; false when it is only the fingerprint of the downloaded file (a plain zip, or a GitHub zip with no commit in its comment). */
  pinned: boolean;
  /** The ref that answered (a GitHub link) and the path inside the repository the link pointed at. */
  ref?: string;
  subpath: string;
}

const looksZip = (b: Buffer): boolean => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;

/** One top-level folder shared by every entry: 1, else 0. */
function topFolderStrip(info: ArchiveInfo): number {
  const tops = new Set<string>();
  for (const e of info.entries) {
    const p = e.path.split('/').filter((s) => s !== '' && s !== '.');
    if (p.length === 0) continue;
    if (p.length === 1 && e.type !== 'dir') return 0;
    tops.add(p[0]);
  }
  return tops.size === 1 ? 1 : 0;
}

/** Downloads and reads the archive a parsed link points at. For a GitHub link the ref is tried as written (`HEAD` for a plain repository), and for a tree link as the first one, two or three path parts. */
export async function downloadArchive(link: ParsedLink, fetcher: Fetcher): Promise<{ ok: true; value: Downloaded } | { ok: false; reason: DownloadReason }> {
  const opts: FetchOptions = { maxBytes: IMPORT_MAX_BYTES, timeoutMs: DOWNLOAD_TIMEOUT_MS };
  let res: FetchResult = { ok: false, reason: 'notFound' };
  let ref: string | undefined;
  let subpath = '';
  if (link.kind === 'github') {
    for (const c of link.candidates) {
      res = await fetcher(githubZipUrl(link.owner, link.repo, c.ref), opts);
      if (res.ok) {
        ref = c.ref;
        subpath = c.subpath;
        break;
      }
      if (res.reason !== 'notFound') break;
    }
  } else res = await fetcher(link.url, opts);
  if (!res.ok) return { ok: false, reason: toDownloadReason(res.reason) };
  try {
    const bytes = res.bytes;
    if (!looksZip(bytes)) return { ok: false, reason: 'badArchive' };
    const info = readZip(bytes, MAX_UNPACKED_BYTES);
    const github = link.kind === 'github';
    const commit = info.commit ?? `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    return { ok: true, value: { info, strip: github ? 1 : topFolderStrip(info), commit, pinned: info.commit !== undefined, ref, subpath } };
  } catch (e) {
    return { ok: false, reason: e instanceof ArchiveFailure ? e.code : 'badArchive' };
  }
}

/** A GitHub repository at a pinned ref (a commit, else a branch or tag), for Discover's "Add". */
export async function downloadRepoAt(owner: string, repo: string, ref: string, fetcher: Fetcher): Promise<{ ok: true; value: Downloaded } | { ok: false; reason: DownloadReason }> {
  const r = await downloadArchive({ kind: 'github', owner, repo, url: `https://github.com/${owner}/${repo}`, candidates: [{ ref, subpath: '' }] }, fetcher);
  if (r.ok && /^[0-9a-f]{40}$/.test(ref) && r.value.commit !== ref) return { ok: false, reason: 'pinMismatch' };
  return r;
}

/** Unpacks into an empty folder; `under` limits it to those paths (after stripping). */
export function unpackInto(d: Downloaded, dest: string, under?: readonly string[]): { ok: true } | { ok: false; reason: DownloadReason } {
  const r = extractEntries(d.info, { strip: d.strip, under, maxFiles: IMPORT_MAX_FILES, maxBytes: IMPORT_MAX_BYTES, dest });
  return r.ok ? { ok: true } : { ok: false, reason: r.error };
}

export { listEntryPaths, parseImportLink };
