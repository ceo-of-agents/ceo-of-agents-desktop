// The pictures of an agent's answer (#272) on screen: the tiles and links the Markdown puts in the text, and their full screen. All of it
// is fed by `picture-store.ts`; the texts and actions of each state are here.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { LinkButton, PictureGroup, type MenuEntry, type PictureTileProps } from '@ceo-of-agents/design-system';
import { pictureKey, pictureRefs, type PictureRef } from '../shared/pictures';
import { t, tn } from '../shared/strings';
import type { PictureProblem, PictureView, ThreadId } from '../shared/types';
import { api } from './api';
import { ImageLightbox, type LightboxItem } from './ImageLightbox';
import { isWindows } from './platform';
import { restoreReading } from './reading-position';
import { useResultPanel } from './result-panel';
import { fileVersion, markShown, type FileVersion } from './result-seen';
import { currentAnswer, fullPicture, loadFullPicture, pictureState, refreshPictures, usePictureAnswer, usePicturesVersion, type PictureAnswer, type PictureAnswerState, type PictureSlot } from './picture-store';

/** A short notice, with at most one button. */
export type PictureToast = { text: string; action?: { label: string; run(): void } };

/** What a chat gives the pictures of its answers. Without it an answer's pictures show as their descriptions. */
export interface PictureChat {
  orgId: string;
  threadId: ThreadId;
  /** Writes a sentence in the composer, after what is there; absent where nothing can be written. */
  ask?(sentence: string): void;
  open(at: PictureAnswer, key: string, opener: HTMLElement | null, how: { fromKeyboard: boolean; agent: string }): void;
  /** A press opens beside the chat, not full screen (the preview of results is on). */
  beside?: true;
  toast(toast: PictureToast): void;
}

export const PictureChatContext = createContext<PictureChat | null>(null);
/** The references of the whole answer being drawn: the Markdown of each of its parts numbers from this one list. */
export const PictureRefsContext = createContext<readonly PictureRef[] | null>(null);
const AnswerContext = createContext<{ at: PictureAnswer; refs: ReadonlyMap<string, PictureRef>; state: PictureAnswerState; agent: string; chat: PictureChat } | null>(null);

/** Around one answer's text. `entryId` is `live` for the text being streamed. */
export function AnswerPictures({ entryId, text, agent, fresh = false, children }: { entryId: string; text: string; /** Who wrote it. */ agent: string; fresh?: boolean; children: ReactNode }) {
  const chat = useContext(PictureChatContext);
  const parsed = useMemo(() => (chat ? pictureRefs(text) : []), [chat, text]);
  // The same list keeps its identity while the text grows, so the Markdown plugins do not change.
  const kept = useRef(parsed);
  if (JSON.stringify(kept.current) !== JSON.stringify(parsed)) kept.current = parsed;
  const refs = kept.current;
  const at = { orgId: chat?.orgId ?? '', threadId: chat?.threadId ?? 'cos', entryId };
  const state = usePictureAnswer(at, fresh, refs.length > 0);
  // Pictures that changed above the reader do not move the line being read.
  const drawn = useRef(state);
  useLayoutEffect(() => {
    if (drawn.current !== state) restoreReading();
    drawn.current = state;
  }, [state]);
  const byKey = useMemo(() => new Map(refs.map((r) => [pictureKey(r), r])), [refs]);
  const value = chat && refs.length > 0 ? { at, refs: byKey, state, agent, chat } : null;
  return (
    <PictureRefsContext.Provider value={value ? refs : null}>
      <AnswerContext.Provider value={value}>{children}</AnswerContext.Provider>
    </PictureRefsContext.Provider>
  );
}

const PROBLEM_TEXT: Record<PictureProblem, string> = {
  missing: 'pictures.missing',
  unreadable: 'pictures.unreadable',
  tooBig: 'pictures.tooBig',
  type: 'pictures.type',
  outside: 'pictures.outside',
  copyGone: 'images.notAvailable',
};

