import { Fragment, memo, type ComponentProps, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AttachmentList,
  ChatMessage,
  CommandMessage,
  ComposerDropZone,
  ComposerHandoffChip,
  Composer,
  ConfirmBar,
  DayDivider,
  Dot,
  ErrorPlate,
  CommandBox,
  Disclosure,
  HandoffCard,
  Icon,
  IconButton,
  InboxBanner as InboxBannerView,
  MarkdownBody,
  ReplyQuotes,
  SelectionAction,
  SystemLine,
  LinkButton,
  ThreadEmpty,
  ThreadHead,
  Tooltip,
  TopicLine,
  TurnActivity,
  type ComposerChipData,
} from '@ceo-of-agents/design-system';
import type { ClaudeUpdateStatus, HeldNoteInfo, InboxPendingNote, PermissionMode, PermissionRequest, SettingsPatch, TabStatus, ThreadEntry, ThreadId, ThreadInfo, MessageState } from '../shared/types';
import { isQuestionRequest } from '../shared/questions';
import { PermissionCard } from './PermissionCard';
import { QuestionCard } from './QuestionCard';
import { t, uiLocale } from '../shared/strings';
import { SignInNotice } from './SignInNotice';
import { useUiLanguage } from './ui-language';
import { EMPTY_PERIOD_SUMMARIES } from '../shared/periods';
import { buildTimeline, topicsFromChapters, type TimelineTopic } from '../shared/timeline';
import { topLevelByTopic } from '../shared/timeline-search';
import type { LookTarget, ResolvedLook } from '../shared/looks';
import { api } from './api';
import { ComposerFileItems, MessageFiles, hasVideo, videoHintText } from './ComposerFiles';
import { ComposerThumbItems, MessageImages } from './ComposerImages';
import { PauseNotice } from './PauseNotice';
import { ImageLightbox } from './ImageLightbox';
import { AnswerPictures, PictureChatContext, PictureViewer, type PictureChat, type PictureToast, type PictureViewing } from './AnswerPictures';
import { AnswerResults, ResultChatContext, type ResultChat } from './AnswerResults';
import { refreshChatResults } from './result-store';
import { useResultPanel } from './result-panel';
import { autoOpenResult, isComposing, watchComposing, type AutoOpenPick } from './result-auto-run';
import type { AutoOpenPlace } from './result-auto';
import { isCovered, somethingOpen } from './overlay-watch';
import { hideOpenPicture, pictureKey } from '../shared/pictures';
import { MAX_IMAGES, imageProblemText, type ImageProblem } from '../shared/images';
import { MAX_FILES, fileProblemText, screenFiles } from '../shared/attachments';
import { draftBytes, draftFiles, readAttachment, splitFiles, type DraftFile } from './composer-files';
import { draftText, useDraftText } from './draft-text';
import { draftContext, quoteInput, useDraftContext, type DraftContext, type DraftQuote } from './draft-context';
import { useMessageSelection } from './selection';
import { isMac } from './platform';
import { cutQuote } from '../shared/quote';
import { draftImages, ipcErrorText, readImageFile, restoreAfterRejectedSend, screenCandidates, type DraftImage } from './composer-images';
import { writeClipboard } from './copy-logic';
import { useLooksContext } from './look-context';
import { useDsAvatars } from './ds-avatar';
import { autoModeFallback, autoModeFallbackReason, needsAutoConfirm, chatModeShown, elapsedLabel, livePhase, runLabel, runPendingNote, stepsLabel, withDaySeparators, sendsInboxRequest } from './logic';
import { ItemCodeContext, Markdown } from './Markdown';
import { chaptersFromEntries, localDayOf, quotableText, topicsStartedAt, withDefinitions, type Chapter } from '../shared/chapters';
import { type BackfillPass, backfillNotice, backfillPasses, currentChapterSlug, entryOwners, oldEntryIds, segmentStarts, topicLayout, type TopicLayout } from './chapter-logic';
import { ChapterMarkerRow, ResumedFromRow, SentQuote } from './ChapterRows';
import { ChapterCard } from './ChapterCard';
import { ChatModelPicker } from './ChatModelPicker';
import { ModeMenu } from './ModeMenu';
import { HeldNotes } from './HeldNotes';
import { NO_LINES, takeUnread, type ChatLine } from './chat-lines';
import { ModelUpdateLine } from './ModelUpdateLine';
import { BackfillDialog, BackfillLine } from './ChapterBackfill';
import { useChaptersInfo } from './useChapters';
import { Timeline } from './Timeline';
import { jumpToRow } from './jump-scroll';
import { useReadingPosition, useVirtualReading } from './reading-position';
import { READING_OFFSET, timelineMode, topicInView } from './timeline-logic';
import { useTimelinePanel } from './useTimelinePanel';
import type { TimelineStreams } from './timeline-streams-logic';
import { useTimelineShortcut } from './timeline-shortcut';
import { plainLines, stripMarkdown } from './markdown-safety';
import { copyTextWithQuotes, placeQuotes, splitQuoteMarkers, type PlacedQuotes } from './quote-markers';
import {
  activitySummary, bumpSentCount, clockTime, commandOf, commandStatus, errorAction, errorReason, groupRows, isProcessExited, lastUserText, mergeLeaving, normalizeSteps, readSentCount,
  replyMessage, answeredMessages, showHint, stepDuration, tickLabel, sessionDividerLabel, type AnsweredMessage, type GroupedRow, type Leaving, type ReplyTarget,
} from './thread-logic';
import { Fold } from './ui/Fold';
import { useDelayed } from './ui/hooks';
import { keyTargetOf, nestedScrollerConsumes, scrollKeyIntent, wheelIntent, type Intent } from './scroll-intent';
import { createStickToBottom, type ScrollMetrics, type StickState } from './stick-to-bottom';
import { formatDayMonth, formatWeekdayDayMonth } from '../shared/format';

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

/** Who a chat avatar shows: the display name (accessible name), the resolved look and whose look it is. */
export interface ChatAvatar {
  name: string;
  look: ResolvedLook | null | undefined;
  /** Whose look it is. Absent: the avatar is drawn for the speaker's role. */
  target?: LookTarget;
}

/** The avatars of a chat: the CEO's for user messages, and the one of whoever answers here (the chief of staff, or the department of this chat). */
export interface ChatAvatars {
  you: ChatAvatar;
  self: ChatAvatar;
  /** The org's departments (id, agent name, display name, look): a handoff card shows its department's avatar. Absent: none. */
  departments?: Array<{ id: string; agent: string; name: string; look: ResolvedLook | null | undefined }>;
}

type MessageAvatar = ComponentProps<typeof ChatMessage>['avatar'];

/** What the package's message avatar takes from a look, through the one shared helper (`useDsAvatars`). `fallback` is the avatar kind when there is no target. */
function useChatAvatar(who: ChatAvatar | undefined, fallback: 'person' | 'cos' | 'department'): MessageAvatar {
  const { orgId } = useLooksContext();
  const target: LookTarget = who?.target ?? (fallback === 'person' ? { kind: 'ceo' } : fallback === 'cos' ? { kind: 'cos' } : { kind: 'department', id: '' });
  const avatars = useDsAvatars(orgId, who ? [{ id: 'who', target, look: who.look, name: who.name }] : []);
  return who ? avatars.who : undefined;
}

/** The avatar's press action: opens the sender's look (the same modal the old avatar button opened). None without a target or an app around it. */
function useAvatarAction(who: ChatAvatar | undefined): { onAvatarClick?: () => void; avatarLabel?: string } {
  const { openLook } = useLooksContext();
  const target = who?.target;
  if (!who || !target || !openLook) return {};
  return { onAvatarClick: () => openLook(target), avatarLabel: t('thread.avatar.openLook', { name: who.name }) };
}

/**
 * The banner above the chief of staff's composer: handoff notes wait in inbox/. It shows the notes it is given and nothing
 * when there are none (whether to offer them is decided in the main process). The button stays disabled from the first
 * click until the request is taken, so a double click asks once. Notes on hold are not in `notes` (see `HeldNotes`).
 */
export function InboxBanner({ notes, cosName, disabled, busy, onAsk }: { notes: InboxPendingNote[]; cosName: string; disabled: boolean; busy: boolean; onAsk(): Promise<unknown> | void }) {
  const [asked, setAsked] = useState(false);
  // The ref guards two clicks that arrive before the next render; the state disables the button.
  const sent = useRef(false);
  const release = () => {
    sent.current = false;
    setAsked(false);
  };
  if (notes.length === 0) return null;
  const click = () => {
    if (sent.current || disabled || busy) return;
    sent.current = true;
    setAsked(true);
    Promise.resolve(onAsk()).then(release, release);
  };
  return (
    <InboxBannerView
      text={t(notes.length === 1 ? 'cos.inbox.waiting.one' : 'cos.inbox.waiting.many', {
        count: notes.length,
        names: [...new Set(notes.map((n) => n.name ?? t('cos.inbox.unknown')))].join(', '),
      })}
      actionLabel={t('cos.inbox.ask', { cosName })}
      actionDisabled={disabled || busy || asked}
      onAction={click}
    />
  );
}

type ErrorAction = ReturnType<typeof errorAction>;

