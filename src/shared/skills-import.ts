// Pure rules for bringing skills in: the limits, what a link may be, the account rules a skill must meet before it can be added to
// the provider's account, and the local filter of the Discover tab. No file or network access here; `main/skills/` does that.
import { SKILL_NAME_MAX, SKILL_NAME_PATTERN } from './skills';
import type { DiscoverResult } from './skills-api';

/** Limits of every download and every unpacked archive (spec section 9). */
export const IMPORT_MAX_BYTES = 20 * 1024 * 1024;
export const IMPORT_MAX_FILES = 500;

/** Frontmatter keys the provider's account accepts (engineering test T1). Any other key makes the skill "need changes" for the account. */
export const ACCOUNT_FRONTMATTER_KEYS: readonly string[] = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];
export const ACCOUNT_DESCRIPTION_MAX = 200;

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

export type AccountProblem = 'name' | 'description' | 'keys';

/** One thing a skill breaks: a string key (`skills.edit.check.*`) and the values its text needs. */
export interface SkillCheckProblem {
  key: string;
  values?: Record<string, string | number>;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/**
 * The account rules for the SKILL.md header of a skill waiting to be added to the account: a name of at most 64 characters (lower case
 * letters, digits and hyphens, without "anthropic" or "claude") that equals the folder name, a description (required, at most
 * `ACCOUNT_DESCRIPTION_MAX` characters) and only the header keys the account accepts. The limits are the spec's; they are still to be
 * confirmed against the account's own. A skill that breaks them still works in orgs.
 */
export function accountChecks(fm: Readonly<Record<string, unknown>>, folder: string): SkillCheckProblem[] {
  const out: SkillCheckProblem[] = [];
  const name = text(fm.name).trim();
  if (name === '') out.push({ key: 'skills.edit.check.nameMissing' });
  else {
    if (name.length > SKILL_NAME_MAX) out.push({ key: 'skills.edit.check.nameLength', values: { max: SKILL_NAME_MAX } });
    if (!SKILL_NAME_PATTERN.test(name)) out.push({ key: 'skills.edit.check.nameChars' });
    const lower = name.toLowerCase();
    if (lower.includes('anthropic') || lower.includes('claude')) out.push({ key: 'skills.edit.check.nameReserved' });
    if (name !== folder) out.push({ key: 'skills.edit.check.nameFolder', values: { folder } });
  }
  const description = text(fm.description).trim();
  if (description === '') out.push({ key: 'skills.edit.check.descriptionMissing' });
  else if (description.length > ACCOUNT_DESCRIPTION_MAX) out.push({ key: 'skills.edit.check.descriptionLength', values: { max: ACCOUNT_DESCRIPTION_MAX, count: description.length } });
  const extra = Object.keys(fm).filter((k) => !ACCOUNT_FRONTMATTER_KEYS.includes(k));
  if (extra.length > 0) out.push({ key: 'skills.edit.check.keys', values: { keys: extra.join(', ') } });
  return out;
}

/** The coarse view of `accountChecks` for an import candidate (the name is the folder, so the folder rule never fires). */
export function accountProblems(fm: Readonly<Record<string, unknown>>, name: string, description: string): AccountProblem[] {
  const found = new Set<AccountProblem>();
  for (const p of accountChecks({ ...fm, name, description }, name)) {
    if (p.key.startsWith('skills.edit.check.name')) found.add('name');
    else if (p.key.startsWith('skills.edit.check.description')) found.add('description');
    else if (p.key === 'skills.edit.check.keys') found.add('keys');
  }
  return (['name', 'description', 'keys'] as const).filter((k) => found.has(k));
}

// ---- Links -------------------------------------------------------------------------------------------------------

export type LinkError = 'notALink' | 'notHttps' | 'badHost' | 'unsupported';

/** A GitHub link: the repository and the ways its tree path can be read (a branch name may hold slashes, so there can be several). */
export type ParsedLink =
  | { kind: 'github'; owner: string; repo: string; /** The link without query and fragment, as recorded. */ url: string; candidates: Array<{ ref: string; subpath: string }> }
  | { kind: 'archive'; url: string };

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

/** True for a host an import may fetch from: a name, not an address, not this computer. */
export function isPublicHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === '' || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return false;
  if (h.startsWith('[') || h.includes(':')) return false;
  if (/^[0-9.]+$/.test(h)) return false;
  return h.includes('.');
}