/** The button of a problem, and the sentence it writes. */
const ASK: Partial<Record<PictureProblem, { label: string; sentence: string }>> = {
  missing: { label: 'pictures.ask', sentence: 'pictures.askText' },
  unreadable: { label: 'pictures.ask', sentence: 'pictures.askText' },
  outside: { label: 'pictures.ask', sentence: 'pictures.askInsideText' },
  tooBig: { label: 'pictures.askSmaller', sentence: 'pictures.askSmallerText' },
};

/** Where Show in Finder or Explorer shows in the menu of a picture with a problem. */
const REVEAL_ON_PROBLEM: ReadonlySet<PictureProblem> = new Set(['unreadable', 'tooBig', 'type']);

const revealLabel = (): string => t(isWindows() ? 'skills.reveal.win' : 'skills.reveal.mac');

export const numberedName = (ref: { number: number | null; name: string }): string => (ref.number === null ? ref.name : t('pictures.numbered', { n: ref.number, name: ref.name }));

/** The same answer, also when one of the two still names its live text. */
export function samePictureAnswer(a: PictureAnswer, b: PictureAnswer): boolean {
  const [x, y] = [currentAnswer(a), currentAnswer(b)];
  return x.orgId === y.orgId && x.threadId === y.threadId && x.entryId === y.entryId;
}

export async function saveCopy(chat: Pick<PictureChat, 'toast'>, at: PictureAnswer, n: number): Promise<void> {
  const result = await api().saveAnswerPicture(at.orgId, at.threadId, at.entryId, n).catch(() => ({ status: 'failed' as const }));
  if (result.status === 'failed') chat.toast({ text: t('pictures.saveFailed') });
  if (result.status !== 'saved') return;
  chat.toast({ text: t('pictures.saved', { file: result.name }), action: { label: revealLabel(), run: () => void api().revealSaved(result.token) } });
}

function reveal(at: PictureAnswer, n: number): void {
  // Gone since the list was read: the menu says so the next time.
  void api().revealPicture(at.orgId, at.threadId, at.entryId, n).then((shown) => (shown ? undefined : refreshPictures(at)));
}

/** The tile of one reference in its present state. */
function useTile(): (ref: PictureRef) => PictureTileProps & { id: string } {
  const answer = useContext(AnswerContext)!;
  const { at, state, chat, agent } = answer;
  const live = at.entryId === 'live';
  const shownThere = useResultPanel().currentPicture;
  const isShown = (key: string): boolean => !!shownThere && shownThere.key === key && samePictureAnswer(shownThere.at, at);
  return (ref) => {
    const id = pictureKey(ref);
    const name = numberedName(ref);
    const slot: PictureSlot | undefined = state.slots.get(id);
    const view = slot?.view;
    const moreLabel = t('pictures.more', { name });
    const tile: PictureTileProps & { id: string; 'data-picture': number } = {
      id,
      // Its number in the answer: the key holds the path, which never goes into the page.
      'data-picture': ref.n,
      name,
      description: ref.alt || undefined,
      moreLabel,
      // The file may have moved since the list was read: ask again as the menu is reached.
      onFocusCapture: (e) => {
        if ((e.target as HTMLElement).getAttribute('aria-label') === moreLabel) void refreshPictures(at);
      },
    };
    const problem = (kind: PictureProblem): PictureTileProps & { id: string } => {
      const ask = ASK[kind];
      const items: MenuEntry[] =
        !live && view && REVEAL_ON_PROBLEM.has(kind)
          ? [{ id: 'reveal', label: revealLabel(), disabled: !view.hasFile, description: view.hasFile ? undefined : t('pictures.fileGone'), onSelect: () => reveal(at, view.n) }]
          : [];
      return {
        ...tile,
        status: 'problem',
        menuItems: items,
        problem: {
          text: t(PROBLEM_TEXT[kind]),
          action: ask && chat.ask ? { label: t(ask.label, { agent }), onClick: () => chat.ask?.(t(ask.sentence, { name: ref.name })) } : undefined,
        },
      };
    };
    // Not listed yet: still to be read. Listed without it: there is no copy.
    if (!view) return !live && state.loaded ? problem('copyGone') : { ...tile, status: 'loading', loadingLabel: live ? undefined : t('images.loading', { name }) };
    if (view.status === 'making') return { ...tile, status: 'making', makingLabel: t('pictures.making') };
    if (view.status === 'problem') return problem(view.problem ?? 'unreadable');
    if (slot.tile === null) return problem('copyGone');
    // The backing goes with the size: the tile keeps the room around the picture while it loads, so it does not grow when it arrives.
    const size = { width: view.width, height: view.height, scalable: view.scalable, backing: view.backing ?? undefined };
    if (slot.tile === undefined) return { ...tile, ...size, status: 'loading', loadingLabel: live ? undefined : t('images.loading', { name }) };
    return {
      ...tile,
      ...size,
      status: 'ready',
      src: slot.tile,
      openLabel: t('images.open', { name }),
      // The tile hands on the click: one from the keyboard has no count.
      onOpen: (e?: { detail?: number }) => chat.open(at, id, document.activeElement as HTMLElement | null, { fromKeyboard: e?.detail === 0, agent }),
      ...(chat.beside ? { opensBeside: true, shownBeside: isShown(id) } : {}),
      // A live text has no entry to save from yet.
      menuItems: live
        ? []
        : [
            { id: 'save', label: t('pictures.save'), onSelect: () => void saveCopy(chat, at, view.n) },
            { id: 'reveal', label: revealLabel(), disabled: !view.hasFile, description: view.hasFile ? undefined : t('pictures.fileGone'), onSelect: () => reveal(at, view.n) },
          ],
    };
  };
}

