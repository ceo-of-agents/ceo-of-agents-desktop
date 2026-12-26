// The results of answers: the files an agent declares as finished (`coa:result/`, see shared/results.ts). Nothing is stored: each request
// names an entry and a result's number, the entry's own text is read from the chat's log and the path comes from there. The window never
// sends a path and never gets a full one. With the preview off nothing is read and every request is refused. No Electron.
import fs from 'node:fs';
import path from 'node:path';
import { resultKey, resultKind, resultRefs, type ResultKind, type ResultRef } from '../../shared/results';
import type { OrgId, ResultContent, ResultOpens, ResultState, ResultView, ThreadEntry, ThreadId } from '../../shared/types';
import { fileIdOf, openAllowed, resolveAllowed, resolveAllowedFolder, type AllowedRoots } from '../files/allowed-path';
import type { DrawInput, PictureDrawer } from '../pictures/draw';
import { asksNetwork } from '../preview/asks-network';
import type { PageFileAnswer } from '../preview/page-host';
import { readRepoPaths } from '../pictures/repo-paths';
import { documentPictures, pictureUrl } from './document-pictures';
import { describeDocument, lookAt, mayOpenOutside, versionOf, type Looked, type ResultPicture } from './inspect-result';
import { watchFile, type WatchFolder, type WatchTimes } from './watch';

export interface AnswerResultsDeps {
  enabled: boolean;
  hqPath: (orgId: OrgId) => string | null;
  /** The entries of an open chat; null for an unknown or closed one. */
  entries: (orgId: OrgId, threadId: ThreadId) => ThreadEntry[] | null;
  drawer?: () => PictureDrawer;
  openPath: (file: string) => Promise<string>;
  showItemInFolder: (file: string) => void;
  changed: (event: { orgId: OrgId; threadId: ThreadId; entryId: string; n: number; state: ResultState }) => void;
  watch?: WatchFolder;
  watchTimes?: WatchTimes;
}

/** Which result of which answer. */
export interface ResultAddress {
  orgId: OrgId;
  threadId: ThreadId;
  entryId: string;
  n: number;
}

interface Found {
  view: ResultView;
  looked: Looked | null;
  /** The real file, when there is one inside the allowed folders. */
  file: string | null;
}

const nameOf = (src: string): string => resultKey(src).split(/[\\/]/).filter(Boolean).pop() ?? src;

/** Twice the card's 56 px thumbnail, for sharp screens. */
const THUMBNAIL_BOX = { width: 112, height: 112 };
const THUMBNAILS_KEPT = 100;

const NONE = (state: ResultState): ResultContent => ({ kind: 'none', state });

export class AnswerResults {
  private stopWatch: (() => void) | null = null;
  private disposed = false;
  /** By the picture's content; least recently used first. Null: it cannot be drawn. */
  private readonly thumbnails = new Map<string, string | null>();

  constructor(private readonly d: AnswerResultsDeps) {}

  async getResults(orgId: OrgId, threadId: ThreadId, entryId: string): Promise<ResultView[]> {
    const answer = this.answer(orgId, threadId, entryId);
    if (!answer) return [];
    const views: ResultView[] = [];
    for (const ref of answer.refs) {
      const { view, looked } = this.find(ref, answer.roots);
      const thumbnail = view.kind === 'picture' && looked?.state === 'ok' && looked.picture ? await this.thumbnail(looked.picture) : null;
      views.push(thumbnail ? { ...view, thumbnail } : view);
    }
    return views;
  }

  private async thumbnail(picture: ResultPicture): Promise<string | null> {
    const key = versionOf(picture.bytes);
    const had = this.thumbnails.get(key);
    if (had !== undefined) {
      this.thumbnails.delete(key);
      this.thumbnails.set(key, had);
      return had;
    }
    const drawer = this.d.drawer?.();
    if (!drawer) return null;
    // A GIF is not a type of the answers' pictures, but the window that draws decodes it (its first frame).
    const input: DrawInput = { ...picture, type: picture.type as DrawInput['type'], scalable: picture.svg, box: THUMBNAIL_BOX };
    const drawing = await drawer.draw(input);
    const url = drawing === 'unreadable' ? null : `data:image/png;base64,${drawing.tile.toString('base64')}`;
    this.thumbnails.set(key, url);
    if (this.thumbnails.size > THUMBNAILS_KEPT) this.thumbnails.delete(this.thumbnails.keys().next().value as string);
    return url;
  }

  async readResult(at: ResultAddress): Promise<ResultContent> {
    const one = this.one(at);
    if (!one) return NONE('missing');
    const found = this.find(one.ref, one.roots);
    const { view, looked, file } = found;
    if (looked?.state !== 'ok' || !file) return NONE(view.state);
    if (view.kind === 'document' && looked.text !== undefined && looked.bytes) {
      const pictures = await documentPictures(looked.text, path.dirname(file), one.roots, () => this.d.drawer?.() ?? null);
      return { kind: 'document', text: looked.text, version: versionOf(looked.bytes), pictures };
    }
    if (view.kind === 'picture' && looked.picture) {
      const { picture } = looked;
      const dataUrl = await pictureUrl(picture, picture.svg ? (this.d.drawer?.() ?? null) : null);
      if (!dataUrl) return NONE('unreadable');
      return { kind: 'picture', dataUrl, width: Math.round(picture.width), height: Math.round(picture.height), version: versionOf(picture.bytes) };
    }
    if (view.kind === 'page' && looked.bytes) {
      return { kind: 'page', fileName: view.fileName, size: looked.bytes.length, changedAt: view.changedAt, version: versionOf(looked.bytes) };
    }
    return NONE(view.state);
  }

