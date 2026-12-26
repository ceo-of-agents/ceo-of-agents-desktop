// Who opens beside the chat. The cards and the result links call `open`, a picture's tile and its name `openPicture`; whatever shows
// them (`ResultSide.tsx`, state in `result-side-state.ts`) provides this context. Without a provider nothing opens.
import { createContext, useContext } from 'react';
import type { OrgId, ResultView, ThreadId } from '../shared/types';
import type { PictureAnswer } from './picture-store';

/** One result of one answer, as the main process is asked for it: never a path. */
export interface ResultAddress {
  orgId: OrgId;
  threadId: ThreadId;
  entryId: string;
  /** 1-based, in document order. */
  n: number;
}

export interface ResultOpenOptions {
  /** Pressed with the keyboard: focus goes into what opens. With the mouse it stays where it is. */
  fromKeyboard: boolean;
  /** The button pressed, to give focus back to. */
  origin: HTMLElement | null;
  /** What the card already knows, so the header is right before the file is read. `src` is the link's path, for "seen". */
  about?: { view: ResultView; src: string; author: string };
}

/** The picture of an answer shown beside the chat: `key` is its `pictureKey`. */
export interface PictureAddress {
  at: PictureAnswer;
  key: string;
}

export interface ResultPanel {
  open(address: ResultAddress, options: ResultOpenOptions): void;
  /** The result shown now, or null. */
  current: ResultAddress | null;
  openPicture?(picture: PictureAddress, options: { fromKeyboard: boolean; origin: HTMLElement | null; author: string }): void;
  /** The picture shown now, or null. */
  currentPicture?: PictureAddress | null;
}

export const ResultPanelContext = createContext<ResultPanel>({ open: () => undefined, current: null });

export const useResultPanel = (): ResultPanel => useContext(ResultPanelContext);

export const sameResult = (a: ResultAddress | null, b: ResultAddress): boolean => !!a && a.orgId === b.orgId && a.threadId === b.threadId && a.entryId === b.entryId && a.n === b.n;
