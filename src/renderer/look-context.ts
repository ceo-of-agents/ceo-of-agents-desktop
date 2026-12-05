// What a look avatar needs from the app: the org (to fetch pictures) and the one `openLook` that opens the look modal.
import { createContext, useContext } from 'react';
import type { LookTarget } from '../shared/looks';

export interface LooksContextValue {
  /** The active org, for pictures; null: pictures are not fetched and avatars draw their icon or initials. */
  orgId: string | null;
  /** Opens the look modal for a target. Null: avatars are not clickable (no app around them, as in a test). */
  openLook: ((target: LookTarget) => void) | null;
}

export const LooksContext = createContext<LooksContextValue>({ orgId: null, openLook: null });
export const useLooksContext = (): LooksContextValue => useContext(LooksContext);
