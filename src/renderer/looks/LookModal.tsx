import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ChangeLookModal, lookNames, type ChangeLookLabels, type CropValue, type LookName, type LookTabId, type LookValue } from '@ceo-of-agents/design-system';
import { PICKER_ICON_NAMES, canonicalIconName, isFormattingIcon, searchIcons, suggestedIcons } from '../../shared/look-icons';
import { colourToStore, glyphOn, hueHint, normaliseHex, parseColour, SWATCHES, sameEntry, type LookEntry, type LookSlot, type LookTarget } from '../../shared/looks';
import { contrastText, hueHintText } from '../../shared/look-texts';
import { t } from '../../shared/strings';
import { api } from '../api';
import { LookIcon } from '../look-icon';
import { MAX_ZOOM, isSmallPicture } from './crop';
import { exportCropPng, type DecodedImage } from './look-image';
import { usePictureSource } from './picture-source';
import { saveLookChange, type SaveOutcome } from './save-look';

/** The draft: what the entry would be. A missing icon or colour is the role default. */
interface Draft {
  icon?: string;
  colour?: string;
  picture: boolean;
}

/** The picture being cropped: the decoded source and the crop. Exported to a PNG on Save. */
interface CropSession {
  image: DecodedImage;
  crop: CropValue;
}

const toDraft = (e: LookEntry | null): Draft => ({ icon: e?.icon, colour: e?.colour, picture: e?.picture === true });
const toEntry = (d: Draft): LookEntry => ({ ...(d.icon !== undefined ? { icon: d.icon } : {}), ...(d.colour !== undefined ? { colour: d.colour } : {}), ...(d.picture ? { picture: true } : {}) });

/** The tab that matches the current look. */
export function initialTab(entry: LookEntry | null): LookTabId {
  if (entry?.picture === true) return 'picture';
  if (entry?.colour !== undefined && entry.icon === undefined) return 'colour';
  return 'icon';
}

const isLookName = (name: string): name is LookName => (lookNames as readonly string[]).includes(name);

/** A stored colour (a swatch name, a reserved name or a hex code) as the design system's value: a named look, or a custom colour. */
function colourValue(colour: string): Pick<LookValue, 'look' | 'color'> {
  const name = colour.trim().toLowerCase();
  if (isLookName(name)) return { look: name };
  return { color: parseColour(colour) ?? SWATCHES[0].hex };
}

/** The colour a stored colour is drawn in: a named look is the design system's own tint (the preview, the swatch and every avatar use it), a custom code is itself. Falls back to the swatch's code when the token is not there. */
function shownColour(colour: string): string | null {
  const name = colour.trim().toLowerCase();
  if (isLookName(name) && typeof document !== 'undefined') {
    const token = normaliseHex(getComputedStyle(document.documentElement).getPropertyValue(`--color-look-${name}-bg`));
    if (token) return token;
  }
  return parseColour(colour);
}

const LOOK_NAME_LABELS = Object.fromEntries(lookNames.map((n) => [n, t(`looks.colour.name.${n}`)])) as Record<LookName, string>;

const drawIcon = (name: string, size: number, className?: string): ReactNode => <LookIcon name={name} size={size} className={className} />;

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
  renderIcon?: (name: string, size: 12 | 16 | 20, className?: string) => ReactNode;
}

