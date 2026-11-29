import { useEffect, useRef } from 'react';
import { t } from '../shared/strings';
import type { WaitingItem } from '../shared/types';
import { childCountOf } from './focus-logic';
import { X } from './icons';
import { resolveItemCode } from './item-codes';
import { SlideContent } from './WaitingFocus';
import { Modal } from './ui/Modal';

/**
 * One pending item on its own, read-only, in a dialog: its full text, and for a decision its whole card (context, options, recommendation).
 * Opened by a click on a card of the side panel or on a code in the chat. A code that is no longer pending says so, in the same dialog.
 * Mount it when the user opens an item; `open` false lets it animate out. Escape, the button and a backdrop click close it, and focus goes back to where it was.
 */
export function WaitingItemView({ code, items, open, onClose }: { code: string; items: WaitingItem[]; open: boolean; onClose(): void }) {
  const found = resolveItemCode(code, items);
  // Where the user was. `useFocusTrap` also gives focus back, but React puts it on the dialog's button again in the same commit
  // (it restores the focus it saw before the commit), so the opener is focused once more after the commit.
  // Captured each time `open` turns true (the view can stay mounted and open again from another element).
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  wasOpen.current = open;
  useEffect(() => {
    if (open) return;
    const id = setTimeout(() => {
      const opener = openerRef.current;
      if (opener?.isConnected) opener.focus();
    }, 0);
    return () => clearTimeout(id);
  }, [open]);
  return (
    <Modal open={open} onClose={onClose} label={code}>
      <div className="iv-head">
        <h2 className="wiv-title">{code}</h2>
        <button className="icon-btn" aria-label={t('waiting.item.close')} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="wiv-body">
        {found.kind === 'item' ? (
          <>
            <SlideContent item={found.item} childCount={childCountOf(items, found.item.code)} />
            <p className="muted small wiv-note">{t('waiting.item.readOnly')}</p>
          </>
        ) : (
          <p className="muted wiv-missing" role="status">
            {t('waiting.item.missing', { code })}
          </p>
        )}
      </div>
    </Modal>
  );
}
