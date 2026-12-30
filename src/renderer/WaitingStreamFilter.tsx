// The stream chips over the cards of "Waiting on you", and the line that says what they hide.
import { useRef } from 'react';
import { FilterStatus, StreamFilter } from '@ceo-of-agents/design-system';
import { t, tn } from '../shared/strings';
import { NO_STREAM, type StreamColors, type StreamFilterView } from './waiting-streams-logic';

function hiddenText({ hidden, hiddenUrgent, hidesUnread }: StreamFilterView): string {
  if (hidden === 0) return hidesUnread ? t('waiting.hidden.unread') : '';
  const count = tn('waiting.hidden.count', hidden);
  return hiddenUrgent > 0 ? t('waiting.hidden.lineUrgent', { hidden: count, urgent: tn('waiting.hidden.urgent', hiddenUrgent) }) : t('waiting.hidden.line', { hidden: count });
}

interface Props {
  view: StreamFilterView;
  colors: StreamColors;
  onSelectedChange(next: string[]): void;
}

export function WaitingStreamFilter({ view, colors, onSelectedChange }: Props) {
  const chips = useRef<HTMLDivElement>(null);
  return (
    <>
      <StreamFilter
        ref={chips}
        label={t('waiting.filter.label')}
        allLabel={t('waiting.filter.all')}
        streams={view.streams.map((s) => ({ ...s, color: colors.get(s.id) ?? undefined }))}
        none={view.none === null ? undefined : { id: NO_STREAM, label: t('waiting.noStream'), count: view.none }}
        selected={view.selected}
        onSelectedChange={onSelectedChange}
        moreText={(hidden, on) => (on > 0 ? t('waiting.filter.moreOn', { count: hidden, on }) : t('waiting.filter.more', { count: hidden }))}
        moreLabel={(hidden, on) => (on > 0 ? t('waiting.filter.moreLabelOn', { more: tn('waiting.filter.moreLabel', hidden), on }) : tn('waiting.filter.moreLabel', hidden))}
      />
      <FilterStatus
        text={hiddenText(view)}
        actionLabel={t('waiting.filter.showAll')}
        onAction={() => {
          // The link goes with the text: the "All" chip, first of the row, takes the focus.
          chips.current?.querySelector('button')?.focus();
          onSelectedChange([]);
        }}
      />
    </>
  );
}
