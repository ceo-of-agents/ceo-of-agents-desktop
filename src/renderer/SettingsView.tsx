import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Banner, Button, Checkbox, ConfirmBar, LoadingView, SettingsApplyBar, SettingsGroup, SettingsPanel, SettingsRow, Select } from '@ceo-of-agents/design-system';
import type { EffortLevel, OrgId, OrgSummary, SettingsPatch } from '../shared/types';
import { t } from '../shared/strings';
import { api } from './api';
import { applyUiLanguageInfo, useUiLanguageInfo } from './ui-language';
import { useOrgIconUrls } from './org-icon-cache';
import { OrgAvatar, orgTileOf } from './OrgIcon';
import { removeOrgIconNotice, setOrgIcon } from './org-icon-actions';
import type { OrgIconNotice } from './settings-logic';
import { settingSourceLabel } from './logic';
import { stripMarkdown } from './markdown-safety';
import { SettingsAbout } from './SettingsAbout';
import { SettingsConnectors } from './SettingsConnectors';
import { SettingsModelRow } from './SettingsModelRow';
import { SettingsPermissions } from './SettingsPermissions';
import type { SectionProps } from './settings-logic';
import { useDismiss, useFocusTrap } from './ui/hooks';
import { Presence } from './ui/Presence';
import { isMac } from './platform';

const efforts: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The sections, in order. A new section is one line here: an id, its name and its panel. */
const SECTIONS: { id: string; label: string; Panel: ComponentType<SectionProps> }[] = [
  { id: 'general', label: 'settings.section.general', Panel: SettingsGeneral },
  { id: 'permissions', label: 'settings.section.permissions', Panel: SettingsPermissions },
  { id: 'connectors', label: 'settings.section.connectors', Panel: SettingsConnectors },
  { id: 'about', label: 'settings.section.about', Panel: SettingsAbout },
];
const SECTION_IDS = SECTIONS.map((s) => s.id);
export const ABOUT_SECTION = 'about';

interface Props {
  open: boolean;
  /** The section to open on (an id from SECTIONS); the first one when missing or unknown. */
  initialSection?: string;
  orgs: OrgSummary[];
  /** The org whose settings the window shows (it opens on the main window's org; switching it never changes the main window's). */
  orgId: OrgId;
  /** The main window's active org, which can differ from `orgId`. */
  activeOrgId: OrgId | null;
  settings: SectionProps['settings'];
  claudeUpdate?: SectionProps['claudeUpdate'];
  pending: boolean;
  applying: boolean;
  onOrg(orgId: OrgId): void;
  onChange(patch: SettingsPatch): void;
  onApply(): void;
  onSessionChange(): void;
  onError(text: string): void;
  onClose(): void;
  /** Closes Settings and sends a request to the chief of staff of the org shown. */
  onAskFix(message: string): void;
  askFixPending: boolean;
}

/**
 * Settings of every org, in a full-window view like Claude desktop's: the design system's `SettingsPanel` (a side list of
 * sections and the org switcher on the left, the section on the right). It replaces the window's content below the drag
 * strip. Escape and the Back button leave it, Tab stays inside, focus goes back to where it was.
 */
export function SettingsView({ open, ...rest }: Props) {
  return (
    <Presence present={open} exitMs={120}>
      {(state) => <SettingsBody state={state} {...rest} />}
    </Presence>
  );
}

function SettingsBody({ state, initialSection, orgs, orgId, activeOrgId, settings, claudeUpdate, pending, applying, onOrg, onChange, onApply, onSessionChange, onError, onClose, onAskFix, askFixPending }: Omit<Props, 'open'> & { state: 'open' | 'closed' }) {
  const ref = useRef<HTMLDivElement>(null);
  const open = state === 'open';
  const [section, setSection] = useState(initialSection && SECTION_IDS.includes(initialSection) ? initialSection : SECTION_IDS[0]);
  useFocusTrap(ref, open);
  useDismiss(open, onClose);
  // The trap focuses the first control; the selected section is the better place to start.
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [open]);
  const icons = useOrgIconUrls(orgs);
  const org = orgs.find((o) => o.id === orgId);
  const orgName = stripMarkdown(org?.name ?? '');
  const cosName = stripMarkdown(org?.cosName ?? '') || t('cos.role');
  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  const Panel = current.Panel;
  return (
    <div ref={ref} className="settings-view" data-state={state}>
      <SettingsPanel
        windowButtonsInset={isMac()}
        label={t('settings.heading')}
        title={t('settings.heading')}
        backLabel={t('view.back')}
        onBack={onClose}
        orgLabel={t('settings.orgSwitcher')}
        orgs={orgs.map((o) => ({ id: o.id, name: o.available ? stripMarkdown(o.name) : t('sidebar.unavailable', { name: stripMarkdown(o.name) }), available: o.available, ...orgTileOf(stripMarkdown(o.name), icons[o.id], 40) }))}
        orgId={orgId}
        onOrgChange={onOrg}
        tabsLabel={t('settings.sections')}
        tabs={SECTIONS.map((s) => ({ id: s.id, label: t(s.label) }))}
        tab={current.id}
        onTabChange={setSection}
      >
        <Panel key={orgId} orgId={orgId} iconStamp={org?.iconStamp ?? null} orgName={orgName} activeOrgId={activeOrgId} cosName={cosName} settings={settings} claudeUpdate={claudeUpdate} pending={pending} applying={applying} onChange={onChange} onApply={onApply} onSessionChange={onSessionChange} onError={onError} onAskFix={onAskFix} askFixPending={askFixPending} />
      </SettingsPanel>
    </div>
  );
}

