// HTTPS requests for the installers the app fetches (see prereq-fix.ts): a fixed list of hosts, redirects followed by hand
// and only to those hosts, a size cap, a stall timeout, and a file written only when its size and SHA-256 are the expected ones.
// `node:https` and not Electron's `net.fetch`: with `redirect: 'manual'` the latter fails without giving the Location.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';

export interface HopResponse {
  status: number;
  location: string | null;
  body: AsyncIterable<Uint8Array>;
  close(): void;
}

/** One request, no redirect followed. Tests give a fake. */
export type Hop = (url: URL, signal: AbortSignal) => Promise<HopResponse>;

export type DownloadFailureCode =
  | 'offline'
  /** The secure connection could not be trusted: a network that puts its own certificate in it, or a wrong clock. */
  | 'certificate'
  | 'stall'
  | 'cancelled'
  | 'forbidden'
  | 'notFound'
  | 'status'
  /** Not https, a host that is not on the list, or too many redirects. */
  | 'blocked'
  | 'tooLarge'
  | 'mismatch'
  | 'diskFull'
  | 'write';

export class DownloadFailure extends Error {
  constructor(
    readonly code: DownloadFailureCode,
    detail: string = code,
  ) {
    super(detail);
  }
}

export const STALL_MS = 60_000;
const MAX_REDIRECTS = 5;

/**
 * Node's own certificates plus the computer's, which company networks and security programs add theirs to. Read once, at the
 * first download. Undefined (Node's default) when they cannot be read.
 */
export function certificateList(read: (type: 'default' | 'system') => string[]): () => string[] | undefined {
  let kept: string[] | null | undefined;
  return () => {
    if (kept === undefined) {
      try {
        kept = [...read('default'), ...read('system')];
      } catch {
        kept = null;
      }
    }
    return kept ?? undefined;
  };
}

const trusted = certificateList((type) => tls.getCACertificates(type));

const CERTIFICATE_ERROR = /^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_|ERR_TLS_)/;

/** A connection that failed: its technical code goes in the detail. */
function connectionFailure(e: unknown): DownloadFailure {
  const code = (e as NodeJS.ErrnoException | null)?.code;
  const message = String((e as Error)?.message ?? e);
  const detail = typeof code === 'string' && !message.includes(code) ? `${code}: ${message}` : message;
  return new DownloadFailure(typeof code === 'string' && CERTIFICATE_ERROR.test(code) ? 'certificate' : 'offline', detail);
}

export const httpsHop: Hop = (url, signal) =>
  new Promise((resolve, reject) => {
    const ca = trusted();
    const req = https.request(url, { method: 'GET', agent: false, signal, ...(ca ? { ca } : {}), headers: { 'user-agent': 'ceo-of-agents-desktop', accept: '*/*', 'accept-encoding': 'identity' } }, (res) => {
      // An abort after the answer arrives ends the body with an error: nothing else has to listen for it.
      res.on('error', () => undefined);
      resolve({
        status: res.statusCode ?? 0,
        location: typeof res.headers.location === 'string' ? res.headers.location : null,
        body: res,
        close: () => void res.destroy(),
      });
    });
    req.on('error', reject);
    req.end();
  });

export interface RequestRules {
  /** The only hosts asked, the first address and every redirect alike. */
  hosts: readonly string[];
  signal: AbortSignal;
  hop?: Hop;
  /** No bytes for this long ends the request. */
  stallMs?: number;
}

function allowed(raw: string, base: URL | undefined, hosts: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw new DownloadFailure('blocked', 'not an address');
  }
  if (url.protocol !== 'https:') throw new DownloadFailure('blocked', `not https: ${url.protocol}//${url.host}`);
  if (url.username || url.password || url.port || !hosts.includes(url.hostname)) throw new DownloadFailure('blocked', `host not allowed: ${url.host}`);
  return url;
}