function ErrorLine({ text, detail, action, persona, onRetry, onStart, onAskNote, onContinue, fix }: { /** A way to the place that solves it, instead of the usual button. */ fix?: { label: string; run?(): void }; text: string; /** The raw technical text, behind "Show details". */ detail?: string; action: ErrorAction; persona: string; onRetry(): void; onStart(): void; onAskNote(): void; onContinue?(): void }) {
  const button =
    fix?.run ? fix
    : action === 'retry' ? { label: t('activity.retry'), run: onRetry }
    : action === 'askNote' ? { label: t('dept.askNote', { persona }), run: onAskNote }
    : action === 'continue' ? { label: t('thread.contextFull.continue'), run: onContinue }
    : action ? { label: t('error.startAgain'), run: onStart }
    : null;
  return (
    <ErrorPlate groupLabel={t('thread.errorLabel')} actionLabel={button?.label} onAction={button?.run}>
      {errorReason(text)}
      {detail !== undefined && (
        <Disclosure label={t('thread.contextFull.details')}>
          <CommandBox command={detail} copyLabel={t('thread.contextFull.copy')} copiedLabel={t('thread.contextFull.copied')} copyFailedLabel={t('copy.failed')} onCopy={writeClipboard} />
        </Disclosure>
      )}
    </ErrorPlate>
  );
}

/** Under the last turn refused for want of a sign-in: the shared "Sign in", gone once it worked. */
function SignInAgain() {
  const [done, setDone] = useState(false);
  return done ? null : <SignInNotice text={t('thread.signInAgain')} onSignedIn={() => setDone(true)} />;
}

/** A finished turn: "6 steps, 0:42", unfolding into the list of steps. */
function TurnSummary({ entry, fresh }: { entry: ThreadEntry; fresh: boolean }) {
  const steps = normalizeSteps(entry.steps);
  return (
    <TurnActivity
      state="done"
      justDone={fresh}
      summary={activitySummary(entry)}
      stepsLabel={t('thread.stepsLabel')}
      failedLabel={t('thread.stepFailed')}
      steps={steps.map((step) => ({ text: step.text, detail: step.detail, duration: stepDuration(step.durationMs) || undefined, failed: step.failed }))}
    />
  );
}

interface EntryProps {
  entry: ThreadEntry;
  orgId: string;
  speaker: string;
  first: boolean;
  fresh: boolean;
  /** The summary of the turn that wrote this message: shown above the text. */
  activity?: ThreadEntry;
  /** The action of an error line, when it has one. */
  action: ErrorAction;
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
  /** Set on the last entry of the chat when it failed on a too old Claude Code: the live update and whether the message can go again. */
  modelLive?: { claudeUpdate: ClaudeUpdateStatus | null; canRetry: boolean };
  /** "Continue here" under a "context full" error. */
  onContinue?(): void;
  onOpenConnectors?(): void;
  /** See `Props.onOpenScheduled`. */
  onOpenScheduled?(): void;
  avatars?: ChatAvatars;
  /** Topics start in this message (chief of staff chat): its text is drawn in parts, with their dividers between them. */
  topics?: TopicLayout;
  /** Reply on this message (the chats; absent elsewhere, then there is no Reply). */
  onReply?(id: string): void;
  /** Reply shows but cannot be used (the chat is handing over). */
  replyBlocked?: boolean;
  /** The message a sent quote was taken from is still in the chat (the quote jumps to it). */
  quoteSource?: boolean;
  /** The quote this message sent, as it reads on screen (`shownQuote`); absent: as sent. */
  quoteText?: string;
}

/** Copy and Reply of a message with text: the same two, in the same place, for both authors. */
function messageActions(entry: ThreadEntry, name: string, copyText: string, onReply: ((id: string) => void) | undefined, blocked: boolean | undefined, started?: ReadonlySet<string>) {
  if (!quotableText(entry, started).trim()) return {};
  const time = clockTime(entry.time);
  const own = entry.kind === 'user';
  return {
    onCopy: () => writeClipboard(copyText),
    copyLabel: own ? t('message.copyOwn', { time }) : t('message.copyFrom', { name, time }),
    copyTooltip: t('message.copy'),
    copiedLabel: t('copy.copied'),
    copyFailedLabel: t('copy.failed'),
    ...(onReply
      ? {
          onReply: () => onReply(entry.id),
          replyLabel: own ? t('message.replyOwn', { time }) : t('message.replyFrom', { name, time }),
          replyTooltip: t('message.reply'),
          replyDisabledReason: blocked ? t('message.replyBlocked') : undefined,
        }
      : {}),
  };
}

const noGo = (): void => undefined;

/** A field that holds what is typed: a result does not open by itself while the focus is in one (the composer aside). */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** The text of a quote of a whole message: what Reply takes when no passage is selected. */
const wholeQuote = (e: ThreadEntry, quotes: AnsweredMessage[] | undefined, started?: ReadonlySet<string>): string => copyTextWithQuotes(quotableText(e, started), quotes);

/**
 * How a quote reads on screen: a reply quoted whole shows as plain text; a selected passage and the user's own words already
 * are, and stay as they are. For display only: the message keeps the text it was sent with.
 */
export function shownQuote(source: ThreadEntry | undefined, quotes: AnsweredMessage[] | undefined, text: string, started?: ReadonlySet<string>): string {
  if (source?.kind !== 'assistant') return text;
  const whole = cutQuote(wholeQuote(source, quotes, started)).text;
  // A quote taken when only a marker at the start of a reply was left out still holds the later ones: it reads as the quote of now.
  const before = cutQuote(wholeQuote({ ...source, blockStarts: [] }, quotes)).text;
  return text === whole || text === before ? plainLines(whole) : text;
}

/** The user messages a reply answers, as quote buttons at the top of the reply (up to two listed; more fold into "N messages"). */
function ReplyQuote({ quotes, onGo }: { quotes: AnsweredMessage[]; onGo(id: string): void }) {
  const count = quotes.length;
  return (
    <ReplyQuotes
      quotes={quotes.map((q) => ({ id: q.id, text: q.line, label: t('thread.quote.open', { text: q.line }), onJump: () => onGo(q.id) }))}
      foldLabel={t('thread.quote.many', { count })}
      showLabel={t('thread.quote.manyOpen', { count })}
      hideLabel={t('thread.quote.manyClose', { count })}
    />
  );
}

/**
 * A reply's text, each topic divider before the part it opens. The quote markers of all parts are placed together, so each answered
 * message is claimed once; `top` is what is left for the stack above the reply.
 */
function replyBody(parts: TopicLayout['parts'], definitions: string, quotes: AnsweredMessage[] | undefined, onGo: (id: string) => void) {
  const splits = parts.map((part) => splitQuoteMarkers(part.text));
  const placed = placeQuotes({ lead: '', sections: splits.flatMap((s) => s.sections) }, quotes);
  let from = 0;
  const body = parts.map((part, i) => {
    const count = splits[i].sections.length;
    const sections = placed.sections.slice(from, (from += count));
    return (
      <Fragment key={i}>
        {part.topic && <ChapterMarkerRow chapter={part.topic} inline />}
        {count > 0 ? <QuotedSections placed={{ top: [], lead: splits[i].lead, sections }} definitions={definitions} onGo={onGo} /> : part.text !== '' ? <Body text={withDefinitions(part.text, definitions)} /> : null}
      </Fragment>
    );
  });
  return { top: placed.sections.length > 0 ? placed.top : quotes, body };
}

/** The message text as the package's Markdown look, with the chat's safe rendering inside. */
function Body({ text, caret }: { text: string; /** The text is still streaming: the caret follows its last word. */ caret?: boolean }) {
  return (
    <MarkdownBody>
      <Markdown text={text} itemCodes caret={caret} />
    </MarkdownBody>
  );
}

/**
 * A reply whose text has quote markers (`quote-markers.ts`): the quotes no marker claimed at the top, then the lead and each section with
 * its quote right above it (clickable when the marker names an answered message, else the model's label as a plain line).
 */
function QuotedSections({ placed, definitions = '', onGo, caret }: { placed: PlacedQuotes; /** See `replyBody`. */ definitions?: string; onGo(id: string): void; /** The reply is still streaming: the caret goes inside the last text. */ caret?: boolean }) {
  let lastText = -1;
  placed.sections.forEach((s, i) => {
    if (s.text !== '') lastText = i;
  });
  const caretLead = !!caret && lastText < 0 && placed.lead !== '';
  return (
    <>
      {placed.lead !== '' && <Body text={withDefinitions(placed.lead, definitions)} caret={caretLead} />}
      {placed.sections.map((s, i) => (
        <Fragment key={i}>
          <ReplyQuotes
            quotes={[s.quote ? { id: s.quote.id, text: s.quote.line, label: t('thread.quote.open', { text: s.quote.line }), onJump: () => onGo(s.quote!.id) } : { id: `label-${i}`, text: s.label, label: s.label }]}
            foldLabel=""
            showLabel=""
            hideLabel=""
          />
          {s.text !== '' && <Body text={withDefinitions(s.text, definitions)} caret={!!caret && i === lastText} />}
        </Fragment>
      ))}
    </>
  );
}

/** What a message's delivery reads as: one tick queued, two taken in, or the withdrawn note. */
const deliveryOf = (state: MessageState): { state: MessageState; label: string } => ({ state, label: tickLabel(state) });

function HandoffRow({ entry, dep }: { entry: ThreadEntry; dep: NonNullable<ChatAvatars['departments']>[number] | undefined }) {
  const avatar = useChatAvatar(dep ? { name: dep.name, look: dep.look, target: { kind: 'department', id: dep.id } } : undefined, 'department');
  const avatarAction = useAvatarAction(dep ? { name: dep.name, look: dep.look, target: { kind: 'department', id: dep.id } } : undefined);
  return <HandoffCard department={dep?.name ?? ''} avatar={avatar} {...avatarAction} title={stripMarkdown(entry.text)} note={entry.earlierNote ? t('cos.handoff.earlierNote') : undefined} />;
}

