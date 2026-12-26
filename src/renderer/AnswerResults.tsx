// The results an agent's answer declares (`coa:result/`), on screen: a card for each under the text, and the link in the text that does
// the same as its card. All of it is fed by `result-store.ts`. With the preview of results off there is no `ResultChat`: nothing is asked
// for and nothing changes.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Button, Link, ResultCard, type MenuEntry } from '@ceo-of-agents/design-system';
import { pictureRefs } from '../shared/pictures';
import { parseResultHref, resultKind, resultRefs, type ResultRef } from '../shared/results';
import { t } from '../shared/strings';
import type { ResultView, ThreadId } from '../shared/types';
import { api } from './api';
import { isWindows } from './platform';
import { restoreReading } from './reading-position';
import { resultAction, resultCardFacts, resultIcon, resultMeta, revealLabel, type ResultAction } from './result-logic';
import { sameResult, useResultPanel, type ResultAddress, type ResultOpenOptions } from './result-panel';
import { fileVersion, markResultSeen, markShown, resultFileKey, seenResult, type FileVersion } from './result-seen';
import { expandResults, refreshResults, useResultAnswer } from './result-store';

/** Cards shown before "Show {n} more". */
export const RESULTS_SHOWN = 3;

/** What a chat gives the results of its answers. */
export interface ResultChat {
  orgId: string;
  threadId: ThreadId;
  /** The side area shows pages. */
  pages: boolean;
  cosName: string;
  /** Writes a sentence in the composer, after what is there; absent where nothing can be written. */
  ask?(sentence: string): void;
}

export const ResultChatContext = createContext<ResultChat | null>(null);

interface Answer {
  /** The result a path names, when the main process has told of it. */
  find(src: string): ResultView | undefined;
  pages: boolean;
  press(view: ResultView, action: ResultAction, how: ResultOpenOptions): void;
}

/** Around one answer's text: the Markdown keeps its result links only inside it. */
export const ResultAnswerContext = createContext<Answer | null>(null);

/** A press with Enter or Space has no click count. */
const howOf = (detail: number, origin: HTMLElement | null): ResultOpenOptions => ({ fromKeyboard: detail === 0, origin });

/** The words of a result link: a reference that does what its card does, or plain text when the card has nothing to do. */
export function ResultLink({ href, children }: { href: string; children?: ReactNode }) {
  const answer = useContext(ResultAnswerContext)!;
  const src = parseResultHref(href);
  const view = src === null ? undefined : answer.find(src);
  const action = view ? resultAction(view, answer.pages) : null;
  if (!view || !action) return <span>{children}</span>;
  return (
    // An anchor, not a `LinkButton`: a title that wraps stays a line of text beside its list mark. `#` goes nowhere.
    <Link
      href="#"
      data-result={view.n}
      onClick={(e) => {
        e.preventDefault();
        answer.press(view, action, howOf(e.detail, e.currentTarget));
      }}
      onAuxClick={(e) => e.preventDefault()}
    >
      {children}
    </Link>
  );
}

const fileNameOf = (src: string): string => resultFileKey(src).split('/').filter(Boolean).pop() ?? src;

/** The results that get a card: a picture the answer already shows as a tile is one result, not two. */
export function cardRefs(text: string, picturesShown: boolean): ResultRef[] {
  const refs = resultRefs(text);
  if (refs.length === 0 || !picturesShown) return refs;
  const tiles = new Set(pictureRefs(text).map((p) => resultFileKey(p.src)));
  return refs.filter((r) => !tiles.has(resultFileKey(r.src)));
}