/** Follows the redirects and hands the chunks of the final answer to `take`. */
async function request(address: string, rules: RequestRules, take: (chunk: Uint8Array) => Promise<void> | void): Promise<void> {
  const abort = new AbortController();
  let ended: DownloadFailure | null = null;
  let stop: (e: DownloadFailure) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => {
    stop = (e) => {
      ended ??= e;
      abort.abort();
      reject(ended);
    };
  });
  stopped.catch(() => undefined);
  const onAbort = (): void => stop(new DownloadFailure('cancelled'));
  if (rules.signal.aborted) onAbort();
  else rules.signal.addEventListener('abort', onAbort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  const alive = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => stop(new DownloadFailure('stall', 'no data received')), rules.stallMs ?? STALL_MS);
  };
  let close: (() => void) | undefined;
  // A network call that ignores the signal must not hang the request.
  const race = async <T>(p: Promise<T>): Promise<T> => {
    p.catch(() => undefined);
    try {
      return await Promise.race([p, stopped]);
    } catch (e) {
      if (ended) throw ended;
      if (e instanceof DownloadFailure) throw e;
      throw connectionFailure(e);
    }
  };
  try {
    let url = allowed(address, undefined, rules.hosts);
    for (let redirects = 0; ; redirects++) {
      if (ended) throw ended;
      alive();
      const res = await race((rules.hop ?? httpsHop)(url, abort.signal));
      close = () => res.close();
      if (res.status >= 300 && res.status < 400) {
        res.close();
        if (!res.location || redirects >= MAX_REDIRECTS) throw new DownloadFailure('blocked', 'bad redirect');
        url = allowed(res.location, url, rules.hosts);
        continue;
      }
      if (res.status === 403 || res.status === 451) throw new DownloadFailure('forbidden', `status ${res.status}`);
      if (res.status === 404 || res.status === 410) throw new DownloadFailure('notFound', `status ${res.status}`);
      if (res.status !== 200) throw new DownloadFailure('status', `status ${res.status}`);
      const chunks = res.body[Symbol.asyncIterator]();
      for (;;) {
        alive();
        const next = await race(chunks.next());
        if (next.done) break;
        await take(next.value);
      }
      if (ended) throw ended;
      return;
    }
  } finally {
    clearTimeout(timer);
    rules.signal.removeEventListener('abort', onAbort);
    close?.();
  }
}

/** A small answer, whole. */
export async function readSmall(address: string, rules: RequestRules & { maxBytes: number }): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  await request(address, rules, (c) => {
    size += c.byteLength;
    if (size > rules.maxBytes) throw new DownloadFailure('tooLarge');
    chunks.push(c);
  });
  return Buffer.concat(chunks).toString('utf8');
}

export interface FileRules extends RequestRules {
  /** A new file: an existing one is never written over. */
  file: string;
  size: number;
  sha256: string;
  onProgress?: (received: number) => void;
}

function asWriteFailure(e: unknown): DownloadFailure {
  const code = (e as NodeJS.ErrnoException)?.code;
  return new DownloadFailure(code === 'ENOSPC' || code === 'EDQUOT' ? 'diskFull' : 'write', String((e as Error)?.message ?? e));
}

/** What a downloaded file has to be. */
export interface Expected {
  size: number;
  sha256: string;
}

function mustBe(size: number, sha256: string, want: Expected): void {
  if (size !== want.size) throw new DownloadFailure('mismatch', `${size} bytes instead of ${want.size}`);
  if (sha256 !== want.sha256) throw new DownloadFailure('mismatch', `sha256 ${sha256} instead of ${want.sha256}`);
}

/** The same check for a file something else downloaded. Throws `mismatch`; the file is left where it is. */
export async function checkFile(file: string, want: Expected): Promise<void> {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of fs.createReadStream(file) as AsyncIterable<Buffer>) {
    size += chunk.byteLength;
    hash.update(chunk);
  }
  mustBe(size, hash.digest('hex'), want);
}

/** Streams into `file` (mode 0600). On any failure the file is removed. */
export async function downloadToFile(address: string, rules: FileRules): Promise<void> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(rules.file, 'wx', 0o600);
  } catch (e) {
    throw asWriteFailure(e);
  }
  const hash = createHash('sha256');
  let received = 0;
  let ok = false;
  try {
    await request(address, rules, async (chunk) => {
      received += chunk.byteLength;
      if (received > rules.size) throw new DownloadFailure('mismatch', `more than ${rules.size} bytes`);
      hash.update(chunk);
      try {
        await handle.writeFile(chunk);
      } catch (e) {
        throw asWriteFailure(e);
      }
      rules.onProgress?.(received);
    });
    mustBe(received, hash.digest('hex'), rules);
    ok = true;
  } finally {
    await handle.close().catch(() => undefined);
    if (!ok) await fs.promises.rm(rules.file, { force: true }).catch(() => undefined);
  }
}
