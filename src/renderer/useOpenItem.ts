import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrgId, WaitingItem } from '../shared/types';
import { asksTheCeo } from '../shared/waiting';

interface Options {
  orgId: OrgId | null;
  /** The org's waiting items (parsed ones only). */
  items: WaitingItem[];
  openFocus(code: string, title?: string): void;
}

/**
 * The one way in to an item, for cards, codes and title links in the chat and the rows of a stream. An item opens in the focus view.
 * A `{wait}` group heading asks nothing: it opens its own detail (`GroupDetail`), whose code is `groupCode`.
 */
export function useOpenItem(options: Options) {
  const { orgId, items, openFocus } = options;
  const [detail, setDetail] = useState<{ orgId: OrgId; code: string } | null>(null);
  // Read when an item is opened, so the callback stays as stable as `openFocus`.
  const latest = useRef(options);
  latest.current = options;

  const openItem = useCallback(
    (code: string, title?: string) => {
      const { orgId, items } = latest.current;
      const item = items.find((i) => i.code === code);
      if (!orgId || !item || asksTheCeo(item)) return openFocus(code, title);
      setDetail({ orgId, code });
    },
    [openFocus],
  );

  // The detail goes with its group, and on any org change.
  const groupCode = detail && detail.orgId === orgId && items.some((i) => i.code === detail.code && !asksTheCeo(i)) ? detail.code : null;
  useEffect(() => {
    if (detail && groupCode === null) setDetail(null);
  }, [detail, groupCode]);
  const closeGroup = useCallback(() => setDetail(null), []);

  // An item picked in the detail opens once the dialog has closed and given the focus back to what opened it: the focus view
  // then returns it there too. (React runs every effect's cleanup of a commit before the effects, the dialog's before this one.)
  const [next, setNext] = useState<string | null>(null);
  const openChild = useCallback((code: string) => {
    setDetail(null);
    setNext(code);
  }, []);
  useEffect(() => {
    if (next === null) return;
    setNext(null);
    openItem(next);
  }, [next, openItem]);

  return { openItem, groupCode, openChild, closeGroup };
}
