import { useId, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from 'react';
import { Dialog } from '@ceo-of-agents/design-system';
import type { OrgId, WaitingItem } from '../shared/types';
import { t, tn } from '../shared/strings';
import { ItemRows } from './ItemRows';
import { InlineBody } from './Markdown';
import { childrenOf, itemTitle, whenLabel } from './panel-logic';
import { pendingStore } from './pending-send';

interface Props {
  orgId: OrgId;
  /** The `{wait}` heading shown; null when the detail is closed. */
  group: WaitingItem | null;
  /** The org's waiting items (parsed ones only). */
  items: WaitingItem[];
  onOpenChild(code: string): void;
  onClose(): void;
  /** Where focus goes on close when what opened the detail is gone. */
  fallbackFocus?: RefObject<HTMLElement | null>;
}

/** A `{wait}` group heading on its own: what it says and the items still to answer. */
export function GroupDetail({ orgId, group, items, onOpenChild, onClose, fallbackFocus }: Props) {
  // The last group shown stays drawn while the dialog leaves.
  const last = useRef(group);
  if (group) last.current = group;
  const shown = group ?? last.current;

  const version = useSyncExternalStore(pendingStore.subscribe, pendingStore.version, pendingStore.version);
  const rows = useMemo(() => {
    if (!shown) return [];
    const answered = new Set(pendingStore.list(orgId).map((x) => x.code));
    return childrenOf(items, shown.code).filter((i) => !answered.has(i.code));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the store's change signal
  }, [orgId, items, shown, version]);

  // A row that had the focus can go (answered, or gone from the hq): the dialog takes the focus, so Escape still closes it.
  const dialog = useRef<HTMLDivElement>(null);
  const open = !!group;
  useLayoutEffect(() => {
    if (open && document.activeElement === document.body) dialog.current?.focus();
  }, [open, rows]);

  const headingId = useId();
  if (!shown) return null;
  const when = whenLabel(shown);
  return (
    <Dialog ref={dialog} open={open} onClose={onClose} title={itemTitle(shown)} closeLabel={t('waiting.group.close')} fallbackFocus={fallbackFocus}>
      <div className="group-detail">
        {when && <p className="group-detail__when">{when}</p>}
        {shown.title && shown.text && (
          <p className="group-detail__text">
            <InlineBody text={shown.text} />
          </p>
        )}
        {rows.length > 0 ? (
          <div className="group-detail__items">
            <h3 className="group-detail__heading" id={headingId}>{tn('waiting.group', rows.length)}</h3>
            <ItemRows items={rows} rowAttr="data-group-item" labelledBy={headingId} onOpen={onOpenChild} />
          </div>
        ) : (
          <p className="group-detail__empty">{t('waiting.group.empty')}</p>
        )}
      </div>
    </Dialog>
  );
}
