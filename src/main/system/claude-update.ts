// "Update for me": runs `claude update` for the native install of Claude Code. The command is decided here from the path of the
// binary, never taken from the window; other install methods (Homebrew, npm, WinGet) are left to the person.
import { checkAgainVars } from '../../shared/button-labels';
import { t } from '../../shared/strings';
import { updateCommandFor } from '../../shared/claude-update';
import type { ClaudeStatus, ClaudeUpdateResult } from '../../shared/types';
import { run, type Runner } from './exec';

/** `claude update` downloads a release: a few minutes at most. */
export const CLAUDE_UPDATE_TIMEOUT_MS = 5 * 60_000;
const DETAIL_MAX = 2000;

/** `reason` is the failure without the "could not be updated" prefix. */
export type ClaudeRunResult = { ok: true } | (Extract<ClaudeUpdateResult, { ok: false }> & { reason?: string });

export async function updateClaude(claude: Pick<ClaudeStatus, 'found' | 'path' | 'realPath'> | null | undefined, runner: Runner = run, timeoutMs = CLAUDE_UPDATE_TIMEOUT_MS): Promise<ClaudeRunResult> {
  if (!claude?.found || !claude.path) return { ok: false, error: t('claude.missing', checkAgainVars()) };
  if (!updateCommandFor(claude.path, claude.realPath).native) return { ok: false, error: t('claude.update.notNative', { install: t('req.claude.installLatest') }) };
  const r = await runner(claude.path, ['update'], { timeoutMs, input: '' });
  if (r.code === 0 && !r.error) return { ok: true };
  const detail = [r.error === 'timeout' ? '' : r.error ?? '', r.stderr.trim(), r.stdout.trim()].filter(Boolean).join('\n').slice(0, DETAIL_MAX);
  const reason = r.error === 'timeout' ? t('claude.update.timeout') : (detail.split('\n').find((l) => l.trim()) ?? '').slice(0, 200) || t('claude.update.unknown');
  return { ok: false, error: t('claude.update.failed', { reason }), reason, ...(detail ? { detail } : {}) };
}