/** An https URL for a public host, with no credentials and the default port. */
export function isFetchableUrl(u: URL): boolean {
  return u.protocol === 'https:' && u.username === '' && u.password === '' && (u.port === '' || u.port === '443') && isPublicHost(u.hostname);
}

const decodeSeg = (s: string): string | null => {
  try {
    const d = decodeURIComponent(s);
    return d === '' || d === '.' || d === '..' || /[\\/\0]/.test(d) ? null : d;
  } catch {
    return null;
  }
};

/** What a pasted link is: a GitHub repository or tree URL, or an https `.zip` or `.skill` file. Anything else is an error code. */
export function parseImportLink(input: string): ParsedLink | { error: LinkError } {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (raw === '' || raw.length > 2000) return { error: 'notALink' };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { error: 'notALink' };
  }
  if (u.protocol === 'http:') return { error: 'notHttps' };
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '') return { error: 'notALink' };
  if (!isFetchableUrl(u)) return { error: 'badHost' };
  const host = u.hostname.toLowerCase();
  const segs = u.pathname.split('/').filter((s) => s !== '');
  if (host === 'github.com' || host === 'www.github.com') {
    const ownerRaw = segs[0] ? decodeSeg(segs[0]) : null;
    const repoRaw = segs[1] ? decodeSeg(segs[1]) : null;
    if (ownerRaw && repoRaw) {
      const repo = repoRaw.replace(/\.git$/, '');
      if (!SEGMENT.test(ownerRaw) || !SEGMENT.test(repo) || repo === '') return { error: 'unsupported' };
      const url = `https://github.com/${ownerRaw}/${repo}`;
      if (segs.length === 2) return { kind: 'github', owner: ownerRaw, repo, url, candidates: [{ ref: 'HEAD', subpath: '' }] };
      if (segs[2] === 'tree' && segs.length >= 4) {
        const rest = segs.slice(3).map(decodeSeg);
        if (rest.some((s) => s === null)) return { error: 'unsupported' };
        const parts = rest as string[];
        const candidates: Array<{ ref: string; subpath: string }> = [];
        for (let i = 1; i <= Math.min(3, parts.length); i++) candidates.push({ ref: parts.slice(0, i).join('/'), subpath: parts.slice(i).join('/') });
        return { kind: 'github', owner: ownerRaw, repo, url: `${url}/tree/${parts.join('/')}`, candidates };
      }
      if (!/\.(zip|skill)$/i.test(u.pathname)) return { error: 'unsupported' };
    }
  }
  if (/\.(zip|skill)$/i.test(u.pathname)) return { kind: 'archive', url: `${u.origin}${u.pathname}${u.search}` };
  return { error: 'unsupported' };
}

/** The codeload address of the zip of one ref of a GitHub repository (`HEAD`, a branch, a tag or a commit). */
export function githubZipUrl(owner: string, repo: string, ref: string): string {
  return `https://codeload.github.com/${owner}/${repo}/zip/${ref.split('/').map(encodeURIComponent).join('/')}`;
}

// ---- Discover: local filter --------------------------------------------------------------------------------------

const norm = (s: string): string => s.toLowerCase();

/** Words of the query, all of which must appear in the name, the description or the directory. An empty query keeps everything. */
export function filterDiscover<T extends Pick<DiscoverResult, 'name' | 'description' | 'directory'>>(results: readonly T[], query: string): T[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...results];
  return results.filter((r) => {
    const hay = norm(`${r.name} ${r.description} ${r.directory}`);
    return words.every((w) => hay.includes(w));
  });
}
