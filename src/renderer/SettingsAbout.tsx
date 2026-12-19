import { useEffect, useState } from 'react';
import { Banner, LoadingView, SettingsFacts, SettingsNote } from '@ceo-of-agents/design-system';
import type { AboutInfo } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { ipcReason } from './logic';
import { aboutRows, type SectionProps } from './settings-logic';

/** Versions of the app, Claude Code, the plugin and the org, for the selected org. Read-only. */
export function SettingsAbout({ orgId }: SectionProps) {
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
      <SettingsFacts
        label={t('settings.section.about')}
        unknownLabel={t('settings.about.unknown')}
        facts={aboutRows(about).map((r) => ({ id: r.key, label: r.label, value: r.known ? r.value : undefined, code: r.known && r.mono }))}
      />
    </>
  );
}
