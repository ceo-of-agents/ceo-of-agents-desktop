// The one isolated page shown in the side area: which view is alive, where it is, and what it may tell the window. The window asks by
// address (org, chat, entry, number), never by path. The page is a native view above everything the window draws, so it fails closed:
// hidden until a valid placement says otherwise. Everything a page can trigger reaches the window at most once per loaded page. No
// Electron: the view, the window and the file come in through `PageHostDeps`.
import type { AppEvent, PageOpened, PagePlace, ResultState } from '../../shared/types';
import type { ResultAddress } from '../answer-results/answer-results';
import type { PageView, PageViewOptions } from './view';

/** What `AnswerResults.pageFile` says of a result: the file to show, after the same checks as every reading, or why not. */
export type PageFileAnswer = { state: 'ok'; file: string; version: string; blocked: boolean } | { state: Exclude<ResultState, 'ok'> };

export interface PageWindow {
  add(view: PageView['view']): void;
  remove(view: PageView['view']): void;
  /** The content area, in the window's own pixels. */
  contentSize(): { width: number; height: number };
  zoomFactor(): number;
  /** Gives the keyboard back to the app. */
  focusApp(): void;
}

export interface PageHostDeps {
  /** The preview is on and pages can be shown on this system. */
  enabled: boolean;
  file(at: ResultAddress): PageFileAnswer;
  create(options: PageViewOptions): PageView;
  window(): PageWindow | null;
  emit(event: AppEvent): void;
}

export interface PageHost {
  /** Closes the page shown before, whatever its address. Settles when the new one has loaded; it is still hidden. */
  open(at: ResultAddress): Promise<PageOpened>;
  place(at: ResultAddress, place: unknown, visible: unknown): void;
  focus(at: ResultAddress): void;
  /** The file again, in a new view at the same place. */
  update(at: ResultAddress): Promise<PageOpened>;
  close(at: ResultAddress): void;
  /** The window went away, reloaded or died. */
  closeAll(): void;
  /** The window stopped answering: the page is hidden until it places it again. */
  hide(): void;
  /** The window answers again: it is asked to place the page. */
  askPlace(): void;
  /** The app is ending: nothing opens after this. */
  dispose(): void;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The window's CSS pixels as its own: times the zoom, rounded inwards and held inside the content area. Null for anything that is not
 * a finite, non-empty rectangle there.
 */
export function pageBounds(place: unknown, zoom: number, content: { width: number; height: number }): Bounds | null {
  if (typeof place !== 'object' || place === null) return null;
  const { x, y, width, height } = place as Partial<PagePlace>;
  const all = [x, y, width, height, zoom, content.width, content.height];
  if (!all.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (zoom <= 0 || width! <= 0 || height! <= 0) return null;
  // A hair of tolerance: 100 * 1.1 is a little over 110.
  const up = (v: number): number => Math.ceil(v - 1e-6);
  const down = (v: number): number => Math.floor(v + 1e-6);
  const left = Math.max(0, up(x! * zoom));
  const top = Math.max(0, up(y! * zoom));
  const right = Math.min(down(content.width), down((x! + width!) * zoom));
  const bottom = Math.min(down(content.height), down((y! + height!) * zoom));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

interface Shown {
  at: ResultAddress;
  id: number;
  view: PageView;
  loaded: boolean;
  /** Where the window wants it; null keeps it hidden. */
  want: Bounds | null;
  saidBlocked: boolean;
}

const same = (a: ResultAddress, b: ResultAddress): boolean => a.orgId === b.orgId && a.threadId === b.threadId && a.entryId === b.entryId && a.n === b.n;

/** The load was cut by a navigation of the page's own, which the view refused: what loaded stays. */
const aborted = (e: unknown): boolean => (e as { errno?: number } | null)?.errno === -3;

export function createPageHost(d: PageHostDeps): PageHost {
  let current: Shown | null = null;
  let disposed = false;
  let ids = 0;

  const apply = (page: Shown): void => {
    const bounds = page.loaded ? page.want : null;
    if (bounds) {
      page.view.setBounds(bounds);
      page.view.setVisible(true);
      return;
    }
    page.view.setVisible(false);
    // Keys must not go to a page nobody sees.
    if (page.view.hasFocus()) d.window()?.focusApp();
  };

  const drop = (): void => {
    const page = current;
    if (!page) return;
    current = null;
    const focused = page.view.hasFocus();
    try {
      page.view.setVisible(false);
      d.window()?.remove(page.view.view);
    } catch {
      // The window or the view is already gone.
    }
    page.view.close();
    if (focused) d.window()?.focusApp();
  };

  const find = (at: ResultAddress): Shown | null => (current && same(current.at, at) ? current : null);

  const open = async (at: ResultAddress, want: Bounds | null): Promise<PageOpened> => {
    drop();
    const window = d.window();
    if (!d.enabled || disposed || !window) return { state: 'unreadable' };
    const found = d.file(at);
    if (found.state !== 'ok') return { state: found.state };
    let page: Shown | null = null;
    const live = (): boolean => !!page && current === page;
    try {
      const view = d.create({
        pagePath: found.file,
        onGone: (reason) => {
          if (!live()) return;
          const hadFocus = page!.view.hasFocus();
          drop();
          if (hadFocus) d.window()?.focusApp();
          d.emit({ type: 'page-stopped', ...at, reason, hadFocus });
        },
        onBlocked: () => {
          if (!live() || page!.saidBlocked) return;
          page!.saidBlocked = true;
          d.emit({ type: 'page-blocked', ...at });
        },
        onKeyOut: (key) => {
          if (!live()) return;
          d.window()?.focusApp();
          d.emit({ type: 'page-key', ...at, key });
        },
      });
      page = { at, id: ++ids, view, loaded: false, want, saidBlocked: false };
      current = page;
      view.setVisible(false);
      window.add(view.view);
      await view.load();
    } catch (e) {
      if (!aborted(e)) {
        // Stopped or closed while it loaded: that has been said, the load's own failure says nothing more.
        if (page && !live()) return { state: 'stopped' };
        console.error('could not show a page', e);
        drop();
        return { state: 'unreadable' };
      }
    }
    // Stopped, closed or replaced while it loaded.
    if (!live()) return { state: 'stopped' };
    page!.loaded = true;
    apply(page!);
    return { state: 'ok', id: page!.id, version: found.version, blocked: found.blocked };
  };

  return {
    open: (at) => open(at, null),
    place(at, place, visible) {
      const page = find(at);
      const window = d.window();
      if (!page || !window) return;
      page.want = visible === true ? pageBounds(place, window.zoomFactor(), window.contentSize()) : null;
      apply(page);
    },
    focus(at) {
      const page = find(at);
      if (page?.loaded && page.want) page.view.focus();
    },
    update(at) {
      const page = find(at);
      return page ? open(at, page.want) : Promise.resolve({ state: 'stopped' });
    },
    close(at) {
      if (find(at)) drop();
    },
    closeAll: drop,
    hide() {
      if (!current) return;
      current.want = null;
      apply(current);
    },
    askPlace() {
      if (current) d.emit({ type: 'page-place-again', ...current.at });
    },
    dispose() {
      disposed = true;
      drop();
    },
  };
}