export function Entry({ entry, orgId, speaker, first, fresh, activity, action, quotes, onGo, tick, canWithdraw, onWithdraw, onRetry, onStart, onAskNote, onContinue, onOpenScheduled, onOpenConnectors, avatars, topics, onReply, replyBlocked, quoteSource, quoteText, modelLive }: EntryProps) {
  const youAvatar = useChatAvatar(avatars?.you, 'person');
  const selfAvatar = useChatAvatar(avatars?.self, 'cos');
  const youAction = useAvatarAction(avatars?.you);
  const selfAction = useAvatarAction(avatars?.self);
  switch (entry.kind) {
    case 'user': {
      // A log from before quotes were kept on the entry has only the resume's.
      const quoted = entry.quote ?? (entry.resumeOf?.quoteText ? { entryId: entry.resumeOf.quoteEntryId, text: entry.resumeOf.quoteText } : null);
      const sentQuote = quoted ? <SentQuote entryId={quoted.entryId} text={quoteText ?? quoted.text} onGo={quoteSource === false ? undefined : onGo} /> : null;
      const hasAbove = !!sentQuote || (entry.images?.length ?? 0) > 0 || (entry.files?.length ?? 0) > 0;
      return (
        <ChatMessage
          author="you"
          name={entry.author || speaker}
          time={clockTime(entry.time)}
          avatar={youAvatar}
          {...youAction}
          continuation={!first}
          delivery={tick ? deliveryOf(tick) : undefined}
          onStopAndReplace={tick === 'queued' && canWithdraw ? onWithdraw : undefined}
          stopAndReplaceLabel={t('thread.withdraw.button')}
          {...messageActions(entry, entry.author || speaker, entry.text, onReply, replyBlocked)}
          above={
            hasAbove ? (
              <>
                {sentQuote}
                {entry.images && entry.images.length > 0 && <MessageImages orgId={orgId} images={entry.images} />}
                {entry.files && entry.files.length > 0 && <MessageFiles orgId={orgId} files={entry.files} />}
              </>
            ) : undefined
          }
        >
          {entry.text}
        </ChatMessage>
      );
    }
    case 'assistant': {
      // Quote markers in the text: each quote goes above the part that answers it.
      const { top: topQuotes, body } = replyBody(topics?.parts ?? [{ topic: null, text: entry.text }], topics?.definitions ?? '', quotes, onGo);
      return (
        <ChatMessage
          author="assistant"
          name={entry.author || speaker}
          time={clockTime(entry.time)}
          avatar={selfAvatar}
          {...selfAction}
          continuation={!first}
          {...messageActions(entry, entry.author || speaker, wholeQuote(entry, quotes, topics?.started), onReply, replyBlocked, topics?.started)}
          above={
            <>
              {topQuotes && topQuotes.length > 0 && <ReplyQuote quotes={topQuotes} onGo={onGo} />}
              {activity && <TurnSummary entry={activity} fresh={fresh} />}
            </>
          }
        >
          <AnswerResults entryId={entry.id} text={entry.text} author={stripMarkdown(entry.author || speaker)} pictures={!!entry.pictures}>
            {entry.pictures ? (
              <AnswerPictures entryId={entry.id} text={entry.text} agent={stripMarkdown(entry.author || speaker)} fresh={fresh}>
                {body}
              </AnswerPictures>
            ) : (
              body
            )}
          </AnswerResults>
        </ChatMessage>
      );
    }
    case 'activity':
      // A turn that wrote no message (it failed or said nothing): the summary still sits under the name line.
      return (
        <ChatMessage author="assistant" name={speaker} time={clockTime(entry.time)} avatar={selfAvatar} {...selfAction}>
          <TurnSummary entry={entry} fresh={fresh} />
        </ChatMessage>
      );
    case 'system':
      if (isProcessExited(entry)) return <ErrorLine text={entry.text} detail={entry.detail} action={action} persona={speaker} onRetry={onRetry} onStart={onStart} onAskNote={onAskNote} onContinue={onContinue} />;
      if (entry.action === 'openScheduled' && onOpenScheduled)
        return (
          <SystemLine>
            {entry.text} <LinkButton onClick={onOpenScheduled}>{t('scheduled.openInSection', { section: t('scheduled.title') })}</LinkButton>
          </SystemLine>
        );
      return <SystemLine>{entry.text}</SystemLine>;
    case 'session':
      return <DayDivider label={t('chapters.session.label', { date: sessionDate(entry) })} tabStop tooltip={sessionDividerLabel(entry)} />;
    case 'error':
      if (entry.modelUpdate && modelLive) return <ModelUpdateLine text={entry.text} need={entry.modelUpdate} status={modelLive.claudeUpdate} canRetry={modelLive.canRetry} onRetry={onRetry} />;
      if (entry.signIn && modelLive)
        return (
          <>
            <ErrorLine text={entry.text} detail={entry.detail} action={action} persona={speaker} onRetry={onRetry} onStart={onStart} onAskNote={onAskNote} onContinue={onContinue} />
            <SignInAgain />
          </>
        );
      return <ErrorLine text={entry.text} detail={entry.detail} action={action} persona={speaker} onRetry={onRetry} onStart={onStart} onAskNote={onAskNote} onContinue={onContinue} fix={entry.openConnectors && onOpenConnectors ? { label: t('thread.openConnectors', { section: t('settings.section.connectors') }), run: onOpenConnectors } : undefined} />;
    case 'handoff':
      return <HandoffRow entry={entry} dep={entry.departmentId ? avatars?.departments?.find((d) => d.id === entry.departmentId) : undefined} />;
    case 'permission':
      return <SystemLine>{t('thread.permissionResolved', { text: entry.text })}</SystemLine>;
    case 'command':
      return <CommandEntry entry={entry} />;
    default:
      return null;
  }
}

/** The date a session divider shows: the day and month of its entry (empty when the time is unreadable). */
function sessionDate(entry: ThreadEntry): string {
  const date = new Date(entry.time);
  return Number.isNaN(date.getTime()) ? '' : formatDayMonth(date, 'short', false);
}

/** A command the user ran with "!": the line, the command, its output and how it ended. */
function CommandEntry({ entry }: { entry: ThreadEntry }) {
  const run = entry.command;
  const output = run ? [run.stdout.replace(/\n$/, ''), run.stderr.replace(/\n$/, '')].filter(Boolean).join('\n') : '';
  return (
    <CommandMessage
      name={entry.author}
      time={clockTime(entry.time)}
      intro={t('command.ranBy')}
      command={entry.text}
      output={output}
      outputLabel={t('command.outputLabel')}
      noOutputLabel={t('command.noOutput')}
      status={run ? `${commandStatus(run)}${run.truncated ? `, ${t('command.truncated')}` : ''}` : undefined}
      failed={!!run && run.outcome !== 'done' && run.outcome !== 'cancelled'}
    />
  );
}

// ---------- message list ----------

/** Above this many rows the list renders only the rows near the viewport; a shorter chat renders them all. */
export const VIRTUAL_MIN_ROWS = 80;
const VIRTUAL_OVERSCAN = 8;
/** How long the message a quote led to stays highlighted. */
const FLASH_MS = 1600; // the row-flash animation length (--motion-duration-loop)

const rowKey = (r: GroupedRow): string => (r.type === 'day' ? `day-${r.day}` : r.type === 'tools' ? `tools-${r.id}` : r.type === 'line' ? r.line.id : r.entry.id);
const estimateRow = (r: GroupedRow): number => (r.type === 'day' ? 76 : r.type === 'tools' || r.type === 'line' ? 34 : r.entry.kind === 'assistant' ? 220 : 72);

/** What the rows need to know about chapters (the chief of staff chat only; a department chat has none). */
export interface ChapterRowsInfo {
  /** The chapters that start at an entry (a marker row shows where each one does). */
  starts: Map<string, Chapter[]>;
  /** The chapter each entry belongs to, by entry id. */
  owners: Map<string, string>;
}

