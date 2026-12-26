// The side area while a result or an answer's picture is open beside the chat (off for users): the design system's `ResultPreview`
// around the usual panel. It wraps the panel at all times, so the panel is never remounted.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Banner, Icon, IconButton, Menu, PageLine, ResultPreview, Tooltip, type IconName, type ResultPreviewProps } from '@ceo-of-agents/design-system';
import { sizeText } from '../shared/attachments';
import { t } from '../shared/strings';
import type { PictureView, ResultView } from '../shared/types';
import { api } from './api';
import { numberedName, pictureSet, saveCopy, type PictureToast } from './AnswerPictures';
import { ImageLightbox, type LightboxItem } from './ImageLightbox';
import { currentAnswer, fullPicture, loadFullPicture, usePictureAnswer, usePicturesVersion, type PictureAnswer } from './picture-store';
import { isWindows } from './platform';
import { changedText, resultMeta, revealLabel } from './result-logic';
import { loadResult, resultKeyOf, useResultContent } from './result-content-store';
import { holdHeading } from './result-reading';
import { markResultClosed, markResultSeen } from './result-seen';
import { useResultPage } from './result-page';
import { ResultBody, ResultPicture } from './ResultBody';
import type { ResultSideState, SideTarget } from './result-side-state';

export interface ResultSideProps {
  side: ResultSideState;
  /** The usual side panel. */
  panel: ReactNode;
  /** What waits on the person, for the Panel tab. */
  waitingCount: number;
  cosName: string;
  /** Writes a sentence in that chat's composer; it is not sent. */
  onAsk(threadId: PictureAnswer['threadId'], sentence: string): void;
  onToast(toast: PictureToast): void;
  /** Where focus goes when what opened the area is gone. */
  onFocusLost(): void;
  /** The title of what is shown, for the status sentence. */
  onTitle(title: string): void;
  /** The centre shows something else than the chat (org chart, Scheduled): an isolated page hides. */
  covered?: boolean;
}

/** What one kind of thing puts in the preview. */
type Shown = Pick<ResultPreviewProps, 'title' | 'meta' | 'status' | 'loadingLabel' | 'message' | 'notice' | 'pager' | 'children' | 'bodyLayout'> & { actions: ReactNode };

function Action({ label, icon, onClick, buttonRef }: { label: string; icon: IconName; onClick(): void; buttonRef?: React.Ref<HTMLButtonElement> }) {
  return (
    <Tooltip content={label}>
      <IconButton ref={buttonRef} size="sm" label={label} onClick={onClick}>
        <Icon name={icon} size={16} />
      </IconButton>
    </Tooltip>
  );
}

const without = (o: SideTarget | null, kind: SideTarget['kind']) => (o?.kind === kind ? o : null);

export function ResultSide({ side, panel, waitingCount, cosName, onAsk, onToast, onFocusLost, onTitle, covered = false }: ResultSideProps) {
  const open = side.open;
  const target = open?.target ?? null;
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const file = useRef<{ orgId: string; fileId?: string }>({ orgId: '' });
  // Close and Escape: the file does not open by itself again.
  const close = () => {
    const { orgId, fileId } = file.current;
    if (orgId && fileId) markResultClosed(orgId, fileId);
    side.close(onFocusLost);
  };
  const closeButton = <Action label={t('result.close')} icon="close" onClick={close} />;

  const result = useResultShown(without(target, 'result') as Extract<SideTarget, { kind: 'result' }> | null, { body, titleRef: title, cosName, onAsk, closeButton, close, covered });
  const picture = usePictureShown(without(target, 'picture') as Extract<SideTarget, { kind: 'picture' }> | null, { side, onToast, closeButton });
  const one = target?.kind === 'picture' ? picture : result;
  const shown = one.shown;
  file.current = { orgId: target ? (target.kind === 'result' ? target.address.orgId : target.at.orgId) : '', fileId: one.fileId };

  // Another result: from its start.
  const key = target ? (target.kind === 'result' ? resultKeyOf(target.address) : `${target.at.entryId}|${target.key}`) : '';
  const orgKey = target ? (target.kind === 'result' ? target.address.orgId : target.at.orgId) : '';
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [key, orgKey]);

  const wantsFocus = !!open?.wantsFocus && open.tab === 'result';
  const focused = side.focused;
  useEffect(() => {
    if (!wantsFocus) return;
    title.current?.focus();
    focused();
  }, [wantsFocus, key, focused]);

  const name = open ? (shown?.title ?? '') : '';
  useEffect(() => onTitle(name), [name, onTitle]);

  return (
    <>
      <ResultPreview
        open={!!open}
        panel={panel}
        view={open?.tab ?? 'result'}
        onViewChange={side.setTab}
        tabsLabel={t('result.views')}
        panelTabLabel={t('result.panelTab')}
        resultTabLabel={t('result.tab')}
        panelCount={waitingCount}
        panelTabName={t('result.panelTabName', { n: waitingCount })}
        titleRef={title}
        bodyRef={body}
        onEscape={close}
        {...(open ? shown : {})}
      />
      {one.full}
    </>
  );
}