  /** The file of a page result, for the isolated view only (`preview/page-host.ts`): it never goes to the window. */
  pageFile(at: ResultAddress): PageFileAnswer {
    const one = this.one(at);
    if (!one) return { state: 'missing' };
    const { view, looked, file } = this.find(one.ref, one.roots);
    if (view.kind !== 'page') return { state: 'missing' };
    if (looked?.state !== 'ok' || !file || !looked.bytes) return { state: view.state === 'ok' ? 'unreadable' : view.state };
    return { state: 'ok', file, version: versionOf(looked.bytes), blocked: asksNetwork(looked.bytes) };
  }

  /** Hands the file to the system's default app, only for the types of `mayOpenOutside`, checked now. */
  async openResultOutside(at: ResultAddress): Promise<boolean> {
    const one = this.one(at);
    if (!one) return false;
    const open = openAllowed(one.ref.src, one.roots);
    if (!open.ok) return false;
    let allowed = false;
    try {
      allowed = mayOpenOutside(open);
    } finally {
      fs.closeSync(open.fd);
    }
    return allowed && (await this.d.openPath(open.file)) === '';
  }

  /** Shows the file in its folder, whatever its type, checked now. */
  async revealResult(at: ResultAddress): Promise<boolean> {
    const one = this.one(at);
    const found = one && resolveAllowed(one.ref.src, one.roots);
    if (!found?.ok) return false;
    this.d.showItemInFolder(found.file);
    return true;
  }

  /** Watches one result at a time: a new call ends the watch before it, also when it starts none. */
  async watchResult(at: ResultAddress): Promise<boolean> {
    this.unwatchResult();
    const one = this.disposed ? null : this.one(at);
    if (!one) return false;
    const file = this.watchTarget(one.ref.src, one.roots);
    if (!file) return false;
    const { orgId, threadId, entryId, n } = at;
    this.stopWatch = watchFile(file, () => this.d.changed({ orgId, threadId, entryId, n, state: this.find(one.ref, one.roots).view.state }), {
      watch: this.d.watch,
      times: this.d.watchTimes,
    });
    return true;
  }

  unwatchResult(): void {
    this.stopWatch?.();
    this.stopWatch = null;
  }

  /** The app is ending: no watch starts after this. */
  dispose(): void {
    this.disposed = true;
    this.unwatchResult();
  }

  private answer(orgId: OrgId, threadId: ThreadId, entryId: string): { refs: ResultRef[]; roots: AllowedRoots } | null {
    if (!this.d.enabled) return null;
    try {
      const entry = this.d.entries(orgId, threadId)?.find((e) => e.id === entryId);
      if (entry?.kind !== 'assistant') return null;
      const refs = resultRefs(entry.text);
      const hqPath = refs.length > 0 ? this.d.hqPath(orgId) : null;
      return hqPath ? { refs, roots: { hqPath, repoPaths: readRepoPaths(hqPath) } } : null;
    } catch (e) {
      console.error('could not read the results of an answer', e);
      return null;
    }
  }

  private one({ orgId, threadId, entryId, n }: ResultAddress): { ref: ResultRef; roots: AllowedRoots } | null {
    const answer = this.answer(orgId, threadId, entryId);
    const ref = answer?.refs.find((r) => r.n === n);
    return answer && ref ? { ref, roots: answer.roots } : null;
  }

  private find(ref: ResultRef, roots: AllowedRoots): Found {
    const problem = (state: ResultState): Found => {
      const fileName = nameOf(ref.src);
      return { view: { n: ref.n, title: ref.title || fileName, fileName, kind: resultKind(fileName), state, size: null, changedAt: null, opens: 'none' }, looked: null, file: null };
    };
    const open = openAllowed(ref.src, roots);
    if (!open.ok) return problem(open.problem);
    try {
      const fileName = path.basename(open.file);
      const kind: ResultKind = resultKind(fileName);
      const changedAt = fs.fstatSync(open.fd).mtime.toISOString();
      const looked = lookAt(open, kind);
      const inPanel = looked.state === 'ok' && (kind === 'document' || kind === 'picture' || kind === 'page');
      const outside = kind !== 'page' && mayOpenOutside(open);
      const opens: ResultOpens = inPanel ? 'panel' : outside ? 'app' : 'folder';
      const about = looked.state === 'ok' && looked.text !== undefined ? describeDocument(looked.text) : {};
      return {
        view: { n: ref.n, title: ref.title || about.heading || fileName, fileName, kind, state: looked.state, size: open.size, changedAt, fileId: fileIdOf(open.file), opens, ...(outside ? { canOpen: true as const } : {}), ...(about.excerpt ? { excerpt: about.excerpt } : {}) },
        looked,
        file: open.file,
      };
    } catch (e) {
      console.error('could not read a result', e);
      return problem('unreadable');
    } finally {
      fs.closeSync(open.fd);
    }
  }

  /** The path to watch: the real file, or where a missing one would appear (its folder has to be there, inside the allowed ones). */
  private watchTarget(src: string, roots: AllowedRoots): string | null {
    const found = resolveAllowed(src, roots);
    if (found.ok) return found.file;
    if (found.problem !== 'missing') return null;
    for (const form of new Set([src, resultKey(src)])) {
      const folder = resolveAllowedFolder(path.dirname(form), roots);
      if (folder.ok) return path.join(folder.file, path.basename(form));
    }
    return null;
  }
}
