// How the app talks about a Claude Code that is installed but not in the supported range: which side of the range it is on,
// the plain minimum, and the command that updates it. Pure, shared by main and renderer.
import { t } from './strings';
import type { ClaudeStatus } from './types';

const VERSION = /\d+\.\d+\.\d+/;

function cmp(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1;
  return 0;
}

/** The lower bound of a range label such as ">=2.1.326 <2.2.0" ("2.1.326"), or null. */
export function rangeMinimum(range: string): string | null {
  return /(?:>=|>)\s*(\d+\.\d+\.\d+)/.exec(range)?.[1] ?? null;
}

/** The exclusive upper bound of a range label such as ">=2.1.326 <2.2.0" ("2.2.0"), or null. */
export function rangeCeiling(range: string): string | null {
  return /<\s*(\d+\.\d+\.\d+)/.exec(range)?.[1] ?? null;
}

/** missing: not found. tooOld / tooNew: found, outside the range on that side. unreadable: found, but no version came back. ok: supported. */
export type ClaudeFit = 'missing' | 'tooOld' | 'tooNew' | 'unreadable' | 'ok';

export function claudeFit(c: Pick<ClaudeStatus, 'found' | 'version' | 'supported' | 'range'>): ClaudeFit {
  if (!c.found) return 'missing';
  if (c.supported) return 'ok';
  const v = c.version && VERSION.exec(c.version)?.[0];
  if (!v) return 'unreadable';
  const ceiling = rangeCeiling(c.range);
  if (ceiling && cmp(v, ceiling) >= 0) return 'tooNew';
  return 'tooOld';
}

/** The plain sentence for an installed Claude Code outside the supported range (no semver range). */
export function claudeUnsupportedText(c: Pick<ClaudeStatus, 'found' | 'version' | 'supported' | 'range'>): string {
  const fit = claudeFit(c);
  if (fit === 'tooNew') return t('claude.tooNew', { version: c.version ?? '?' });
  if (fit === 'unreadable') return t('claude.unreadable');
  return t('claude.unsupported', { version: c.version ?? '?', minimum: rangeMinimum(c.range) ?? '?' });
}

export interface UpdateCommand {
  command: string;
  /** True for `claude update` (the native install): the only kind the app runs for the person. */
  native: boolean;
}

const BREW = ['/caskroom/', '/cellar/', '/homebrew/', 'linuxbrew'];
const NPM = ['node_modules', '/.npm-global/', '/.nvm/', '/.volta/', '/.fnm/', '/.asdf/', '/.local/share/pnpm/', '/.bun/', '\\npm\\'];

/**
 * A guess at how Claude Code was installed, from where its binary is (the update command is documented at
 * https://code.claude.com/docs/en/setup). `realPath` is the path with links resolved (Homebrew links /usr/local/bin/claude into
 * its Caskroom); both paths are checked. Anything else counts as the native install.
 */
export function updateCommandFor(claudePath: string | null | undefined, realPath?: string | null): UpdateCommand {
  for (const raw of [realPath, claudePath]) {
    if (!raw) continue;
    const p = raw.replace(/\\/g, '/').toLowerCase();
    const orig = raw.toLowerCase();
    if (BREW.some((m) => p.includes(m))) return { command: 'brew upgrade claude-code', native: false };
    if (p.includes('/winget/')) return { command: 'winget upgrade Anthropic.ClaudeCode', native: false };
    if (NPM.some((m) => orig.includes(m) || p.includes(m))) return { command: 'npm install -g @anthropic-ai/claude-code@latest', native: false };
  }
  return { command: 'claude update', native: true };
}