// ---------- a result's file ----------

function useResultShown(
  target: Extract<SideTarget, { kind: 'result' }> | null,
  o: {
    body: React.RefObject<HTMLDivElement>;
    titleRef: React.RefObject<HTMLHeadingElement>;
    cosName: string;
    onAsk: ResultSideProps['onAsk'];
    closeButton: ReactNode;
    close(): void;
    covered: boolean;
  },
): { shown: Shown | null; full: ReactNode; fileId?: string } {
  // Where the reader was, noted before new content is drawn.
  const restore = useRef<(() => void) | null>(null);
  const bodyRef = o.body;
  const hold = useCallback(() => {
    restore.current = bodyRef.current ? holdHeading(bodyRef.current) : null;
  }, [bodyRef]);
  const { view: read, content, gone, failed } = useResultContent(target?.address ?? null, hold);
  useLayoutEffect(() => {
    restore.current?.();
    restore.current = null;
  }, [content, gone]);

  const orgId = target?.address.orgId ?? '';
  const src = target?.about?.src;
  const seenAt = content ? read?.changedAt : null;
  useEffect(() => {
    if (orgId && src && seenAt) markResultSeen(orgId, src, seenAt);
  }, [orgId, src, seenAt]);

  // An isolated page: its view is opened once the file has been read, and stays while it is the result shown.
  const isPage = content?.kind === 'page';
  // Where the keyboard was in the header, for F6 back from the page.
  const before = useRef<HTMLElement | null>(null);
  const page = useResultPage(isPage ? (target?.address ?? null) : null, (key) => {
    if (key === 'Escape') return o.close();
    const last = before.current?.isConnected ? before.current : o.titleRef.current;
    last?.focus();
    if (!last || document.activeElement !== last) document.querySelector<HTMLElement>(`.ds-result-preview__actions button[aria-label="${t('result.close')}"]`)?.focus();
  });
  const pageReady = page.phase === 'ok';
  const at = target?.address;
  useEffect(() => {
    if (!at || !pageReady) return;
    const onKey = (e: KeyboardEvent) => {
      const from = e.target as Element;
      if (e.key !== 'F6' || e.defaultPrevented || !from.closest?.('.ds-result-preview') || from.closest('.ds-result-preview__panel')) return;
      e.preventDefault();
      before.current = from as HTMLElement;
      void api().focusPage(at.orgId, at.threadId, at.entryId, at.n)?.catch(() => undefined);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [at, pageReady]);
  const bodyEl = o.body;
  const stoppedFocus = page.phase === 'stopped' && page.hadFocus;
  useEffect(() => {
    if (stoppedFocus) bodyEl.current?.querySelector('button')?.focus();
  }, [stoppedFocus, bodyEl]);

  // The full screen's button, to give focus back to.
  const enlarge = useRef<HTMLButtonElement>(null);
  const [full, setFull] = useState<string | null>(null);
  if (!target) return { shown: null, full: null };

  const { address, about } = target;
  const view: ResultView | undefined = read ?? about?.view;
  const heading = view?.title || about?.view.title || '';
  const changed = view?.changedAt ? changedText(view.changedAt, new Date()) : '';
  const by = resultMeta(view?.kind ?? 'document', about?.author ?? '');
  const meta = changed ? t('result.metaChanged', { by, changed }) : by;
  const ask = () => o.onAsk(address.threadId, t('result.askFindMessage', { title: heading }));
  const askAction = { actionLabel: t('result.askFind', { cosName: o.cosName }), onAction: ask };
  const call = (what: 'openResultOutside' | 'revealResult') => () => {
    const ran = api()[what](address.orgId, address.threadId, address.entryId, address.n);
    void ran.then((done) => (done ? undefined : loadResult(address)));
  };
  const openOutside = call('openResultOutside');
  const outsideAction = view?.canOpen ? { actionLabel: t('result.openApp'), onAction: openOutside } : {};

  let message: ResultPreviewProps['message'];
  if (failed && !content) message = { title: t('result.error.unreadable'), ...outsideAction };
  else if (read && !content) {
    if (read.state === 'missing') message = { title: t('result.error.missing'), ...(heading ? askAction : {}) };
    else if (read.state === 'tooLarge') message = { title: t('result.error.tooLarge', { size: sizeText(read.size ?? 0) }), ...outsideAction };
    else if (read.state === 'unreadable') message = { title: t('result.error.unreadable'), ...outsideAction };
    else if (read.state === 'empty') message = { tone: 'empty', title: t('result.error.empty') };
    else if (read.state === 'outside') message = { title: t('result.error.outside') };
  }
  // What the page's own view says comes before what was read.
  if (isPage && page.phase === 'stopped') message = { title: t('result.pageStopped'), actionLabel: t('result.pageReopen'), onAction: page.reopen };
  else if (isPage && page.phase === 'refused') {
    if (page.refusal === 'missing') message = { title: t('result.error.missing'), ...(heading ? askAction : {}) };
    else if (page.refusal === 'tooLarge') message = { title: t('result.error.tooLarge', { size: sizeText(view?.size ?? 0) }) };
    else if (page.refusal === 'empty') message = { tone: 'empty', title: t('result.error.empty') };
    else if (page.refusal === 'outside') message = { title: t('result.error.outside') };
    else message = { title: t('result.error.unreadable') };
  }
  const there = !gone && !!view && view.state !== 'missing' && view.state !== 'outside';
  const newVersion = isPage && !gone && page.phase === 'ok' && !!page.version && content.version !== page.version;
  const update = () => {
    page.update();
    // The button goes with the line: the keyboard stays in the header.
    o.titleRef.current?.focus();
  };
  const goneNotice = gone ? (
    <Banner role="alert" {...askAction}>
      {t('result.error.missing')}
    </Banner>
  ) : undefined;
  const picture = content?.kind === 'picture' ? content : null;
  const shown: Shown = {
    title: heading,
    meta,
    status: message && (isPage || !content) ? 'message' : content ? 'ready' : 'loading',
    loadingLabel: t('images.loading', { name: heading }),
    message,
    notice:
      view?.kind === 'page' ? (
        <>
          {goneNotice}
          {/* Always there for a page: a page can imitate the app. */}
          <PageLine isolated={t('result.isolated')} newVersion={newVersion ? t('result.newVersion') : undefined} updateLabel={t('result.update')} onUpdate={update} />
          {isPage && page.blocked && <p className="result-page-note">{t('result.error.blocked')}</p>}
        </>
      ) : (
        goneNotice
      ),
    bodyLayout: view?.kind === 'page' ? 'fill' : 'column',
    pager: undefined,
    actions: (
      <>
        {picture && <Action buttonRef={enlarge} label={t('pictures.enlarge')} icon="expand" onClick={() => setFull(resultKeyOf(address))} />}
        {there && view.kind === 'document' && view.canOpen && <Action label={t('result.openApp')} icon="external-link" onClick={openOutside} />}
        {there && <Action label={revealLabel(isWindows())} icon="folder-open" onClick={call('revealResult')} />}
        {o.closeButton}
      </>
    ),
    children: content ? <ResultBody content={content} title={heading} page={{ address, ready: pageReady, covered: o.covered }} /> : null,
  };
  return {
    fileId: view?.fileId ?? about?.view.fileId,
    shown,
    full: picture && (
      <ImageLightbox
        items={[{ src: picture.dataUrl, label: heading, name: heading, width: picture.width, height: picture.height }]}
        index={0}
        open={full === resultKeyOf(address)}
        onIndex={() => undefined}
        onClose={() => setFull(null)}
        fallbackFocus={enlarge}
        zoom={{ inLabel: t('pictures.zoomIn'), fitLabel: t('pictures.zoomFit') }}
      />
    ),
  };
}

// ---------- an answer's picture ----------

interface Snapshot {
  id: string;
  items: Array<{ key: string; view: PictureView; src: string }>;
  index: number;
}

/** The last picture shown of each org, kept when its chat is closed. */
const snapshots = new Map<string, Snapshot>();

/** For tests. */
export const resetResultPictures = (): void => snapshots.clear();

function usePictureShown(
  target: Extract<SideTarget, { kind: 'picture' }> | null,
  o: { side: ResultSideState; onToast: ResultSideProps['onToast']; closeButton: ReactNode },
): { shown: Shown | null; full: ReactNode; fileId?: string } {
  const version = usePicturesVersion();
  const at: PictureAnswer = target ? currentAnswer(target.at) : { orgId: '', threadId: 'cos', entryId: '' };
  const state = usePictureAnswer(at, false, !!target);
  const { showPicture } = o.side;
  const key = target?.key ?? '';
  // The live text became its entry: follow it for good.
  useEffect(() => {
    if (target && at.entryId !== target.at.entryId) showPicture(at, key);
  });

  const id = target ? `${at.threadId}|${at.entryId}|${key}` : '';
  const set = target ? pictureSet(state) : [];
  const found = set.findIndex(([k]) => k === key);
  if (target && found >= 0)
    snapshots.set(at.orgId, { id, index: found, items: set.map(([k, view]) => ({ key: k, view, src: state.slots.get(k)!.tile! })) });
  const kept = snapshots.get(at.orgId);
  const snapshot = target && kept?.id === id ? kept : null;
  const shown = snapshot?.items[snapshot.index];

  const near = snapshot ? [snapshot.index, snapshot.index - 1, snapshot.index + 1].flatMap((i) => (snapshot.items[i] ? [snapshot.items[i].view.n] : [])).join(',') : '';
  const { orgId, threadId, entryId } = at;
  useEffect(() => {
    if (!near) return;
    for (const n of near.split(',')) void loadFullPicture({ orgId, threadId, entryId }, Number(n));
  }, [orgId, threadId, entryId, near, version]);

  const enlarge = useRef<HTMLButtonElement>(null);
  const [full, setFull] = useState(false);
  const [dark, setDark] = useState<Record<string, boolean>>({});
  useEffect(() => setFull(false), [orgId, entryId]);
  if (!target) return { shown: null, full: null };

  const view = shown?.view;
  const name = view ? numberedName(view) : '';
  const src = view ? (fullPicture(at, view.n) ?? shown.src) : '';
  const toast = { toast: o.onToast };
  const save = view && entryId !== 'live' ? () => void saveCopy(toast, at, view.n) : null;
  const reveal = view && entryId !== 'live' ? () => void api().revealPicture(orgId, threadId, entryId, view.n) : null;
  const backing = view?.backing ? ((dark[id] ?? view.backing === 'dark') ? 'dark' : 'light') : undefined;
  const revealName = revealLabel(isWindows());
  const go = (step: number) => {
    const next = snapshot?.items[snapshot.index + step];
    return next ? () => showPicture(at, next.key) : undefined;
  };
  const items: LightboxItem[] = (snapshot?.items ?? []).map((i) => ({
    src: fullPicture(at, i.view.n) ?? i.src,
    label: i.view.alt || numberedName(i.view),
    name: numberedName(i.view),
    description: i.view.alt || undefined,
    backing: i.view.backing ?? undefined,
    width: i.view.width,
    height: i.view.height,
    scalable: i.view.scalable,
  }));
  const missing = !view && state.loaded && !state.slots.has(key);
  return {
    fileId: view?.fileId,
    shown: {
      title: name,
      meta: resultMeta('picture', target.author),
      status: view ? 'ready' : missing ? 'message' : 'loading',
      loadingLabel: t('images.loading', { name }),
      message: missing ? { title: t('images.notAvailable') } : undefined,
      notice: undefined,
      pager:
        snapshot && snapshot.items.length > 1
          ? {
              position: t('result.position', { n: snapshot.index + 1, total: snapshot.items.length }),
              previousLabel: t('images.lightbox.previous'),
              nextLabel: t('images.lightbox.next'),
              onPrevious: go(-1),
              onNext: go(1),
            }
          : undefined,
      actions: (
        <>
          {view && <Action buttonRef={enlarge} label={t('pictures.enlarge')} icon="expand" onClick={() => setFull(true)} />}
          {backing && (
            <Action label={t(backing === 'dark' ? 'pictures.onLight' : 'pictures.onDark')} icon="backing" onClick={() => setDark((d) => ({ ...d, [id]: backing !== 'dark' }))} />
          )}
          {view && save && reveal && (
            <Menu
              label={t('pictures.more', { name })}
              align="end"
              items={[
                { id: 'save', label: t('pictures.save'), onSelect: save },
                { id: 'reveal', label: revealName, disabled: !view.hasFile, description: view.hasFile ? undefined : t('pictures.fileGone'), onSelect: reveal },
              ]}
              trigger={
                <IconButton size="sm" label={t('pictures.more', { name })}>
                  <Icon name="more" size={16} />
                </IconButton>
              }
            />
          )}
          {o.closeButton}
        </>
      ),
      children: view ? <ResultPicture src={src} alt={name} width={view.width} height={view.height} description={view.alt || undefined} backing={backing} /> : null,
    },
    full: (
      <ImageLightbox
        items={items}
        index={snapshot?.index ?? 0}
        open={full && !!view}
        onIndex={(i) => snapshot?.items[i] && showPicture(at, snapshot.items[i].key)}
        onClose={() => setFull(false)}
        fallbackFocus={enlarge}
        getLabel={(n) => (items.length > 1 ? t('pictures.dialog', { name: items[n - 1]?.name ?? '', n, total: items.length }) : (items[n - 1]?.name ?? ''))}
        zoom={{ inLabel: t('pictures.zoomIn'), fitLabel: t('pictures.zoomFit') }}
        backing={{ lightLabel: t('pictures.onLight'), darkLabel: t('pictures.onDark') }}
        actions={
          view && save && reveal
            ? [
                { id: 'save', label: t('pictures.save'), icon: 'download', onClick: save },
                { id: 'reveal', label: revealName, icon: 'folder-open', disabled: !view.hasFile, disabledReason: t('pictures.fileGone'), onClick: reveal },
              ]
            : []
        }
      />
    ),
  };
}