interface MessageListProps {
  rows: GroupedRow[];
  chapters?: ChapterRowsInfo;
  onReply(entryId: string): void;
  replyBlocked: boolean;
  /** The ids of every entry of the thread: a sent quote jumps only to one of them. */
  entryIds: Set<string>;
  /** The messages each reply answers, by reply entry id (`answeredMessages`). */
  quotes: Map<string, AnsweredMessage[]>;
  /** How the quote of a sent message reads (`shownQuote` over the thread). */
  quoteShown(sourceId: string, text: string): string;
  /** Go to a message a reply quotes (scroll to it and highlight it). */
  onGo(id: string): void;
  /** The entry shown highlighted (a quote led to it), and the last request to scroll to one (a new nonce each click). */
  flashId: string | null;
  reveal: { id: string; slug?: string; nonce: number } | null;
  /** The sticky topic line shows above the list: a jump leaves room for it. */
  stickyShown: boolean;
  orgId: string;
  speaker: string;
  /** The last entry of the thread: only it carries an error's action. */
  lastId: string | undefined;
  /** "Try again" is offered (the last message is the user's and the chat is idle). */
  retryOffered: boolean;
  claudeUpdate: ClaudeUpdateStatus | null;
  canAskNote: boolean;
  /** "Continue here" is offered (the chat can be written to and is idle). */
  canContinue: boolean;
  onContinue(entryId: string): void;
  /** See `Props.onOpenScheduled`. */
  onOpenScheduled?(): void;
  /** See `Props.onOpenTask`. */
  onOpenTask(id: string): void;
  /** Opens Settings on Connectors, from a connector that could not start. */
  onOpenConnectors?(): void;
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
  if (r.type === 'day')
    return (
      <div className="row-wrap new" data-kind="day">
        <DayDivider label={formatWeekdayDayMonth(new Date(r.time))} />
      </div>
    );
  if (r.type === 'tools')
    return (
      <div className="row-wrap same" data-kind="tools">
        <SystemLine>{stepsLabel(r.count)}</SystemLine>
      </div>
    );
  if (r.type === 'line') {
    const { text, open } = r.line;
    return (
      <div className="row-wrap new" data-kind="line">
        <SystemLine>
          {text}
          {open !== undefined && (
            <>
              {' '}
              <LinkButton onClick={() => p.onOpenTask(open)}>{t('scheduled.openInSection', { section: t('scheduled.title') })}</LinkButton>
            </>
          )}
        </SystemLine>
      </div>
    );
  }
  const action = r.entry.id === p.lastId ? errorAction(r.entry, p.retryOffered, p.canContinue) : null;
  const starts = ch?.starts.get(r.entry.id);
  const topics = starts && r.entry.kind === 'assistant' ? topicLayout(r.entry, starts) : undefined;
  const sourceId = r.entry.quote?.entryId ?? r.entry.resumeOf?.quoteEntryId;
  const sentText = r.entry.quote?.text ?? r.entry.resumeOf?.quoteText;
  const fresh = p.isFresh(r.entry.id);
  return (
    <div className={`row-wrap ${r.gap}${r.entry.id === p.flashId ? ' flash' : ''}`} data-kind={r.entry.kind} data-entry-id={r.entry.id} data-fresh={fresh} tabIndex={-1}>
      {(topics?.above ?? starts?.slice(0, 1))?.map((c) => <ChapterMarkerRow key={c.slug} chapter={c} />)}
      {r.entry.kind === 'user' && r.entry.resumeOf && <ResumedFromRow resumeOf={r.entry.resumeOf} />}
      <Entry
        entry={r.entry}
        orgId={p.orgId}
        speaker={p.speaker}
        first={r.first}
        fresh={fresh}
        activity={r.activity}
        quotes={p.quotes.get(r.entry.id)}
        onGo={p.onGo}
        onReply={p.onReply}
        replyBlocked={p.replyBlocked}
        quoteSource={sourceId ? p.entryIds.has(sourceId) : undefined}
        quoteText={sourceId && sentText ? p.quoteShown(sourceId, sentText) : undefined}
        tick={r.entry.kind === 'user' ? p.ticks?.[r.entry.id] : undefined}
        canWithdraw={p.canWithdraw}
        onWithdraw={p.onWithdraw}
        // Only the latest error in a thread carries the action ("Try again" / "Start again"): an older error plate has none, whatever its text.
        action={action === 'askNote' && !p.canAskNote ? null : action}
        onRetry={p.onRetry}
        onStart={p.onStart}
        onAskNote={p.onAskNote}
        modelLive={r.entry.id === p.lastId ? { claudeUpdate: p.claudeUpdate, canRetry: p.retryOffered && !r.entry.ownTurn } : undefined}
        onContinue={() => p.onContinue(r.entry.id)}
        onOpenScheduled={p.onOpenScheduled}
        onOpenConnectors={p.onOpenConnectors}
        avatars={p.avatars}
        topics={topics}
      />
    </div>
  );
}

