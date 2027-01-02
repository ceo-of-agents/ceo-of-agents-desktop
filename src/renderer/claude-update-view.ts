// What the top bar and Settings > About show for the update of Claude Code itself. Pure: both read it from here.
import type { ClaudeUpdateStatus } from '../shared/types';

export interface ClaudeUpdateView {
  /** The top bar, when the app's own update shows nothing. `manual` is an install the app cannot update (a popover with the installer's button). */
  bar: 'update' | 'manual' | 'running' | 'failed' | null;
  note: { key: string; vars?: Record<string, string> };
  /** The button of the Settings row. */
  button: 'update' | 'retry' | 'check' | 'install' | null;
  /** The update is running. */
  busy: boolean;
  /** The command that updates that copy is offered with the details of the Settings row. */
  command: boolean;
  failed: boolean;
}

export function claudeUpdateView(s: ClaudeUpdateStatus | null | undefined): ClaudeUpdateView {
  const view = (note: string, vars: Record<string, string> = {}, rest: Partial<ClaudeUpdateView> = {}): ClaudeUpdateView => ({
    bar: null, note: { key: note, vars }, button: null, busy: false, command: false, failed: false, ...rest,
  });
  const latest = s?.latest ?? '';
  switch (s?.state) {
    case 'available':
      return view('claudeUpdate.newest', { latest }, s.native ? { bar: 'update', button: 'update' } : { bar: 'manual', button: 'install', command: true });
    case 'updating':
      return view('claudeUpdate.running', {}, { bar: 'running', button: 'update', busy: true });
    case 'failed':
      return view('claudeUpdate.failedReason', { reason: s.error ?? '' }, s.native ? { bar: 'failed', button: 'retry', failed: true } : { button: 'install', command: true, failed: true });
    case 'upToDate':
      return view('claudeUpdate.upToDate');
    case 'unsupported':
      return view('claudeUpdate.unsupported', { latest });
    case 'limited':
      return view('claudeUpdate.limited', { latest });
    case 'disabled':
      return view('claudeUpdate.disabled');
    case 'checkFailed':
      return view('claudeUpdate.checkFailed', {}, { button: 'check' });
    default:
      return view('settings.about.unknown');
  }
}
