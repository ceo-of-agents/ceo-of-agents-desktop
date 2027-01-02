// What a running or failed install of Claude Code or Git shows, the same on the Get ready screen and on the banner of an
// open org: state words, progress, and the buttons (Install, Cancel, the next step after a failure).
import { formatNumber } from '../shared/format';
import { APP_DOWNLOAD_URL } from '../shared/app-download';
import { t } from '../shared/strings';
import type { PrereqFixId, PrereqFixState, PrereqFixStates, PrereqHelpTarget } from '../shared/types';
import { api } from './api';

export const IDLE_FIXES: PrereqFixStates = { claude: { phase: 'idle', canCancel: false }, git: { phase: 'idle', canCancel: false } };

export const fixRunning = (s: PrereqFixState): boolean => s.phase !== 'idle' && s.phase !== 'failed';

export interface FixAction {
  id: string;
  label: string;
  loadingLabel?: string;
  loading?: boolean;
  ghost?: boolean;
  onClick(): void;
}

export interface FixView {
  running: boolean;
  /** The run ended well (not cancelled, not failed). */
  succeeded?: boolean;
  /** The row's state word while the install runs. */
  stateWordKey: string | null;
  /** The download, in bytes, with the sentence that says how much. */
  progress: { text: string; value: number; max: number } | null;
  /** What is going on, announced once per phase (never per received byte). */
  status: string | null;
  /** The status is for the eye too (a window waits for the person). */
  showStatus: boolean;
  failure: { error: string; detail: string | null } | null;
  /** In order: the first one is the main path. */
  actions: FixAction[];
}

const STATE_WORD = { checking: 'prereq.status.checking', downloading: 'prereq.status.downloading', installing: 'prereq.status.installing', waiting: 'prereq.status.waitingForYou' } as const;
const MB = 1024 * 1024;
const megabytes = (bytes: number): string => formatNumber(Math.round(bytes / MB));

/** The button that downloads a newer copy of this app. */
export const downloadAppAction = (id: string): FixAction => ({ id, label: t('req.plugin.download'), onClick: () => void api().openExternal(APP_DOWNLOAD_URL) });

export function prereqFixView(i: {
  id: PrereqFixId;
  state: PrereqFixState;
  /** The label key of the row's install button; absent when the row has none. */
  installKey?: string;
  windows: boolean;
  /** `claude update` is running: no install is offered at the same time. */
  held?: boolean;
}): FixView {
  const { id, state } = i;
  const start = () => void api().startPrereqFix(id);
  const none: FixView = { running: false, stateWordKey: null, progress: null, status: null, showStatus: false, failure: null, actions: [] };
  const install: FixAction | null = i.installKey ? { id: `fix-${id}`, label: t(i.installKey), onClick: start } : null;

  if (state.phase === 'idle') return { ...none, succeeded: !!state.done, actions: install && !i.held ? [install] : [] };

  if (state.phase === 'failed') {
    const again = (ghost: boolean): FixAction => ({ id: `retry-${id}`, label: t('prereqFix.tryAgain'), ghost, onClick: start });
    const help = (target: PrereqHelpTarget, label: string, ghost = false): FixAction => ({ id: `next-${id}`, label, ghost, onClick: () => void api().openPrereqHelp(target) });
    const actions: FixAction[] =
      state.next === 'retry'
        ? [again(false)]
        : state.next === 'seeCountries'
          ? [again(false), help('claudeCountries', t('prereqFix.seeCountries'), true)]
          : state.next === 'openDownloadPage'
            ? [help('gitDownloadPage', t('prereqFix.openDownloadPage')), again(true)]
            : state.next === 'openSoftwareUpdate'
              ? [help('softwareUpdate', t('prereqFix.openSoftwareUpdate')), again(true)]
              : state.next === 'updateApp'
                ? [downloadAppAction(`next-${id}`)]
                : [];
    return { ...none, failure: { error: state.error ?? t('prereqFix.unexpected'), detail: state.detail ?? null }, actions };
  }

  const stateWordKey = STATE_WORD[state.phase];
  const main: FixAction = { id: `fix-${id}`, label: t(i.installKey ?? (id === 'claude' ? 'req.claude.install' : 'req.git.install')), loadingLabel: t(stateWordKey), loading: true, onClick: () => undefined };
  const cancel: FixAction[] = state.canCancel
    ? [{ id: `cancel-${id}`, label: t(state.phase === 'waiting' || state.phase === 'installing' ? 'prereqFix.stopWaiting' : 'prereq.cancel'), ghost: true, onClick: () => void api().cancelPrereqFix(id) }]
    : [];
  const downloading = state.phase === 'downloading' && !!state.total;
  const received = state.received ?? 0;
  const status =
    state.phase === 'waiting'
      ? t(i.windows ? 'prereqFix.git.waitingWindows' : 'prereqFix.git.waitingMac')
      : t(`prereqFix.${id}.${state.phase === 'downloading' ? 'downloadingShort' : state.phase}`);
  return {
    ...none,
    running: true,
    stateWordKey,
    progress: downloading ? { text: t(`prereqFix.${id}.downloading`, { received: megabytes(received), total: megabytes(state.total!) }), value: received, max: state.total! } : null,
    status,
    showStatus: !downloading,
    actions: [main, ...cancel],
  };
}
