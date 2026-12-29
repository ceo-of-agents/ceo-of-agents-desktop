import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Button, EmptyState, FactList, ScheduledArea, Skeleton, SkeletonGroup, TimelineTopic } from '@ceo-of-agents/design-system';
import { EVENTS_SHOWN, type StreamDetail, type StreamDetailResult, type StreamsInfo } from '../shared/streams';
import type { ThreadEntry, WaitingEntry } from '../shared/types';
import { t, uiLocale } from '../shared/strings';
import { chaptersFromEntries } from '../shared/chapters';
import { topicsFromChapters } from '../shared/timeline';
import { fmtRange } from '../shared/timeline-format';
import { api } from './api';
import { entryOwners } from './chapter-logic';
import { stripMarkdown } from './markdown-safety';
import { dueLabel } from './panel-logic';
import { streamDate, streamWaiting } from './streams-logic';
import { useChaptersInfo } from './useChapters';

interface Props {
  orgId: string;
  slug: string;
  /** Grows when something about the org's streams changed: the stream is read again, in place. */
  version: number;
  info: StreamsInfo | null;
  waiting: WaitingEntry[];
  /** The chief of staff chat, for the topics. */
  entries: ThreadEntry[];
  /** The heading: takes the focus when the view opens. */
  headingRef: RefObject<HTMLHeadingElement>;
  onBack(): void;
  onClose(): void;
  onOpenItem(code: string): void;
  onOpenTopic(slug: string): void;
}

const NO_ENTRIES: ThreadEntry[] = [];

/** One stream in the centre column: where it stands, what waits, what happened and the topics it came from. */
export function StreamView({ orgId, slug, version, info, waiting, entries = NO_ENTRIES, headingRef, onBack, onClose, onOpenItem, onOpenTopic }: Props) {
  const [result, setResult] = useState<StreamDetailResult | null>(null);
  const [retry, setRetry] = useState(0);
  const [shown, setShown] = useState(EVENTS_SHOWN);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    api()
      .getStream(orgId, slug)
      .then((next) => mine === seq.current && setResult(next))
      // A failed re-read keeps what is shown.
      .catch(() => mine === seq.current && setResult((old) => old ?? { ok: false, reason: 'unreadable' }));
  }, [orgId, slug, version, retry]);
  useEffect(() => headingRef.current?.focus(), [headingRef]);

  const summary = info?.open.find((s) => s.slug === slug);
  const gone = (result && !result.ok && result.reason === 'gone') || (info?.state === 'ready' && !summary);
  const stream: StreamDetail | null = result?.ok ? result.stream : null;
  const title = stream?.title ?? summary?.title ?? slug;

  return (
    <ScheduledArea className="stream-view" label={title} title={title} headingRef={headingRef} backLabel={t('scheduled.back')} onBack={onBack}>
      {gone ? (
        <EmptyState title={t('streams.view.gone')} actionLabel={t('scheduled.back')} onAction={onBack} />
      ) : !result ? (
        <SkeletonGroup label={t('streams.loading')} className="stream-view__loading">
          <Skeleton variant="line" />
          <Skeleton variant="line" width="30%" />
          <Skeleton variant="title" width="40%" />
          <Skeleton variant="line" width="80%" />
          <Skeleton variant="line" width="70%" />
        </SkeletonGroup>
      ) : !stream ? (
        <EmptyState
          variant="error"
          title={t('streams.oneUnreadable')}
          actionLabel={t('streams.tryAgain')}
          onAction={() => {
            setResult(null);
            setRetry((n) => n + 1);
          }}
        />
      ) : (
        <StreamBody
          orgId={orgId}
          stream={stream}
          items={streamWaiting(waiting, info?.aliases ?? {}, slug, stream.items)}
          entries={entries}
          readOnly={!!info?.readOnly}
          shown={shown}
          onMore={() => {
            // The button goes with the last events: the heading takes the focus, the view stays where it is.
            if (shown + EVENTS_SHOWN >= stream.events.length) headingRef.current?.focus({ preventScroll: true });
            setShown(shown + EVENTS_SHOWN);
          }}
          onClose={onClose}
          onOpenItem={onOpenItem}
          onOpenTopic={onOpenTopic}
        />
      )}
    </ScheduledArea>
  );
}