function Tiles({ refkeys }: { refkeys: string }) {
  const { refs, at, state, chat } = useContext(AnswerContext)!;
  const tileOf = useTile();
  // As for cards (result-auto.ts). The live text is not an answer yet: its entry draws the tile again.
  const drawnVersions = JSON.stringify(
    (JSON.parse(refkeys) as string[]).flatMap((key) => {
      const slot = state.slots.get(key);
      return (slot?.view.status === 'ready' && typeof slot.tile === 'string' && fileVersion(slot.view)) || [];
    }),
  );
  useEffect(() => {
    if (!chat.beside || at.entryId === 'live') return;
    for (const version of JSON.parse(drawnVersions) as FileVersion[]) markShown(chat.orgId, version, at.entryId);
  }, [chat.beside, chat.orgId, at.entryId, drawnVersions]);
  const pictures = (JSON.parse(refkeys) as string[]).flatMap((k) => {
    const ref = refs.get(k);
    return ref ? [tileOf(ref)] : [];
  });
  return <PictureGroup className="md-pictures" pictures={pictures} label={t('pictures.group', { n: pictures.length })} getShowMoreLabel={(n) => tn('pictures.showMore', n, { n })} />;
}

/** The `picture-group` element of `remarkPictures`. */
export function PictureGroupElement({ refkeys }: { refkeys?: string }) {
  return useContext(AnswerContext) && refkeys ? <Tiles refkeys={refkeys} /> : null;
}

/** The `picture-link` element: the picture's name, which opens it full screen once it is there. */
export function PictureLinkElement({ refkey, children }: { refkey?: string; children?: ReactNode }) {
  const answer = useContext(AnswerContext);
  const slot = refkey ? answer?.state.slots.get(refkey) : undefined;
  if (!answer || !refkey || slot?.view.status !== 'ready' || slot.tile === null) return <span>{children}</span>;
  return (
    <LinkButton type="button" variant="reference" data-picture={slot.view.n} onClick={(e) => answer.chat.open(answer.at, refkey, e.currentTarget, { fromKeyboard: e.detail === 0, agent: answer.agent })}>
      {children}
    </LinkButton>
  );
}

/** The full screen's order: the numbered ones by number, then the others that stand alone, then those inside text. */
export function pictureSet(state: PictureAnswerState): Array<[string, PictureView]> {
  const rank = (v: PictureView): number => (v.block ? (v.number ?? 0) : 1000 + v.n);
  return [...state.slots]
    .filter(([, s]) => s.view.status === 'ready' && typeof s.tile === 'string')
    .map(([k, s]): [string, PictureView] => [k, s.view])
    .sort((a, b) => rank(a[1]) - rank(b[1]));
}

