import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { canonicalIconName } from '../../shared/look-icons';
import { firstLetter, glyphOn, initialsOf, parseColour, sameEntry, type LookEntry, type LookSlot, type LookTarget } from '../../shared/looks';
import { t } from '../../shared/strings';
import { api } from '../api';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { ColourTab } from './ColourTab';
import { renderLookIcon } from '../look-icon';
import type { RenderIcon } from './icon-render';
import { IconTab } from './IconTab';
import { exportCropPng } from './look-image';
import { LookTile } from './LookTile';
import { PictureTab, type CropSession } from './PictureTab';
import { saveLookChange, type SaveOutcome } from './save-look';

type TabId = 'icon' | 'colour' | 'picture';
const TABS: readonly TabId[] = ['icon', 'colour', 'picture'];
const PREVIEW_SIZES = [28, 24, 20] as const;

/** The draft: what the entry would be. A missing icon or colour is the role default. */
interface Draft {
  icon?: string;
  colour?: string;
  picture: boolean;
}

const toDraft = (e: LookEntry | null): Draft => ({ icon: e?.icon, colour: e?.colour, picture: e?.picture === true });
const toEntry = (d: Draft): LookEntry => ({ ...(d.icon !== undefined ? { icon: d.icon } : {}), ...(d.colour !== undefined ? { colour: d.colour } : {}), ...(d.picture ? { picture: true } : {}) });

/** The tab that matches the current look. */
export function initialTab(entry: LookEntry | null): TabId {
  if (entry?.picture === true) return 'picture';
  if (entry?.colour !== undefined && entry.icon === undefined) return 'colour';
  return 'icon';
}

export interface LookModalProps {
  orgId: string;
  target: LookTarget;
  /** The name shown in the title and used for the letters (a department's name, the CEO's or the chief of staff's). */
  displayName: string;
  slot: LookSlot;
  onClose(): void;
  /** Called after a successful save, before the modal closes: the caller shows the `looks.toast.saved` toast. */
  onSaved(): void;
  /** How an icon is drawn; defaults to the shared `LookIcon` loader. */
  renderIcon?: RenderIcon;
}

export function LookModal(props: LookModalProps) {
  return (
    <Modal open onClose={props.onClose} label={t('looks.modal.title', { name: props.displayName })}>
      <LookModalBody {...props} />
    </Modal>
  );
}