interface BodyProps {
  orgId: string;
  stream: StreamDetail;
  items: ReturnType<typeof streamWaiting>;
  entries: ThreadEntry[];
  readOnly: boolean;
  shown: number;
  onMore(): void;
  onClose(): void;
  onOpenItem(code: string): void;
  onOpenTopic(slug: string): void;
}

function StreamBody({ orgId, stream, items, entries, readOnly, shown, onMore, onClose, onOpenItem, onOpenTopic }: BodyProps) {
  const { info: chapterInfo } = useChaptersInfo(orgId, stream.topics.length > 0);
  // The same topics the timeline shows, in the order the stream lists them.
  const topics = useMemo(() => {
    const chapters = chaptersFromEntries(entries, chapterInfo?.backfillChapters ?? [], chapterInfo?.cards ?? []);
    const all = topicsFromChapters(chapters, entries, entryOwners(entries, chapters), chapterInfo?.backfillChapters ?? []);
    const bySlug = new Map(all.map((x) => [x.id, x]));
    return stream.topics.flatMap((s) => bySlug.get(s) ?? []);
  }, [entries, chapterInfo, stream.topics]);
  const asOf = streamDate(stream.lineAsOf ?? stream.lastEvent ?? stream.opened);
  const events = stream.events.slice(0, shown);
  return (
    <>
      <div className="stream-view__stand">
        <p className="stream-view__line">{stream.line ?? t('streams.noLine')}</p>
        <div className="stream-view__asof">
          <span>{asOf ? t('streams.view.asOf', { date: asOf }) : ''}</span>
          {!readOnly && <Button size="sm" variant="ghost" onClick={onClose}>{t('streams.view.close')}</Button>}
        </div>
      </div>
      {items.length > 0 && (
        <section className="stream-view__group">
          <h3 className="stream-view__heading">{t('waiting.title')}</h3>
          <ul className="ds-timeline-topics stream-view__rows">
            {items.map((i) => (
              <TimelineTopic
                key={i.code}
                data-stream-item={i.code}
                title={stripMarkdown(i.title ?? i.text)}
                dateRange={dueLabel(i.due) || undefined}
                onClick={() => onOpenItem(i.code)}
              />
            ))}
          </ul>
        </section>
      )}
      {events.length > 0 && (
        <section className="stream-view__group">
          <h3 className="stream-view__heading">{t('streams.view.events')}</h3>
          <FactList items={events.map((e, i) => ({ id: `${stream.events.length - i}`, label: streamDate(e.date), value: stripMarkdown(e.text) }))} />
          {stream.events.length > shown && (
            <Button size="sm" variant="ghost" className="stream-view__more" onClick={onMore}>{t('streams.view.earlier')}</Button>
          )}
        </section>
      )}
      {topics.length > 0 && (
        <section className="stream-view__group">
          <h3 className="stream-view__heading">{t('streams.view.topics')}</h3>
          <ul className="ds-timeline-topics stream-view__rows">
            {topics.map((x) => (
              <TimelineTopic
                key={x.id}
                title={x.title}
                dateRange={fmtRange(x.start, x.end, uiLocale())}
                unavailableReason={x.startEntryId === null ? t('topic.notHere') : undefined}
                onClick={() => onOpenTopic(x.id)}
              />
            ))}
          </ul>
        </section>
      )}
      {items.length === 0 && events.length === 0 && topics.length === 0 && <p className="stream-view__nothing">{t('streams.view.nothing')}</p>}
    </>
  );
}
