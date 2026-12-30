// The stream chips (of "Waiting on you" and of the Timeline), and the line that says what the cards' ones hide.
import { forwardRef, useRef } from 'react';
import { FilterStatus, StreamFilter } from '@ceo-of-agents/design-system';
import { t, tn } from '../shared/strings';
import { NO_STREAM, type FilterChip, type StreamColors, type StreamFilterView } from './waiting-streams-logic';

function hiddenText({ hidden, hiddenUrgent, hidesUnread }: StreamFilterView): string {
  if (hidden === 0) return hidesUnread ? t('waiting.hidden.unread') : '';
  const count = tn('waiting.hidden.count', hidden);
  return hiddenUrgent > 0 ? t('waiting.hidden.lineUrgent', { hidden: count, urgent: tn('waiting.hidden.urgent', hiddenUrgent) }) : t('waiting.hidden.line', { hidden: count });
}

interface ChipsProps {
  streams: readonly FilterChip[];
  /** The count of the "No stream" chip, null without one. */
  none: number | null;
  selected: readonly string[];
  colors: StreamColors;
  onSelectedChange(next: string[]): void;
  onUnfilteredChange?(ids: string[]): void;
}

/** The row of stream chips, with the app's words. */
export const StreamChips = forwardRef<HTMLDivElement, ChipsProps>(function StreamChips({ streams, none, selected, colors, onSelectedChange, onUnfilteredChange }, ref) {
  return (
    <StreamFilter
      ref={ref}
      label={t('waiting.filter.label')}
      allLabel={t('waiting.filter.all')}
      streams={streams.map((s) => ({ ...s, color: colors.get(s.id) ?? undefined }))}
      none={none === null ? undefined : { id: NO_STREAM, label: t('waiting.noStream'), count: none }}
      selected={selected}
      onSelectedChange={onSelectedChange}
      onUnfilteredChange={onUnfilteredChange}
      moreText={(hidden, on) => (on > 0 ? t('waiting.filter.moreOn', { count: hidden, on }) : t('waiting.filter.more', { count: hidden }))}
      moreLabel={(hidden, on) => (on > 0 ? t('waiting.filter.moreLabelOn', { more: tn('waiting.filter.moreLabel', hidden), on }) : tn('waiting.filter.moreLabel', hidden))}
    />
  );
});

interface Props {
  view: StreamFilterView;
  colors: StreamColors;
  onSelectedChange(next: string[]): void;
}

export function WaitingStreamFilter({ view, colors, onSelectedChange }: Props) {
  const chips = useRef<HTMLDivElement>(null);
  return (
    <>
      <StreamChips ref={chips} streams={view.streams} none={view.none} selected={view.selected} colors={colors} onSelectedChange={onSelectedChange} />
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