/** The button that shows a picture in its answer's row now: its tile's, or its name in a sentence. */
export function pictureButton(at: PictureAnswer, key: string): HTMLElement | null {
  const now = currentAnswer(at);
  const n = pictureState(now).slots.get(key)?.view.n;
  const places = [...document.querySelectorAll<HTMLElement>(`[data-entry-id="${now.entryId}"] [data-picture]`)];
  const place = places.find((e) => e.dataset.picture === String(n));
  return (place?.matches('button') ? place : place?.querySelector('button')) ?? null;
}

export interface PictureViewing {
  at: PictureAnswer;
  /** `pictureKey` of the one shown. */
  key: string;
  opener: HTMLElement | null;
  open: boolean;
}

/** The full screen of an answer's pictures. It lives above the message list, so it outlives the row it was opened from. */
export function PictureViewer({ viewing, chat, onChange, fallback }: { viewing: PictureViewing; chat: PictureChat; onChange(next: PictureViewing): void; /** Where focus goes when nothing of the picture is left. */ fallback(): HTMLElement | null }) {
  const version = usePicturesVersion();
  const at = currentAnswer(viewing.at);
  const state = pictureState(at);
  const set = pictureSet(state);
  const found = set.findIndex(([k]) => k === viewing.key);
  const last = useRef(0);
  const index = found >= 0 ? found : Math.min(last.current, set.length - 1);
  last.current = Math.max(0, index);
  const shown = set[index];
  const open = viewing.open && !!shown;
  const { orgId, threadId, entryId } = at;
  const near = open ? [index, index - 1, index + 1].flatMap((i) => (set[i] ? [set[i][1].n] : [])).join(',') : '';
  useEffect(() => {
    if (!near) return;
    for (const n of near.split(',')) void loadFullPicture({ orgId, threadId, entryId }, Number(n));
  }, [orgId, threadId, entryId, near, version]);
  // The menu's facts (is the file still there) are read as the picture shows.
  useEffect(() => {
    if (open) void refreshPictures({ orgId, threadId, entryId });
  }, [orgId, threadId, entryId, open, viewing.key]);
  const items: LightboxItem[] = set.map(([k, v]) => ({
    src: fullPicture(at, v.n) ?? state.slots.get(k)!.tile!,
    label: v.alt || numberedName(v),
    name: numberedName(v),
    description: v.alt || undefined,
    backing: v.backing ?? undefined,
    width: v.width,
    height: v.height,
    scalable: v.scalable,
  }));
  // Focus goes back to what opened it; when that is gone (the live text became its entry), to the same picture in its new place.
  const back = useMemo(
    () => ({
      get current(): HTMLElement | null {
        if (viewing.opener?.isConnected) return viewing.opener;
        return pictureButton(viewing.at, viewing.key) ?? fallback();
      },
    }),
    [viewing, fallback],
  );
  const view = shown?.[1];
  return (
    <ImageLightbox
      items={items}
      index={Math.max(0, index)}
      open={open}
      onIndex={(i) => set[i] && onChange({ ...viewing, key: set[i][0] })}
      onClose={() => onChange({ ...viewing, open: false })}
      fallbackFocus={back}
      getLabel={(n) => (items.length > 1 ? t('pictures.dialog', { name: items[n - 1]?.name ?? '', n, total: items.length }) : (items[n - 1]?.name ?? ''))}
      zoom={{ inLabel: t('pictures.zoomIn'), fitLabel: t('pictures.zoomFit') }}
      backing={{ lightLabel: t('pictures.onLight'), darkLabel: t('pictures.onDark') }}
      actions={
        view && entryId !== 'live'
          ? [
              { id: 'save', label: t('pictures.save'), icon: 'download', onClick: () => void saveCopy(chat, at, view.n) },
              { id: 'reveal', label: revealLabel(), icon: 'folder-open', disabled: !view.hasFile, disabledReason: t('pictures.fileGone'), onClick: () => reveal(at, view.n) },
            ]
          : []
      }
    />
  );
}
