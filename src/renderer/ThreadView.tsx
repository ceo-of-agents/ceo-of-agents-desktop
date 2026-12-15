import { Fragment, memo, type ReactNode, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { EffortLevel, InboxPendingNote, PermissionDecision, PermissionMode, PermissionRequest, SettingsPatch, TabStatus, ThreadEntry, ThreadId, ThreadInfo, MessageState } from '../shared/types';
import { ASK_USER_QUESTION, isQuestionRequest } from '../shared/questions';
import { QuestionCard } from './QuestionCard';
import { t, uiLocale } from '../shared/strings';
import { useUiLanguage } from './ui-language';
import { EMPTY_PERIOD_SUMMARIES } from '../shared/periods';
import { buildTimeline, topicsFromChapters, type TimelineTopic } from '../shared/timeline';
import { topLevelByTopic } from '../shared/timeline-search';
import type { LookTarget, ResolvedLook } from '../shared/looks';
import { LookAvatar } from './LookAvatar';
import { api } from './api';
import { ComposerFiles, MessageFiles, hasVideo } from './ComposerFiles';
import { ComposerThumbs, MessageImages } from './ComposerImages';
import { MAX_IMAGES, imageProblemText, type ImageProblem } from '../shared/images';
import { MAX_FILES, fileProblemText, screenFiles } from '../shared/attachments';
import { draftBytes, draftFiles, readAttachment, splitFiles, type DraftFile } from './composer-files';
import { draftText, useDraftText } from './draft-text';
import { dragHasFiles, draftImages, imageFilesFromPaste, ipcErrorText, readImageFile, restoreAfterRejectedSend, screenCandidates, type DraftImage } from './composer-images';
import { AlertCircle, ArrowDown, ArrowRightLeft, ArrowUp, Check, ChevronRight, Paperclip, X } from './icons';
import { CopyButton } from './CopyButton';
import { AutoModeConfirm } from './AutoModeConfirm';
import { PERMISSION_MODES, autoModeFallback, autoModeFallbackReason, needsAutoConfirm, chatEffortOptions, chatEffortShown, chatModelOptions, chatModeShown, chatModelShown, chatModelTip, elapsedLabel, livePhase, runLabel, runPendingNote, stepsLabel, turnModelTip, withDaySeparators, inboxFingerprint, loadInboxAsked, saveInboxAsked, type KeyValueStorage } from './logic';
import { InlineMarkdown, ItemCodeContext, Markdown } from './Markdown';
import { chaptersFromEntries, chapterMarkerOf, localDayOf, type Chapter } from '../shared/chapters';
import { type BackfillPass, backfillNotice, backfillPasses, currentChapterSlug, entryOwners, oldEntryIds, quoteLine, segmentStarts, withoutMarker } from './chapter-logic';
import { ChapterMarkerRow, OldActions, ResumedFromRow, ResumeQuoteLine, SessionSeparator } from './ChapterRows';
import { ChapterCard } from './ChapterCard';
import { BackfillDialog, BackfillLine } from './ChapterBackfill';
import { useChaptersInfo } from './useChapters';
import { Timeline } from './Timeline';
import { jumpToRow } from './jump-scroll';
import { READING_OFFSET, topicInView } from './timeline-logic';
import { useTimelinePanel } from './useTimelinePanel';
import { useTimelineShortcut } from './timeline-shortcut';
import { stripMarkdown } from './markdown-safety';
import { copyTextWithQuotes, placeQuotes, splitQuoteMarkers, type PlacedQuotes } from './quote-markers';
import {
  activitySummary, bumpSentCount, clockTime, commandOf, commandStatus, errorAction, errorReason, groupRows, isProcessExited, lastUserText, mergeLeaving, normalizeSteps, readSentCount,
  replyMessage, answeredMessages, showHint, stepDuration, tickLabel, type AnsweredMessage, type GroupedRow, type Leaving, type ReplyTarget,
} from './thread-logic';
import { Button } from './ui/Button';
import { Fold } from './ui/Fold';
import { LogoMark } from './ui/LogoMark';
import { useDelayed } from './ui/hooks';
import { Presence } from './ui/Presence';
import { keyTargetOf, nestedScrollerConsumes, scrollKeyIntent, wheelIntent, type Intent } from './scroll-intent';
import { createStickToBottom, type ScrollMetrics, type StickState } from './stick-to-bottom';
import { Spinner } from './ui/Spinner';
import { Tooltip } from './ui/Tooltip';
import { formatWeekdayDayMonth } from '../shared/format';

// ---------- small hooks ----------

/** The current time, ticking every second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** `value`, but changing at most once every `ms` (for text a screen reader announces). */
function useThrottled<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  const last = useRef(Date.now());
  useEffect(() => {
    const id = setTimeout(
      () => {
        last.current = Date.now();
        setShown(value);
      },
      Math.max(0, last.current + ms - Date.now()),
    );
    return () => clearTimeout(id);
  }, [value, ms]);
  return shown;
}

const LEAVE_MS = 220;

/** The list, plus the items that just left it (marked `leaving` for `LEAVE_MS`) so they can collapse. */
function useLeaving<T>(items: T[], keyOf: (item: T) => string): Leaving<T>[] {
  const [rows, setRows] = useState<Leaving<T>[]>(() => items.map((item) => ({ item, leaving: false })));
  const keyRef = useRef(keyOf);
  keyRef.current = keyOf;
  useEffect(() => {
    setRows((prev) => {
      const next = mergeLeaving(prev, items, keyRef.current);
      return next.length === prev.length && next.every((n, i) => n.item === prev[i].item && n.leaving === prev[i].leaving) ? prev : next;
    });
  }, [items]);
  const anyLeaving = rows.some((r) => r.leaving);
  useEffect(() => {
    if (!anyLeaving) return;
    const id = setTimeout(() => setRows((prev) => prev.filter((r) => !r.leaving)), LEAVE_MS);
    return () => clearTimeout(id);
  }, [anyLeaving]);
  // Until the effect has merged a new item, show it already (no one-frame gap).
  const known = new Set(rows.map((r) => keyOf(r.item)));
  return [...rows, ...items.filter((i) => !known.has(keyOf(i))).map((item) => ({ item, leaving: false }))];
}

// ---------- messages ----------

function NameLine({ name, time, you, model }: { name: string; time: string; you: boolean; model?: string }) {
  const nameEl = <span className={`name ${you ? 'you' : 'sys'}`}>{name}</span>;
  return (
    <div className="name-line">
      {model ? <Tooltip label={turnModelTip(model)} placement="top">{nameEl}</Tooltip> : nameEl}
      {time && <time className="when">{time}</time>}
    </div>
  );
}

/** Who a chat avatar shows: the display name (accessible name), the resolved look and whose look it is (a click opens it). */
export interface ChatAvatar {
  name: string;
  look: ResolvedLook | null | undefined;
  /** Whose look it is; a click on the avatar opens it. Absent: the avatar is not clickable. */
  target?: LookTarget;
}

/** The avatars of a chat: the CEO's for user messages, and the one of whoever answers here (the chief of staff, or the department of this chat). */
export interface ChatAvatars {
  you: ChatAvatar;
  self: ChatAvatar;
  /** The org's departments (id, agent name, display name, look): a handoff card and a step that ran a department's agent show its avatar. Absent: none. */
  departments?: Array<{ id: string; agent: string; name: string; look: ResolvedLook | null | undefined }>;
}

/** The 24 px avatar in the column left of a message (see `.msg-av` in thread.css); nothing without an avatar to show. */
function MsgAvatar({ who, name }: { who: ChatAvatar | undefined; name: string }) {
  if (!who) return null;
  return <LookAvatar className="msg-av" look={who.look} name={name || who.name} target={who.target} size={24} />;
}

/** The Hand over button: disabled, with a tooltip that says why, until the department has done some work. */
export function HandOverButton({ pendingWork, cosName, persona, onClick }: { pendingWork: boolean; cosName: string; persona: string; onClick(): void }) {
  const btn = (
    <Button variant="primary" disabled={!pendingWork} onClick={onClick}>
      {t('thread.handOver', { cosName })}
    </Button>
  );
  if (pendingWork) return btn;
  return (
    <Tooltip label={t('dept.handOverNoWork', { persona })} placement="bottom">
      <span>{btn}</span>
    </Tooltip>
  );
}

/**
 * The banner above the chief of staff's composer: handoff notes wait in inbox/. The button sends one "process the inbox"
 * message: it stays disabled from the first click until the thread turns busy (or the send fails), so a double click sends once.
 * A click records a fingerprint of the notes for this org (in `store`, so a restart keeps it); the banner stays hidden while
 * the notes have that fingerprint and comes back when one is added, edited or removed. Notes on hold (`held`) are not in
 * `notes`: when only those exist, a quiet label says how many, with no button.
 */
