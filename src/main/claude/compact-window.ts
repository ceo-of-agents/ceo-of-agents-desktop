/**
 * Claude Code's `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (https://code.claude.com/docs/en/env-vars): the window, in absolute
 * tokens, that auto-compaction measures against. The value has a floor and compaction fires about `COMPACT_HEADROOM`
 * tokens below the window (https://code.claude.com/docs/en/model-config.md). It runs inside the agent loop between
 * model calls, so it works in a long turn where the between-turn size renewal never gets a chance.
 */
export const COMPACT_WINDOW_ENV = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW';
/** The smallest window Claude Code accepts. */
export const COMPACT_WINDOW_MIN = 100_000;
/** Compaction fires about this many tokens below the window, so the window is the renewal limit plus this. */
export const COMPACT_HEADROOM = 33_000;

/** Variables that mean the user chose how compaction behaves: left alone. */
const USER_CHOICE = [COMPACT_WINDOW_ENV, 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT'];

/**
 * The env that makes Claude Code compact the context mid-turn once it passes `renewAtTokens` (the app's
 * `renewSessionAtTokens`): `{ CLAUDE_CODE_AUTO_COMPACT_WINDOW: max(100000, renewAt + 33000) }`. `{}` when the
 * limit is 0 (never) or invalid, or when `env` (the app's own process env) already sets the window or disables compaction.
 */
export function compactWindowEnv(renewAtTokens: number, env: NodeJS.ProcessEnv): Record<string, string> {
  if (!Number.isFinite(renewAtTokens) || renewAtTokens <= 0) return {};
  if (USER_CHOICE.some((k) => env[k] !== undefined)) return {};
  return { [COMPACT_WINDOW_ENV]: String(Math.max(COMPACT_WINDOW_MIN, Math.round(renewAtTokens) + COMPACT_HEADROOM)) };
}
