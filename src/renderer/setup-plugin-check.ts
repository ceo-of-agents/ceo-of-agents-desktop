// The Get ready check of the create-org wizard: read the add-on's data; when no copy exists, install the add-on once and read again.
// Pure orchestration over injected calls, so the order of steps is testable without a window.
import type { SetupData, SetupDataError, SetupPluginInstall } from '../shared/setup';
import type { PluginFailCode } from './requirements-logic';

export type SetupDataOutcome = { data: SetupData } | { error: string; code: PluginFailCode };

export interface SetupDataIo {
  setupData(): Promise<SetupData | SetupDataError>;
  installSetupPlugin(): Promise<SetupPluginInstall>;
  /** Called once, just before the automatic install starts. */
  onInstalling(): void;
}

/**
 * Reads the data once. Only `missing` triggers an install, at most one per call (no loop): a failed install gives
 * `offline` or `installFailed`, a successful one is followed by one more read, where `missing` also counts as `installFailed`.
 */
export async function readSetupDataWithInstall(io: SetupDataIo): Promise<SetupDataOutcome> {
  const first = await io.setupData();
  if (!('error' in first)) return { data: first };
  if (first.code !== 'missing') return { error: first.error, code: first.code };
  io.onInstalling();
  let install: SetupPluginInstall;
  try {
    install = await io.installSetupPlugin();
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    install = { ok: false, offline: false, error: text, detail: text };
  }
  if (!install.ok) return { error: install.detail || install.error, code: install.offline ? 'offline' : 'installFailed' };
  const again = await io.setupData();
  if (!('error' in again)) return { data: again };
  return { error: again.error, code: again.code === 'missing' ? 'installFailed' : again.code };
}