export function InboxBanner({ orgId, notes, held = 0, cosName, disabled, busy, onAsk, store = storage() }: { orgId: string; notes: InboxPendingNote[]; held?: number; cosName: string; disabled: boolean; busy: boolean; onAsk(): Promise<unknown> | void; store?: KeyValueStorage | null }) {
  const [asked, setAsked] = useState(false);
  // The ref guards two clicks that arrive before the next render; the state disables the button.
  const sent = useRef(false);
  useEffect(() => {
    if (busy) {
      sent.current = false;
      setAsked(false);
    }
  }, [busy]);
  const heldLabel =
    held > 0 ? (
      <div className="inbox-banner inbox-banner-held" role="status">
        <span className="inbox-banner-text">{t(held === 1 ? 'cos.inbox.held.one' : 'cos.inbox.held.many', { count: held })}</span>
      </div>
    ) : null;
  const fingerprint = inboxFingerprint(notes);
  if (notes.length === 0 || loadInboxAsked(store, orgId) === fingerprint) return heldLabel;
  const click = () => {
    if (sent.current || disabled || busy) return;
    sent.current = true;
    setAsked(true);
    const before = loadInboxAsked(store, orgId);
    saveInboxAsked(store, orgId, fingerprint);
    Promise.resolve(onAsk()).catch(() => {
      sent.current = false;
      saveInboxAsked(store, orgId, before);
      setAsked(false);
    });
  };
  return (
    <div className="inbox-banner" role="status">
      <span className="inbox-banner-text">
        {t(notes.length === 1 ? 'cos.inbox.waiting.one' : 'cos.inbox.waiting.many', {
          count: notes.length,
          names: [...new Set(notes.map((n) => n.name ?? t('cos.inbox.unknown')))].join(', '),
        })}
      </span>
      <Button variant="quiet" small disabled={disabled || busy || asked} onClick={click}>
        {t('cos.inbox.ask', { cosName })}
      </Button>
    </div>
  );
}

function ErrorPlate({ text, action, persona, onRetry, onStart, onAskNote }: { text: string; action: 'retry' | 'start' | 'askNote' | null; persona: string; onRetry(): void; onStart(): void; onAskNote(): void }) {
  return (
    <div className="plate error" role="group" aria-label={t('thread.errorLabel')}>
      <span className="err-mark" aria-hidden="true">
        !
      </span>
      <span className="plate-text">{errorReason(text)}</span>
      {action && (
        <Button variant="quiet" small onClick={action === 'retry' ? onRetry : action === 'askNote' ? onAskNote : onStart}>
          {action === 'retry' ? t('activity.retry') : action === 'askNote' ? t('dept.askNote', { persona }) : t('error.startAgain')}
        </Button>
      )}
    </div>
  );
}

/** A finished turn: "6 steps · 0:42", unfolding into the list of steps. */
function TurnSummary({ entry, fresh, departments }: { entry: ThreadEntry; fresh: boolean; departments?: ChatAvatars['departments'] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const steps = normalizeSteps(entry.steps);
  return (
    <div className={`turn-activity done${fresh ? ' fresh' : ''}`}>
      <button type="button" className="step-summary" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)}>
        <ChevronRight size={10} className="chev" />
        <span className="tabular">{activitySummary(entry)}</span>
      </button>
      <Fold open={open} id={listId}>
        <ul className="step-list">
          {steps.map((step, i) => {
            const dep = step.agent ? departments?.find((d) => d.agent === step.agent) : undefined;
            return (
              <li key={i} className={`step${step.failed ? ' failed' : ''}`}>
                {step.failed ? <AlertCircle size={12} className="step-icon" /> : <Check size={12} className="step-icon" />}
                {dep && <LookAvatar plain className="step-av" look={dep.look} name={dep.name} size={20} />}
                <span className="step-text">{step.text}</span>
                {step.detail && <code className="step-detail">{step.detail}</code>}
                <span className="step-ms tabular">{stepDuration(step.durationMs)}</span>
              </li>
            );
          })}
        </ul>
      </Fold>
    </div>
  );
}

interface EntryProps {
  entry: ThreadEntry;
  orgId: string;
  speaker: string;
  first: boolean;
  fresh: boolean;
  /** The summary of the turn that wrote this message: shown between the name line and the text. */
  activity?: ThreadEntry;
  /** The action of an error line, when it has one. */
  action: 'retry' | 'start' | 'askNote' | null;
  /** The user messages this reply answers (left out when the reply follows its only message). */
  quotes?: AnsweredMessage[];
  onGo(id: string): void;
  /** User entries: where Claude Code has the message (one tick queued, two taken in); none when it reported nothing. */
  tick?: MessageState;
  /** "Stop and replace" is offered for this message (it still waits in Claude Code's queue). */
  canWithdraw?: boolean;
  onWithdraw?(): void;
  onRetry(): void;
  onStart(): void;
  onAskNote(): void;
  avatars?: ChatAvatars;
  /** The first paragraph of this message is a chapter marker: it shows as a row above the message, not as text. */
  marked?: boolean;
  /** The message is from an earlier session: Copy and Reply show on hover and keyboard focus (Reply only when the message belongs to a chapter). */
  old?: boolean;
  canReply?: boolean;
  onReply?(entryId: string): void;
}

const noGo = (): void => undefined;

/** One answered message as a quote button: the first line, the whole text as tooltip; a click goes to the message. */
function QuoteButton({ quote, onGo }: { quote: AnsweredMessage; onGo(id: string): void }) {
  return (
    <button type="button" className="reply-quote" title={quote.full} aria-label={t('thread.quote.open', { text: quote.line })} onClick={() => onGo(quote.id)}>
      <span className="reply-quote-text">{quote.line}</span>
    </button>
  );
}

/**
 * A reply whose text has quote markers (`quote-markers.ts`): the quotes no marker claimed at the top, then the lead and each section with
 * its quote right above it (clickable when the marker names an answered message, else the model's label as a plain line). `summary` sits
 * between the top quotes and the text, as in a reply without markers.
 */
function QuotedSections({ placed, onGo, summary }: { placed: PlacedQuotes; onGo(id: string): void; summary?: ReactNode }) {
  return (
    <>
      {placed.top.length > 0 && <ReplyQuote quotes={placed.top} onGo={onGo} />}
      {summary}
      {placed.lead !== '' && (
        <div className="text md">
          <Markdown text={placed.lead} itemCodes />
        </div>
      )}
      {placed.sections.map((s, i) => (
        <Fragment key={i}>
          <div className="reply-quotes reply-quotes-inline">
            {s.quote ? <QuoteButton quote={s.quote} onGo={onGo} /> : <div className="reply-quote reply-quote-static"><span className="reply-quote-text">{s.label}</span></div>}
          </div>
          {s.text !== '' && (
            <div className="text md">
              <Markdown text={s.text} itemCodes />
            </div>
          )}
        </Fragment>
      ))}
    </>
  );
}

/**
 * The user messages a reply answers, as quotes at the top of the reply: the first line of each, cut by CSS, the whole text in the
 * tooltip; a click goes to that message. Up to two are listed; more fold into "N messages" that opens the list.
 */
function ReplyQuote({ quotes, onGo }: { quotes: AnsweredMessage[]; onGo(id: string): void }) {
  const [open, setOpen] = useState(false);
  const fold = quotes.length > QUOTE_LISTED;
  const item = (q: AnsweredMessage) => <QuoteButton key={q.id} quote={q} onGo={onGo} />;
  if (!fold) return <div className="reply-quotes">{quotes.map(item)}</div>;
  const count = quotes.length;
  return (
    <div className="reply-quotes">
      <button type="button" className="reply-quote reply-quote-fold" aria-expanded={open} aria-label={t(open ? 'thread.quote.manyClose' : 'thread.quote.manyOpen', { count })} onClick={() => setOpen((o) => !o)}>
        <span className="reply-quote-text">{t('thread.quote.many', { count })}</span>
      </button>
      {open && quotes.map(item)}
    </div>
  );
}

/** One tick: waiting in Claude Code's queue. Two: taken in. The tooltip says it in words. */
export function Ticks({ state }: { state: MessageState }) {
  const label = tickLabel(state);
  if (state === 'withdrawn') return <span className="ticks withdrawn" data-state={state}>{t('thread.withdrawnMark')}</span>;
  return (
    <Tooltip label={label} placement="top">
      <span className={`ticks ${state}`} role="img" aria-label={label} data-state={state}>
        <svg width="16" height="10" viewBox="0 0 16 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M1.5 5.5 4.5 8.5 10 1.5" />
          {state === 'taken' && <path d="M6.5 7.5 7.5 8.5 13 1.5" />}
        </svg>
      </span>
    </Tooltip>
  );
}

