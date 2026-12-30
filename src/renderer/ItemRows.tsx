import { TimelineTopic } from '@ceo-of-agents/design-system';
import type { WaitingItem } from '../shared/types';
import { dueLabel, itemTitle } from './panel-logic';

interface Props {
  items: readonly WaitingItem[];
  /** The attribute that carries each row's code: says which list the row is of. */
  rowAttr: 'data-stream-item' | 'data-group-item';
  /** The id of the heading that names the list. */
  labelledBy?: string;
  onOpen(code: string): void;
}

/** Waiting items as short rows (title and due date): in the stream view and in the detail of a group. */
export function ItemRows({ items, rowAttr, labelledBy, onOpen }: Props) {
  return (
    <ul className="ds-timeline-topics stream-view__rows" aria-labelledby={labelledBy}>
      {items.map((i) => (
        <TimelineTopic key={i.code} {...{ [rowAttr]: i.code }} title={itemTitle(i)} dateRange={dueLabel(i.due) || undefined} onClick={() => onOpen(i.code)} />
      ))}
    </ul>
  );
}
