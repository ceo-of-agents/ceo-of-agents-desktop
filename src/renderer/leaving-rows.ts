import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { mergeLeaving, type LeavingRow } from './panel-logic';

/** The longest a card that left stays if it never reports that its slot closed (the card normally says so itself). */
const LEAVE_FALLBACK_MS = 1000;

/** Rows of a list whose removed items stay while their card collapses out (marked `leaving`); `done(key)` drops one once its slot has closed. */
export function useLeavingRows<T>(items: T[], keyOf: (x: T) => string): [LeavingRow<T>[], (key: string) => void] {
  const [rows, setRows] = useState<LeavingRow<T>[]>(() => mergeLeaving([], items, keyOf));
  const merged = useMemo(() => mergeLeaving(rows, items, keyOf), [rows, items, keyOf]);
  useLayoutEffect(() => {
    if (merged.length !== rows.length || merged.some((r, i) => r.key !== rows[i].key || r.leaving !== rows[i].leaving || r.item !== rows[i].item)) setRows(merged);
    if (!merged.some((r) => r.leaving)) return;
    const id = setTimeout(() => setRows((cur) => cur.filter((r) => !r.leaving)), LEAVE_FALLBACK_MS);
    return () => clearTimeout(id);
  }, [merged, rows]);
  const done = useCallback((key: string) => setRows((cur) => cur.filter((r) => r.key !== key || !r.leaving)), []);
  return [merged, done];
}