export function Entry({ entry, orgId, speaker, first, fresh, activity, action, quotes, onGo, tick, canWithdraw, onWithdraw, onRetry, onStart, onAskNote, avatars, marked, old, canReply, onReply }: EntryProps) {
  const enter = fresh ? ' enter' : '';
  switch (entry.kind) {
    case 'user':
      return (
        <div className={`msg user${first ? '' : ' cont'}${avatars ? ' has-av' : ''}${enter}`}>
          <MsgAvatar who={avatars?.you} name={entry.author} />
          {old && <OldActions entry={entry} canReply={!!canReply} onReply={onReply ?? (() => undefined)} />}
          {first ? <NameLine name={entry.author || speaker} time={clockTime(entry.time)} you /> : <time className="when hover">{clockTime(entry.time)}</time>}
          {entry.resumeOf && <ResumeQuoteLine resumeOf={entry.resumeOf} onGo={onGo} />}
          {entry.images && entry.images.length > 0 && <MessageImages orgId={orgId} images={entry.images} />}
          {entry.files && entry.files.length > 0 && <MessageFiles orgId={orgId} files={entry.files} />}
          {entry.text && <div className="plate-user">{entry.text}</div>}
          {tick && (
            <div className="ticks-line">
              {tick === 'queued' && canWithdraw && onWithdraw && <Button variant="quiet" small onClick={onWithdraw}>{t('thread.withdraw.button')}</Button>}
              <Ticks state={tick} />
            </div>
          )}
        </div>
      );
    case 'assistant': {
      // Quote markers in the text (after the chapter marker is cut): each quote goes above the part that answers it.
      const split = splitQuoteMarkers(marked ? withoutMarker(entry.text) : entry.text);
      const placed = split.sections.length > 0 ? placeQuotes(split, quotes) : null;
      return (
        // With a summary the swap from the live line is the summary's own 180 ms fade; the text was already on screen.
        <div className={`msg assistant${first ? '' : ' cont'}${avatars ? ' has-av' : ''}${activity ? '' : enter}`}>
          <MsgAvatar who={avatars?.self} name={entry.author || speaker} />
          {old && <OldActions entry={entry} canReply={!!canReply} onReply={onReply ?? (() => undefined)} />}
          {first ? <NameLine name={entry.author || speaker} time={clockTime(entry.time)} you={false} model={entry.model} /> : <time className="when hover">{clockTime(entry.time)}</time>}
          {placed ? (
            <QuotedSections placed={placed} onGo={onGo} summary={activity && <TurnSummary entry={activity} fresh={fresh} departments={avatars?.departments} />} />
          ) : (
            <>
              {quotes && quotes.length > 0 && <ReplyQuote quotes={quotes} onGo={onGo} />}
              {activity && <TurnSummary entry={activity} fresh={fresh} departments={avatars?.departments} />}
              {(!marked || withoutMarker(entry.text) !== '') && (
                <div className="text md">
                  <Markdown text={marked ? withoutMarker(entry.text) : entry.text} itemCodes />
                </div>
              )}
            </>
          )}
          {entry.text && !old && (
            <div className="msg-actions">
              <CopyButton text={copyTextWithQuotes(entry.text, quotes)} label={t('copy.message')} />
            </div>
          )}
        </div>
      );
    }
    case 'activity':
      // A turn that wrote no message (it failed or said nothing): the summary still sits under the name line.
      return (
        <div className={`msg assistant${avatars ? ' has-av' : ''}${enter}`}>
          <MsgAvatar who={avatars?.self} name={speaker} />
          <NameLine name={speaker} time={clockTime(entry.time)} you={false} model={entry.model} />
          <TurnSummary entry={entry} fresh={fresh} departments={avatars?.departments} />
        </div>
      );
    case 'system':
      if (isProcessExited(entry)) return <ErrorPlate text={entry.text} action={action} persona={speaker} onRetry={onRetry} onStart={onStart} onAskNote={onAskNote} />;
      return <div className="line system">{entry.text}</div>;
    case 'session':
      return <SessionSeparator entry={entry} />;
    case 'error':
      return <ErrorPlate text={entry.text} action={action} persona={speaker} onRetry={onRetry} onStart={onStart} onAskNote={onAskNote} />;
    case 'handoff': {
      const dep = entry.departmentId ? avatars?.departments?.find((d) => d.id === entry.departmentId) : undefined;
      return (
        <div className={`card handoff${enter}`}>
          {dep && <LookAvatar className="handoff-av" look={dep.look} name={dep.name} target={{ kind: 'department', id: dep.id }} size={24} />}
          <ArrowRightLeft className="handoff-icon" />
          <span className="handoff-title">
            <InlineMarkdown text={entry.text} />
            {entry.earlierNote && <span className="handoff-earlier">{t('cos.handoff.earlierNote')}</span>}
          </span>
        </div>
      );
    }
    case 'permission':
      return <div className="line system">{t('thread.permissionResolved', { text: entry.text })}</div>;
    case 'command':
      return <CommandEntry entry={entry} fresh={fresh} />;
    default:
      return null;
  }
}

