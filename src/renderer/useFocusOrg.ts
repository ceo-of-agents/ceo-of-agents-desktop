import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { OrgId, WaitingItem } from '../shared/types';
import { startCodeFor } from './focus-logic';
import { pendingStore } from './pending-send';

/**
 * Which org the "Waiting on you" focus view is open for, null when closed. The view is closed whenever
 * the active org changes, by any path, so coming back to an org never reopens it unprompted.
 */
export function useFocusOrg(orgId: OrgId | null): [OrgId | null, Dispatch<SetStateAction<OrgId | null>>] {
  const [focusOrg, setFocusOrg] = useState<OrgId | null>(null);
  useEffect(() => {
    setFocusOrg(null);
  }, [orgId]);
  return [focusOrg, setFocusOrg];
}

/**
 * The one way in to the focus view, for every entry path (header button, menu, org chart CEO node, a card click, a code in the chat).
 * `openFocus()` opens where the view was; `openFocus(code)` starts on that item (a new nonce makes a view that is still on screen
 * jump to it too) and, when the code is no longer pending, opens nothing and calls `onMissing(code, title)` (`title` is the link text when a title link was used).
 */
export function useFocusView(orgId: OrgId | null, items: WaitingItem[], onMissing: (code: string, title?: string) => void) {
  const [focusOrg, setFocusOrg] = useFocusOrg(orgId);
  const [focusStart, setFocusStart] = useState<{ orgId: OrgId; code: string; nonce: number } | null>(null);
  const nonce = useRef(0);
  const openFocus = useCallback(
    (code?: string, title?: string) => {
      if (!orgId) return;
      if (code === undefined) {
        setFocusStart(null);
        setFocusOrg(orgId);
        return;
      }
      const start = startCodeFor(items, new Set(pendingStore.list(orgId).map((x) => x.code)), code);
      if (start === null) {
        onMissing(code, title);
        return;
      }
      setFocusStart({ orgId, code: start, nonce: ++nonce.current });
      setFocusOrg(orgId);
    },
    [orgId, items, onMissing, setFocusOrg],
  );
  const closeFocus = useCallback(() => setFocusOrg(null), [setFocusOrg]);
  return { focusOrg, focusStart: focusStart?.orgId === orgId ? focusStart : null, openFocus, closeFocus };
}
