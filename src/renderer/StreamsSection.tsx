import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Card, EmptyState, PanelSection, Skeleton, SkeletonGroup, TimelineTopic } from '@ceo-of-agents/design-system';
import { STREAMS_SHOWN, type StreamsInfo, type StreamSummary } from '../shared/streams';
import { t, tn } from '../shared/strings';
import { api } from './api';
import { backfillReason } from './ChapterBackfill';
import { useHeldOrder } from './held-order';
import { ChooseStreamsDialog, FindStreamsDialog } from './StreamsDialogs';
import { OrgUpdateFix, useOrgUpdated } from './OrgUpdateFix';
import { lineOf, refusedText, rowDate, rowName, searchProgress, sectionBody, visibleRows, type BannerKind } from './streams-logic';

export interface StreamsSectionProps {
  orgId: string;
  cosName: string;
  /** Null until the org's first read. */
  info: StreamsInfo | null;
  /** The org's view says the hq has streams: skeletons while `info` is null, else nothing. */
  hasStreams?: boolean;
  /** The stream open in the centre, null when none. */
  openSlug: string | null;
  /** Slugs hidden while their closing waits for its undo time or its write. */
  closing: ReadonlySet<string>;
  onOpen(slug: string): void;
  onRefresh(): Promise<void>;
}

