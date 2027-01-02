// How the app talks about a Claude Code that is installed but not in the supported range: which side of the range it is on,
// the plain minimum, and the command that updates it. Pure, shared by main and renderer.
import { checkAgainVars } from './button-labels';
import { t } from './strings';
import type { ClaudeStatus } from './types';

const VERSION = /\d+\.\d+\.\d+/;

/** The Claude Code versions this app runs: min <= version < maxExclusive. */
export const SUPPORTED_CLAUDE = { min: '2.1.326', maxExclusive: '2.2.0' } as const;

export function cmp(a: string, b: string): number {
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

/** The plain sentence for an installed Claude Code outside the supported range (no semver range). `checkAgain: false`: the place that shows it has no "Check again". */
export function claudeUnsupportedText(c: Pick<ClaudeStatus, 'found' | 'version' | 'supported' | 'range'>, { checkAgain = true } = {}): string {
  const fit = claudeFit(c);
  const end = checkAgain ? '' : '.noCheck';
  const vars = { version: c.version ?? '?', minimum: rangeMinimum(c.range) ?? '?', ...checkAgainVars() };
  if (fit === 'tooNew') return t(`claude.tooNew${end}`, vars);
  if (fit === 'unreadable') return t(`claude.unreadable${end}`, vars);
  return t(`claude.unsupported${end}`, vars);
}

/** What a failed turn that needs a newer Claude Code says in the log (the chat's live line is `model-update-view.ts`). */
export function modelNeedsUpdateText(model: string | null, required?: string): string {
  const name = model ?? t('model.thisModel');
  return required ? t('model.needsUpdate.version', { model: name, required }) : t('model.needsUpdate', { model: name });
}

/** Claude Code's installer removes an npm copy once the native one is in place; Homebrew's and WinGet's stay. */
export const removedByInstall = (command: string): boolean => command.startsWith('npm ');

/** How Claude Code was installed. */
export type ClaudeInstallMethod = 'native' | 'brew' | 'winget' | 'npm';
export type ClaudeUpdateChannel = 'latest' | 'stable';

export interface UpdateCommand {
  command: string;
  /** True for `claude update` (the native install): the only kind the app runs for the person. */
  native: boolean;
  method: ClaudeInstallMethod;
  /** Homebrew only: the installed cask. */
  cask?: 'claude-code' | 'claude-code@latest';
}

const BREW_KEG = ['/caskroom/', '/cellar/'];
const BREW = ['/homebrew/', 'linuxbrew'];
const NPM = ['node_modules', '/.npm-global/', '/.nvm/', '/.volta/', '/.fnm/', '/.asdf/', '/.local/share/pnpm/', '/.bun/', '\\npm\\'];

const brew = (p: string): UpdateCommand => {
  const cask = p.includes('/caskroom/claude-code@latest/') ? 'claude-code@latest' : 'claude-code';
  return { command: `brew upgrade ${cask}`, native: false, method: 'brew', cask };
};

/**
 * A guess at how Claude Code was installed, from where its binary is (the update command is documented at
 * https://code.claude.com/docs/en/setup). `realPath` is the path with links resolved (Homebrew links /usr/local/bin/claude into
 * its Caskroom); both paths are checked. Anything else counts as the native install. `channel` only changes the npm command.
 */
export function updateCommandFor(claudePath: string | null | undefined, realPath?: string | null, channel: ClaudeUpdateChannel = 'latest'): UpdateCommand {
  for (const raw of [realPath, claudePath]) {
    if (!raw) continue;
    const p = raw.replace(/\\/g, '/').toLowerCase();
    const orig = raw.toLowerCase();
    const npm: UpdateCommand = { command: `npm install -g @anthropic-ai/claude-code@${channel}`, native: false, method: 'npm' };
    // An npm package under Homebrew's own Node lives in Homebrew's folders too: it is updated with npm.
    if (p.includes('/caskroom/')) return brew(p);
    if (p.includes('/node_modules/')) return npm;
    if ([...BREW_KEG, ...BREW].some((m) => p.includes(m))) return brew(p);
    if (p.includes('/winget/')) return { command: 'winget upgrade Anthropic.ClaudeCode', native: false, method: 'winget' };
    if (NPM.some((m) => orig.includes(m) || p.includes(m))) return npm;
  }
  return { command: 'claude update', native: true, method: 'native' };
}