/** Only the rows near the viewport are in the DOM; each sits in an absolutely placed box that the virtualizer measures. */
function VirtualRows(p: MessageListProps) {
  const { rows } = p;
  const reading = useVirtualReading(p.scrollEl);
  const virt = useVirtualizer({
    rangeExtractor: reading.rangeExtractor,
    count: rows.length,
    getScrollElement: () => p.scrollEl,
    estimateSize: (i) => estimateRow(rows[i]),
    overscan: VIRTUAL_OVERSCAN,
    // A chat that just opened starts at its bottom (the scroll box is not known yet): begin past the end, the box clamps it. A list that
    // grows past the threshold while the box is there keeps the reader where they are.
    initialOffset: () => (p.scrollEl ? p.scrollEl.scrollTop : rows.reduce((n, r) => n + estimateRow(r), 0)),
    getItemKey: (i) => rowKey(rows[i]),
  });
  reading.bind(virt);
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
      slug: p.reveal?.slug,
      lineShown: p.stickyShown,
      estimate: () => {
        const m = virt.measurementsCache[at];
        // The list sits in the scroll box's positioned frame, so its offsetTop is its place in the scroll content.
        return m && list ? m.start + list.offsetTop : null;
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request scrolls, not a changed list
  }, [revealNonce]);
  return (
    <div className="vlist" ref={listRef} style={{ height: virt.getTotalSize() }}>
      {virt.getVirtualItems().map((v) => {
        return (
          <div
            key={v.key}
            ref={virt.measureElement}
            data-index={v.index}
            className="vrow"
            data-first={v.index === 0 ? '' : undefined}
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
    return jumpToRow({ box: p.scrollEl, id, slug: p.reveal?.slug, lineShown: p.stickyShown });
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
  // "Thinking" only shows after 300 ms, so a quick reply never flashes it.
  if (phase === 'thinking' && !delayed) return null;
  return <TurnActivity state="live" phase={text} timer={elapsedLabel(thread.activity?.startedAt, now) || undefined} />;
}

// ---------- composer ----------

/** The composer wired to the chat's draft: it reads and writes `draftText`, so a keystroke renders this and nothing above it (not the thread). */
function DraftComposer({ draftKey, inputRef, onTyped, commandHintName, ...rest }: Omit<ComponentProps<typeof Composer>, 'value' | 'onChange' | 'commandHint'> & {
  draftKey: string;
  inputRef: React.RefObject<HTMLTextAreaElement>;
  onTyped(): void;
  commandHintName: string;
}) {
  const text = useDraftText(draftKey);
  return (
    <Composer
      {...rest}
      ref={inputRef}
      value={text}
      commandHint={t('composer.commandHint', { name: commandHintName })}
      onChange={(v) => {
        draftText.set(draftKey, v);
        onTyped();
      }}
    />
  );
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
  /** A card of the app's own at the end of this chat, never part of the transcript. */
  appCard?: ReactNode;
  /** The waiting item being replied to (chief of staff only); shown as a chip in the composer. */
  reply: ReplyTarget | null;
  focusNonce: number;
  /** A tip was clicked (chief of staff only): when `nonce` is new, the box takes focus and selects `selStart`..`selEnd` (the text is already in `draftText`). */
  insertRequest?: { nonce: number; selStart: number; selEnd: number } | null;
  /** The update of Claude Code (app-wide), for a chat that failed because it is too old. */
  claudeUpdate?: ClaudeUpdateStatus | null;
  /** The insert request was applied: the app drops it, so a later mount of this chat does not apply it again. */
  onInsertDone?(): void;
  /** A topic picked outside the thread (the stream view): the thread goes to it once its chapters are known. */
  jumpTopic?: { nonce: number; slug: string } | null;
  onJumpDone?(): void;
  /** The menu asked for the notes set aside (chief of staff chat): their dialog opens. */
  showHeld?: { nonce: number } | null;
  onShowHeldDone?(): void;
  onClearReply(): void;
  /** Puts a reply chip back (after a refused send). */
  onRestoreReply(target: ReplyTarget): void;
  /** The chat did work since it opened or since its last handoff (the Hand over button is enabled). */
  pendingWork: boolean;
  onHandOver(): void;
  /** Opens this org's Settings (the permission card links to it). */
  onOpenSettings(): void;
  /** Opens this org's Scheduled section, from the line that says results were recorded (chief of staff chat, section on). */
  onOpenScheduled?(): void;
  /** The lines the scheduled cards left in this chat (memory only). */
  lines?: ChatLine[];
  /** Opens a task in Scheduled, from such a line. */
  onOpenTask?(id: string): void;
  onOpenConnectors?(): void;
  /** Shows a toast (a picture saved, or not). */
  onToast?(toast: PictureToast): void;
  /** Writes an org setting (the footer's mode menu); App handles a failure with a toast and resolves to false. */
  onSetSettings(patch: SettingsPatch): void | Promise<boolean>;
  /** The avatars beside the messages (the CEO's, and the chief of staff's or this chat's department's); none: no avatar column content. */
  avatars?: ChatAvatars;
  /** Where the chat timeline column goes (chief of staff chat only): an element at the left edge of the org's body. Null or missing: no timeline. */
  timelineSlot?: HTMLElement | null;
  /** Whether the timeline panel is open and docked now (false when this view goes). */
  onTimelineDocked?: (docked: boolean) => void;
  /** The stream filter of the timeline (the chief of staff chat). */
  timelineStreams?: TimelineStreams;
  /** Where the Hand over button of a department chat is drawn (the end of the tab strip row); in the thread's own head when absent. */
  headSlot?: HTMLElement | null;
  /** A requirement fails (the prerequisite banner is shown): the composer cannot send until it is fixed. */
  sendPaused?: boolean;
  /** The org is closed: nothing can be asked about a note set aside. */
  closed?: boolean;
  /** The right side panel is open (it takes room the docked timeline panel needs). */
  rightPanelOpen?: boolean;
  /** The saved `timelineOpen` of the org; undefined while the settings are not loaded. */
  timelineSaved?: boolean;
  /** The preview of results is on; `pages`: the side area shows pages. */
  results?: { pages: boolean } | null;
  /** A result or a picture is shown beside the chat now: the timeline docks only where it keeps its room. */
  resultShown?: boolean;
  /** Something of the app's is over this chat (another view, a dialog): no result opens by itself. */
  covered?: boolean;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const NO_HELD: HeldNoteInfo[] = [];

export function ThreadView(p: Props) {
  const { thread } = p;
  const liveAvatar = useChatAvatar(p.avatars?.self, 'cos');
  const liveAction = useAvatarAction(p.avatars?.self);
  const sidePanel = useResultPanel();
  // Switching the org to Auto mode waits for this inline confirm. 0: no bar; a new number draws the bar anew, with the focus on Cancel.
  const [confirmAuto, setConfirmAuto] = useState(0);
  const entries = useMemo(() => thread?.entries ?? [], [thread?.entries]);
  const lines = p.lines ?? NO_LINES;
  const baseRows = useMemo(() => groupRows(withDaySeparators(entries, lines)), [entries, lines]);
  const quotes = useMemo(() => answeredMessages(entries), [entries]);
  // The reply being written: markers already in the text show as plain quotes (it answers no known messages yet).
  const streamText = useMemo(() => hideOpenPicture(thread?.streaming ?? ''), [thread?.streaming]);
  const streamPlaced = useMemo(() => {
    const split = streamText ? splitQuoteMarkers(streamText) : null;
    return split && split.sections.length > 0 ? placeQuotes(split, undefined) : null;
  }, [streamText]);

  // ----- chapters (the chief of staff chat only) -----
  const itemCtx = useContext(ItemCodeContext);
  const { info: chInfo, finishedNow, ackDone } = useChaptersInfo(p.orgId, p.isCos);
  const chapters = useMemo(() => (p.isCos ? chaptersFromEntries(entries, chInfo?.backfillChapters ?? [], chInfo?.cards ?? []) : []), [p.isCos, entries, chInfo]);
  const owners = useMemo(() => entryOwners(entries, chapters), [entries, chapters]);
  const startedAt = useMemo(() => topicsStartedAt(chapters), [chapters]);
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
  const timeline = useTimelinePanel({ saved: p.timelineSaved, rightPanelOpen: p.rightPanelOpen ?? false, preview: p.resultShown, persist: (open) => onSetSettings({ timelineOpen: open }) });
  useTimelineShortcut(timeline.toggle, p.isCos);
  // The shell keeps the docked panel's width free when it sizes the side panel: told before paint.
  const dockedOpen = p.isCos && timeline.open && timeline.mode === 'docked';
  const onTimelineDocked = p.onTimelineDocked;
  useLayoutEffect(() => {
    onTimelineDocked?.(dockedOpen);
    return () => onTimelineDocked?.(false);
  }, [onTimelineDocked, dockedOpen]);
  const rows = baseRows;
  const [cardSlug, setCardSlug] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // The pass the dialog is on (redo the topics, write the missing lines), or null for the first-run offer.
  const [dialogPass, setDialogPass] = useState<BackfillPass | null>(null);
  const passes = useMemo(() => (p.isCos ? backfillPasses(chInfo) : []), [p.isCos, chInfo]);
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
  // What the message replies to (a quote, or a topic being continued), kept per chat like the draft text.
  const context = useDraftContext(draftKey);
  const resume = context?.kind === 'resume' ? context : null;
  const quoted = context?.quote;
  // Read politely when the quote is set, replaced or removed.
  const [announcement, setAnnouncement] = useState('');
  const announce = (text: string) => setAnnouncement((prev) => (prev === text ? `${text}\u00a0` : text));
  // A line of a card is read once, when it first shows with nothing over the chat.
  useEffect(() => {
    if (p.covered) return;
    const text = takeUnread(lines);
    if (text) announce(text);
  }, [lines, p.covered]);
  // A mode chosen here is said once it is written; a change made elsewhere is not, and a failed one has its toast.
  const setMode = async (mode: PermissionMode) => {
    if ((await p.onSetSettings({ permissionMode: mode })) === true) announce(chatModeShown(mode));
  };
  const chooseMode = (next: PermissionMode) => {
    const current = thread?.permissionMode ?? 'default';
    if (needsAutoConfirm(current, next)) {
      setConfirmAuto((n) => n + 1);
      return;
    }
    setConfirmAuto(0);
    if (next !== current) void setMode(next);
  };
  // Bumped when something is put in the composer: it takes focus.
  const [focusTick, setFocusTick] = useState(0);
  const [imgs, setImgs] = useState<DraftImage[]>(() => draftImages.get(draftKey));
  const [viewImg, setViewImg] = useState<number | null>(null);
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
  }, [act, stick, p.threadId, entries.length, lines.length, streamingText, thread?.busy, permissions.length]);

  // A width change keeps the reader's place. Above the observer below: see reading-position.ts.
  useReadingPosition(bodyRef, view.pinned, reflow);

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
  const [reveal, setReveal] = useState<{ id: string; slug?: string; nonce: number } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  const goRef = useRef<(id: string, slug?: string) => void>(() => undefined);
  goRef.current = (id, slug) => {
    intentUp();
    setReveal((r) => ({ id, slug, nonce: (r?.nonce ?? 0) + 1 }));
    setFlashId(id);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), FLASH_MS);
  };
  const onGo = useCallback((id: string, slug?: string) => goRef.current(id, slug), []);

  // Chapters: handlers for the rows, the index, the card and the composer. The list is memoized, so the handlers are stable and read the latest values.
  const bySlug = useMemo(() => new Map(chapters.map((c) => [c.slug, c])), [chapters]);
  const setContext = (next: DraftContext) => {
    draftContext.set(draftKey, next);
    if (p.reply) p.onClearReply();
    setFocusTick((n) => n + 1);
    act((m) => stick.onSend(m));
  };
  const startResume = (c: { slug: string; title: string }) => setContext({ kind: 'resume', slug: c.slug, title: c.title });
  // An older message with a topic continues that topic; every other one is quoted in a normal message.
  const applyQuote = (quote: DraftQuote) => {
    const slug = p.isCos && oldEntryIds(entries).has(quote.entryId) ? owners.get(quote.entryId) : undefined;
    const topic = slug ? bySlug.get(slug) : undefined;
    const name = quote.own ? t('composer.quote.setOwn') : t('composer.quote.set', { name: quote.author });
    announce(draftContext.get(draftKey)?.quote ? t('composer.quote.replaced') : name);
    setContext(topic ? { kind: 'resume', slug: topic.slug, title: topic.title, quote } : { kind: 'quote', quote });
  };
  const chLatest = useRef({
    owners,
    openCard: (_slug: string, _title: string): void => undefined,
    jump: (_topic: { id: string; title: string; startEntryId: string | null }): void => undefined,
    goToSlug: (_slug: string): void => undefined,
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
    // Scroll to the topic's first message (a floating timeline closes). A topic with no message cannot be pressed anywhere but in a search
    // hit; its card opens then, as a safety net.
    jump: (topic) => {
      if (topic.startEntryId) {
        onGo(topic.startEntryId, topic.id);
        timeline.afterJump();
      } else chLatest.current.openCard(topic.id, topic.title);
    },
    // A `coa:chapter` link in a message: the topic's first message.
    goToSlug: (slug) => {
      const c = bySlug.get(slug);
      if (c) chLatest.current.jump({ id: c.slug, title: c.title, startEntryId: c.startEntryId });
    },
  };
  const onPass = useCallback((pass: BackfillPass) => {
    setDialogPass(pass);
    setDialogOpen(true);
  }, []);
  // A topic asked for from another view: this thread has just mounted, so it waits for the chapters and one frame for the scroll box.
  const jumpNonce = p.jumpTopic?.nonce;
  const jumpSlug = p.jumpTopic?.slug;
  const jumpReady = !!jumpSlug && !!bySlug.get(jumpSlug)?.startEntryId;
  // No such topic, or none of its messages is in this chat: dropped, not kept for a later day.
  const jumpNowhere = !!jumpSlug && !!chInfo && !!p.thread && !jumpReady;
  useEffect(() => {
    if (jumpNowhere) p.onJumpDone?.();
    if (!jumpReady) return undefined;
    const id = requestAnimationFrame(() => {
      chLatest.current.goToSlug(jumpSlug);
      p.onJumpDone?.();
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request, when the topic is there
  }, [jumpNonce, jumpReady, jumpNowhere]);
  const onJumpTopic = useCallback((topic: TimelineTopic) => chLatest.current.jump(topic), []);
  const onDetailsTopic = useCallback((topic: TimelineTopic) => chLatest.current.openCard(topic.id, topic.title), []);
  const chRows = useMemo<ChapterRowsInfo | undefined>(
    () =>
      p.isCos ? { starts: segmentStarts(chapters), owners } : undefined,
    [p.isCos, chapters, owners],
  );
  // Which topics have messages here, for the links in messages. Chapters are rebuilt at each new entry: the map keeps its identity while
  // its content does, so no message renders again for nothing. (A slug holds no space.)
  const inChatKey = chapters.map((c) => `${c.slug}${c.startEntryId === null ? '-' : '+'}`).join(' ');
  const inChat = useMemo(() => new Map(inChatKey.split(' ').map((s) => [s.slice(0, -1), s.endsWith('+')])), [inChatKey]);
  const chapterCtx = useMemo(
    () =>
      p.isCos
        ? {
            ...(itemCtx ?? { prefix: '', onOpen: () => undefined }),
            topics: { inChat, onGo: (slug: string) => chLatest.current.goToSlug(slug), onDetails: (slug: string, title: string) => chLatest.current.openCard(slug, title) },
          }
        : itemCtx,
    [p.isCos, itemCtx, inChat],
  );
  const cardChapter = cardSlug ? bySlug.get(cardSlug) ?? null : null;
  const closeCard = () => setCardSlug(null);
  // Resume from the card, or Reply on a message: the composer takes focus.
  useEffect(() => {
    if (focusTick) inputRef.current?.focus();
  }, [focusTick]);
  const intentDown = () => act((m) => { stick.onUserIntentDown(m); return null; });
  const intent = (i: Intent | null) => {
    if (i === 'up') intentUp();
    else if (i === 'down') intentDown();
  };
  useEffect(() => cancelSettle, [cancelSettle]);
  const touchY = useRef(0);

  const canWrite = !handingOver;
  // ----- replying to a message or to a passage of it -----
  const sel = useMessageSelection(bodyEl, entries);
  const replyTo = (entryId: string) => {
    const e = entries.find((x) => x.id === entryId);
    if (!e || !canWrite) return;
    // The passage selected in this message, when there is one, else the whole message.
    const passage = sel.selection?.entryId === entryId ? sel.selection.text : '';
    const { text, cut } = cutQuote(passage || wholeQuote(e, quotes.get(e.id), startedAt.get(e.id)));
    if (!text) return;
    applyQuote({ entryId, author: e.author || speaker, time: e.time, text, own: e.kind === 'user', ...(cut ? { cut: true } : {}), ...(passage ? { selection: true } : {}) });
  };
  const replyRef = useRef(replyTo);
  replyRef.current = replyTo;
  const onReply = useCallback((id: string) => replyRef.current(id), []);
  const selectedId = canWrite ? sel.selection?.entryId ?? null : null;
  const replyToSelection = () => {
    if (!selectedId) return;
    replyTo(selectedId);
    window.getSelection()?.removeAllRanges();
  };
  const selectionRef = useRef(replyToSelection);
  selectionRef.current = replyToSelection;
  // Edit > Reply to selection (and its shortcut) is on only while one message has selected text.
  const canReplyToSelection = !!selectedId;
  useEffect(() => {
    if (!canReplyToSelection) return;
    const menu = (available: boolean) => void api().setReplySelectionAvailable?.(available)?.catch(() => undefined);
    menu(true);
    const off = api().onEvent?.((e) => {
      if (e.type === 'menu' && e.command === 'reply-to-selection') selectionRef.current();
    });
    return () => {
      menu(false);
      off?.();
    };
  }, [canReplyToSelection]);
  const entryIds = useMemo(() => new Set(entries.map((e) => e.id)), [entries]);
  const quoteShown = useCallback((id: string, text: string) => shownQuote(entries.find((e) => e.id === id), quotes.get(id), text, startedAt.get(id)), [entries, quotes, startedAt]);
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
      // Given back only when nothing newer is in the composer.
      const giveBack = () => {
        if (!draftText.get(draftKey)) draftText.set(draftKey, typed);
        if (!draftContext.get(draftKey)) draftContext.set(draftKey, going);
      };
      void api()
        .resumeChapter(p.orgId, going.slug, message, going.quote && quoteInput(going.quote))
        .then((res) => {
          if (res.ok) return;
          setImgError(t(`chapters.resume.err.${res.reason}`));
          giveBack();
        })
        .catch((e: unknown) => {
          setImgError(ipcErrorText(e));
          giveBack();
        });
      setImgError('');
      draftText.set(draftKey, '');
      draftContext.delete(draftKey);
      if (p.reply) p.onClearReply();
      setSent(bumpSentCount(storage()));
      act((m) => stick.onSend(m));
      return;
    }
    const sending = imgs.map((i) => i.attachment);
    const sendingFiles = fls;
    const going = context?.kind === 'quote' ? context : null;
    // A refused send (the main process checks the images and files again) shows its reason and gives back the text, images, files and reply chip.
    void api()
      .send(p.orgId, p.threadId, message, sending.length > 0 ? sending : undefined, sendingFiles.length > 0 ? sendingFiles.map((f) => f.attachment) : undefined, ...(going ? [quoteInput(going.quote)] : []))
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
        if (going && !nowRef.current.reply && !draftContext.get(draftKey)) draftContext.set(draftKey, going);
      });
    setImgs([]);
    setFls([]);
    setImgError('');
    draftText.set(draftKey, '');
    draftContext.delete(draftKey);
    if (p.reply) p.onClearReply();
    setSent(bumpSentCount(storage()));
    act((m) => stick.onSend(m));
  };

  const lastEntry = entries[entries.length - 1];
  const retryText = canWrite && !thread?.busy ? lastUserText(entries) : null;
  const retry = () => {
    if (retryText) {
      act((m) => stick.onSend(m));
      // A question about a note set aside and "Read the inbox" go again the way their buttons send them.
      const held = [...entries].reverse().find((e) => e.kind === 'user')?.heldNote;
      if (held) askHeld(held);
      else if (sendsInboxRequest(p.isCos, retryText)) void api().askInbox(p.orgId);
      else {
        // A message that quoted another one keeps its quote (and its topic).
        const last = [...entries].reverse().find((e) => e.kind === 'user');
        if (!last?.quote) void api().send(p.orgId, p.threadId, retryText);
        else if (last.resumeOf) void api().resumeChapter(p.orgId, last.resumeOf.slug, retryText, { ...last.quote, selection: true });
        else void api().send(p.orgId, p.threadId, retryText, undefined, undefined, last.quote);
      }
    }
  };
  // "Ask {persona} to write it" (under a hand-over that found no note): only in an open, idle chat that can be written to.
  const canAskNote = !p.isCos && p.tabStatus === 'open' && canWrite && !sendPaused && !thread?.busy;
  const askNote = () => {
    if (!canAskNote) return;
    act((m) => stick.onSend(m));
    void api().send(p.orgId, p.threadId, t('dept.msg.askNote', { cosName: p.cosName }));
  };
  // "Continue here" under a "context full" error: the main process renews the session and sends the request again, once.
  const canContinue = canWrite && !sendPaused && !thread?.busy;
  const continueHere = (entryId: string) => {
    act((m) => stick.onSend(m));
    void api()
      .continueAfterFull(p.orgId, p.threadId, entryId)
      .then((problem) => {
        if (problem) setImgError(problem);
      })
      .catch((e: unknown) => setImgError(ipcErrorText(e)));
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
        // The composer holds one quote: the newest comes back as the quote when nothing else is there; any other goes back
        // into the text as quoted lines, so none is lost.
        const free = !draftContext.get(draftKey) && !nowRef.current.reply;
        const kept = free ? [...res.withdrawn].reverse().find((w) => w.quote) : undefined;
        const back = res.withdrawn
          .map((w) => (w.quote && w !== kept ? `${w.quote.text.replace(/^/gm, '> ')}\n\n${w.text}` : w.text))
          .filter(Boolean)
          .join('\n\n');
        if (kept?.quote) {
          const source = entries.find((e) => e.id === kept.quote!.entryId);
          // As a passage: the text is exactly what was quoted.
          applyQuote({ ...kept.quote, selection: true, own: source?.kind === 'user' });
        }
        const typed = draftText.get(draftKey);
        draftText.set(draftKey, typed.trim() ? `${back}\n\n${typed}` : back);
        inputRef.current?.focus();
      })
      .catch((e: unknown) => setImgError(ipcErrorText(e)));
  };
  const latest = useRef({ retry, askNote, continueHere, withdraw: () => setConfirmWithdraw(true) });
  latest.current = { retry, askNote, continueHere, withdraw: () => setConfirmWithdraw(true) };
  const onWithdraw = useCallback(() => latest.current.withdraw(), []);
  const onRetry = useCallback(() => latest.current.retry(), []);
  const onAskNote = useCallback(() => latest.current.askNote(), []);
  const onContinue = useCallback((entryId: string) => latest.current.continueHere(entryId), []);
  const onStart = useCallback(() => inputRef.current?.focus(), []);
  const openScheduled = useRef(p.onOpenScheduled);
  openScheduled.current = p.onOpenScheduled;
  const onOpenScheduled = useCallback(() => openScheduled.current?.(), []);
  const openTask = useRef(p.onOpenTask);
  openTask.current = p.onOpenTask;
  const onOpenTask = useCallback((id: string) => openTask.current?.(id), []);
  const openConnectors = useRef(p.onOpenConnectors);
  openConnectors.current = p.onOpenConnectors;
  const onOpenConnectors = useCallback(() => openConnectors.current?.(), []);
  const isFresh = useCallback((id: string) => baseline.current !== null && !baseline.current.has(id), []);
  // ----- the pictures of answers (#272) -----
  const [viewing, setViewing] = useState<PictureViewing | null>(null);
  // A sentence about a picture goes after what is in the box, on its own line, and is never sent from here.
  const askAbout = (sentence: string) => {
    const typed = draftText.get(draftKey);
    draftText.set(draftKey, typed.trim() ? `${typed}${typed.endsWith('\n') ? '' : '\n'}${sentence}` : sentence);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  };
  // With the preview of results on, an answer's picture opens beside the chat instead of full screen.
  const openBeside = p.results ? sidePanel.openPicture : undefined;
  const pictureLatest = useRef({ ask: askAbout, toast: p.onToast, beside: openBeside });
  pictureLatest.current = { ask: askAbout, toast: p.onToast, beside: openBeside };
  const picturesBeside = !!openBeside;
  // Stable while the chat can or cannot be written to: the message list reads it past its memo.
  const pictureChat = useMemo<PictureChat>(
    () => ({
      orgId: p.orgId,
      threadId: p.threadId,
      ...(canWrite ? { ask: (sentence: string) => pictureLatest.current.ask(sentence) } : {}),
      ...(picturesBeside ? { beside: true as const } : {}),
      open: (at, key, opener, how) => {
        const beside = pictureLatest.current.beside;
        if (beside) beside({ at, key }, { fromKeyboard: how.fromKeyboard, origin: opener, author: how.agent });
        else setViewing({ at, key, opener, open: true });
      },
      toast: (toast) => pictureLatest.current.toast?.(toast),
    }),
    [p.orgId, p.threadId, canWrite, picturesBeside],
  );
  const pictureFallback = useCallback(() => inputRef.current, []);
  // ----- the results of answers -----
  const resultsOn = !!p.results;
  const resultPages = !!p.results?.pages;
  const resultChat = useMemo<ResultChat | null>(
    () =>
      resultsOn
        ? { orgId: p.orgId, threadId: p.threadId, pages: resultPages, cosName: p.cosName, ...(canWrite ? { ask: (sentence: string) => pictureLatest.current.ask(sentence) } : {}) }
        : null,
    [resultsOn, resultPages, p.orgId, p.threadId, p.cosName, canWrite],
  );
  // What opening a result by itself looks at, as it is when asked.
  const place = (): AutoOpenPlace => {
    const side = document.querySelector('.ds-app-shell__side');
    const focused = document.activeElement;
    const input = inputRef.current;
    // A docked timeline that the wider side area would push over the chat.
    const timelineOver = p.isCos && timeline.open && (timeline.mode !== 'docked' || timelineMode(window.innerWidth, true, true) !== 'docked');
    return {
      windowWidth: window.innerWidth,
      windowActive: document.hasFocus() && document.visibilityState !== 'hidden',
      chatAtEnd: stick.state().pinned,
      resultOpen: !!p.resultShown,
      panelHidden: !p.rightPanelOpen,
      pointerInPanel: !!side?.matches(':hover'),
      focusHeld: !!focused && focused !== input && (!!side?.contains(focused) || focused.matches(EDITABLE)),
      composing: isComposing(),
      composerEmpty: !draftText.get(draftKey) && !input?.value && imgsRef.current.length === 0 && flsRef.current.length === 0 && !draftContext.get(draftKey) && !p.reply,
      covered: !!p.covered || !canWrite || timelineOver || confirmWithdraw || confirmAuto > 0 || somethingOpen() || !side || isCovered(side, false, '.ds-resize-handle'),
    };
  };
  const openByItself = (pick: AutoOpenPick) => {
    const author = stripMarkdown(pick.entry.author || speaker);
    const at = { orgId: p.orgId, threadId: p.threadId, entryId: pick.entry.id };
    // As a press, by pointer: the focus stays where it is, and closing goes back to the card or the tile.
    const how = { fromKeyboard: false, origin: null };
    if (pick.kind === 'picture') sidePanel.openPicture?.({ at, key: pictureKey(pick.view) }, { ...how, author });
    else sidePanel.open({ ...at, n: pick.view.n }, { ...how, about: { view: pick.view, src: pick.src, author } });
  };
  const autoOpen = useRef({ place, open: openByItself });
  autoOpen.current = { place, open: openByItself };
  const dropAutoOpen = useRef<() => void>(() => undefined);
  useEffect(() => () => dropAutoOpen.current(), []);
  useEffect(() => (resultsOn ? watchComposing() : undefined), [resultsOn]);
  // A turn ended: the files of the results on screen may have changed, and its one result may open by itself.
  const wasBusy = useRef(!!thread?.busy);
  const turn = thread?.turn;
  useEffect(() => {
    const ended = wasBusy.current && !thread?.busy;
    wasBusy.current = !!thread?.busy;
    if (thread?.busy) dropAutoOpen.current();
    if (!resultsOn || !ended) return;
    if (turn) {
      const ids = new Set(turn.entryIds);
      dropAutoOpen.current = autoOpenResult({
        orgId: p.orgId,
        threadId: p.threadId,
        pages: resultPages,
        entries: entries.filter((e) => ids.has(e.id)),
        failed: turn.failed,
        place: () => autoOpen.current.place(),
        open: (pick) => autoOpen.current.open(pick),
      });
    }
    refreshChatResults(p.orgId, p.threadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the end of a turn
  }, [resultsOn, thread?.busy, p.orgId, p.threadId]);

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
    return api().askInbox(p.orgId);
  };
  // The question about a note set aside: the draft in the box stays as it is.
  const askHeld = (id: string) => {
    act((m) => stick.onSend(m));
    void api()
      .askHeldNote(p.orgId, id)
      .then((res) => {
        if (!res.ok) setImgError(res.reason === 'gone' ? t('cos.held.gone') : res.reason === 'closed' ? t('cos.held.closed') : t('prereq.banner.title'));
      })
      .catch((e: unknown) => setImgError(ipcErrorText(e)));
  };
  const showHead = !p.isCos && (canWrite || handingOver);
  const placeholder = handingOver ? t('thread.handingOverPlaceholder') : t('thread.placeholder', { name: speaker || stripMarkdown(p.title) });

  const resumeChips: ComposerChipData[] = [];
  if (resume) {
    resumeChips.push({ id: 'resume', kind: 'resume', label: t('chapters.resumingLabel'), text: resume.title, removeLabel: t('chapters.resume.remove'), onRemove: () => { draftContext.delete(draftKey); inputRef.current?.focus(); } });
  }
  if (quoted) {
    const label = quoted.own ? t('composer.quote.own') : t('composer.quote.from', { name: quoted.author });
    // The chip shows two lines: blank ones between paragraphs would take one of them.
    const shown = quoteShown(quoted.entryId, quoted.text).replace(/\n\s*\n/g, '\n');
    resumeChips.push({
      id: 'quote',
      kind: 'quote',
      label: quoted.cut ? `${label}, ${t('composer.quote.cut')}` : label,
      text: shown,
      openLabel: t('chapters.quote.jump', { text: shown }),
      onOpen: entryIds.has(quoted.entryId) ? () => onGo(quoted.entryId) : undefined,
      removeLabel: t('chapters.quote.remove'),
      onRemove: () => {
        // A topic being continued stays; only its quote goes.
        if (resume) draftContext.set(draftKey, { ...resume, quote: undefined });
        else draftContext.delete(draftKey);
        announce(t('composer.quote.removed'));
        inputRef.current?.focus();
      },
    });
  }
  if (p.reply) {
    resumeChips.push({
      id: 'reply',
      kind: 'reply',
      label: t('composer.replyingTo'),
      text: [p.reply.code, p.reply.text].filter(Boolean).join(' '),
      removeLabel: t('composer.removeReply'),
      onRemove: () => { p.onClearReply(); inputRef.current?.focus(); },
    });
  }
  const pendingNote = runPendingNote(thread);
  const footNote = pendingNote ? (
    pendingNote
  ) : autoModeFallback(thread) ? (
    <Tooltip content={autoModeFallbackReason(thread)} placement="top">
      <span tabIndex={0} aria-label={`${t('thread.autoOff.note')}. ${autoModeFallbackReason(thread)}`}>
        {t('thread.autoOff.note')}
      </span>
    </Tooltip>
  ) : !(showFootRun && thread?.runDefaults) ? (
    runLabel(thread?.model, thread?.effort) || undefined
  ) : undefined;

  return (
    <ItemCodeContext.Provider value={chapterCtx}>
    <ResultChatContext.Provider value={resultChat}>
    <PictureChatContext.Provider value={pictureChat}>
    <section className="thread">
    <ComposerDropZone canWrite={canWrite} onDropFiles={addFiles}>
      {showHead && (() => {
        const head = (
          <ThreadHead
            inline={!!p.headSlot}
            handOverLabel={t('thread.handOver', { cosName: p.cosName })}
            onHandOver={p.onHandOver}
            disabled={!p.pendingWork}
            disabledReason={t('dept.handOverNoWork', { persona: p.persona })}
            handingOverLabel={handingOver ? t('tab.handingOver', { cosName: p.cosName }) : undefined}
          />
        );
        return p.headSlot ? createPortal(head, p.headSlot) : head;
      })()}

      {notice && chInfo && (
        <div className="thread-notice">
          <BackfillLine orgId={p.orgId} notice={notice} info={chInfo} onReview={() => { setDialogPass(null); setDialogOpen(true); }} onHideDone={ackDone} />
        </div>
      )}

      <div className="thread-scroll">
        {stickyShown && inViewTopic && (
          <div className="thread-topic" style={{ right: scrollbarW }}>
            <TopicLine
              prefix={`${t('timeline.stickyPrefix')} `}
              period={periodOfTopic.get(inViewTopic.id)?.name ?? ''}
              title={inViewTopic.title}
              jumpLabel={t('timeline.jumpTopic', { title: inViewTopic.title })}
              onJumpToTopicStart={() => onJumpTopic(inViewTopic)}
            />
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
            {empty && !p.appCard && lines.length === 0 && (
              <ThreadEmpty
                title={t('thread.empty', { name: speaker })}
                suggestionsLabel={t('thread.suggestionsLabel')}
                suggestions={p.isCos && canWrite ? [1, 2, 3].map((n) => t(`thread.suggest.${n}`)) : undefined}
                onSuggest={fillDraft}
              />
            )}
            <MessageList
              rows={rows}
              chapters={chRows}
              onReply={onReply}
              replyBlocked={!canWrite}
              entryIds={entryIds}
              quotes={quotes}
              quoteShown={quoteShown}
              onGo={onGo}
              flashId={flashId}
              reveal={reveal}
              stickyShown={stickyShown}
              orgId={p.orgId}
              speaker={speaker}
              lastId={lastEntry?.id}
              retryOffered={retryText !== null}
              claudeUpdate={p.claudeUpdate ?? null}
              canAskNote={canAskNote}
              canContinue={canContinue}
              onContinue={onContinue}
              ticks={thread?.ticks}
              canWithdraw={withdrawOffered}
              onWithdraw={onWithdraw}
              isFresh={isFresh}
              onRetry={onRetry}
              onStart={onStart}
              onAskNote={onAskNote}
              onOpenScheduled={p.onOpenScheduled && onOpenScheduled}
              onOpenTask={onOpenTask}
              onOpenConnectors={p.onOpenConnectors && onOpenConnectors}
              scrollEl={bodyEl}
              avatars={p.avatars}
            />
            {thread?.commands?.map((c) => (
              <div key={c.id} className="row-wrap new" data-fresh="true">
                <CommandMessage
                  name={speaker}
                  intro={t('command.ranBy')}
                  command={c.command}
                  outputLabel={t('command.outputLabel')}
                  noOutputLabel={t('command.noOutput')}
                  running
                  runningLabel={t('command.running')}
                  stopLabel={t('command.stop')}
                  onStop={() => void api().cancelCommand(p.orgId, p.threadId, c.id)}
                />
              </div>
            ))}
            {(thread?.busy || thread?.streaming) && (
              <div className="row-wrap new live-row" data-fresh="true">
                <ChatMessage
                  author="assistant"
                  name={speaker}
                  avatar={liveAvatar}
                  {...liveAction}
                  above={
                    thread.busy ? (
                      <LiveLine
                        thread={thread}
                        permissionPending={permissions.some((x) => !x.leaving && !isQuestionRequest(x.item))}
                        questionPending={permissions.some((x) => !x.leaving && isQuestionRequest(x.item))}
                      />
                    ) : undefined
                  }
                >
                  {thread.streaming ? (
                    <AnswerPictures entryId="live" text={streamText} agent={speaker}>
                      {streamPlaced ? <QuotedSections placed={streamPlaced} onGo={noGo} caret /> : <Body text={streamText} caret />}
                    </AnswerPictures>
                  ) : null}
                </ChatMessage>
              </div>
            )}
            {permissions.map(({ item, leaving }) => (
              <div key={item.requestId} className="row-wrap new" data-fresh="true">
                <Fold open={!leaving} className="perm-fold">
                  {isQuestionRequest(item) ? <QuestionCard request={item} /> : <PermissionCard request={item} onOpenSettings={p.onOpenSettings} />}
                </Fold>
              </div>
            ))}
            {p.appCard && <div className="row-wrap new">{p.appCard}</div>}
            {handingOver && (
              <div className="row-wrap new" data-kind="system">
                <SystemLine>{t('thread.handingOver', { persona: stripMarkdown(p.persona) })}</SystemLine>
              </div>
            )}
          </div>
        </div>
        {!view.pinned && (
          <div className="thread-jump">
            <Tooltip content={view.hasNew ? t('thread.jumpLatestNew') : t('thread.jumpLatest')}>
              <IconButton variant="overlay" size="md" label={view.hasNew ? t('thread.jumpLatestNew') : t('thread.jumpLatest')} onClick={() => act((m) => stick.jump(m), true)}>
                <Icon name="chevron-down" size={20} />
              </IconButton>
            </Tooltip>
            {view.hasNew && <Dot ring size="sm" className="thread-jump-dot" />}
          </div>
        )}
      </div>

      <SelectionAction
        open={sel.open && canWrite}
        anchor={sel.selection?.first ?? null}
        endAnchor={sel.selection?.last}
        container={bodyEl}
        onDismiss={sel.dismiss}
        {...(sel.selection && !sel.selection.entryId
          ? { message: t('selection.oneMessage') }
          : { label: t('message.reply'), shortcut: isMac() ? '⇧⌘R' : 'Ctrl+Shift+R', onReply: replyToSelection })}
      />

      <DraftComposer
        notice={
          <>
            <InboxBanner key={`waiting:${p.orgId}`} notes={inbox} cosName={p.cosName} disabled={!canWrite || sendPaused} busy={!!thread?.busy} onAsk={askInbox} />
            {p.isCos && (
              <HeldNotes key={`held:${p.orgId}`} orgId={p.orgId} notes={thread?.inboxHeld ?? NO_HELD} cosName={p.cosName} closed={!!p.closed} blockedReason={!canWrite || sendPaused ? t('prereq.banner.title') : undefined} inputRef={inputRef} onAsk={askHeld} onHidden={() => p.onToast?.({ text: t('cos.held.hidden', { menu: t('menu.chat'), item: t('menu.heldNotes') }) })} showRequest={p.showHeld} onShowDone={p.onShowHeldDone} />
            )}
            {sendPaused && <PauseNotice />}
          </>
        }
          draftKey={draftKey}
          inputRef={inputRef}
          onTyped={() => setImgError('')}
          commandHintName={speaker || stripMarkdown(p.title)}
          textareaLabel={placeholder}
          placeholder={placeholder}
          onSend={submit}
          disabled={!canWrite}
          sendBlocked={sendPaused}
          chips={resumeChips}
          announcement={announcement}
          hasAttachments={hasAttachments}
          attachments={
            hasAttachments ? (
              <AttachmentList label={t('composer.attachedFiles')} fallbackFocus={() => inputRef.current}>
                <ComposerThumbItems
                  images={imgs}
                  onOpen={setViewImg}
                  onRemove={(key) => {
                    setImgs((cur) => cur.filter((i) => i.key !== key));
                    setImgError('');
                  }}
                />
                <ComposerFileItems
                  files={fls}
                  onRemove={(key) => {
                    setFls((cur) => cur.filter((f) => f.key !== key));
                    setImgError('');
                  }}
                />
              </AttachmentList>
            ) : undefined
          }
          attachLabel={t('composer.attachInput')}
          attachTooltip={t('composer.attach')}
          onAttach={() => fileInput.current?.click()}
          onPasteFiles={addFiles}
          dropLabel={t('composer.drop')}
          dropBlockedLabel={t('composer.dropBlocked')}
          sendLabel={t('thread.send')}
          // The hint gives way first: it hides while a change waits for the next message.
          hint={canWrite && showHint(sent) && !runPendingNote(thread) ? t('composer.hint') : undefined}
          // The chief of staff chat has no persona prop: the name on its messages is the speaker.
          videoNote={hasVideo(fls) ? videoHintText(speaker) : undefined}
          error={imgError || undefined}
          confirm={
            <>
              {confirmWithdraw && withdrawOffered && (
                <ConfirmBar
                  role="alertdialog"
                  question={t('thread.withdraw.confirm')}
                  confirmLabel={t('thread.withdraw.yes')}
                  cancelLabel={t('thread.withdraw.no')}
                  onConfirm={withdraw}
                  onCancel={() => setConfirmWithdraw(false)}
                />
              )}
              {confirmAuto > 0 && (
                <ConfirmBar
                  key={confirmAuto}
                  question={t('settings.mode.auto.confirm')}
                  confirmLabel={t('settings.mode.auto.confirmYes')}
                  cancelLabel={t('settings.mode.auto.confirmNo')}
                  onConfirm={() => {
                    setConfirmAuto(0);
                    void setMode('auto');
                  }}
                  onCancel={() => setConfirmAuto(0)}
                />
              )}
            </>
          }
          handoffChip={handoffs > 0 ? <ComposerHandoffChip>{handoffs === 1 ? t('thread.handoffWaiting') : t('thread.handoffsWaiting', { count: handoffs })}</ComposerHandoffChip> : undefined}
          selects={
            showFootRun && thread?.runDefaults ? (
              <>
                <ChatModelPicker orgId={p.orgId} threadId={p.threadId} thread={thread} disabled={handingOver} />
                <ModeMenu mode={thread.permissionMode ?? 'default'} disabled={handingOver} onChoose={chooseMode} />
              </>
            ) : undefined
          }
          note={footNote}
        />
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
      {p.isCos && p.timelineSlot &&
        createPortal(
          <Timeline orgId={p.orgId} topics={topics} nodes={nodes} entries={entries} owners={owners} locale={uiLoc} inViewSlug={inViewSlug} panel={timeline} onJump={onJumpTopic} onDetails={onDetailsTopic} passes={passes} onPass={onPass} streams={p.timelineStreams} loaded={!!thread && !!chInfo} />,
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
              chLatest.current.jump({ id: c.slug, title: c.title, startEntryId: c.startEntryId });
            }}
          />
          <ImageLightbox items={imgs.map((img, i) => ({ src: `data:${img.attachment.mediaType};base64,${img.attachment.data}`, label: t('images.attached', { n: i + 1 }) }))} index={viewImg ?? 0} open={viewImg !== null && viewImg < imgs.length} onIndex={setViewImg} onClose={() => setViewImg(null)} />
          <BackfillDialog orgId={p.orgId} cosName={p.cosName} open={dialogOpen} onClose={() => setDialogOpen(false)} pass={dialogPass} busy={chInfo?.backfill.status === 'running'} />
        </>
      )}
      {viewing && <PictureViewer viewing={viewing} chat={pictureChat} onChange={setViewing} fallback={pictureFallback} />}
    </ComposerDropZone>
    </section>
    </PictureChatContext.Provider>
    </ResultChatContext.Provider>
    </ItemCodeContext.Provider>
  );
}
