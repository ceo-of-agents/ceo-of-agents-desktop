// Downloads for the Skills area. Main is the only place that fetches; every fetch goes through a `Fetcher`, which tests replace
// with a fake (no test ever reaches the network). Rules for the real one: https only, public host names only (no IP addresses, no
// credentials in the URL, default port), redirects followed by hand and checked the same way, a size cap on the body, a timeout,
// no cookies and no tokens. Endpoints used by the Skills area (also listed in CLAUDE.md): `codeload.github.com` for zips of a
// GitHub repository at a ref, `raw.githubusercontent.com` for a marketplace file, and the address of a `.zip` or `.skill` the user pasted.
import { createHash } from 'node:crypto';
import { IMPORT_MAX_BYTES, IMPORT_MAX_FILES, githubZipUrl, isFetchableUrl, parseImportLink, type ParsedLink } from '../../shared/skills-import';
import type { DownloadReason } from '../../shared/skills-api';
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

/** The real fetcher: Node's `fetch` with manual redirects. */
export const httpsFetcher: Fetcher = async (url, opts) => {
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
      const res = await fetch(u, { redirect: 'manual', signal: ctl.signal, credentials: 'omit', headers: { 'user-agent': 'ceo-of-agents-desktop', accept: '*/*' } });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!loc) return { ok: false, reason: 'redirect' };
        cur = new URL(loc, u).toString();
        continue;
      }
      if (res.status === 404 || res.status === 410) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, reason: 'notFound', status: res.status };
      }
      if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, reason: 'badStatus', status: res.status };
      }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > opts.maxBytes) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, reason: 'tooLarge' };
      }
      if (!res.body) return { ok: true, status: res.status, bytes: Buffer.alloc(0), url: u.toString() };
      const chunks: Buffer[] = [];
      let total = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > opts.maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, reason: 'tooLarge' };
        }
        chunks.push(Buffer.from(value));
      }
      return { ok: true, status: res.status, bytes: Buffer.concat(chunks), url: u.toString() };
    }
    return { ok: false, reason: 'redirect' };
  } catch {
    return { ok: false, reason: ctl.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
};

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
