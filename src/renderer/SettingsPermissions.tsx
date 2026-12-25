import { useEffect, useState } from 'react';
import { Banner, ConfirmBar, LoadingView, PermissionRuleGroup, Radio, RadioGroup, SettingsApplyBar, SettingsGroup, SettingsNote, SettingsRow } from '@ceo-of-agents/design-system';
import type { PermissionMode, PermissionRules } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { ipcReason, needsAutoConfirm, PERMISSION_MODES, settingSourceLabel } from './logic';
import type { SectionProps } from './settings-logic';

/** Permissions of one org: the mode, then the rules (the hq's, the ones saved with Always allow, the denied ones). */
export function SettingsPermissions({ orgId, orgName, settings, pending, applying, onChange, onApply, onSessionChange, onError }: SectionProps) {
  // Switching the org to Auto mode waits for this inline confirm (same as the composer footer).
  const [confirmAuto, setConfirmAuto] = useState(false);
  const [rules, setRules] = useState<PermissionRules | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setRules(null);
    setFailed(null);
    api()
      .getPermissionRules(orgId)
      .then((r) => live && setRules(r))
      .catch((e: unknown) => live && setFailed(ipcReason(e)));
    return () => {
      live = false;
    };
  }, [orgId, attempt]);

  const remove = (rule: string) => {
    if (removing) return;
    setRemoving(rule);
    api()
      .removeSavedRule(orgId, rule)
      .then((r) => {
        setRules(r);
        onSessionChange();
      })
      .catch((e: unknown) => onError(t('settings.rules.removeFailed', { file: '.claude/settings.local.json', reason: ipcReason(e) })))
      .finally(() => setRemoving(null));
  };

  const pick = (m: PermissionMode) => {
    if (!settings) return;
    if (needsAutoConfirm(settings.permissionMode, m)) setConfirmAuto(true);
    else {
      setConfirmAuto(false);
      onChange({ permissionMode: m });
    }
  };

  return (
    <>
      <SettingsApplyBar note={t('settings.appliesNote', { org: orgName })} pendingNote={t('settings.applyNote')} applyLabel={t('settings.apply')} applyingLabel={t('settings.applying')} pending={pending} applying={applying} onApply={onApply} />
      {!settings ? (
        <LoadingView layout="rows" label={t('loading')} count={2} />
      ) : (
        <>
          <SettingsGroup aria-label={t('settings.mode.label')}>
            <SettingsRow label={t('settings.mode.label')} layout="stacked" note={`${settingSourceLabel(settings.permissionModeSource)}. ${t('settings.when.chats')}`}>
              {(control) => (
                <RadioGroup name="permissionMode" aria-labelledby={control['aria-labelledby']} aria-describedby={control['aria-describedby']} value={settings.permissionMode} onValueChange={(m) => pick(m as PermissionMode)}>
                  {/* Claude Code's own name for the mode, with what it does under it. */}
                  {PERMISSION_MODES.map((m) => (
                    <Radio key={m} value={m} label={t(`settings.mode.${m}`)} hint={m === 'auto' ? t('settings.mode.hintRecommended', { hint: t(`settings.mode.${m}.hint`) }) : t(`settings.mode.${m}.hint`)} />
                  ))}
                </RadioGroup>
              )}
            </SettingsRow>
          </SettingsGroup>
          {confirmAuto && (
            <>
              <SettingsNote>{t('settings.mode.auto.confirm')}</SettingsNote>
              <ConfirmBar
                question={t('settings.mode.auto.question')}
                confirmLabel={t('settings.mode.auto.confirmYes')}
                cancelLabel={t('settings.mode.auto.confirmNo')}
                confirmVariant="primary"
                onConfirm={() => {
                  setConfirmAuto(false);
                  onChange({ permissionMode: 'auto' });
                }}
                onCancel={() => setConfirmAuto(false)}
              />
            </>
          )}
        </>
      )}
      {failed ? (
        <Banner tone="danger" role="alert" actionLabel={t('settings.tryAgain')} onAction={() => setAttempt((n) => n + 1)}>
          {t('settings.rules.failed', { reason: failed })}
        </Banner>
      ) : !rules ? (
        <LoadingView layout="rows" label={t('settings.rules.loading')} count={3} />
      ) : (
        <>
          <PermissionRuleGroup
            title={t('settings.rules.hq')}
            note={t('settings.rules.hq.note')}
            emptyText={t('settings.rules.empty.hq')}
            rules={rules.hqAllow.map((r) => ({ id: r.rule, rule: r.rule, chip: r.dropped ? t('settings.rules.dropped') : undefined }))}
          />
          <PermissionRuleGroup
            title={t('settings.rules.saved', { always: t('permission.always') })}
            note={t('settings.rules.saved.note')}
            emptyText={t('settings.rules.empty.saved', { always: t('permission.always') })}
            rules={rules.savedAllow.map((r) => ({
              id: r.rule,
              rule: r.rule,
              chip: r.dropped ? t('settings.rules.dropped') : undefined,
              removeLabel: t('settings.rules.remove'),
              removeAriaLabel: t('settings.rules.removeLabel', { rule: r.rule }),
              onRemove: () => remove(r.rule),
            }))}
          />
          <PermissionRuleGroup
            title={t('settings.rules.denied')}
            note={t('settings.rules.denied.note')}
            emptyText={t('settings.rules.empty.denied')}
            rules={rules.deny.map((r) => ({ id: `${r.source}|${r.rule}`, rule: r.rule, source: t(`settings.rules.source.${r.source}`) }))}
          />
        </>
      )}
    </>
  );
}
