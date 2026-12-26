// What the side area shows beside the chat, per org, in memory only (nothing is restored after a restart): a result or an answer's
// picture, the chosen tab, and whether the area is hidden. The panel's own hidden choice is never touched, so closing goes back to
// what was there before: the panel at its width, or hidden.
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import type { OrgId } from '../shared/types';
import { pictureButton } from './AnswerPictures';
import type { PictureAnswer } from './picture-store';
import type { PictureAddress, ResultAddress, ResultOpenOptions, ResultPanel } from './result-panel';

export type SideTarget =
  | { kind: 'result'; address: ResultAddress; about?: ResultOpenOptions['about'] }
  | ({ kind: 'picture'; author: string } & PictureAddress);

export interface SideOpen {
  target: SideTarget;
  tab: 'panel' | 'result';
  /** The top bar's button hid the area while this was open. */
  hidden: boolean;
  /** What was pressed, to give focus back to. */
  origin: HTMLElement | null;
  /** Opened from the keyboard and not yet focused: focus goes to the title. */
  wantsFocus: boolean;
  /** A document or a page over the whole window. Another target, and another org on screen, end it. */
  full: boolean;
}

export interface ResultSideState {
  /** What the org on screen has open, or null. */
  open: SideOpen | null;
  panel: ResultPanel;
  /** Forgets it and gives focus back to what opened it (`fallback` when that is gone). */
  close(fallback: () => void): void;
  setTab(tab: SideOpen['tab']): void;
  toggleHidden(): void;
  setFull(full: boolean): void;
  /** Shows the usual panel in the area (the CEO node of the org chart). */
  showPanel(): void;
  focused(): void;
  /** Another picture of the same answer, or the same one once its live text became an entry. */
  showPicture(at: PictureAnswer, key: string): void;
}

/** The card or the tile of what was shown, when the element pressed is gone. */
function placeOf(target: SideTarget): HTMLElement | null {
  if (target.kind === 'picture') return pictureButton(target.at, target.key);
  const row = document.querySelector(`[data-entry-id="${CSS.escape(target.address.entryId)}"]`);
  return row?.querySelector<HTMLElement>(`.result-slot[data-result="${target.address.n}"] .ds-result-card__open`) ?? null;
}

export function useResultSide(orgId: OrgId | null): ResultSideState {
  const [all, setAll] = useState<Record<OrgId, SideOpen | null>>({});
  const open = (orgId && all[orgId]) || null;

  const patch = useCallback(
    (change: (now: SideOpen) => SideOpen) => {
      if (!orgId) return;
      setAll((a) => {
        const now = a[orgId];
        if (!now) return a;
        const next = change(now);
        return next === now ? a : { ...a, [orgId]: next };
      });
    },
    [orgId],
  );
  const put = useCallback((org: OrgId, target: SideTarget, options: { fromKeyboard: boolean; origin: HTMLElement | null }) => {
    setAll((a) => ({ ...a, [org]: { target, tab: 'result', hidden: false, origin: options.origin, wantsFocus: options.fromKeyboard, full: false } }));
  }, []);

  const current = open?.target.kind === 'result' ? open.target.address : null;
  const currentPicture = open?.target.kind === 'picture' ? open.target : null;
  const panel = useMemo<ResultPanel>(
    () => ({
      open: (address, options) => put(address.orgId, { kind: 'result', address, about: options.about }, options),
      openPicture: (picture, options) => put(picture.at.orgId, { kind: 'picture', at: picture.at, key: picture.key, author: options.author }, options),
      current,
      currentPicture,
    }),
    [put, current, currentPicture],
  );

  const close = useCallback(
    (fallback: () => void) => {
      if (!orgId || !open) return;
      const { origin, target } = open;
      setAll((a) => ({ ...a, [orgId]: null }));
      requestAnimationFrame(() => {
        const to = origin?.isConnected && origin !== document.body ? origin : placeOf(target);
        if (to) to.focus();
        else fallback();
      });
    },
    [orgId, open],
  );
  const setTab = useCallback((tab: SideOpen['tab']) => patch((o) => ({ ...o, tab })), [patch]);
  const setFull = useCallback((full: boolean) => patch((o) => (o.full === full ? o : { ...o, full })), [patch]);
  // Leaving the org ends its full screen: coming back shows the panel.
  useLayoutEffect(
    () => () => {
      if (orgId) setAll((a) => (a[orgId]?.full ? { ...a, [orgId]: { ...a[orgId]!, full: false } } : a));
    },
    [orgId],
  );
  const toggleHidden = useCallback(() => patch((o) => ({ ...o, hidden: !o.hidden })), [patch]);
  const showPanel = useCallback(() => patch((o) => ({ ...o, tab: 'panel', hidden: false })), [patch]);
  const focused = useCallback(() => patch((o) => (o.wantsFocus ? { ...o, wantsFocus: false } : o)), [patch]);
  const showPicture = useCallback(
    (at: PictureAnswer, key: string) =>
      patch((o) => (o.target.kind !== 'picture' || (o.target.key === key && o.target.at.entryId === at.entryId) ? o : { ...o, target: { ...o.target, at, key } })),
    [patch],
  );

  return { open, panel, close, setTab, setFull, toggleHidden, showPanel, focused, showPicture };
}