/** The interface language (app-wide, not per org): "System default (<language>)" or one of the languages the app has, each by its own name. It changes only the app's interface. */
function UiLanguageRow({ onError }: { onError(text: string): void }) {
  const info = useUiLanguageInfo();
  if (!info) return null;
  const nameOf = (code: string) => info.available.find((l) => l.code === code)?.name ?? code;
  const change = (setting: string) => {
    api()
      .setUiLanguage(setting)
      .then((next) => {
        if (next) applyUiLanguageInfo(next);
        else onError(t('settings.language.error'));
      })
      .catch(() => onError(t('settings.language.error')));
  };
  return (
    <SettingsRow label={t('settings.language')} note={t('settings.language.hint')}>
      {(control) => (
        <Select {...control} width="setting" value={info.setting} onChange={(e) => change(e.target.value)}>
          <option value="system">{t('settings.language.system', { name: nameOf(info.system) })}</option>
          {info.available.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </Select>
      )}
    </SettingsRow>
  );
}

/** The org icon row: preview, "Choose image…" and "Remove", and one line about what happened. The file lives in the hq folder; nothing is committed here. */
function OrgIconRow({ orgId, orgName, iconStamp, cosName }: Pick<SectionProps, 'orgId' | 'orgName' | 'iconStamp' | 'cosName'>) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<OrgIconNotice | null>(null);
  const run = async (action: () => Promise<OrgIconNotice | null>) => {
    setBusy(true);
    try {
      const n = await action();
      if (n) setNotice(n);
    } catch {
      setNotice({ kind: 'error', key: 'orgIcon.error.writeFailed' });
    } finally {
      setBusy(false);
    }
  };
  const note = (
    <>
      <span className="setting-line">{t('orgIcon.note')}</span>
      {notice && (
        <span className={`setting-line${notice.kind === 'error' ? ' is-error' : ''}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          {notice.kind === 'error' ? t(notice.key) : t(notice.kind === 'saved' ? 'orgIcon.saved' : 'orgIcon.removed', { cosName })}
        </span>
      )}
    </>
  );
  return (
    <SettingsRow label={t('orgIcon.label')} note={note}>
      <OrgAvatar orgId={orgId} iconStamp={iconStamp} name={orgName} size={40} />
      <Button size="sm" disabled={busy} onClick={() => void run(async () => setOrgIcon(orgId))}>
        {t('orgIcon.choose')}
      </Button>
      <Button size="sm" disabled={busy || !iconStamp} onClick={() => void run(async () => removeOrgIconNotice(orgId))}>
        {t('orgIcon.remove')}
      </Button>
    </SettingsRow>
  );
}

function SettingsGeneral({ orgId, orgName, iconStamp, cosName, settings, pending, applying, onChange, onApply, onError }: SectionProps) {
  const sourceAndWhen = (source: string, when: string) => `${source}. ${when}`;
  // The four rows below the model live in the app's own file: while it cannot be read, a change there is not saved.
  const unreadable = settings?.unreadableSettingsFile ?? null;
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  /** What a reset did: where the copy is kept, or that nothing changed. */
  const [reset, setReset] = useState<{ backup: string | null } | null>(null);
  const runReset = () => {
    setConfirmReset(false);
    setResetting(true);
    setReset(null);
    api()
      .resetSettings(orgId)
      .then((r) => {
        // The new state arrives with the `settings` event.
        if (!r) setReset({ backup: null });
        else if (r.backup) setReset({ backup: r.backup });
      })
      .catch(() => setReset({ backup: null }))
      .finally(() => setResetting(false));
  };
  return (
    <>
      {settings && <SettingsApplyBar note={t('settings.appliesNote', { org: orgName })} pendingNote={t('settings.applyNote')} applyLabel={t('settings.apply')} applyingLabel={t('settings.applying')} pending={pending} applying={applying} onApply={onApply} />}
      <SettingsGroup aria-label={t('settings.section.general')}>
        <OrgIconRow orgId={orgId} orgName={orgName} iconStamp={iconStamp} cosName={cosName} />
        <UiLanguageRow onError={onError} />
        {settings && (
          <>
            <SettingsRow label={t('settings.effort')} note={sourceAndWhen(settingSourceLabel(settings.effortSource), t('settings.when.chats'))}>
              {(control) => (
                <Select {...control} width="setting" value={settings.effort} onChange={(e) => onChange({ effort: e.target.value as EffortLevel })}>
                  {efforts.map((l) => (
                    <option key={l} value={l}>
                      {t(`settings.effort.${l}`)}
                    </option>
                  ))}
                </Select>
              )}
            </SettingsRow>
            <SettingsModelRow orgId={orgId} settings={settings} onChange={onChange} />
            {unreadable && (
              <Banner heading={t('settings.file.unreadable.heading')} {...(confirmReset ? {} : { actionLabel: t('settings.file.reset'), onAction: () => setConfirmReset(true), actionBusy: resetting })}>
                <span className="setting-line">{t('settings.file.unreadable.effect')}</span>
                <span className="setting-line">{unreadable}</span>
                <span className="setting-line">{t('settings.file.unreadable.fix', { settings: t('sidebar.settings'), reset: t('settings.file.reset') })}</span>
              </Banner>
            )}
            {unreadable && confirmReset && <ConfirmBar question={t('settings.file.reset.confirm')} confirmLabel={t('settings.file.reset')} cancelLabel={t('settings.file.reset.cancel')} confirmVariant="quiet" onConfirm={runReset} onCancel={() => setConfirmReset(false)} />}
            {reset?.backup && !unreadable && <Banner tone="neutral" role="status">{t('settings.file.reset.done', { path: reset.backup })}</Banner>}
            {reset && !reset.backup && unreadable && <Banner tone="danger" role="alert">{t('settings.file.reset.failed')}</Banner>}
            <SettingsRow label={t('settings.newSessionAfter')} note={sourceAndWhen(t('settings.source.autoPush'), t('settings.when.now'))}>
              {(control) => (
                <Select {...control} width="setting" disabled={!!unreadable} value={settings.newSessionAfterMinutes} onChange={(e) => onChange({ newSessionAfterMinutes: Number(e.target.value) })}>
                  {[15, 30, 60, 120, 240, 0].map((m) => (
                    <option key={m} value={m}>
                      {t(`settings.newSessionAfter.${m}`, { chat: t('menu.chat'), newSession: t('menu.newSession') })}
                    </option>
                  ))}
                </Select>
              )}
            </SettingsRow>
            <SettingsRow
              label={t('settings.renewSessionAt')}
              note={
                <>
                  <span className="setting-line">{sourceAndWhen(t('settings.source.autoPush'), t('settings.when.now'))}</span>
                  <span className="setting-line">{t('settings.renewSessionAt.help')}</span>
                </>
              }
            >
              {(control) => (
                <Select {...control} width="setting" disabled={!!unreadable} value={settings.renewSessionAtTokens} onChange={(e) => onChange({ renewSessionAtTokens: Number(e.target.value) })}>
                  {[50000, 100000, 150000, 200000, 400000, 0].map((n) => (
                    <option key={n} value={n}>
                      {t(`settings.renewSessionAt.${n}`)}
                    </option>
                  ))}
                </Select>
              )}
            </SettingsRow>
            <SettingsRow label={t('settings.autoPush')} note={sourceAndWhen(t('settings.source.autoPush'), t('settings.when.now'))}>
              {(control) => <Checkbox {...control} disabled={!!unreadable} checked={settings.autoPush} onChange={(e) => onChange({ autoPush: e.target.checked })} />}
            </SettingsRow>
            <SettingsRow label={t('settings.tips')} note={`${t('settings.tips.hint')}. ${t('settings.when.now')}`}>
              {(control) => <Checkbox {...control} disabled={!!unreadable} checked={settings.tips} onChange={(e) => onChange({ tips: e.target.checked })} />}
            </SettingsRow>
          </>
        )}
      </SettingsGroup>
      {!settings && <LoadingView layout="rows" label={t('loading')} />}
    </>
  );
}
