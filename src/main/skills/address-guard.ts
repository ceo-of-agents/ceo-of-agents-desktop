// Address rules for downloads (pure, no I/O). A host name that passes the name checks can still resolve to a loopback, private or
// link-local address, so the fetcher resolves the name first, refuses anything that is not a public address and then connects to
// exactly the address it checked (see `download.ts`).
import { isIP } from 'node:net';

type Bytes4 = readonly [number, number, number, number];

function parseV4(s: string): Bytes4 | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const p = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return p.every((n) => n <= 255) ? (p as unknown as Bytes4) : null;
}

/** Eight 16-bit groups, or null. Handles `::` and a dotted IPv4 tail; a zone id (`%`) is not accepted. */
function parseV6(s: string): number[] | null {
  if (s.includes('%') || isIP(s) !== 6) return null;
  let head = s.toLowerCase();
  let tail: number[] = [];
  const dot = head.lastIndexOf('.');
  if (dot !== -1) {
    const colon = head.lastIndexOf(':');
    const v4 = parseV4(head.slice(colon + 1));
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    head = head.slice(0, colon + 1) + '0:0';
  }
  const halves = head.split('::');
  if (halves.length > 2) return null;
  const toGroups = (h: string): number[] | null => {
    if (h === '') return [];
    const out: number[] = [];
    for (const g of h.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const a = toGroups(halves[0]);
  const b = halves.length === 2 ? toGroups(halves[1]) : [];
  if (!a || !b) return null;
  let groups: number[];
  if (halves.length === 2) {
    const fill = 8 - a.length - b.length;
    if (fill < 1) return null;
    groups = [...a, ...new Array<number>(fill).fill(0), ...b];
  } else groups = a;
  if (groups.length !== 8) return null;
  if (tail.length === 2) {
    groups[6] = tail[0];
    groups[7] = tail[1];
  }
  return groups;
}

function publicV4(b: Bytes4): boolean {
  const [a, c, d] = b;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && c >= 64 && c <= 127) return false;
  if (a === 169 && c === 254) return false;
  if (a === 172 && c >= 16 && c <= 31) return false;
  if (a === 192 && c === 0 && (d === 0 || d === 2)) return false;
  if (a === 192 && c === 88 && d === 99) return false;
  if (a === 192 && c === 168) return false;
  if (a === 198 && (c === 18 || c === 19)) return false;
  if (a === 198 && c === 51 && d === 100) return false;
  if (a === 203 && c === 0 && d === 113) return false;
  if (a >= 224) return false;
  return true;
}

const v4Of = (hi: number, lo: number): Bytes4 => [hi >> 8, hi & 255, lo >> 8, lo & 255];

function publicV6(g: readonly number[]): boolean {
  if (g[0] >> 13 === 1) {
    // 2000::/3 global unicast, minus the special ranges inside it.
    if (g[0] === 0x2001 && g[1] < 0x200) return false; // 2001::/23 (protocol assignments, Teredo) and 2001:db8::/32 below
    if (g[0] === 0x2001 && g[1] === 0xdb8) return false;
    if (g[0] === 0x2002) return publicV4(v4Of(g[1], g[2])); // 6to4
    if (g[0] === 0x3fff && g[1] < 0x1000) return false; // 3fff::/20 documentation
    return true;
  }
  const zeros = (from: number, to: number): boolean => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 5) && g[5] === 0xffff) return publicV4(v4Of(g[6], g[7])); // ::ffff:0:0/96 IPv4-mapped
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return publicV4(v4Of(g[6], g[7])); // 64:ff9b::/96 NAT64
  return false;
}

/** True only for an address on the public internet. Anything unparseable, or with a zone id, is not public. */
export function isPublicAddress(ip: string): boolean {
  if (typeof ip !== 'string') return false;
  const v4 = parseV4(ip);
  if (v4) return publicV4(v4);
  const v6 = parseV6(ip);
  return v6 ? publicV6(v6) : false;
}

export interface ResolvedAnswer {
  address: string;
  family: number;
}
export type PinResult = { ok: true; address: string; family: 4 | 6 } | { ok: false };

/**
 * Policy: refuse when the list is empty or when ANY answer is not public (a mix of public and private answers is a rebinding
 * pattern, so it is never trusted); otherwise pin the FIRST answer.
 */
export function pickPinnedAddress(answers: ReadonlyArray<ResolvedAnswer>): PinResult {
  if (answers.length === 0 || answers.some((a) => !isPublicAddress(a.address))) return { ok: false };
  const first = answers[0];
  return { ok: true, address: first.address, family: first.family === 6 ? 6 : 4 };
}

export interface PinnedTarget {
  address: string;
  family: 4 | 6;
}
type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | Array<{ address: string; family: number }>, family?: number) => void;

/** A `lookup` for `net`/`https` that always answers with the pinned address, whatever the host name. Handles both callback forms (`all: true` is used when autoSelectFamily is on). */
export function pinnedLookup(address: string, family: 4 | 6): (hostname: string, options: { all?: boolean } | undefined, callback: LookupCallback) => void {
  return (_hostname, options, callback) => {
    if (options && options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}