/** The change-look dialog: the design system's `ChangeLookModal` fed with the app's draft, save flow and picture handling. */
export function LookModal({ orgId, target, displayName, slot, onClose, onSaved, renderIcon = drawIcon }: LookModalProps) {
  const kind = target.kind === 'department' ? 'department' : target.kind === 'ceo' ? 'person' : 'cos';
  const circle = target.kind !== 'department';
  const [baseline, setBaseline] = useState<LookEntry | null>(slot.entry);
  const [draft, setDraft] = useState<Draft>(() => toDraft(slot.entry));
  const [tab, setTab] = useState<LookTabId>(() => initialTab(slot.entry));
  const [iconQuery, setIconQuery] = useState('');
  const [resetting, setResetting] = useState(false);
  const [session, setSession] = useState<CropSession | null>(null);
  const [removePic, setRemovePic] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<LookEntry | null | undefined>(undefined);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [existingUrl, setExistingUrl] = useState<string | null>(null);
  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const def = slot.roleDefault;
  const fill = shownColour(draft.colour ?? def.colour) ?? shownColour(def.colour) ?? SWATCHES[0].hex;
  const [hexText, setHexText] = useState(fill);
  const hexInvalid = normaliseHex(hexText) === null;
  // The colour changed from outside the field (a swatch, the wheel): follow it. A half-typed code stays until it is valid.
  useEffect(() => {
    if (normaliseHex(hexText) !== fill) setHexText(fill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fill]);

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

  const source = usePictureSource(orgId, (image) => {
    setSession({ image, crop: { zoom: 1, x: 0.5, y: 0.5 } });
    setRemovePic(false);
    edit({ picture: true });
  });

  const icon = draft.icon !== undefined ? (canonicalIconName(draft.icon) ?? draft.icon) : (def.icon ?? undefined);
  const entry = toEntry(draft);
  const fileExists = slot.picture.exists && !removePic && !resetting;
  const hasPicture = !!session || fileExists;
  const pictureUrl = draft.picture ? (session ? cropUrl : fileExists ? existingUrl : null) : null;
  const changed = resetting ? slot.entry !== null || slot.picture.exists : !sameEntry(entry, baseline) || !!session || removePic;
  const canSave = changed && !hexInvalid && !saving && conflict === undefined;

  const value: LookValue = { ...colourValue(draft.colour ?? def.colour), ...(icon !== undefined ? { icon } : {}), ...(pictureUrl ? { picture: pictureUrl } : {}) };
  const glyph = glyphOn(fill);
  const hint = hueHint(fill);

  const iconLists = useMemo(() => ({ suggested: suggestedIcons(def.icon), all: [...PICKER_ICON_NAMES] }), [def.icon]);
  // The app's own search (synonyms, no star or sparkle icons); the "Suggested" row hides while a search is typed.
  const iconSearch = (query: string, names: readonly string[]): readonly string[] => {
    if (!query) return names;
    if (names === iconLists.suggested) return [];
    return searchIcons(query).filter((n) => !isFormattingIcon(n));
  };

  const labels: ChangeLookLabels = {
    title: t('looks.modal.title', { name: displayName }),
    close: t('looks.modal.close'),
    preview: t('looks.modal.preview'),
    sample: t('looks.modal.sample'),
    tabsLabel: t('looks.modal.tabs'),
    tabs: { icon: t('looks.modal.tab.icon'), colour: t('looks.modal.tab.colour'), picture: t('looks.modal.tab.picture') },
    searchIcons: t('looks.icon.search'),
    suggested: t('looks.icon.suggested'),
    allIcons: t('looks.icon.all'),
    noIcon: t('looks.icon.empty', { query: '{query}' }),
    loadingIcons: t('looks.icon.loading'),
    colour: t('looks.colour.swatches'),
    lookNames: LOOK_NAME_LABELS,
    custom: t('looks.colour.custom'),
    colourCode: t('looks.colour.hex'),
    colourError: t('looks.colour.hexError'),
    contrast: contrastText(glyph.contrast),
    confusing: hint ? hueHintText(hint) : undefined,
    privacy: t('looks.picture.privacy'),
    dropHere: t('looks.picture.drop'),
    choosePicture: t('looks.picture.choose'),
    usePicture: t('looks.picture.use'),
    removePicture: t('looks.picture.remove'),
    resetDefault: t('looks.modal.reset'),
    resetNote: t('looks.reset.picture'),
    cancel: t('looks.modal.cancel'),
    save: t('looks.modal.save'),
    saving: t('looks.modal.saving'),
    conflictTitle: t('looks.conflict.title'),
    conflict: t('looks.conflict'),
    keepMine: t('looks.conflict.keep'),
    useNew: t('looks.conflict.useNew'),
    hueSaturation: t('looks.colour.wheel'),
    lightness: t('looks.colour.lightness'),
    cropFrame: t('looks.picture.crop'),
    cropHint: t('looks.picture.cropHint'),
    zoom: t('looks.picture.zoom'),
    smallPicture: t('looks.picture.small'),
  };

  const reset = () => {
    setDraft({ picture: false });
    setResetting(true);
    setSession(null);
    setRemovePic(false);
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

  // The package's colour controls send a look name or a custom colour; only a real change is a draft edit.
  const onChange = (next: LookValue) => {
    if (next.look !== undefined && next.look !== value.look) edit({ colour: next.look });
    else if (next.color !== undefined && next.color !== value.color) {
      const store = colourToStore(next.color);
      if (store) edit({ colour: store });
    }
  };
  const onHexChange = (text: string) => {
    setHexText(text);
    const n = normaliseHex(text);
    // The code of the colour already chosen (a named look's shown colour) is no change: keep the name.
    if (n && n === fill) return;
    const store = n ? colourToStore(n) : null;
    if (store) edit({ colour: store });
  };

  // The dialog's drop zone has no drop handler of its own: a file dropped anywhere on the dialog, on the Picture tab, is the picture.
  const onDragOver = (e: DragEvent) => { if (tab === 'picture') e.preventDefault(); };
  const onDrop = (e: DragEvent) => { if (tab === 'picture') void source.drop(e); };

  return (
    <div hidden onDragOver={onDragOver} onDrop={onDrop}>
      <ChangeLookModal
        open
        onClose={onClose}
        name={displayName}
        kind={kind}
        value={value}
        onChange={onChange}
        tab={tab}
        onTabChange={setTab}
        labels={labels}
        icons={iconLists}
        renderIcon={renderIcon}
        iconSearch={iconSearch}
        onIconChange={(name) => edit({ icon: name, picture: false })}
        iconQuery={iconQuery}
        onIconQueryChange={setIconQuery}
        hex={hexText}
        onHexChange={onHexChange}
        hexInvalid={hexInvalid}
        onColourChange={() => undefined}
        crop={session ? {
          src: session.image.url,
          zoom: session.crop.zoom,
          x: session.crop.x,
          y: session.crop.y,
          maxZoom: MAX_ZOOM,
          imageWidth: session.image.width,
          imageHeight: session.image.height,
          circle,
          small: isSmallPicture(session.image.width, session.image.height),
          onCropChange: (crop) => setSession((s) => (s ? { ...s, crop } : s)),
        } : undefined}
        pictureError={source.error ? t(`looks.picture.error.${source.error}`) : undefined}
        hasPicture={hasPicture}
        onChoosePicture={() => void source.choose()}
        onUsePicture={fileExists && !draft.picture && !session ? () => edit({ picture: true }) : undefined}
        onRemovePicture={() => { source.clearError(); setSession(null); if (slot.picture.exists) setRemovePic(true); edit({ picture: false }); }}
        conflict={conflict !== undefined}
        onKeepMine={() => void run(true)}
        onUseNew={useNew}
        saveError={saveError ? t(saveError) : undefined}
        canSave={canSave}
        saving={saving}
        onSave={() => void run(false)}
        onReset={reset}
      />
    </div>
  );
}
