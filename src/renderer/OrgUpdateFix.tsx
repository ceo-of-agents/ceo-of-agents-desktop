// "This org needs its update" where a feature says so: the one Update (`updateOrg`) when there is an update, else the
// request to the chief of staff, since `updateOrg` does nothing when the org is not behind.
import { useContext, useEffect, useRef } from 'react';
import { Button } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import { api } from './api';
import { BlockedContext, type Blocked } from './blocked-context';
import { Details } from './command-box';

export interface OrgUpdateAction {
  label: string;
  busy: boolean;
  error: string | null;
  detail: string | null;
  run(): void;
}

const isBehind = (plugin: NonNullable<Blocked['prereq']>['plugin'] | undefined): boolean => !!plugin && (plugin.orgUpdateAvailable || (!plugin.dev && plugin.updateAvailable));

/** Calls `onUpdated` when an update of the org that was needed or running is over, without an error. */
export function useOrgUpdated(onUpdated: () => void): void {
  const b = useContext(BlockedContext);
  const action = b?.pluginAction?.action === 'update' ? b.pluginAction : null;
  const pending = isBehind(b?.prereq?.plugin) || !!action?.running || !!action?.error;
  const was = useRef(pending);
  const call = useRef(onUpdated);
  call.current = onUpdated;
  useEffect(() => {
    if (was.current && !pending) call.current();
    was.current = pending;
  }, [pending]);
}

/** Null where nothing is known about the org. `onAsked` runs after the request is sent (to close what covers the chat). */
export function useOrgUpdate(onAsked?: () => void): OrgUpdateAction | null {
  const b = useContext(BlockedContext);
  const orgId = b?.orgId;
  if (!b || !orgId) return null;
  const plugin = b.prereq?.plugin;
  const action = b.pluginAction?.action === 'update' ? b.pluginAction : null;
  const running = !!action?.running;
  const behind = isBehind(plugin);
  if (behind || running) {
    return {
      label: t(running ? 'plugin.updating' : action?.error ? 'plugin.retry' : 'plugin.update'),
      busy: running,
      error: action?.error ?? null,
      detail: action?.error ? (action.detail ?? null) : null,
      run: () => void api().updateOrg(orgId),
    };
  }
  return {
    label: b.askFixPending ? t('waiting.sent', { cosName: b.cosName }) : t('health.askCos', { cosName: b.cosName }),
    busy: b.askFixPending,
    error: null,
    detail: null,
    run: () => {
      b.askCos(t('cos.msg.fixOrgFormat'));
      onAsked?.();
    },
  };
}

export function OrgUpdateFix({ onAsked }: { onAsked?(): void }) {
  const fix = useOrgUpdate(onAsked);
  if (!fix) return null;
  return (
    <div className="claude-fix">
      {fix.error ? <p role="alert" className="claude-manual-text">{fix.error}</p> : null}
      {fix.detail ? <Details detail={fix.detail} /> : null}
      <div>
        <Button size="sm" loading={fix.busy} onClick={fix.run}>
          {fix.label}
        </Button>
      </div>
    </div>
  );
}
