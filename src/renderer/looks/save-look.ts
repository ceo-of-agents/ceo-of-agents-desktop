// The one place the modal writes: picture first, then the entry (or the reset). A future "the app also sends the change" option goes here.
import type { LookEntry, LookTarget } from '../../shared/looks';
import type { CoaApi } from '../../shared/types';

export type LookApi = Pick<CoaApi, 'saveLook' | 'resetLook' | 'savePicture' | 'removePicture'>;

export interface SaveRequest {
  orgId: string;
  target: LookTarget;
  /** Reset to default: removes the entry and deletes the picture. */
  reset: boolean;
  /** The entry to store (ignored on reset). */
  entry: LookEntry;
  /** The entry the editor started from (`LookSlot.entry`). */
  expected: LookEntry | null;
  /** Keep mine after a conflict. */
  force?: boolean;
  /** A new 256 x 256 PNG, base64, to write before the entry. */
  newPicture?: string | null;
  /** Delete the picture file (the user pressed Remove picture). */
  removePicture?: boolean;
}

export type PictureWriteError = 'tooLarge' | 'unsupported' | 'notAFile' | 'writeFailed';
export type EntryWriteError = 'invalidEntry' | 'unknownTarget' | 'fileProblem' | 'tooLarge' | 'writeFailed';

export type SaveOutcome =
  | { ok: true }
  | { ok: false; reason: 'conflict'; current: LookEntry | null }
  | { ok: false; reason: 'picture'; error: PictureWriteError }
  | { ok: false; reason: 'entry'; error: EntryWriteError };

export async function saveLookChange(api: LookApi, req: SaveRequest): Promise<SaveOutcome> {
  const opts = { expected: req.expected, force: req.force };
  try {
    if (req.reset) return fromResult(await api.resetLook(req.orgId, req.target, opts));
    if (req.newPicture) {
      const w = await api.savePicture(req.orgId, req.target, req.newPicture);
      if (!w.ok) return { ok: false, reason: 'picture', error: w.error };
    } else if (req.removePicture) {
      const r = await api.removePicture(req.orgId, req.target);
      if (!r.ok) return { ok: false, reason: 'picture', error: 'writeFailed' };
    }
    return fromResult(await api.saveLook(req.orgId, req.target, req.entry, opts));
  } catch {
    return { ok: false, reason: 'entry', error: 'writeFailed' };
  }
}

function fromResult(r: Awaited<ReturnType<LookApi['saveLook']>>): SaveOutcome {
  if (r.ok) return { ok: true };
  if (r.error === 'conflict') return { ok: false, reason: 'conflict', current: r.current };
  return { ok: false, reason: 'entry', error: r.error };
}
