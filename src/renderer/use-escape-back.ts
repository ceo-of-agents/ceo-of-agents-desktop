import { useEffect, useRef } from 'react';

/** Escape goes back to the list. A menu or dialog stops it before the document; a view's own listener on the window comes after. */
export function useEscapeBack(onBack: () => void) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as Element).closest?.('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      e.preventDefault();
      back.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
