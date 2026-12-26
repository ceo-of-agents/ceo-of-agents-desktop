// Who opens a result beside the chat. The cards and the result links call `open`; whatever shows the result provides this context.
// Without a provider nothing opens.
import { createContext, useContext } from 'react';
import type { OrgId, ThreadId } from '../shared/types';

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
}

export interface ResultPanel {
  open(address: ResultAddress, options: ResultOpenOptions): void;
  /** The result shown now, or null. */
  current: ResultAddress | null;
}

export const ResultPanelContext = createContext<ResultPanel>({ open: () => undefined, current: null });

export const useResultPanel = (): ResultPanel => useContext(ResultPanelContext);

export const sameResult = (a: ResultAddress | null, b: ResultAddress): boolean => !!a && a.orgId === b.orgId && a.threadId === b.threadId && a.entryId === b.entryId && a.n === b.n;