/** Around one assistant entry. `author`: who wrote it, as the chat names it. `pictures`: the answer's pictures are drawn as tiles. */
export function AnswerResults({ entryId, text, author, pictures, children }: { entryId: string; text: string; author: string; pictures: boolean; children: ReactNode }) {
  const chat = useContext(ResultChatContext);
  const panel = useResultPanel();
  const all = useMemo(() => (chat ? resultRefs(text) : []), [chat, text]);
  const refs = useMemo(() => (chat ? cardRefs(text, pictures) : []), [chat, text, pictures]);
  const at = { orgId: chat?.orgId ?? '', threadId: chat?.threadId ?? 'cos', entryId };
  const state = useResultAnswer(at, all.length > 0);
  // Cards that changed above the reader do not move the line being read.
  const drawn = useRef(state);
  useLayoutEffect(() => {
    if (drawn.current !== state) restoreReading();
    drawn.current = state;
  }, [state]);

  const addressOf = (n: number): ResultAddress => ({ ...at, n });
  const press = (view: ResultView, action: ResultAction, how: ResultOpenOptions) => {
    if (action === 'panel') return panel.open(addressOf(view.n), { ...how, about: { view, src: all.find((r) => r.n === view.n)?.src ?? '', author } });
    const call = action === 'app' ? api().openResultOutside : api().revealResult;
    // Gone or changed since it was listed: ask again, so the card says so.
    void call(at.orgId, at.threadId, at.entryId, view.n).then(
      (done) => (done ? undefined : refreshResults(at)),
      () => refreshResults(at),
    );
  };

  // Shown beside the chat: that version has been seen.
  const shownNow = panel.current && state.views?.find((v) => sameResult(panel.current, addressOf(v.n)));
  const shownSrc = shownNow ? all.find((r) => r.n === shownNow.n)?.src : undefined;
  const shownAt = shownNow?.changedAt;
  useEffect(() => {
    if (chat && shownSrc !== undefined && shownAt) markResultSeen(chat.orgId, shownSrc, shownAt);
  }, [chat, shownSrc, shownAt]);

  const value: Answer | null =
    chat && all.length > 0
      ? {
          find: (src) => {
            const n = all.find((r) => resultFileKey(r.src) === resultFileKey(src))?.n;
            return state.views?.find((v) => v.n === n);
          },
          pages: chat.pages,
          press,
        }
      : null;

  // Until the answer is in, a card for each link holds its place; after it, one with no view was refused.
  const cards = refs.flatMap((ref) => {
    const view = state.views?.find((v) => v.n === ref.n);
    return state.views && !view ? [] : [{ ref, view }];
  });
  const list = useRef<HTMLDivElement>(null);
  const focusFirstNew = useRef(false);
  useLayoutEffect(() => {
    if (!state.expanded || !focusFirstNew.current) return;
    focusFirstNew.current = false;
    const first = list.current?.children[RESULTS_SHOWN] as HTMLElement | undefined;
    (first?.querySelector('button') ?? first)?.focus();
  }, [state.expanded]);

  const visible = state.expanded ? cards : cards.slice(0, RESULTS_SHOWN);
  // Each card drawn with a known version is remembered: that version does not open by itself again (result-auto.ts).
  const drawnVersions = JSON.stringify(visible.flatMap(({ view }) => (view && fileVersion(view)) || []));
  useEffect(() => {
    if (chat) for (const version of JSON.parse(drawnVersions) as FileVersion[]) markShown(chat.orgId, version, entryId);
  }, [chat, entryId, drawnVersions]);
  return (
    <ResultAnswerContext.Provider value={value}>
      {children}
      {chat && cards.length > 0 && (
        <div className="result-cards">
          <div className="result-cards-list" ref={list}>
            {visible.map(({ ref, view }) =>
              view ? (
                <Card key={ref.n} chat={chat} view={view} src={ref.src} author={author} current={sameResult(panel.current, addressOf(view.n))} press={press} />
              ) : (
                <div key={ref.n} className="result-slot">
                  <ResultCard title={ref.title || fileNameOf(ref.src)} meta={resultMeta(resultKind(fileNameOf(ref.src)), author)} icon={resultIcon(resultKind(fileNameOf(ref.src)))} />
                </div>
              ),
            )}
          </div>
          {!state.expanded && cards.length > RESULTS_SHOWN && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                focusFirstNew.current = true;
                expandResults(at);
              }}
            >
              {t('result.more', { n: cards.length - RESULTS_SHOWN })}
            </Button>
          )}
        </div>
      )}
    </ResultAnswerContext.Provider>
  );
}

function Card({ chat, view, src, author, current, press }: { chat: ResultChat; view: ResultView; src: string; author: string; current: boolean; press: Answer['press'] }) {
  const windows = isWindows();
  const facts = resultCardFacts(view, { pages: chat.pages, current, seen: seenResult(chat.orgId, src), windows, now: new Date() });
  const open = useRef<HTMLButtonElement>(null);
  // `ResultCard` gives no event: the click count is read on its way down to the button.
  const clicks = useRef(0);
  const items: MenuEntry[] = [];
  if (view.state === 'missing') {
    if (chat.ask) items.push({ id: 'ask', label: t('result.askFind', { cosName: chat.cosName }), onSelect: () => chat.ask?.(t('result.askFindMessage', { title: view.title })) });
  } else if (view.state !== 'outside') {
    if (view.canOpen && view.kind !== 'page') items.push({ id: 'open', label: t('result.openApp'), onSelect: () => press(view, 'app', howOf(1, open.current)) });
    items.push({ id: 'reveal', label: revealLabel(windows), onSelect: () => press(view, 'reveal', howOf(1, open.current)) });
  }
  const { action } = facts;
  return (
    <div
      className="result-slot"
      data-result={view.n}
      tabIndex={-1}
      onClickCapture={(e) => {
        clicks.current = e.detail;
      }}
    >
      <ResultCard
        title={view.title}
        meta={resultMeta(view.kind, author)}
        excerpt={facts.excerpt}
        thumbnail={view.thumbnail}
        icon={resultIcon(view.kind)}
        status={facts.status}
        note={facts.note}
        openLabel={facts.openLabel}
        openRef={open}
        onOpen={action ? () => press(view, action, howOf(clicks.current, open.current)) : undefined}
        moreLabel={t('result.moreActions', { title: view.title })}
        menuItems={items}
      />
    </div>
  );
}