function LookModalBody({ orgId, target, displayName, slot, onClose, onSaved, renderIcon = renderLookIcon }: LookModalProps) {
  const circle = target.kind !== 'department';
  const [baseline, setBaseline] = useState<LookEntry | null>(slot.entry);
  const [draft, setDraft] = useState<Draft>(() => toDraft(slot.entry));
  const [tab, setTab] = useState<TabId>(() => initialTab(slot.entry));
  const [resetting, setResetting] = useState(false);
  const [session, setSession] = useState<CropSession | null>(null);
  const [removePic, setRemovePic] = useState(false);
  const [hexInvalid, setHexInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<LookEntry | null | undefined>(undefined);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [existingUrl, setExistingUrl] = useState<string | null>(null);
  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({ icon: null, colour: null, picture: null });
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // The first control to take the focus: the search field when the Icon tab opens first, else the open tab. (After the dialog's own focus move.)
  useEffect(() => {
    (tab === 'icon' ? searchRef.current : tabRefs.current[tab])?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The picture file already stored, for the preview.
  useEffect(() => {
    if (!slot.picture.valid) return;
    let off = false;
    void api().getLookPicture(orgId, target).then((url) => { if (!off) setExistingUrl(url); }).catch(() => undefined);
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, slot.picture.valid, slot.picture.stamp]);

  // The crop as a picture for the previews, a moment after the crop stops changing.
  useEffect(() => {
    if (!session) { setCropUrl(null); return; }
    const id = setTimeout(() => {
      try { setCropUrl(`data:image/png;base64,${exportCropPng(session.image, session.crop)}`); } catch { setCropUrl(null); }
    }, 120);
    return () => clearTimeout(id);
  }, [session]);

  const edit = (patch: Partial<Draft>) => {
    setResetting(false);
    setConflict(undefined);
    setSaveError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const def = slot.roleDefault;
  const icon = draft.icon !== undefined ? (canonicalIconName(draft.icon) ?? draft.icon) : def.icon;
  const fill = parseColour(draft.colour ?? def.colour) ?? parseColour(def.colour) ?? '#1E293B';
  const glyph = glyphOn(fill);
  const initials = circle ? firstLetter(displayName) : initialsOf(displayName);
  const entry = toEntry(draft);
  const fileExists = slot.picture.exists && !removePic && !resetting;
  const hasPicture = !!session || fileExists;
  const pictureUrl = draft.picture ? (session ? cropUrl : fileExists ? existingUrl : null) : null;
  const changed = resetting ? slot.entry !== null || slot.picture.exists : !sameEntry(entry, baseline) || !!session || removePic;
  const canSave = changed && !hexInvalid && !saving && conflict === undefined;

  const reset = () => {
    setDraft({ picture: false });
    setResetting(true);
    setSession(null);
    setRemovePic(false);
    setHexInvalid(false);
    setConflict(undefined);
    setSaveError(null);
  };

  const run = async (force: boolean) => {
    let newPicture: string | null = null;
    if (session && !resetting) {
      try { newPicture = exportCropPng(session.image, session.crop); } catch { setTab('picture'); setSaveError('looks.picture.error.decode'); return; }
    }
    setSaving(true);
    setSaveError(null);
    setConflict(undefined);
    const out: SaveOutcome = await saveLookChange(api(), { orgId, target, reset: resetting, entry, expected: baseline, force, newPicture, removePicture: removePic && !session });
    if (!alive.current) return;
    setSaving(false);
    if (out.ok) {
      onSaved();
      onClose();
    } else if (out.reason === 'conflict') setConflict(out.current);
    else if (out.reason === 'picture') setSaveError(out.error === 'writeFailed' ? 'looks.picture.error.writeFailed' : `looks.picture.error.${out.error}`);
    else setSaveError(out.error === 'invalidEntry' ? 'looks.save.invalidEntry' : out.error === 'fileProblem' ? 'looks.save.fileProblem' : out.error === 'writeFailed' ? 'looks.picture.error.writeFailed' : 'looks.save.failed');
  };

  const useNew = () => {
    const current = conflict ?? null;
    setBaseline(current);
    setDraft(toDraft(current));
    setSession(null);
    setRemovePic(false);
    setResetting(false);
    setConflict(undefined);
  };

  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setTab(TABS[next]);
    tabRefs.current[TABS[next]]?.focus();
  };

  const onHexInvalid = useCallback((v: boolean) => setHexInvalid(v), []);
  const tile = (size: number) => <LookTile size={size} circle={circle} fill={fill} glyphColour={glyph.colour} icon={icon} initials={initials} pictureUrl={pictureUrl} renderIcon={renderIcon} />;

  return (
    <div className="look-modal">
      <header className="look-head">
        <h2>{t('looks.modal.title', { name: displayName })}</h2>
        <button type="button" className="look-close" aria-label={t('looks.modal.close')} onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </header>
      <div className="look-cols">
        <section className="look-preview" aria-label={t('looks.modal.preview')}>
          <div className="look-preview-big" data-testid="look-preview">{tile(96)}</div>
          <div className="look-preview-sizes">
            {PREVIEW_SIZES.map((s) => (
              <span key={s} className="look-preview-size" data-testid={`look-preview-${s}`}>{tile(s)}</span>
            ))}
          </div>
          <div className="look-sample">
            {tile(24)}
            <div className="look-sample-text">
              <strong>{displayName}</strong>
              <span className="muted">{t('looks.modal.sample')}</span>
            </div>
          </div>
        </section>
        <section className="look-editor">
          <div className="look-tabs" role="tablist" aria-label={t('looks.modal.tabs')} onKeyDown={onTabKey}>
            {TABS.map((id) => (
              <button key={id} ref={(el) => { tabRefs.current[id] = el; }} type="button" role="tab" id={`look-tab-${id}`} aria-selected={tab === id} aria-controls={`look-panel-${id}`} tabIndex={tab === id ? 0 : -1} className="look-tab" onClick={() => setTab(id)}>
                {t(`looks.modal.tab.${id}`)}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`look-panel-${tab}`} aria-labelledby={`look-tab-${tab}`} className="look-panel">
            {tab === 'icon' && <IconTab roleIcon={def.icon} selected={icon} renderIcon={renderIcon} searchRef={searchRef} onSelect={(name) => edit({ icon: name, picture: false })} />}
            {tab === 'colour' && <ColourTab value={fill} onPick={(c) => edit({ colour: c })} onInvalid={onHexInvalid} />}
            {tab === 'picture' && (
              <PictureTab
                orgId={orgId}
                circle={circle}
                session={session}
                onSession={(s) => { setSession(s); setRemovePic(false); edit({ picture: true }); }}
                hasPicture={hasPicture}
                pictureOn={draft.picture}
                fileExists={fileExists}
                onUseExisting={() => edit({ picture: true })}
                onRemove={() => { setSession(null); if (slot.picture.exists) setRemovePic(true); edit({ picture: false }); }}
              />
            )}
          </div>
        </section>
      </div>
      {conflict !== undefined && (
        <div className="look-conflict" role="alert">
          <p>{t('looks.conflict')}</p>
          <div className="look-conflict-actions">
            <Button small onClick={() => void run(true)}>{t('looks.conflict.keep')}</Button>
            <Button small onClick={useNew}>{t('looks.conflict.useNew')}</Button>
          </div>
        </div>
      )}
      {saveError && <p className="look-error" role="alert">{t(saveError)}</p>}
      <footer className="look-foot">
        <div className="look-foot-left">
          <Button variant="quiet" onClick={reset} disabled={saving}>{t('looks.modal.reset')}</Button>
          {slot.picture.exists && <span className="look-reset-note muted">{t('looks.reset.picture')}</span>}
        </div>
        <div className="look-foot-right">
          <Button onClick={onClose}>{t('looks.modal.cancel')}</Button>
          <Button variant="primary" disabled={!canSave} loading={saving} loadingLabel={t('looks.modal.saving')} onClick={() => void run(false)}>{t('looks.modal.save')}</Button>
        </div>
      </footer>
    </div>
  );
}