/** A command the user ran with "!": marked as the user's, with its output and how it ended. */
function CommandEntry({ entry, fresh }: { entry: ThreadEntry; fresh: boolean }) {
  const run = entry.command;
  const output = run ? [run.stdout.replace(/\n$/, ''), run.stderr.replace(/\n$/, '')].filter(Boolean).join('\n') : '';
  return (
    <div className={`msg user command${fresh ? ' enter' : ''}`}>
      <NameLine name={entry.author} time={clockTime(entry.time)} you />
      <div className="plate-command">
        <div className="command-by">{t('command.ranBy')}</div>
        <pre className="command-line">! {entry.text}</pre>
        <pre className="command-output">{output || t('command.noOutput')}</pre>
        {run && (
          <div className={`command-status ${run.outcome}`}>
            {commandStatus(run)}
            {run.truncated ? ` · ${t('command.truncated')}` : ''}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- message list ----------

/** Above this many rows the list renders only the rows near the viewport; a shorter chat renders them all. */
export const VIRTUAL_MIN_ROWS = 80;
const VIRTUAL_OVERSCAN = 8;
/** A reply that answers more messages than this shows "N messages" that opens the list. */
const QUOTE_LISTED = 2;
/** How long the message a quote led to stays highlighted. */
const FLASH_MS = 1800;

const rowKey = (r: GroupedRow): string => (r.type === 'day' ? `day-${r.day}` : r.type === 'tools' ? `tools-${r.id}` : r.entry.id);
const estimateRow = (r: GroupedRow): number => (r.type === 'day' ? 76 : r.type === 'tools' ? 34 : r.entry.kind === 'assistant' ? 220 : 72);

/** What the rows need to know about chapters (the chief of staff chat only; a department chat has none). */
export interface ChapterRowsInfo {
  /** The chapter that starts at an entry (a marker row shows above it). */
  starts: Map<string, Chapter>;
  /** The chapter each entry belongs to, by entry id. */
  owners: Map<string, string>;
  /** The entries from before the current session: Copy and Reply show on them. */
  oldIds: Set<string>;
  onReply(entryId: string): void;
}

interface MessageListProps {
  rows: GroupedRow[];
  chapters?: ChapterRowsInfo;
  /** The messages each reply answers, by reply entry id (`answeredMessages`). */
  quotes: Map<string, AnsweredMessage[]>;
  /** Go to a message a reply quotes (scroll to it and highlight it). */
  onGo(id: string): void;
  /** The entry shown highlighted (a quote led to it), and the last request to scroll to one (a new nonce each click). */
  flashId: string | null;
  reveal: { id: string; nonce: number } | null;
  /** The sticky topic line shows above the list: a jump leaves room for it. */
  stickyShown: boolean;
  orgId: string;
  speaker: string;
  /** The last entry of the thread: only it carries an error's action. */
  lastId: string | undefined;
  /** "Try again" is offered (the last message is the user's and the chat is idle). */
  retryOffered: boolean;
  canAskNote: boolean;
  /** The ticks of the messages sent in this run, by entry id. */
  ticks: Record<string, MessageState> | undefined;
  /** "Stop and replace" is offered (the thread says so); the click asks first. */
  canWithdraw: boolean;
  onWithdraw(): void;
  isFresh(id: string): boolean;
  onRetry(): void;
  onStart(): void;
  onAskNote(): void;
  /** The scroll box the virtual list measures against (null until it is mounted). */
  scrollEl: HTMLElement | null;
  avatars?: ChatAvatars;
}

function MessageRow({ r, p }: { r: GroupedRow; p: MessageListProps }) {
  const ch = p.chapters;
  if (r.type === 'day') {
    return (
      <div className="day-sep">
        <span>{formatWeekdayDayMonth(new Date(r.time))}</span>
      </div>
    );
  }
  if (r.type === 'tools') {
    return (
      <div className="turn-activity done">
        <span className="step-summary static tabular">{stepsLabel(r.count)}</span>
      </div>
    );
  }
  const action = r.entry.id === p.lastId ? errorAction(r.entry, p.retryOffered) : null;
  const starts = ch?.starts.get(r.entry.id);
  const old = !!ch && ch.oldIds.has(r.entry.id) && (r.entry.kind === 'user' || r.entry.kind === 'assistant');
  return (
    <div className={`row-wrap ${r.gap}${r.entry.id === p.flashId ? ' flash' : ''}`} data-kind={r.entry.kind} data-entry-id={r.entry.id} tabIndex={-1}>
      {starts && ch && (
        <ChapterMarkerRow chapter={starts} />
      )}
      {r.entry.kind === 'user' && r.entry.resumeOf && <ResumedFromRow resumeOf={r.entry.resumeOf} />}
      <Entry
        entry={r.entry}
        orgId={p.orgId}
        speaker={p.speaker}
        first={r.first}
        fresh={p.isFresh(r.entry.id)}
        activity={r.activity}
        quotes={p.quotes.get(r.entry.id)}
        onGo={p.onGo}
        tick={r.entry.kind === 'user' ? p.ticks?.[r.entry.id] : undefined}
        canWithdraw={p.canWithdraw}
        onWithdraw={p.onWithdraw}
        // Only the latest error in a thread carries the action ("Try again" / "Start again"): an older error plate has none, whatever its text.
        action={action === 'askNote' && !p.canAskNote ? null : action}
        onRetry={p.onRetry}
        onStart={p.onStart}
        onAskNote={p.onAskNote}
        avatars={p.avatars}
        marked={!!starts && r.entry.kind === 'assistant' && chapterMarkerOf(r.entry.text) !== null}
        old={old}
        canReply={old && !!ch?.owners.has(r.entry.id)}
        onReply={ch?.onReply}
      />
    </div>
  );
}

/** Only the rows near the viewport are in the DOM; each sits in an absolutely placed box that the virtualizer measures. */
function VirtualRows(p: MessageListProps) {
  const { rows } = p;
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => p.scrollEl,
    estimateSize: (i) => estimateRow(rows[i]),
    overscan: VIRTUAL_OVERSCAN,
    // A chat that just opened starts at its bottom (the scroll box is not known yet): begin past the end, the box clamps it. A list that
    // grows past the threshold while the box is there keeps the reader where they are.
    initialOffset: () => (p.scrollEl ? p.scrollEl.scrollTop : rows.reduce((n, r) => n + estimateRow(r), 0)),
    getItemKey: (i) => rowKey(rows[i]),
  });
  // A jump was asked: the row may not be in the DOM, so its place comes from the virtualizer's measurements until it is rendered.
  const listRef = useRef<HTMLDivElement>(null);
  const revealNonce = p.reveal?.nonce;
  useEffect(() => {
    const id = p.reveal?.id;
    if (!id || !p.scrollEl) return;
    const at = rows.findIndex((r) => r.type === 'entry' && r.entry.id === id);
    if (at < 0) return;
    const list = listRef.current;
    return jumpToRow({
      box: p.scrollEl,
      id,
      lineShown: p.stickyShown,
      estimate: () => {
        const m = virt.measurementsCache[at];
        // The list sits in the scroll box's positioned frame, so its offsetTop is its place in the scroll content.
        return m && list ? m.start + list.offsetTop : null;
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request scrolls, not a changed list
  }, [revealNonce]);
  const lastRow = rows[rows.length - 1];
  return (
    <div className="vlist" ref={listRef} style={{ height: virt.getTotalSize() }} data-last={lastRow?.type === 'entry' ? lastRow.entry.kind : undefined}>
      {virt.getVirtualItems().map((v) => {
        const prev = rows[v.index - 1];
        return (
          <div
            key={v.key}
            ref={virt.measureElement}
            data-index={v.index}
            className="vrow"
            data-first={v.index === 0 ? '' : undefined}
            data-after={prev?.type === 'entry' ? prev.entry.kind : undefined}
            style={{ transform: `translateY(${v.start}px)` }}
          >
            <MessageRow r={rows[v.index]} p={p} />
          </div>
        );
      })}
    </div>
  );
}

/** The thread's rows. Memoized: its props stay the same while the user types, so a keystroke renders no message. */
const MessageList = memo(function MessageList(p: MessageListProps) {
  useUiLanguage(); // memoized: re-render when the interface language changes
  const virtual = p.rows.length > VIRTUAL_MIN_ROWS;
  // A short chat has every row in the DOM: scroll the box to the message a quote led to.
  const revealNonce = p.reveal?.nonce;
  useEffect(() => {
    const id = p.reveal?.id;
    if (virtual || !id || !p.scrollEl) return;
    return jumpToRow({ box: p.scrollEl, id, lineShown: p.stickyShown });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request scrolls
  }, [revealNonce]);
  if (virtual) return <VirtualRows {...p} />;
  return (
    <>
      {p.rows.map((r) => (
        <MessageRow key={rowKey(r)} r={r} p={p} />
      ))}
    </>
  );
});

/** The live line of the turn in flight: what it is doing now and for how long. Folds into a summary row when the turn ends. */
function LiveLine({ thread, permissionPending, questionPending }: { thread: ThreadInfo; permissionPending: boolean; questionPending: boolean }) {
  const now = useNow(true);
  const delayed = useDelayed(true, 300);
  const { phase, text } = livePhase({ permissionPending, questionPending, streaming: thread.streaming, current: thread.activity?.current });
  const announced = useThrottled(text, 2000);
  // "Thinking" only shows after 300 ms, so a quick reply never flashes it.
  if (phase === 'thinking' && !delayed) return null;
  const elapsed = elapsedLabel(thread.activity?.startedAt, now);
  return (
    <div className="turn-slot">
    <div className="turn-activity live" data-phase={phase}>
      {phase === 'permission' || phase === 'question' ? <span className="ring" aria-hidden="true" /> : <Spinner delay={0} />}
      <span className="live-text" key={text} aria-hidden="true">
        {text}
      </span>
      <span className="sr-only" aria-live="polite">
        {announced}
      </span>
      {elapsed && <span className="live-time tabular">{elapsed}</span>}
    </div>
    </div>
  );
}

// ---------- permission card ----------

/** `onOpenSettings` is left out where there is no org yet (the Create a new org run): the Settings link is not shown. */
export function PermissionCard({ request, onOpenSettings }: { request: PermissionRequest; onOpenSettings?(): void }) {
  const [rule, setRule] = useState(request.rule);
  const respond = (d: PermissionDecision) => void api().respondPermission(request.requestId, d, d === 'always' ? rule : undefined);
  // An AskUserQuestion call that did not parse lands here: Allow would answer nothing, so the one way out is to have Claude ask in the chat.
  if (request.toolName === ASK_USER_QUESTION) {
    return (
      <div className="card permission">
        <div className="card-title">{t('permission.title')}</div>
        <div className="card-summary">{t('permission.question.unreadableNote')}</div>
        <div className="row">
          <Button variant="you" small onClick={() => respond('deny')}>
            {t('permission.question.askInChat')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="card permission">
      <div className="card-title">{t('permission.title')}</div>
      <div className="card-summary">{request.summary}</div>
      {request.rule && (
        <div className="rule">
          <label className="muted small" htmlFor={`rule-${request.requestId}`}>
            {t('permission.ruleLabel')}
          </label>
          <input id={`rule-${request.requestId}`} className="rule-input" type="text" value={rule} spellCheck={false} onChange={(e) => setRule(e.target.value)} />
        </div>
      )}
      <div className="row">
        <Button variant="you" small onClick={() => respond('allow')}>
          {t('permission.allow')}
        </Button>
        {request.rule && (
          <Button variant="you-outline" small onClick={() => respond('always')}>
            {t('permission.always')}
          </Button>
        )}
        <Button small onClick={() => respond('deny')}>
          {t('permission.deny')}
        </Button>
      </div>
      {onOpenSettings && (
        <button className="link-btn small" onClick={onOpenSettings}>
          {t('permission.settingsLink')}
        </button>
      )}
    </div>
  );
}

// ---------- composer ----------

const MAX_COMPOSER_PX = 8 * 22 + 6; // eight lines of 22 px plus the textarea's own padding

/** The composer's text box. It reads and writes the chat's draft in `draftText`, so a keystroke renders this and its two neighbours below, not the thread. */
function DraftBox({ draftKey, inputRef, reply, disabled, placeholder, onTyped, onSubmit, onEscape }: {
  draftKey: string;
  inputRef: React.RefObject<HTMLTextAreaElement>;
  reply: ReplyTarget | null;
  disabled: boolean;
  placeholder: string;
  onTyped(): void;
  onSubmit(): void;
  onEscape(): void;
}) {
  const text = useDraftText(draftKey);
  // The box grows with the text, one to eight lines.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_COMPOSER_PX)}px`;
  }, [inputRef, text, reply]);
  return (
    <textarea
      ref={inputRef}
      rows={1}
      value={text}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => {
        draftText.set(draftKey, e.target.value);
        onTyped();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onSubmit();
        } else if (e.key === 'Escape' && reply) {
          e.preventDefault();
          onEscape();
        }
      }}
    />
  );
}

/** The send button: ready when the text or an attachment is there. */
function SendButton({ draftKey, hasAttachments, canWrite, onClick }: { draftKey: string; hasAttachments: boolean; canWrite: boolean; onClick(): void }) {
  const hasContent = useDraftText(draftKey).trim() !== '' || hasAttachments;
  return (
    <button type="button" className={`send${hasContent ? ' ready' : ''}`} aria-label={t('thread.send')} disabled={!canWrite || !hasContent} onClick={onClick}>
      <ArrowUp />
    </button>
  );
}

/** The line at the left of the composer foot: the command hint while the text starts with "!", else the usual hint (`otherHint`). */
function ComposerHint({ draftKey, canWrite, name, otherHint }: { draftKey: string; canWrite: boolean; name: string; otherHint: string }) {
  const text = useDraftText(draftKey);
  return <span className="hint">{canWrite && commandOf(text) !== null ? t('composer.commandHint', { name }) : otherHint}</span>;
}

/** A picker in the footer: the face reads "Model: Opus"; the native menu behind it lists the options (the current one has the check). */
function QuietSelect({ label, shown, tip, value, disabled, onChange, children }: { label: string; shown: string; tip?: string; value: string; disabled: boolean; onChange(value: string): void; children: React.ReactNode }) {
  const el = (
    <span className={`quiet-select${disabled ? ' disabled' : ''}`}>
      <span className="quiet-face" aria-hidden="true">
        {shown}
        <ChevronRight size={12} className="quiet-chev" />
      </span>
      <select aria-label={label} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </span>
  );
  return tip ? <Tooltip label={tip} placement="top">{el}</Tooltip> : el;
}

interface Props {
  orgId: string;
  threadId: ThreadId;
  title: string;
  thread: ThreadInfo | undefined;
  speakerFallback: string;
  isCos: boolean;
  cosName: string;
  tabStatus: TabStatus | null;
  persona: string;
  permissions: PermissionRequest[];
  /** The waiting item being replied to (chief of staff only); shown as a chip in the composer. */
  reply: ReplyTarget | null;
  focusNonce: number;
  /** A tip was clicked (chief of staff only): when `nonce` is new, the box takes focus and selects `selStart`..`selEnd` (the text is already in `draftText`). */
  insertRequest?: { nonce: number; selStart: number; selEnd: number } | null;
  /** The insert request was applied: the app drops it, so a later mount of this chat does not apply it again. */
  onInsertDone?(): void;
  onClearReply(): void;
  /** Puts a reply chip back (after a refused send). */
  onRestoreReply(target: ReplyTarget): void;
  /** The chat did work since it opened or since its last handoff (the Hand over button is enabled). */
  pendingWork: boolean;
  onHandOver(): void;
  /** Opens this org's Settings (the permission card links to it). */
  onOpenSettings(): void;
  /** Writes an org setting (the footer's mode select); App handles a failure with a toast. */
  onSetSettings(patch: SettingsPatch): void;
  /** The avatars beside the messages (the CEO's, and the chief of staff's or this chat's department's); none: no avatar column content. */
  avatars?: ChatAvatars;
  /** Where the chat timeline column goes (chief of staff chat only): an element at the left edge of the org's body. Null or missing: no timeline. */
  timelineSlot?: HTMLElement | null;
  /** A requirement fails (the prerequisite banner is shown): the composer cannot send until it is fixed. */
  sendPaused?: boolean;
  /** The right side panel is open (it takes room the docked timeline panel needs). */
  rightPanelOpen?: boolean;
  /** The saved `timelineOpen` of the org; undefined while the settings are not loaded. */
  timelineSaved?: boolean;
}

/** A chapter being continued from the composer: the next message goes through `resumeChapter`. `quote` is the old message it replies to. */
interface ResumeDraft {
  slug: string;
  title: string;
  quote?: { entryId: string; author: string; time: string; text: string };
  nonce: number;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function ThreadView(p: Props) {
  const { thread } = p;
  // Switching the org to Auto mode waits for this inline confirm.
  const [confirmAuto, setConfirmAuto] = useState(false);
  const entries = useMemo(() => thread?.entries ?? [], [thread?.entries]);
  const baseRows = useMemo(() => groupRows(withDaySeparators(entries)), [entries]);
  const quotes = useMemo(() => answeredMessages(entries), [entries]);
  // The reply being written: markers already in the text show as plain quotes (it answers no known messages yet).
  const streamText = thread?.streaming;
  const streamPlaced = useMemo(() => {
    const split = streamText ? splitQuoteMarkers(streamText) : null;
    return split && split.sections.length > 0 ? placeQuotes(split, undefined) : null;
  }, [streamText]);

  // ----- chapters (the chief of staff chat only) -----
  const itemCtx = useContext(ItemCodeContext);
  const { info: chInfo, finishedNow, ackDone } = useChaptersInfo(p.orgId, p.isCos);
  const chapters = useMemo(() => (p.isCos ? chaptersFromEntries(entries, chInfo?.backfillChapters ?? [], chInfo?.cards ?? []) : []), [p.isCos, entries, chInfo]);
  const owners = useMemo(() => entryOwners(entries, chapters), [entries, chapters]);
  const uiLoc = uiLocale();
  const topics = useMemo(() => (p.isCos ? topicsFromChapters(chapters, entries, owners, chInfo?.backfillChapters ?? []) : []), [p.isCos, chapters, entries, owners, chInfo]);
  // The tree of periods is built once: the timeline shows it and the sticky line names the period of the topic in view.
  const periodSummaries = chInfo?.periods ?? EMPTY_PERIOD_SUMMARIES;
  const today = localDayOf(new Date()) ?? '';
  const nodes = useMemo(() => (p.isCos ? buildTimeline(topics, today, uiLoc, periodSummaries) : []), [p.isCos, topics, today, uiLoc, periodSummaries]);
  const newestSlug = useMemo(() => currentChapterSlug(entries, owners), [entries, owners]);
  // The topic the reader is looking at comes from the scroll position (measured below); the newest message's topic stands in until then.
  const [measuredSlug, setMeasuredSlug] = useState<string | null>(null);
  const topicsById = useMemo(() => new Map(topics.map((tp) => [tp.id, tp])), [topics]);
  const inViewSlug = measuredSlug && topicsById.has(measuredSlug) ? measuredSlug : newestSlug;
  const inViewTopic = inViewSlug ? topicsById.get(inViewSlug) : undefined;
  const periodOfTopic = useMemo(() => topLevelByTopic(nodes), [nodes]);
  const stickyShown = p.isCos && !!inViewTopic;
  const onSetSettings = p.onSetSettings;
  const timeline = useTimelinePanel({ saved: p.timelineSaved, rightPanelOpen: p.rightPanelOpen ?? false, persist: (open) => onSetSettings({ timelineOpen: open }) });
  useTimelineShortcut(timeline.toggle, p.isCos);
  const rows = baseRows;
  const [cardSlug, setCardSlug] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // The pass the dialog is on (redo the topics, write the missing lines), or null for the first-run offer.
  const [dialogPass, setDialogPass] = useState<BackfillPass | null>(null);
  const passes = useMemo(() => (p.isCos ? backfillPasses(chInfo) : []), [p.isCos, chInfo]);
  const [resume, setResume] = useState<ResumeDraft | null>(null);
  const notice = useMemo(() => (p.isCos ? backfillNotice(chInfo, entries, finishedNow) : null), [p.isCos, chInfo, entries, finishedNow]);
  const handingOver = p.tabStatus === 'handing-over';
  const speaker = stripMarkdown(thread?.speaker || p.speakerFallback);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // The scroll box as state too, so the virtual list gets it once it is mounted.
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const setBody = useCallback((el: HTMLDivElement | null) => {
    bodyRef.current = el;
    setBodyEl(el);
  }, []);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Which topic is under the reading line: measured from the rendered rows, at most once a frame, after a scroll, a resize or a change of content.
  const ownersRef = useRef(owners);
  ownersRef.current = owners;
  const [scrollbarW, setScrollbarW] = useState(0);
  const measureRef = useRef<() => void>(() => undefined);
  measureRef.current = () => {
    const body = bodyRef.current;
    if (!body || !p.isCos) return;
    const top = body.getBoundingClientRect().top;
    const rows = Array.from(body.querySelectorAll<HTMLElement>('[data-entry-id]')).map((el) => ({ id: el.dataset.entryId ?? '', bottom: el.getBoundingClientRect().bottom - top + body.scrollTop }));
    setMeasuredSlug(topicInView(rows, body.scrollTop + READING_OFFSET, (id) => ownersRef.current.get(id)));
    setScrollbarW(Math.max(0, body.offsetWidth - body.clientWidth));
  };
  const measureQueued = useRef(false);
  const measureFrame = useRef(0);
  const scheduleMeasure = useCallback(() => {
    if (measureQueued.current) return;
    measureQueued.current = true;
    measureFrame.current = requestAnimationFrame(() => {
      measureQueued.current = false;
      measureRef.current();
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(measureFrame.current), []);
  // Follows the end while the reader is at the bottom (see stick-to-bottom.ts); the state it exposes drives the Jump button.
  const [stick] = useState(createStickToBottom);
  const [view, setView] = useState<StickState>(() => stick.state());
  const [sent, setSent] = useState(() => readSentCount(storage()));
  const permissions = useLeaving(p.permissions, (r) => r.requestId);
  // Images waiting in the composer: kept per chat while another tab is shown (the view is remounted per chat), like the text draft.
  const draftKey = `${p.orgId}|${p.threadId}`;
  const [imgs, setImgs] = useState<DraftImage[]>(() => draftImages.get(draftKey));
  const imgsRef = useRef(imgs);
  imgsRef.current = imgs;
  // The other files waiting in the composer, kept the same way.
  const [fls, setFls] = useState<DraftFile[]>(() => draftFiles.get(draftKey));
  const flsRef = useRef(fls);
  flsRef.current = fls;
  const fileInput = useRef<HTMLInputElement>(null);
  // The chip as it is now, for the catch of a refused send (the closure of `submit` holds the value from the click). The text is read from `draftText`.
  const nowRef = useRef({ reply: p.reply });
  nowRef.current = { reply: p.reply };
  const nowInsert = useRef<{ selStart: number; selEnd: number; done?(): void } | null>(null);
  nowInsert.current = p.insertRequest ? { selStart: p.insertRequest.selStart, selEnd: p.insertRequest.selEnd, done: p.onInsertDone } : null;
  const imgSeq = useRef(0);
  const [imgError, setImgError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  useEffect(() => draftImages.set(draftKey, imgs), [draftKey, imgs]);
  useEffect(() => draftFiles.set(draftKey, fls), [draftKey, fls]);

  // Messages that were there when the thread first showed do not animate; later ones do.
  const baseline = useRef<Set<string> | null>(null);
  if (baseline.current === null && thread) baseline.current = new Set(entries.map((e) => e.id));

  const syncView = useCallback(() => {
    const next = stick.state();
    setView((v) => (v.pinned === next.pinned && v.hasNew === next.hasNew ? v : next));
  }, [stick]);

  // The controller decides; the view applies. `act` runs one controller call on the scroll box and scrolls to what comes back.
  const act = useCallback(
    (call: (m: ScrollMetrics) => number | null, smooth = false) => {
      const el = bodyRef.current;
      if (!el) return;
      const top = call({ scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, clientHeight: el.clientHeight });
      if (top !== null) el.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
      syncView();
    },
    [syncView],
  );
  // The box or the content changed size without anything new to read (a fold opening, a reflow, the window resizing): follow when pinned.
  const reflow = useCallback(() => act((m) => stick.onContentChange(m, { newContent: false })), [act, stick]);

  // New entries, a turn starting or ending, a permission card, streaming text: follow before the next paint. Only more entries, more
  // permission cards or longer streaming text count as new content (the dot); the other triggers here do not.
  const seen = useRef({ threadId: p.threadId, entries: 0, permissions: 0, streaming: 0 });
  const streamingText = thread?.streaming;
  useLayoutEffect(() => {
    const prev = seen.current;
    const now = { threadId: p.threadId, entries: entries.length, permissions: permissions.length, streaming: streamingText?.length ?? 0 };
    seen.current = now;
    const newContent = prev.threadId === now.threadId && (now.entries > prev.entries || now.permissions > prev.permissions || now.streaming > prev.streaming);
    act((m) => stick.onContentChange(m, { newContent }));
  }, [act, stick, p.threadId, entries.length, streamingText, thread?.busy, permissions.length]);

  // Growth the list above does not see: inside the last message (a re-rendered Markdown block), the live line showing up after its
  // delay, folds opening, the window resizing. The content box and the scroll box both report their size.
  useEffect(() => {
    const body = bodyRef.current;
    const content = contentRef.current;
    if (!body || !content || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      reflow();
      scheduleMeasure();
    });
    ro.observe(content);
    ro.observe(body);
    return () => ro.disconnect();
  }, [reflow, scheduleMeasure]);

  // New messages, another chat, the line appearing: measure at once (before paint), so the line never shows a stale topic.
  useLayoutEffect(() => {
    measureRef.current();
  }, [p.threadId, entries, owners, stickyShown]);

  // Another thread: start at its bottom.
  useLayoutEffect(() => {
    stick.reset();
    act((m) => stick.onSend(m));
  }, [p.threadId, stick, act]);

  useEffect(() => {
    if (p.focusNonce > 0) inputRef.current?.focus();
  }, [p.focusNonce, p.threadId]);

  // A clicked tip: the text is in the box already; focus it and select the "..." part (or put the cursor at the end).
  const insertNonce = p.insertRequest?.nonce;
  useEffect(() => {
    const req = nowInsert.current;
    if (!req) return;
    const id = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(req.selStart, req.selEnd);
      }
      nowInsert.current?.done?.();
    });
    return () => cancelAnimationFrame(id);
  }, [insertNonce]);

  const onScroll = () => {
    act((m) => { stick.onUserScroll(m); return null; });
    scheduleMeasure();
  };
  // The reader means to go up: unpin before the scroll event lands, so the next content change does not pull them back. If the thread has
  // not moved two frames later (a nested scroller took the wheel, a key went to something else), the intent is dropped. One check at a time.
  const settleFrames = useRef<number[]>([]);
  const cancelSettle = useCallback(() => {
    for (const id of settleFrames.current) cancelAnimationFrame(id);
    settleFrames.current = [];
  }, []);
  const intentUp = () => {
    const el = bodyRef.current;
    if (!el) return;
    act((m) => { stick.onUserIntentUp(m); return null; });
    if (settleFrames.current.length > 0) return;
    const startTop = el.scrollTop;
    const first = requestAnimationFrame(() => {
      const second = requestAnimationFrame(() => {
        settleFrames.current = [];
        act((m) => stick.onIntentSettled(m, startTop));
      });
      settleFrames.current = [second];
    });
    settleFrames.current = [first];
  };
  // A clicked quote: unpin like a reader going up (so the content settling around the jump does not pull the view back to the end),
  // scroll to the message it quotes and highlight it for a moment. The handler is stable: the list is memoized.
  const [reveal, setReveal] = useState<{ id: string; nonce: number } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  const goRef = useRef<(id: string) => void>(() => undefined);
  goRef.current = (id) => {
    intentUp();
    setReveal((r) => ({ id, nonce: (r?.nonce ?? 0) + 1 }));
    setFlashId(id);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), FLASH_MS);
  };
  const onGo = useCallback((id: string) => goRef.current(id), []);

  // Chapters: handlers for the rows, the index, the card and the composer. The list is memoized, so the handlers are stable and read the latest values.
  const bySlug = useMemo(() => new Map(chapters.map((c) => [c.slug, c])), [chapters]);
  const startResume = (c: { slug: string; title: string }, quote?: ResumeDraft['quote']) => {
    setResume((r) => ({ slug: c.slug, title: c.title, quote, nonce: (r?.nonce ?? 0) + 1 }));
    act((m) => stick.onSend(m));
  };
  const chLatest = useRef({
    owners,
    openCard: (_slug: string, _title: string): void => undefined,
    jump: (_topic: { id: string; title: string; startEntryId: string | null }): void => undefined,
    openChapter: (_slug: string, _title: string): void => undefined,
    reply: (_id: string): void => undefined,
  });
  chLatest.current = {
    owners,
    openCard: (slug, title) => {
      if (!bySlug.has(slug)) {
        setImgError(t('chapters.refMissing', { title: title || slug }));
        return;
      }
      setCardSlug(slug);
    },
    // A topic with messages in this chat: scroll to its first message (a floating timeline closes). A topic with none: its card.
    jump: (topic) => {
      if (topic.startEntryId) {
        onGo(topic.startEntryId);
        timeline.afterJump();
      } else chLatest.current.openCard(topic.id, topic.title);
    },
    // A `coa:chapter` link in a message: the topic's first message, or the card when it has none here (or is unknown: the card path reports it).
    openChapter: (slug, title) => {
      const c = bySlug.get(slug);
      if (c) chLatest.current.jump({ id: c.slug, title: c.title, startEntryId: c.startEntryId });
      else chLatest.current.openCard(slug, title);
    },
    reply: (id) => {
      const e = entries.find((x) => x.id === id);
      const c = bySlug.get(owners.get(id) ?? '');
      if (e && c) startResume(c, { entryId: id, author: e.author || speaker, time: e.time, text: e.text });
    },
  };
  const onReply = useCallback((id: string) => chLatest.current.reply(id), []);
  const onPass = useCallback((pass: BackfillPass) => {
    setDialogPass(pass);
    setDialogOpen(true);
  }, []);
  const onJumpTopic = useCallback((topic: TimelineTopic) => chLatest.current.jump(topic), []);
  const chRows = useMemo<ChapterRowsInfo | undefined>(
    () =>
      p.isCos ? { starts: segmentStarts(chapters), owners, oldIds: oldEntryIds(entries), onReply } : undefined,
    [p.isCos, chapters, owners, entries, onReply],
  );
  const chapterCtx = useMemo(
    () => (p.isCos ? { ...(itemCtx ?? { prefix: '', onOpen: () => undefined }), onOpenChapter: (slug: string, title: string) => chLatest.current.openChapter(slug, title) } : itemCtx),
    [p.isCos, itemCtx],
  );
  const cardChapter = cardSlug ? bySlug.get(cardSlug) ?? null : null;
  const closeCard = () => setCardSlug(null);
  // Resume from the card, or Reply on an old message: the composer takes focus.
  const resumeNonce = resume?.nonce;
  useEffect(() => {
    if (resumeNonce) inputRef.current?.focus();
  }, [resumeNonce]);
  const intentDown = () => act((m) => { stick.onUserIntentDown(m); return null; });
  const intent = (i: Intent | null) => {
    if (i === 'up') intentUp();
    else if (i === 'down') intentDown();
  };
  useEffect(() => cancelSettle, [cancelSettle]);
  const touchY = useRef(0);

  const canWrite = !handingOver;
  // A requirement fails (the banner is up): typing stays possible, sending waits.
  const sendPaused = !!p.sendPaused;
  const hasAttachments = imgs.length > 0 || fls.length > 0;
  // Screens the files (type, size, count), reads the accepted ones and adds them to the composer; the first problem shows as one line under the box.
  // PNG, JPEG, GIF and WebP go as images (thumbnails); every other file goes as a file (chip).
  const addFiles = (all: File[]) => {
    if (!canWrite || all.length === 0) return;
    const { images, others } = splitFiles(all);
    let firstProblem = '';
    if (images.length > 0) {
      const { accepted, problem } = screenCandidates(imgsRef.current.length, images);
      if (problem) firstProblem = imageProblemText(problem);
      void Promise.all(accepted.map((i) => readImageFile(images[i]))).then((results) => {
        const got: DraftImage[] = [];
        let bad: ImageProblem | null = null;
        for (const r of results) {
          if (typeof r === 'string') bad = bad ?? r;
          else got.push({ key: `img${++imgSeq.current}`, attachment: r });
        }
        if (bad && !problem) setImgError(imageProblemText(bad));
        if (got.length > 0) setImgs((cur) => [...cur, ...got].slice(0, MAX_IMAGES));
      });
    }
    if (others.length > 0) {
      const { accepted, problem } = screenFiles(flsRef.current.length, draftBytes(flsRef.current), others);
      if (problem && !firstProblem) firstProblem = fileProblemText(problem);
      void Promise.all(accepted.map((i) => readAttachment(others[i]))).then((results) => {
        const got: DraftFile[] = [];
        let unreadable = false;
        for (const r of results) {
          if (r) got.push({ key: `file${++imgSeq.current}`, attachment: r });
          else unreadable = true;
        }
        if (unreadable && !problem) setImgError(fileProblemText({ code: 'format', name: '' }));
        if (got.length > 0) setFls((cur) => [...cur, ...got].slice(0, MAX_FILES));
      });
    }
    setImgError(firstProblem);
  };
  const submit = () => {
    const typed = draftText.get(draftKey);
    const text = typed.trim();
    if ((!text && !hasAttachments) || !canWrite || sendPaused) return;
    // "!" runs a command as the user (the main process confirms first): images and the reply chip stay for the next message.
    const command = commandOf(text);
    if (command !== null) {
      const draft = typed;
      void api()
        .runCommand(p.orgId, p.threadId, command)
        .then((started) => {
          if (started && draftText.get(draftKey) === draft) draftText.set(draftKey, '');
          if (started) act((m) => stick.onSend(m));
        })
        .catch((e: unknown) => setImgError(ipcErrorText(e)));
      return;
    }
    const message = p.reply ? (text ? replyMessage(p.reply, text) : replyMessage(p.reply, '').trimEnd()) : text;
    // A chapter being resumed: the message goes through `resumeChapter` (text only). The chip stays until there is text to send.
    if (resume && p.isCos) {
      if (hasAttachments) {
        setImgError(t('chapters.resume.noFiles'));
        return;
      }
      const going = resume;
      void api()
        .resumeChapter(p.orgId, going.slug, message, going.quote)
        .then((res) => {
          if (res.ok) return;
          setImgError(t(`chapters.resume.err.${res.reason}`));
          if (!draftText.get(draftKey)) draftText.set(draftKey, typed);
          setResume((cur) => cur ?? going);
        })
        .catch((e: unknown) => {
          setImgError(ipcErrorText(e));
          if (!draftText.get(draftKey)) draftText.set(draftKey, typed);
          setResume((cur) => cur ?? going);
        });
      setImgError('');
      draftText.set(draftKey, '');
      setResume(null);
      if (p.reply) p.onClearReply();
      setSent(bumpSentCount(storage()));
      act((m) => stick.onSend(m));
      return;
    }
    const sending = imgs.map((i) => i.attachment);
    const sendingFiles = fls;
    // A refused send (the main process checks the images and files again) shows its reason and gives back the text, images, files and reply chip.
    void api()
      .send(p.orgId, p.threadId, message, sending.length > 0 ? sending : undefined, sendingFiles.length > 0 ? sendingFiles.map((f) => f.attachment) : undefined)
      .catch((e: unknown) => {
        if (sending.length === 0 && sendingFiles.length === 0) throw e;
        // Give back what was sent (text, images, reply chip), each part only if that part is empty now.
        const back = restoreAfterRejectedSend(
          { text: typed, images: imgs, reply: p.reply },
          { text: draftText.get(draftKey), images: imgsRef.current, reply: nowRef.current.reply },
        );
        setImgError(ipcErrorText(e));
        setImgs(back.images);
        if (flsRef.current.length === 0) setFls(sendingFiles);
        if (back.text !== draftText.get(draftKey)) draftText.set(draftKey, back.text);
        if (back.reply && back.reply !== nowRef.current.reply) p.onRestoreReply(back.reply);
      });
    setImgs([]);
    setFls([]);
    setImgError('');
    draftText.set(draftKey, '');
    if (p.reply) p.onClearReply();
    setSent(bumpSentCount(storage()));
    act((m) => stick.onSend(m));
  };

  const lastEntry = entries[entries.length - 1];
  const retryText = canWrite && !thread?.busy ? lastUserText(entries) : null;
  const retry = () => {
    if (retryText) {
      act((m) => stick.onSend(m));
      void api().send(p.orgId, p.threadId, retryText);
    }
  };
  // "Ask {persona} to write it" (under a hand-over that found no note): only in an open, idle chat that can be written to.
  const canAskNote = !p.isCos && p.tabStatus === 'open' && canWrite && !sendPaused && !thread?.busy;
  const askNote = () => {
    if (!canAskNote) return;
    act((m) => stick.onSend(m));
    void api().send(p.orgId, p.threadId, t('dept.msg.askNote', { cosName: p.cosName }));
  };
  // The message list is memoized: it gets these callbacks as stable functions that call the latest closures.
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const withdrawOffered = !!thread?.canWithdraw;
  // The offer can go away while the question is open (the message was taken in, background work started).
  useEffect(() => {
    if (!withdrawOffered) setConfirmWithdraw(false);
  }, [withdrawOffered]);
  const withdraw = () => {
    setConfirmWithdraw(false);
    void api()
      .withdrawQueued(p.orgId, p.threadId)
      .then((res) => {
        if (!res || res.withdrawn.length === 0) {
          setImgError(t('thread.withdraw.failed'));
          return;
        }
        // The withdrawn messages' text goes back into the box, in order, before whatever is typed there.
        const back = res.withdrawn.map((w) => w.text).filter(Boolean).join('\n\n');
        const typed = draftText.get(draftKey);
        draftText.set(draftKey, typed.trim() ? `${back}\n\n${typed}` : back);
        inputRef.current?.focus();
      })
      .catch((e: unknown) => setImgError(ipcErrorText(e)));
  };
  const latest = useRef({ retry, askNote, withdraw: () => setConfirmWithdraw(true) });
  latest.current = { retry, askNote, withdraw: () => setConfirmWithdraw(true) };
  const onWithdraw = useCallback(() => latest.current.withdraw(), []);
  const onRetry = useCallback(() => latest.current.retry(), []);
  const onAskNote = useCallback(() => latest.current.askNote(), []);
  const onStart = useCallback(() => inputRef.current?.focus(), []);
  const isFresh = useCallback((id: string) => baseline.current !== null && !baseline.current.has(id), []);
  const fillDraft = (text: string) => {
    draftText.set(draftKey, text);
    inputRef.current?.focus();
  };

  const showFootRun = thread?.runDefaults;
  const handoffs = p.isCos && thread ? thread.handoffsWaiting : 0;
  const empty = !!thread && entries.length === 0 && !thread.streaming && !thread.busy;
  const inbox = p.isCos ? thread?.inbox ?? [] : [];
  const askInbox = () => {
    act((m) => stick.onSend(m));
    return api().send(p.orgId, p.threadId, t('cos.msg.processInbox'));
  };
  const showHead = !p.isCos && (canWrite || handingOver);
  const placeholder = handingOver ? t('thread.handingOverPlaceholder') : t('thread.placeholder', { name: speaker || stripMarkdown(p.title) });

  return (
    <ItemCodeContext.Provider value={chapterCtx}>
    <section
      className="thread"
      onDragEnter={(e) => {
        if (!dragHasFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        setDragOver(canWrite);
      }}
      onDragOver={(e) => {
        if (!dragHasFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = canWrite ? 'copy' : 'none';
        if (canWrite && !dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        if (!dragHasFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        setDragOver(false);
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {showHead && (
        <div className="thread-head">
          {handingOver ? (
            <span className="head-handing">
              <Spinner />
              {t('tab.handingOver', { cosName: p.cosName })}
            </span>
          ) : (
            <HandOverButton pendingWork={p.pendingWork} cosName={p.cosName} persona={p.persona} onClick={p.onHandOver} />
          )}
        </div>
      )}

      {notice && chInfo && <BackfillLine variant="banner" orgId={p.orgId} notice={notice} info={chInfo} onReview={() => { setDialogPass(null); setDialogOpen(true); }} onHideDone={ackDone} />}

      <div className="thread-scroll">
        {stickyShown && inViewTopic && (
          <div className="thread-topic" style={{ right: scrollbarW }}>
            <span className="sr-only">{t('timeline.stickyPrefix')} </span>
            {periodOfTopic.get(inViewTopic.id) && (
              <>
                <span className="thread-topic-period">{periodOfTopic.get(inViewTopic.id)!.name}</span>
                <span className="thread-topic-sep" aria-hidden="true">/</span>
              </>
            )}
            <span className="thread-topic-title">{inViewTopic.title}</span>
          </div>
        )}
        <div
          className="thread-body"
          ref={setBody}
          onScroll={onScroll}
          onWheel={(e) => intent(wheelIntent(e.deltaX, e.deltaY, !!bodyRef.current && nestedScrollerConsumes(e.target, bodyRef.current, e.deltaY)))}
          onTouchStart={(e) => { touchY.current = e.touches[0]?.clientY ?? 0; }}
          onTouchMove={(e) => {
            const y = e.touches[0]?.clientY ?? 0;
            if (y > touchY.current) intentUp(); // the finger moves down: the content goes up
            else if (y < touchY.current) intentDown();
            touchY.current = y;
          }}
          onKeyDown={(e) => {
            if (!e.defaultPrevented) intent(scrollKeyIntent(e.key, e.shiftKey, keyTargetOf(e.target)));
          }}
        >
          <div className={stickyShown ? 'thread-content has-topic' : 'thread-content'} ref={contentRef}>
            {empty && (
              <div className="thread-empty">
                <LogoMark size={40} />
                <h3>{t('thread.empty', { name: speaker })}</h3>
                {p.isCos && canWrite && (
                  <div className="suggestions">
                    {[1, 2, 3].map((n) => (
                      <Button key={n} variant="quiet" onClick={() => fillDraft(t(`thread.suggest.${n}`))}>
                        {t(`thread.suggest.${n}`)}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <MessageList
              rows={rows}
              chapters={chRows}
              quotes={quotes}
              onGo={onGo}
              flashId={flashId}
              reveal={reveal}
              stickyShown={stickyShown}
              orgId={p.orgId}
              speaker={speaker}
              lastId={lastEntry?.id}
              retryOffered={retryText !== null}
              canAskNote={canAskNote}
              ticks={thread?.ticks}
              canWithdraw={withdrawOffered}
              onWithdraw={onWithdraw}
              isFresh={isFresh}
              onRetry={onRetry}
              onStart={onStart}
              onAskNote={onAskNote}
              scrollEl={bodyEl}
              avatars={p.avatars}
            />
            {thread?.commands?.map((c) => (
              <div key={c.id} className="row-wrap new">
                <div className="msg user command">
                  <div className="plate-command">
                    <div className="command-by">{t('command.ranBy')}</div>
                    <pre className="command-line">! {c.command}</pre>
                    <div className="command-status running">
                      <Spinner delay={0} />
                      {t('command.running')}
                      <Button variant="quiet" onClick={() => void api().cancelCommand(p.orgId, p.threadId, c.id)}>
                        {t('command.stop')}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            {(thread?.busy || thread?.streaming) && (
              <div className="row-wrap new live-row">
                <div className={`msg assistant${thread.streaming ? ' streaming' : ''}${p.avatars ? ' has-av' : ''}`}>
                  <MsgAvatar who={p.avatars?.self} name={speaker} />
                  <NameLine name={speaker} time="" you={false} />
                  {thread.busy && <LiveLine
                      thread={thread}
                      permissionPending={permissions.some((x) => !x.leaving && !isQuestionRequest(x.item))}
                      questionPending={permissions.some((x) => !x.leaving && isQuestionRequest(x.item))}
                    />}
                  {thread.streaming && (streamPlaced ? (
                    <QuotedSections placed={streamPlaced} onGo={noGo} />
                  ) : (
                    <div className="text md">
                      <Markdown text={thread.streaming} itemCodes />
                    </div>
                  ))}
                </div>
              </div>
            )}
            {permissions.map(({ item, leaving }) => (
              <div key={item.requestId} className="row-wrap new">
                <Fold open={!leaving} className="perm-fold">
                  {isQuestionRequest(item) ? <QuestionCard request={item} /> : <PermissionCard request={item} onOpenSettings={p.onOpenSettings} />}
                </Fold>
              </div>
            ))}
            {handingOver && <div className="line system">{t('thread.handingOver', { persona: stripMarkdown(p.persona) })}</div>}
          </div>
        </div>
        <Presence present={!view.pinned} exitMs={120}>
          {(state) => {
            const label = view.hasNew ? t('thread.jumpLatestNew') : t('thread.jumpLatest');
            return (
              <Tooltip label={label} placement="top">
                <button type="button" className="jump" data-state={state} aria-label={label} onClick={() => act((m) => stick.jump(m), true)}>
                  <ArrowDown />
                  {view.hasNew && <span className="jump-dot" aria-hidden="true" />}
                </button>
              </Tooltip>
            );
          }}
        </Presence>
      </div>

      <InboxBanner orgId={p.orgId} notes={inbox} held={p.isCos ? thread?.inboxHeld ?? 0 : 0} cosName={p.cosName} disabled={!canWrite || sendPaused} busy={!!thread?.busy} onAsk={askInbox} />

      <div className="composer-wrap">
        {confirmWithdraw && withdrawOffered && (
          <div className="withdraw-confirm" role="alertdialog" aria-label={t('thread.withdraw.confirm')}>
            <span>{t('thread.withdraw.confirm')}</span>
            <Button onClick={withdraw}>{t('thread.withdraw.yes')}</Button>
            <Button variant="quiet" onClick={() => setConfirmWithdraw(false)}>{t('thread.withdraw.no')}</Button>
          </div>
        )}
        <div
          className={`composer${canWrite ? '' : ' disabled'}${dragOver ? ' dragover' : ''}`}
          onPaste={(e) => {
            if (!canWrite) return;
            const files = imageFilesFromPaste(e.clipboardData.items);
            if (files.length === 0) return; // plain text (or nothing we take): the textarea pastes as usual
            e.preventDefault();
            addFiles(files);
          }}
        >
          {resume && (
            <div className="reply-chip resume-chip" role="group" aria-label={t('chapters.resuming', { title: resume.title })}>
              <span className="reply-label">{t('chapters.resuming', { title: resume.title })}</span>
              <button type="button" className="reply-close" aria-label={t('chapters.resume.remove')} onClick={() => { setResume(null); inputRef.current?.focus(); }}>
                <X size={16} />
              </button>
            </div>
          )}
          {resume?.quote && (
            <div className="reply-chip quote-chip">
              <button type="button" className="quote-jump" aria-label={t('chapters.quote.jump', { text: quoteLine(resume.quote.text) })} onClick={() => onGo(resume.quote!.entryId)}>
                <span className="reply-text">{quoteLine(resume.quote.text)}</span>
              </button>
              <button type="button" className="reply-close" aria-label={t('chapters.quote.remove')} onClick={() => { setResume((r) => (r ? { ...r, quote: undefined } : r)); inputRef.current?.focus(); }}>
                <X size={16} />
              </button>
            </div>
          )}
          {p.reply && (
            <div className="reply-chip">
              {p.reply.code && <span className="sr-only">{t('composer.replyingTo')}</span>}
              {p.reply.code ? <code className="reply-code">{p.reply.code}</code> : <span className="reply-label">{t('composer.replyingTo')}</span>}
              {p.reply.text && <span className="reply-text">{p.reply.text}</span>}
              <button type="button" className="reply-close" aria-label={t('composer.removeReply')} onClick={() => { p.onClearReply(); inputRef.current?.focus(); }}>
                <X size={16} />
              </button>
            </div>
          )}
          <ComposerThumbs
            images={imgs}
            onRemove={(key) => {
              setImgs((cur) => cur.filter((i) => i.key !== key));
              setImgError('');
              inputRef.current?.focus();
            }}
          />
          <ComposerFiles
            files={fls}
            onRemove={(key) => {
              setFls((cur) => cur.filter((f) => f.key !== key));
              setImgError('');
              inputRef.current?.focus();
            }}
          />
          <div className="composer-row">
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              tabIndex={-1}
              aria-label={t('composer.attachInput')}
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = '';
                inputRef.current?.focus();
              }}
            />
            <Tooltip label={t('composer.attach')} placement="top">
              <button type="button" className="attach" aria-label={t('composer.attach')} disabled={!canWrite} onClick={() => fileInput.current?.click()}>
                <Paperclip />
              </button>
            </Tooltip>
            <DraftBox
              draftKey={draftKey}
              inputRef={inputRef}
              reply={p.reply}
              disabled={!canWrite}
              placeholder={placeholder}
              onTyped={() => setImgError('')}
              onSubmit={submit}
              onEscape={p.onClearReply}
            />
            <SendButton draftKey={draftKey} hasAttachments={hasAttachments} canWrite={canWrite && !sendPaused} onClick={submit} />
          </div>
        </div>
        {hasVideo(fls) && <p className="composer-note">{t('composer.videoHint')}</p>}
        {imgError && (
          <p className="composer-error" role="alert">
            {imgError}
          </p>
        )}
        {confirmAuto && (
          <AutoModeConfirm
            onConfirm={() => {
              setConfirmAuto(false);
              p.onSetSettings({ permissionMode: 'auto' });
            }}
            onCancel={() => setConfirmAuto(false)}
          />
        )}
        <div className="composer-foot">
          {/* The hint gives way first: it hides while a change waits for the next message, and shrinks before the pickers. */}
          <ComposerHint
            draftKey={draftKey}
            canWrite={canWrite}
            name={speaker || stripMarkdown(p.title)}
            otherHint={canWrite && showHint(sent) && !runPendingNote(thread) ? t('composer.hint') : ''}
          />
          <span className="foot-right">
            {handoffs > 0 && <span className="chip teal">{handoffs === 1 ? t('thread.handoffWaiting') : t('thread.handoffsWaiting', { count: handoffs })}</span>}
            {showFootRun && thread?.runDefaults ? (
              <>
                <QuietSelect
                  label={t('thread.model.label')}
                  shown={chatModelShown(thread.runChoice?.model, thread.runDefaults.model, thread.resolvedModel)}
                  tip={chatModelTip(thread.runChoice?.model, thread.runDefaults.model, thread.resolvedModel)}
                  disabled={handingOver}
                  value={thread.runChoice?.model ?? ''}
                  onChange={(v) => void api().setThreadRun(p.orgId, p.threadId, { model: v || null })}
                >
                  {chatModelOptions({ defaultModel: thread.runDefaults.model, defaultPinned: thread.runDefaults.pinned, tiers: thread.modelTiers, current: thread.runChoice?.model, seen: thread.seenModels, resolved: thread.resolvedModel }).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </QuietSelect>
                <QuietSelect
                  label={t('thread.effort.label')}
                  shown={chatEffortShown(thread.runChoice?.effort, thread.runDefaults.effort)}
                  disabled={handingOver}
                  value={thread.runChoice?.effort ?? ''}
                  onChange={(v) => void api().setThreadRun(p.orgId, p.threadId, { effort: (v || null) as EffortLevel | null })}
                >
                  {chatEffortOptions(thread.runDefaults.effort, thread.runDefaults.effortFromAgent).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </QuietSelect>
                <QuietSelect
                  label={t('thread.mode.label')}
                  shown={chatModeShown(thread.permissionMode)}
                  disabled={handingOver}
                  value={thread.permissionMode ?? 'default'}
                  onChange={(v) => {
                    const next = v as PermissionMode;
                    if (needsAutoConfirm(thread.permissionMode, next)) setConfirmAuto(true);
                    else p.onSetSettings({ permissionMode: next });
                  }}
                >
                  {PERMISSION_MODES.map((m) => (
                    <option key={m} value={m} title={t(`settings.mode.${m}.hint`)}>
                      {t(`settings.mode.${m}`)}
                    </option>
                  ))}
                </QuietSelect>
                {runPendingNote(thread) && <span className="muted small">{runPendingNote(thread)}</span>}
                {!runPendingNote(thread) && autoModeFallback(thread) && (
                  <Tooltip label={autoModeFallbackReason(thread)} placement="top">
                    <span className="muted small" tabIndex={0} aria-label={`${t('thread.autoOff.note')}. ${autoModeFallbackReason(thread)}`}>
                      {t('thread.autoOff.note')}
                    </span>
                  </Tooltip>
                )}
              </>
            ) : (
              runLabel(thread?.model, thread?.effort) && <span className="muted small">{runLabel(thread?.model, thread?.effort)}</span>
            )}
          </span>
        </div>
      </div>
      {p.isCos && p.timelineSlot &&
        createPortal(
          <Timeline orgId={p.orgId} topics={topics} nodes={nodes} entries={entries} owners={owners} locale={uiLoc} inViewSlug={inViewSlug} panel={timeline} onJump={onJumpTopic} passes={passes} onPass={onPass} />,
          p.timelineSlot,
        )}
      {p.isCos && (
        <>
          <ChapterCard
            chapter={cardChapter}
            onClose={closeCard}
            onResume={(c) => {
              setCardSlug(null);
              startResume(c);
            }}
            onShow={(c) => {
              setCardSlug(null);
              if (c.startEntryId) onGo(c.startEntryId);
            }}
          />
          <BackfillDialog orgId={p.orgId} cosName={p.cosName} open={dialogOpen} onClose={() => setDialogOpen(false)} pass={dialogPass} busy={chInfo?.backfill.status === 'running'} />
        </>
      )}
    </section>
    </ItemCodeContext.Provider>
  );
}
