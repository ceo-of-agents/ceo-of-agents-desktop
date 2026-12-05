import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { t } from '../../shared/strings';
import { api } from '../api';
import { bytesToBase64, checkPictureBytes, displayRect, FRAME_PX, isSmallPicture, KEY_STEP_PX, KEY_ZOOM_STEP, MAX_ZOOM, MIN_ZOOM, panBy, zoomTo, type CropState } from './crop';
import { decodeImage, type DecodedImage } from './look-image';
import { Button } from '../ui/Button';

export type PictureError = 'notAFile' | 'tooLarge' | 'unsupported' | 'decode';

/** The picture being cropped: the decoded source and the crop. Exported to a PNG on Save. */
export interface CropSession {
  image: DecodedImage;
  crop: CropState;
}

function CropView({ session, circle, onCrop }: { session: CropSession; circle: boolean; onCrop(c: CropState): void }) {
  const { image, crop } = session;
  const frameRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const last = useRef<{ x: number; y: number } | null>(null);
  const pinch = useRef<number | null>(null);
  const cropRef = useRef(crop);
  cropRef.current = crop;
  const d = displayRect(image.width, image.height, crop);

  // A wheel (or a trackpad pinch, which arrives as ctrl + wheel) zooms; it needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.ctrlKey ? -e.deltaY * 0.01 : -e.deltaY * 0.002;
      onCrop(zoomTo(image.width, image.height, cropRef.current, cropRef.current.zoom + delta));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [image, onCrop]);

  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onDown = (e: PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no capture (tests) */ }
    last.current = { x: e.clientX, y: e.clientY };
    pinch.current = pointers.current.size === 2 ? dist() : null;
  };
  const onMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const now = dist();
      onCrop(zoomTo(image.width, image.height, cropRef.current, cropRef.current.zoom * (now / pinch.current)));
      pinch.current = now;
      return;
    }
    if (last.current && pointers.current.size === 1) {
      onCrop(panBy(image.width, image.height, cropRef.current, e.clientX - last.current.x, e.clientY - last.current.y));
      last.current = { x: e.clientX, y: e.clientY };
    }
  };
  const onUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
    last.current = pointers.current.size === 1 ? [...pointers.current.values()][0] : null;
  };
  const onKey = (e: KeyboardEvent) => {
    const move: Record<string, [number, number]> = { ArrowLeft: [-KEY_STEP_PX, 0], ArrowRight: [KEY_STEP_PX, 0], ArrowUp: [0, -KEY_STEP_PX], ArrowDown: [0, KEY_STEP_PX] };
    if (e.key in move) {
      e.preventDefault();
      onCrop(panBy(image.width, image.height, crop, move[e.key][0], move[e.key][1]));
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      onCrop(zoomTo(image.width, image.height, crop, crop.zoom + KEY_ZOOM_STEP));
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      onCrop(zoomTo(image.width, image.height, crop, crop.zoom - KEY_ZOOM_STEP));
    }
  };

  return (
    <div className="look-crop">
      <div
        ref={frameRef}
        className={`look-crop-frame${circle ? ' circle' : ''}`}
        style={{ width: FRAME_PX, height: FRAME_PX }}
        tabIndex={0}
        role="group"
        aria-label={t('looks.picture.crop')}
        aria-describedby="look-crop-hint"
        onKeyDown={onKey}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <img className="look-crop-img" src={image.url} alt="" draggable={false} style={{ left: d.left, top: d.top, width: d.width, height: d.height }} />
      </div>
      <label className="look-zoom">
        <span className="look-sub">{t('looks.picture.zoom')}</span>
        <input type="range" min={MIN_ZOOM} max={MAX_ZOOM} step={0.01} value={crop.zoom} aria-label={t('looks.picture.zoom')} aria-valuetext={`${crop.zoom.toFixed(1)}x`} onChange={(e) => onCrop(zoomTo(image.width, image.height, crop, Number(e.target.value)))} />
      </label>
      <p id="look-crop-hint" className="look-crop-hint muted">{t('looks.picture.cropHint')}</p>
    </div>
  );
}

/** Choose or drop a picture, crop it, remove it. All state is the modal's; nothing is written here. */
export function PictureTab({
  orgId,
  circle,
  session,
  onSession,
  hasPicture,
  pictureOn,
  fileExists,
  onUseExisting,
  onRemove,
}: {
  orgId: string;
  circle: boolean;
  session: CropSession | null;
  onSession(s: CropSession): void;
  /** There is a picture to remove: a file, or a crop waiting to be saved. */
  hasPicture: boolean;
  pictureOn: boolean;
  /** A picture file exists (not removed in this draft) but the draft does not use it. */
  fileExists: boolean;
  onUseExisting(): void;
  onRemove(): void;
}) {
  const [error, setError] = useState<PictureError | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = async (mediaType: string, base64: string) => {
    try {
      const image = await decodeImage(`data:${mediaType};base64,${base64}`);
      if (!alive.current) return;
      setError(null);
      onSession({ image, crop: { zoom: MIN_ZOOM, cx: image.width / 2, cy: image.height / 2 } });
    } catch {
      if (alive.current) setError('decode');
    }
  };
  const choose = async () => {
    setBusy(true);
    setError(null);
    try {
      const pick = await api().pickPictureSource(orgId);
      if (!alive.current || !pick) return;
      if (!pick.ok) setError(pick.error === 'writeFailed' ? 'decode' : pick.error);
      else await load(pick.mediaType, pick.data);
    } catch {
      if (alive.current) setError('decode');
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const item = e.dataTransfer.items?.[0] as (DataTransferItem & { webkitGetAsEntry?: () => { isFile: boolean } | null }) | undefined;
    const file = e.dataTransfer.files?.[0];
    if (!file || (item?.webkitGetAsEntry && item.webkitGetAsEntry()?.isFile === false)) {
      setError('notAFile');
      return;
    }
    setError(null);
    if (file.size > 10 * 1024 * 1024) {
      setError('tooLarge');
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const check = checkPictureBytes(bytes, file.size);
      if (!check.ok) setError(check.error);
      else await load(check.mediaType, bytesToBase64(bytes));
    } catch {
      if (alive.current) setError('decode');
    }
  };

  return (
    <div className="look-tab-body">
      <p className="look-privacy" role="note">{t('looks.picture.privacy')}</p>
      {session ? (
        <>
          <CropView session={session} circle={circle} onCrop={(crop) => onSession({ ...session, crop })} />
          {isSmallPicture(session.image.width, session.image.height) && <p className="look-small muted">{t('looks.picture.small')}</p>}
        </>
      ) : (
        <div
          className={`look-drop${over ? ' over' : ''}`}
          data-testid="look-drop"
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <span className="muted">{t('looks.picture.drop')}</span>
        </div>
      )}
      {error && <p className="look-error" role="alert">{t(`looks.picture.error.${error}`)}</p>}
      <div className="look-picture-actions">
        <Button small onClick={choose} disabled={busy}>{t('looks.picture.choose')}</Button>
        {fileExists && !pictureOn && !session && <Button small onClick={onUseExisting}>{t('looks.picture.use')}</Button>}
        {hasPicture && <Button small variant="quiet" onClick={() => { setError(null); onRemove(); }}>{t('looks.picture.remove')}</Button>}
      </div>
    </div>
  );
}
