import { useEffect, useState } from 'react';
import { Banner, Button, CommandBox, Disclosure, LoadingView, SettingsFacts, SettingsNote, SettingsRow } from '@ceo-of-agents/design-system';
import type { AboutInfo, ClaudeUpdateStatus } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { claudeUpdateView } from './claude-update-view';
import { ClaudeInstallControls, ManualClaude, useClaudeInstall } from './ClaudeFix';
import { commandBox, OutputBox } from './command-box';
import { ipcReason } from './logic';
import { isWindows } from './platform';
import { aboutRows, type SectionProps } from './settings-logic';

/** Claude Code's version, whether there is a newer one, and what can be done about it. `version` is what About read, until the update status is known. */
function ClaudeCodeRow({ status, version }: { status: ClaudeUpdateStatus | null; version: string | null }) {
  const view = claudeUpdateView(status);
  const [checking, setChecking] = useState(false);
  const check = () => {
    setChecking(true);
    api()
      .getClaudeUpdate(true)
      .catch(() => undefined)
      .finally(() => setChecking(false));
  };
  const update = () => void api().updateClaude().catch(() => undefined);
  const install = useClaudeInstall();
  const command = status && !view.command ? <CommandBox {...commandBox(status.command, isWindows())} /> : null;
  return (
    <div className="claude-about">
      <SettingsRow
        label={t('settings.about.claude')}
        value={status?.current ?? version ?? t('settings.about.unknown')}
        status={view.busy ? t('claudeUpdate.running') : undefined}
        // A new element for a failure, so that the alert is read when it appears.
        note={<span key={view.failed ? 'failed' : 'note'} role={view.failed ? 'alert' : undefined}>{t(view.note.key, view.note.vars)}</span>}
      >
        {view.button === 'check' ? (
          <Button size="sm" loading={checking || !!status?.checking} onClick={check}>{t('claudeUpdate.checkAgain')}</Button>
        ) : view.button && view.button !== 'install' ? (
          <Button size="sm" loading={view.busy} onClick={update}>{t(view.button === 'retry' ? 'claudeUpdate.retry' : 'claudeUpdate.action')}</Button>
        ) : null}
      </SettingsRow>
      {view.button === 'install' && <ClaudeInstallControls view={install} command={status?.command} />}
      {(view.failed || view.command) && (
        <Disclosure label={t('req.plugin.showDetails')}>
          <div className="claude-about">
            {view.failed && status?.detail ? <OutputBox text={status.detail} /> : null}
            {view.command && status ? <ManualClaude command={status.command} /> : command}
          </div>
        </Disclosure>
      )}
    </div>
  );
}

/** Versions of the app, Claude Code, the plugin and the org, for the selected org. */
export function SettingsAbout({ orgId, claudeUpdate = null }: SectionProps) {
  const [about, setAbout] = useState<AboutInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setAbout(null);
    setFailed(null);
    api()
      .getAbout(orgId)
      .then((a) => live && setAbout(a))
      .catch((e: unknown) => live && setFailed(ipcReason(e)));
    return () => {
      live = false;
    };
  }, [orgId, attempt]);
  if (failed) {
    return (
      <Banner tone="danger" role="alert" actionLabel={t('settings.tryAgain')} onAction={() => setAttempt((n) => n + 1)}>
        {failed}
      </Banner>
    );
  }
  if (!about) return <LoadingView layout="rows" label={t('settings.about.loading')} />;
  return (
    <>
      <SettingsNote>{t('settings.about.note')}</SettingsNote>
      <ClaudeCodeRow status={claudeUpdate} version={about.claudeVersion} />
      <SettingsFacts
        label={t('settings.section.about')}
        unknownLabel={t('settings.about.unknown')}
        facts={aboutRows(about).map((r) => ({ id: r.key, label: r.label, value: r.known ? r.value : undefined, code: r.known && r.mono }))}
      />
    </>
  );
}