const keyOf = (s: StreamSummary) => s.slug;
/** The panel row of a stream: what focus returns to. */
export const streamRow = (slug: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-stream-row="${slug}"]`);

interface BannerProps {
  kind: BannerKind;
  info: StreamsInfo;
  cosName: string;
  problem: string;
  onFind(): void;
  onDismiss(): void;
  onPause(): void;
  onContinue(): void;
  onChoose(): void;
  /** The banner went while it held the focus. */
  onGone(): void;
}

function Banner({ kind, info, cosName, problem, onFind, onDismiss, onPause, onContinue, onChoose, onGone }: BannerProps) {
  const card = useRef<HTMLElement>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  useLayoutEffect(() => {
    const node = card.current;
    // Run before the card leaves the page, so the focus it holds can still be seen.
    return () => {
      if (node?.contains(document.activeElement)) gone.current();
    };
  }, []);
  const { find } = info;
  const progress = searchProgress(find);
  const main = (label: string, run: () => void) => <Button size="sm" variant="quiet" onClick={run}>{label}</Button>;
  const noThanks = <Button size="sm" variant="ghost" onClick={onDismiss}>{t('streams.intro.noThanks')}</Button>;
  let text: string;
  let actions;
  switch (kind) {
    case 'offer':
      text = t('streams.intro.offer', { cosName });
      actions = <>{main(t('streams.intro.find'), onFind)}{noThanks}</>;
      break;
    case 'running':
      text = t('streams.intro.running', progress);
      actions = main(t('chapters.backfill.pause'), onPause);
      break;
    case 'paused':
      text = t('streams.intro.paused', progress);
      actions = <>{main(t('chapters.backfill.continue'), onContinue)}{noThanks}</>;
      break;
    case 'failed':
      text = t('streams.intro.failed', { ...progress, reason: backfillReason(find.error) });
      actions = <>{main(t('chapters.backfill.continue'), onContinue)}{noThanks}</>;
      break;
    case 'ready':
      text = tn('streams.intro.ready', find.suggestions.length);
      actions = <>{main(t('streams.intro.choose'), onChoose)}{noThanks}</>;
      break;
    case 'nothing':
      text = t('streams.intro.nothing', { cosName });
      actions = main(t('chapters.backfill.hideDone'), onDismiss);
      break;
  }
  return (
    <Card ref={card} compact actions={actions} data-banner={kind}>
      {text}
      {problem ? <> {problem}</> : null}
    </Card>
  );
}

/** The "Streams" section of the side panel, between "Waiting on you" and Departments. */
export function StreamsSection({ orgId, cosName, info, hasStreams, openSlug, closing, onOpen, onRefresh, open, onToggle }: StreamsSectionProps & { open: boolean; onToggle(): void }) {
  const [dismissed, setDismissed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [finding, setFinding] = useState(false);
  const [choosing, setChoosing] = useState(false);
  // The org whose list was asked for and read again: the dialog opens if it is still ready.
  const [asked, setAsked] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  /** A search was refused because the org needs its update. */
  const [needsUpdate, setNeedsUpdate] = useState(false);
  useOrgUpdated(() => {
    if (!needsUpdate) return;
    setNeedsUpdate(false);
    setProblem('');
  });
  const [said, setSaid] = useState('');
  const [created, setCreated] = useState<string[] | null>(null);
  const section = useRef<HTMLElement>(null);
  const busy = useRef(false);
  const focusSixth = useRef(false);

  const body = sectionBody(info, closing, dismissed, hasStreams);
  const { items: rows, ref: listRef } = useHeldOrder(body.kind === 'content' ? body.rows : [], keyOf);
  const banner = body.kind === 'content' ? body.banner : null;
  const shown = visibleRows(rows, showAll);
  const head = () => section.current?.querySelector<HTMLElement>('.ds-section-head__toggle') ?? null;

  // Only a change into these three is read out: progress is not announced, nor is what was there at the first read.
  const lastBanner = useRef<BannerKind | null | undefined>(undefined);
  useEffect(() => {
    if (body.kind !== 'content') return;
    const before = lastBanner.current;
    lastBanner.current = banner;
    if (before === undefined || before === banner) return;
    if (banner === 'failed') setSaid(t('streams.intro.failed', { ...searchProgress(info!.find), reason: backfillReason(info!.find.error) }));
    else if (banner === 'ready') setSaid(tn('streams.intro.ready', info!.find.suggestions.length));
    else if (banner === 'nothing') setSaid(t('streams.intro.nothing', { cosName }));
  }, [banner, body.kind, info, cosName]);

  useLayoutEffect(() => {
    if (!focusSixth.current || !showAll) return;
    focusSixth.current = false;
    const sixth = rows[STREAMS_SHOWN];
    if (sixth) streamRow(sixth.slug)?.focus();
  }, [showAll, rows]);

  useEffect(() => {
    if (!asked) return;
    setAsked(null);
    if (asked === orgId && banner === 'ready') setChoosing(true);
  }, [asked, orgId, banner]);

  // The first of the new rows takes the focus once the list has it and the dialog is gone.
  const slugs = rows.map(keyOf).join(' ');
  useEffect(() => {
    if (!created || choosing) return undefined;
    const at = rows.findIndex((r) => created.includes(r.slug));
    if (at < 0) return undefined;
    if (at >= STREAMS_SHOWN && !showAll) {
      setShowAll(true);
      return undefined;
    }
    const id = setTimeout(() => {
      streamRow(rows[at].slug)?.focus();
      setCreated(null);
    });
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `slugs` stands for the rows
  }, [created, choosing, slugs, showAll]);

  if (body.kind === 'hidden') return null;

  const dismiss = () => {
    setDismissed(true);
    head()?.focus();
    api()
      .dismissStreamFind(orgId)
      .then(onRefresh)
      .catch(() => setDismissed(false));
  };
  const refused = (reason: string) => {
    setProblem(refusedText(reason));
    setNeedsUpdate(reason === 'updateOrg');
  };
  const once = (run: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setProblem('');
    setNeedsUpdate(false);
    void run()
      .catch(() => setProblem(refusedText('cantStart')))
      .finally(() => {
        busy.current = false;
      });
  };
  const pause = () => once(() => api().pauseStreamFind(orgId).then(onRefresh));
  const resume = () =>
    once(async () => {
      const res = await api().startStreamFind(orgId);
      if (!res.ok) refused(res.reason);
      else await onRefresh();
    });

  // Read again first: a suggestion whose stream is there by now is not offered.
  const choose = () =>
    once(async () => {
      await onRefresh();
      setAsked(orgId);
    });

  const count = body.kind === 'content' && !banner ? rows.length : undefined;
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">{said}</div>
      <PanelSection ref={section} className="streams" title={t('streams.title')} count={count} countKind="plain" open={open} onOpenChange={onToggle}>
        <div className="streams__body">
          {body.kind === 'loading' && (
            <SkeletonGroup label={t('streams.loading')} className="streams__loading">
              {[0, 1, 2].map((i) => (
                <div className="streams__skeleton" key={i}>
                  <Skeleton variant="title" width="60%" />
                  <Skeleton variant="line" />
                </div>
              ))}
            </SkeletonGroup>
          )}
          {body.kind === 'unreadable' && <EmptyState title={t('streams.unreadable')} actionLabel={t('streams.tryAgain')} onAction={() => void onRefresh()} />}
          {banner && info && (
            <Banner kind={banner} info={info} cosName={cosName} problem={problem} onFind={() => setFinding(true)} onDismiss={dismiss} onPause={pause} onContinue={resume} onChoose={choose} onGone={() => head()?.focus()} />
          )}
          {needsUpdate && (
            <>
              {!banner && <p className="streams__empty" role="alert">{refusedText('updateOrg')}</p>}
              <OrgUpdateFix />
            </>
          )}
          {shown.length > 0 && (
            <ul className="ds-timeline-topics streams__rows" ref={listRef}>
              {shown.map((s) => (
                <TimelineTopic
                  key={s.slug}
                  data-stream-row={s.slug}
                  title={s.title}
                  dateRange={rowDate(s)}
                  summary={lineOf(s)}
                  here={s.slug === openSlug}
                  aria-label={rowName(s)}
                  onClick={() => onOpen(s.slug)}
                />
              ))}
            </ul>
          )}
          {rows.length > STREAMS_SHOWN && (
            <Button
              size="sm"
              variant="ghost"
              className="streams__more"
              onClick={() => {
                focusSixth.current = !showAll;
                setShowAll(!showAll);
              }}
            >
              {showAll ? t('streams.showLess') : t('streams.showAll', { count: rows.length })}
            </Button>
          )}
          {body.kind === 'content' && body.empty && <p className="streams__empty">{t('streams.empty', { cosName })}</p>}
        </div>
      </PanelSection>
      <FindStreamsDialog
        orgId={orgId}
        cosName={cosName}
        open={finding}
        onClose={() => setFinding(false)}
        onNeedsUpdate={() => {
          setFinding(false);
          refused('updateOrg');
        }}
        onStarted={() => {
          // The button that opened the dialog goes with the offer: the section's header takes the focus.
          setTimeout(() => head()?.focus());
          void onRefresh();
        }}
      />
      <ChooseStreamsDialog
        orgId={orgId}
        open={choosing}
        find={info?.find ?? null}
        onClose={() => setChoosing(false)}
        onRetried={() => {
          setProblem('');
          void onRefresh();
        }}
        onRefused={(text) => {
          setProblem(text);
          setNeedsUpdate(text === refusedText('updateOrg'));
        }}
        onCreated={(ids) => {
          setChoosing(false);
          setDismissed(true);
          setCreated(ids);
          setSaid(tn('streams.intro.created', ids.length));
          void onRefresh();
        }}
        onPartly={() => void onRefresh()}
        fallbackFocus={head}
      />
    </>
  );
}
