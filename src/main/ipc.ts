// IPC handlers: one ipcMain.handle per CoaApi method (see src/preload.ts and src/shared/types.ts).
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { AnswerResults, type ResultAddress } from './answer-results/answer-results';
import type { PageHost } from './preview/page-host';
import type { PictureDrawer } from './pictures/draw';
import { ENTRY_ID } from './pictures/picture-store';
import { MAX_PICTURES } from '../shared/pictures';
import { MAX_RESULTS } from '../shared/results';
import { scheduleFormOf } from '../shared/scheduled-form';
import type { PermissionBroker } from './claude/permissions';
import type { OrgManager } from './org/org-manager';
import type { RunGuard } from './org/run-guard';
import type { SetupManager } from './setup/setup-manager';
import { SETUP_ORG_ID, setupThreadId, type ExpressAnswers, type SetupAnswers } from '../shared/setup';
import { t } from '../shared/strings';
import { MAX_ORG_ICON_FILE, readOrgIcon, readOrgIconSource, removeOrgIcon, writeOrgIcon } from './hq/org-icon';
import { isLookTarget, readLooks, readPicture, removePicture, resetLook, saveLookEntry, writePicture, MAX_PICTURE_FILE } from './hq/looks';
import { threadKey } from './org/org-session';
import type { AppUpdater } from './system/app-update';
import { ConnectorEditor } from './org/connector-editor';
import { readLocalConnectors } from './hq/local-connectors';
import { run } from './system/exec';
import { DEV } from './config';
import { SkillsService } from './skills/service';
import { defaultEnv } from './skills/sources';
import { SignInFlow } from './system/signin';
import { DEVICE_PAGE } from './git/github-signin';
import type { ClaudeUpdater } from './system/claude-updater';
import { isPrereqFixId, prereqHelpUrl, type PrereqFixer } from './system/prereq-fix';
import { openTerminal } from './system/terminal';
import { runCommand, sendMessage, continueAfterFull } from './send';
import type { UiLanguageStore } from './ui-language';
import type { ConnectRequest, ConnectionPlan, DisconnectRequest, NewSkillRequest } from '../shared/skills-api';
import type { RoleMode } from '../shared/skills-yaml';
import type { LookEntry, LooksContext, LookSaveResult, LooksState, LookTarget, LookWriteOptions } from '../shared/looks';
import { EMPTY_BACKFILL, type BackfillCap, type BackfillMode } from '../shared/chapters';
import { EMPTY_STREAM_FIND, isStreamSlug, MAX_PENDING_CLOSES, type PendingStreamClose, type StreamsInfo } from '../shared/streams';
import { dict } from '../shared/own';
import type { PeriodSummary } from '../shared/periods';
import type { AppEvent, EffortLevel, MessageQuote, PictureSaveResult, PageOpened, ResultContent, ResumeQuoteInput, FileAttachment, ImageAttachment, OrgIconPick, OrgIconResult, OrgId, PermissionDecision, SettingsPatch, ThreadId } from '../shared/types';

/** What a request gets when the app could not finish loading its orgs. */
export const START_FAILED = 'The app could not finish starting.';

/** How many saved copies can still be shown in their folder. */
const MAX_SAVED_TOKENS = 20;

export interface IpcDeps {
  /** Settles when the orgs are loaded: every handler waits for it, so the window can load before that. */
  ready?: Promise<void>;
  win: () => BrowserWindow | null;
  orgs: OrgManager;
  broker: PermissionBroker;
  emit: (e: AppEvent) => void;
  /** Confirms before an action that would end running work. */
  guard: RunGuard;
  /** The "Create a new org" wizard. */
  setup: SetupManager;
  /** Enables or disables the View menu item of the waiting focus view. */
  setWaitingFocusAvailable?: (available: boolean) => void;
  setReplySelectionAvailable?: (available: boolean) => void;
  /** Enables or disables Chat > Set Aside for Later. */
  setHeldNotesAvailable?: (available: boolean) => void;
  /** Sets the dock or taskbar badge. */
  setNeedsInputCount?: (count: number) => void;
  /** The update of Claude Code itself. */
  claudeUpdate: ClaudeUpdater;
  /** The app's own update. */
  appUpdate: AppUpdater;
  /** The app-wide interface language. */
  uiLanguage?: UiLanguageStore;
  /** The interface listens for events from now on. */
  interfaceReady?: () => void;
  /** "Restart the app": the usual quit, then open again. */
  restart?: () => void;
  /** The app's data folder (`<userData>`), for the Skills backend's own files. Without it (and without `skills`) the skills methods are not registered. */
  userDataDir?: string;
  /** The Skills backend; made from `userDataDir` when not given (tests inject one on temp folders). */
  skills?: SkillsService;
  /** Whether the results of answers are read at all (`resultPreviewEnabled` in config.ts). */
  resultPreview?: boolean;
  /** The isolated page of the side area; without it every page call is refused. */
  pages?: PageHost;
  /** Draws the SVG pictures of results. */
  pictureDrawer?: () => PictureDrawer;
  /** Installs missing requirements. */
  prereqFix?: PrereqFixer;
}

/** Returns what the window's own lifecycle has to stop: the watch on a result. */
export function registerIpc(d: IpcDeps): AnswerResults {
  let signIn: SignInFlow | null = null;
  const connectors = new ConnectorEditor({
    claudePath: () => d.orgs.lastPrereq()?.claude.path || undefined,
    hqPath: (orgId) => d.orgs.hqPathFor(orgId),
    run,
    local: (hq) => readLocalConnectors(hq),
    loaded: (orgId) => d.orgs.getConnectors(orgId).session.loaded,
    restart: async (orgId) => {
      const r = await d.guard.run(orgId, t('guard.action.connectors'), () => d.orgs.applySettings(orgId));
      return r === 'done' ? 'done' : r === 'queued' ? 'queued' : 'skipped';
    },
    changed: (orgId) => d.emit({ type: 'connectors', orgId }),
    claudeVersion: () => d.orgs.lastPrereq()?.claude.version ?? null,
    openExternal: (url) => {
      if (url.startsWith('https://claude.ai/')) void shell.openExternal(url);
    },
  });
  // Skills: the orgs are read from the manager (cached for a moment: one skills call asks for them several times).
  let orgCache: { at: number; list: Array<{ id: string; name: string; hqPath: string }> } | null = null;
  const skillOrgs = () => {
    if (!orgCache || Date.now() - orgCache.at > 1500) orgCache = { at: Date.now(), list: d.orgs.summaries().filter((s) => s.available).map((s) => ({ id: s.id, name: s.name, hqPath: s.path })) };
    return orgCache.list;
  };
  // The folder dialog of "Import from a folder…" is native and belongs to main; the renderer only ever gets the skills found, never a path.
  const pickSkillsFolder = async (): Promise<string | null> => {
    const w = d.win();
    const r = w && !w.isDestroyed() ? await dialog.showOpenDialog(w, { properties: ['openDirectory'] }) : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  };
  const skills = d.skills ?? (d.userDataDir ? new SkillsService(defaultEnv(d.userDataDir, skillOrgs, () => d.orgs.lastPrereq()?.claude.path || 'claude'), { pickFolder: pickSkillsFolder, model: () => DEV.model, reveal: (file) => shell.showItemInFolder(file) }) : null);
  const h = (name: string, fn: (...args: never[]) => unknown) => ipcMain.handle(name, (_e, ...args) => {
    const run = fn as (...a: unknown[]) => unknown;
    // A start that failed answers every request with one plain error, so a request never waits for ever and none reads half-loaded orgs.
    return d.ready ? d.ready.then(() => run(...args), () => { throw new Error(START_FAILED); }) : run(...args);
  });

  // The interface asks for the orgs right after it subscribes to events (App.tsx, same effect), so from here an event reaches it.
  h('listOrgs', () => {
    d.interfaceReady?.();
    return { orgs: d.orgs.summaries(), activeOrgId: d.orgs.defaultOrgId() };
  });
  h('openOrgDialog', async () => {
    const w = d.win();
    const r = w ? await dialog.showOpenDialog(w, { properties: ['openDirectory'] }) : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return d.orgs.addFromFolder(r.filePaths[0]);
  });
  h('activateOrg', (orgId: OrgId) => d.orgs.activate(orgId));
  h('getOrgView', (orgId: OrgId) => d.orgs.view(orgId));
  h('getOrgChart', (orgId: OrgId) => d.orgs.orgChart(orgId));
  h('getThread', (orgId: OrgId, threadId: ThreadId) => {
    const info = d.orgs.session(orgId).getThread(threadId);
    // A reloaded window has lost its permission cards: send the ones still waiting for this thread again.
    setImmediate(() => {
      for (const r of d.broker.pending(threadKey(orgId, threadId))) {
        d.emit({ type: 'permission', request: { requestId: r.requestId, orgId, threadId, toolName: r.toolName, input: r.input, summary: r.summary, rule: r.rule, details: r.details } });
      }
    });
    return info;
  });
  h('send', (orgId: OrgId, threadId: ThreadId, text: string, images?: ImageAttachment[], files?: FileAttachment[], quote?: MessageQuote) => sendMessage(d, orgId, threadId, text, images, files, quote));
  h('runCommand', (orgId: OrgId, threadId: ThreadId, command: string) =>
    runCommand(d, orgId, threadId, command, async (c) => {
      const detail = [t('command.confirm.detail', { command: c.command, folder: c.folder, speaker: c.speaker }), c.deniedBy ? t('command.confirm.denied', { rule: c.deniedBy }) : '']
        .filter(Boolean)
        .join('\n\n');
      // Cancel is the default: Enter or Escape never runs the command.
      const opts = { type: 'warning' as const, message: t('command.confirm.message'), detail, buttons: [t('command.confirm.run'), t('command.confirm.cancel')], defaultId: 1, cancelId: 1, noLink: true };
      const w = d.win();
      const r = w && !w.isDestroyed() ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts);
      return r.response === 0;
    }),
  );
  h('cancelCommand', (orgId: OrgId, threadId: ThreadId, id: string) => {
    if (typeof id === 'string') d.orgs.session(orgId).cancelCommand(threadId, id);
  });
  h('continueAfterFull', (orgId: OrgId, threadId: ThreadId, entryId: string) => continueAfterFull(d, orgId, threadId, entryId));
  h('askInbox', (orgId: OrgId) => d.orgs.session(orgId).askInbox());
  h('readHeldNote', (orgId: OrgId, id: unknown) => d.orgs.session(orgId).readHeldNote(id));
  h('askHeldNote', (orgId: OrgId, id: unknown) => d.orgs.session(orgId).askHeldNote(id));
  h('withdrawQueued', (orgId: OrgId, threadId: ThreadId) => d.orgs.session(orgId).withdrawQueued(threadId));
  h('getOrgIcon', (orgId: OrgId) => {
    const hq = typeof orgId === 'string' ? d.orgs.hqPathFor(orgId) : null;
    return hq ? readOrgIcon(hq) : null;
  });
  h('pickOrgIcon', async (orgId: OrgId): Promise<OrgIconPick | null> => {
    const hq = typeof orgId === 'string' ? d.orgs.hqPathFor(orgId) : null;
    if (!hq) return { ok: false, error: 'writeFailed' };
    const opts = { properties: ['openFile' as const], filters: [{ name: t('orgIcon.filter'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }] };
    const w = d.win();
    const r = w && !w.isDestroyed() ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    // Regular file, size cap and type are checked on the open descriptor; the renderer decodes and resizes (off the main process).
    return readOrgIconSource(r.filePaths[0]);
  });
  h('saveOrgIcon', (orgId: OrgId, png: string): OrgIconResult => {
    const hq = typeof orgId === 'string' ? d.orgs.hqPathFor(orgId) : null;
    if (!hq || typeof png !== 'string') return { ok: false, error: 'writeFailed' };
    // The renderer is not trusted: a text over the base64 length of the cap is refused before it is decoded.
    if (png.length > Math.ceil((MAX_ORG_ICON_FILE * 4) / 3) + 4) return { ok: false, error: 'tooLarge' };
    const result = writeOrgIcon(hq, Buffer.from(png, 'base64'));
    if (result.ok) d.orgs.emitOrgs();
    return result;
  });
  h('removeOrgIcon', (orgId: OrgId) => {
    const hq = typeof orgId === 'string' ? d.orgs.hqPathFor(orgId) : null;
    if (!hq) return { ok: false };
    const r = removeOrgIcon(hq);
    if (r.ok) d.orgs.emitOrgs();
    return r;
  });
  // ---- Looks (icon, colour, picture) of the CEO, the chief of staff and the departments. The renderer is not trusted:
  // the org, the target and the options are checked here, paths are built in `hq/looks.ts` from the key only.
  const looksFor = (orgId: unknown, target?: unknown): { hq: string; ctx: LooksContext } | null => {
    const hq = typeof orgId === 'string' ? d.orgs.hqPathFor(orgId) : null;
    const ctx = hq ? d.orgs.looksContext(orgId as string) : null;
    if (!hq || !ctx) return null;
    if (target !== undefined && !isLookTarget(target)) return null;
    return { hq, ctx };
  };
  const writeOpts = (o: unknown): LookWriteOptions | null => {
    if (!o || typeof o !== 'object') return null;
    const { expected, force } = o as { expected?: unknown; force?: unknown };
    if (expected !== null && (typeof expected !== 'object' || Array.isArray(expected))) return null;
    return { expected: expected as LookEntry | null, force: force === true };
  };
  h('getLooks', (orgId: OrgId): LooksState | null => {
    const l = looksFor(orgId);
    return l ? readLooks(l.hq, l.ctx) : null;
  });
  h('saveLook', (orgId: OrgId, target: LookTarget, entry: LookEntry, opts: LookWriteOptions): LookSaveResult => {
    const l = looksFor(orgId, target);
    const o = writeOpts(opts);
    if (!l || !o) return { ok: false, error: 'writeFailed' };
    const r = saveLookEntry(l.hq, l.ctx, target, entry, o);
    if (r.ok) d.orgs.refreshLooks(orgId);
    return r;
  });
  h('resetLook', (orgId: OrgId, target: LookTarget, opts: LookWriteOptions): LookSaveResult => {
    const l = looksFor(orgId, target);
    const o = writeOpts(opts);
    if (!l || !o) return { ok: false, error: 'writeFailed' };
    const r = resetLook(l.hq, l.ctx, target, o);
    d.orgs.refreshLooks(orgId); // the entry may be gone even when the picture could not be deleted
    return r;
  });
  h('pickPictureSource', async (orgId: OrgId): Promise<OrgIconPick | null> => {
    if (!looksFor(orgId)) return { ok: false, error: 'writeFailed' };
    const opts = { properties: ['openFile' as const], filters: [{ name: t('looks.picture.filter'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }] };
    const w = d.win();
    const r = w && !w.isDestroyed() ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    return readOrgIconSource(r.filePaths[0]);
  });
  h('savePicture', (orgId: OrgId, target: LookTarget, png: string): OrgIconResult => {
    const l = looksFor(orgId, target);
    if (!l || typeof png !== 'string') return { ok: false, error: 'writeFailed' };
    if (png.length > Math.ceil((MAX_PICTURE_FILE * 4) / 3) + 4) return { ok: false, error: 'tooLarge' };
    const r = writePicture(l.hq, l.ctx, target, Buffer.from(png, 'base64'));
    if (r.ok) d.orgs.refreshLooks(orgId);
    return r;
  });
  h('removePicture', (orgId: OrgId, target: LookTarget) => {
    const l = looksFor(orgId, target);
    if (!l) return { ok: false };
    const r = removePicture(l.hq, l.ctx, target);
    if (r.ok) d.orgs.refreshLooks(orgId);
    return r;
  });
  h('getLookPicture', (orgId: OrgId, target: LookTarget): string | null => {
    const l = looksFor(orgId, target);
    return l ? readPicture(l.hq, target) : null;
  });
  // ---- Skills. The renderer is not trusted: every id, name and path is checked again in `main/skills/`; each call returns a typed result.
  if (skills) {
    const noOrg = { ok: false as const, reason: 'unknownOrg' as const };
    h('listSkillSources', () => skills.listSkillSources());
    h('listSkills', (sourceId: string) => skills.listSkills(sourceId));
    h('getSkill', (sourceId: string, name: string) => skills.getSkill(sourceId, name));
    h('readSkillFile', (sourceId: string, name: string, relPath: string) => skills.readSkillFile(sourceId, name, relPath));
    h('readSkillFileForEdit', (sourceId: string, name: string, relPath: string) => skills.readSkillFileForEdit(sourceId, name, relPath));
    h('saveSkillFile', (sourceId: string, name: string, relPath: string, text: string, version: string) => skills.saveSkillFile(sourceId, name, relPath, text, version));
    h('writeNewSkill', (req: NewSkillRequest) => skills.writeNewSkill(req));
    h('getSkillsAccount', () => skills.getSkillsAccount());
    h('getOrgSkills', (orgId: OrgId) => skills.getOrgSkills(orgId));
    h('connectSkill', (req: ConnectRequest) => skills.connectSkill(req));
    h('disconnectSkill', (req: DisconnectRequest) => skills.disconnectSkill(req));
    h('addDraftToOrg', (orgId: OrgId, name: string) => (typeof orgId === 'string' ? skills.addDraftToOrg(orgId, name) : noOrg));
    h('deleteDraftFromOrg', (orgId: OrgId, name: string) => (typeof orgId === 'string' ? skills.deleteDraftFromOrg(orgId, name) : noOrg));
    h('revealSkill', (sourceId: string, name: string) => skills.revealSkill(sourceId, name));
    h('getRequiredPlugins', () => skills.getRequiredPlugins());
    h('setPluginEnabled', (pluginId: string, enabled: boolean) => skills.setPluginEnabled(pluginId, enabled));
    h('deletePendingSkill', (name: string) => skills.deletePendingSkill(name));
    h('setRoleSkillMode', (orgId: OrgId, roleId: string, mode: RoleMode) => (typeof orgId === 'string' && typeof roleId === 'string' ? skills.setRoleSkillMode(orgId, roleId, mode) : noOrg));
    h('applySkillConnections', (plan: ConnectionPlan[]) => skills.applySkillConnections(Array.isArray(plan) ? plan : []));
    h('fixSkillDrift', (orgId: OrgId, roleId: string) => (typeof orgId === 'string' && typeof roleId === 'string' ? skills.fixSkillDrift(orgId, roleId) : noOrg));
    h('runSkillCheck', (sourceId: string, name: string) => skills.runSkillCheck(sourceId, name));
    h('allowSkillAnyway', (sourceId: string, name: string) => skills.allowSkillAnyway(sourceId, name));
    h('importSkillsFromFolder', () => skills.importSkillsFromFolder());
    h('importSkillsFromLink', (url: string) => skills.importSkillsFromLink(url));
    h('commitSkillImport', (stage: string, ids: string[]) => skills.commitSkillImport(stage, Array.isArray(ids) ? ids : []));
    h('cancelSkillImport', (stage: string) => skills.cancelSkillImport(stage));
    h('getDiscover', (refresh?: string[]) => skills.getDiscover(Array.isArray(refresh) ? refresh : []));
    h('addDiscoveredSkill', (key: string) => skills.addDiscoveredSkill(key));
  }
  h('getImage', (orgId: OrgId, id: string) => d.orgs.session(orgId).getImage(id));
  // ---- Pictures of answers (#272). The renderer sends the org, the chat, the entry and the picture's number, never a path.
  const picture = (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown = 1) => {
    if (typeof orgId !== 'string' || typeof threadId !== 'string' || typeof entryId !== 'string') return null;
    if (!(entryId === 'live' || ENTRY_ID.test(entryId)) || !Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_PICTURES) return null;
    const session = d.orgs.session(orgId);
    // A closed or unknown chat has none.
    return (threadId === 'cos' || threadId.startsWith('tab:')) && session.thread(threadId as ThreadId) ? { pictures: session.pictures, threadId: threadId as ThreadId, entryId, n: n as number } : null;
  };
  /** The copies saved in this run, by a random token the renderer gets instead of the path. */
  const saved = new Map<string, string>();
  h('getPictures', (orgId: unknown, threadId: unknown, entryId: unknown) => {
    const p = picture(orgId, threadId, entryId);
    return p?.pictures?.views(p.threadId, p.entryId) ?? [];
  });
  h('getPicture', (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown, variant: unknown) => {
    const p = picture(orgId, threadId, entryId, n);
    return (variant === 'tile' || variant === 'full' ? p?.pictures?.data(p.threadId, p.entryId, p.n, variant) : null) ?? null;
  });
  h('saveAnswerPicture', async (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown): Promise<PictureSaveResult> => {
    const p = entryId === 'live' ? null : picture(orgId, threadId, entryId, n);
    const source = p?.pictures?.saveSource(p.threadId, p.entryId, p.n);
    if (!source) return { status: 'failed' };
    try {
      const opts = { defaultPath: path.join(app.getPath('downloads'), source.name) };
      const w = d.win();
      const r = w && !w.isDestroyed() ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
      if (r.canceled || !r.filePath) return { status: 'cancelled' };
      // Through a new file and a rename: a link at the chosen name is replaced, never written through.
      const tmp = path.join(path.dirname(r.filePath), `.coa-save-${randomUUID()}.tmp`);
      try {
        fs.writeFileSync(tmp, source.bytes, { flag: 'wx' });
        fs.renameSync(tmp, r.filePath);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
      const token = randomUUID();
      saved.set(token, r.filePath);
      if (saved.size > MAX_SAVED_TOKENS) saved.delete(saved.keys().next().value as string);
      return { status: 'saved', name: path.basename(r.filePath), token };
    } catch (e) {
      console.error('could not save a picture', e);
      return { status: 'failed' };
    }
  });
  h('revealPicture', (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown) => {
    const p = entryId === 'live' ? null : picture(orgId, threadId, entryId, n);
    const file = p?.pictures?.revealTarget(p.threadId, p.entryId, p.n);
    if (!file) return false;
    shell.showItemInFolder(file);
    return true;
  });
  h('revealSaved', (token: unknown) => {
    const file = typeof token === 'string' ? saved.get(token) : undefined;
    if (!file || !fs.existsSync(file)) return false;
    shell.showItemInFolder(file);
    return true;
  });
  // ---- Results of answers. As with pictures: the org, the chat, the entry and the result's number, never a path.
  const results = new AnswerResults({
    enabled: d.resultPreview === true,
    hqPath: (orgId) => d.orgs.hqPathFor(orgId),
    entries: (orgId, threadId) => d.orgs.session(orgId).thread(threadId)?.entries() ?? null,
    drawer: d.pictureDrawer,
    openPath: (file) => shell.openPath(file),
    showItemInFolder: (file) => shell.showItemInFolder(file),
    changed: (event) => d.emit({ type: 'result-changed', ...event }),
  });
  const result = (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown = 1): ResultAddress | null => {
    if (typeof orgId !== 'string' || typeof threadId !== 'string' || typeof entryId !== 'string' || !ENTRY_ID.test(entryId)) return null;
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_RESULTS) return null;
    return threadId === 'cos' || threadId.startsWith('tab:') ? { orgId, threadId: threadId as ThreadId, entryId, n: n as number } : null;
  };
  h('getResults', (orgId: unknown, threadId: unknown, entryId: unknown) => {
    const at = result(orgId, threadId, entryId);
    return at ? results.getResults(at.orgId, at.threadId, at.entryId) : [];
  });
  h('readResult', (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown): Promise<ResultContent> | ResultContent => {
    const at = result(orgId, threadId, entryId, n);
    return at ? results.readResult(at) : { kind: 'none', state: 'missing' };
  });
  h('openResultOutside', (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown) => {
    const at = result(orgId, threadId, entryId, n);
    return at ? results.openResultOutside(at) : false;
  });
  h('revealResult', (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown) => {
    const at = result(orgId, threadId, entryId, n);
    return at ? results.revealResult(at) : false;
  });
  h('watchResult', (orgId: unknown, threadId: unknown, entryId: unknown, n: unknown) => {
    const at = result(orgId, threadId, entryId, n);
    if (at) return results.watchResult(at);
    results.unwatchResult();
    return false;
  });
  h('unwatchResult', () => results.unwatchResult());
  // ---- The isolated page of a result. By address too, and only from the app's own window: its main frame.
  const page = <T>(name: string, refused: T, fn: (pages: PageHost, at: ResultAddress, ...rest: unknown[]) => T | Promise<T>): void => {
    ipcMain.handle(name, (e, orgId: unknown, threadId: unknown, entryId: unknown, n: unknown, ...rest: unknown[]) => {
      const w = d.win();
      if (!w || w.isDestroyed() || e.sender !== w.webContents || e.senderFrame !== w.webContents.mainFrame) return refused;
      const at = result(orgId, threadId, entryId, n);
      return at && d.pages ? fn(d.pages, at, ...rest) : refused;
    });
  };
  const noPage: PageOpened = { state: 'unreadable' };
  page<PageOpened>('openPage', noPage, (pages, at) => pages.open(at));
  page<PageOpened>('updatePage', noPage, (pages, at) => pages.update(at));
  page<void>('placePage', undefined, (pages, at, place, visible) => pages.place(at, place, visible));
  page<boolean>('focusPage', false, (pages, at) => pages.focus(at));
  page<void>('closePage', undefined, (pages, at) => pages.close(at));
  // Opens the app's own stored copy of a sent file in the system's default app. The renderer sends an id and a name, never a path.
  h('openFile', async (orgId: OrgId, file: { id: string; name: string }) => {
    const target = d.orgs.session(orgId).attachedFilePath(file);
    return target !== null && (await shell.openPath(target)) === '';
  });
  h('setThreadRun', (orgId: OrgId, threadId: ThreadId, choice: { model?: string | null; effort?: EffortLevel | null }) =>
    d.orgs.session(orgId).setRun(threadId, choice && typeof choice === 'object' ? choice : {}),
  );
  h('getModels', (orgId: OrgId) => d.orgs.getModels(orgId));
  h('retryModels', (orgId: OrgId) => d.orgs.retryModels(orgId));
  h('listTabs', (orgId: OrgId) => d.orgs.session(orgId).listTabs());
  h('startTab', (orgId: OrgId, agent: string) => {
    const tab = d.orgs.session(orgId).startTab(agent);
    d.emit({ type: 'tabs', orgId, tabs: d.orgs.session(orgId).listTabs() });
    return tab;
  });
  h('closeTab', (orgId: OrgId, tabId: string) => d.orgs.session(orgId).closeTab(tabId));
  h('handOver', (orgId: OrgId, tabId: string) => d.orgs.session(orgId).handOver(tabId));
  h('respondPermission', (requestId: string, decision: PermissionDecision, rule?: string) => {
    if (!['allow', 'always', 'deny'].includes(decision)) return;
    d.broker.respond(requestId, decision, typeof rule === 'string' ? rule : undefined);
  });
  h('checkPermissionRule', (requestId: string, rule: string) => typeof requestId === 'string' && typeof rule === 'string' && d.broker.checkRule(requestId, rule));
  h('answerQuestion', (requestId: string, answers: Record<string, string>) => {
    if (typeof requestId !== 'string' || !answers || typeof answers !== 'object' || Array.isArray(answers)) return false;
    if (!Object.values(answers).every((v) => typeof v === 'string')) return false;
    return d.broker.answer(requestId, answers);
  });
  h('checkPrereqs', (orgId: OrgId | null, force?: boolean) => d.orgs.refreshPrereqs(orgId, force === true));
  // None of these takes anything from the window: the program is the one the last check found, its arguments are fixed.
  const withClaude = (apply: (flow: SignInFlow, claude: string) => void): void => {
    const claude = d.orgs.lastPrereq()?.claude.path;
    if (!claude) return;
    if (!signIn) {
      signIn = new SignInFlow();
      signIn.on('state', (state) => d.emit({ type: 'sign-in', state }));
      signIn.on('notice', (text: string) => d.emit({ type: 'notice', orgId: null, text }));
      signIn.on('done', () => void d.orgs.refreshPrereqs(d.orgs.registry.activeId()));
    }
    apply(signIn, claude);
  };
  h('signIn', () => withClaude((flow, claude) => flow.start(claude)));
  h('retrySignIn', () => withClaude((flow, claude) => flow.retry(claude)));
  h('startSignInInTerminal', () => withClaude((flow, claude) => void flow.startInTerminal(claude)));
  // Only the fixed ids and targets go further: nothing from the window reaches a command, an address or a path.
  h('startPrereqFix', (id: unknown) => {
    if (isPrereqFixId(id)) void d.prereqFix?.start(id);
  });
  h('cancelPrereqFix', (id: unknown) => {
    if (isPrereqFixId(id)) d.prereqFix?.cancel(id);
  });
  h('getPrereqFixes', () => d.prereqFix?.states() ?? { claude: { phase: 'idle', canCancel: false }, git: { phase: 'idle', canCancel: false } });
  h('openPrereqHelp', (target: unknown) => {
    const url = prereqHelpUrl(target);
    if (url) void shell.openExternal(url);
  });
  h('updateClaude', () => d.claudeUpdate.update());
  h('getClaudeUpdate', (force?: boolean) => d.claudeUpdate.check(force === true));
  h('cancelSignIn', () => signIn?.cancel());
  // Actions that restart an org's chats are confirmed while that org has work running (never mentioning other orgs).
  h('installPlugin', async (orgId: OrgId) => {
    await d.guard.run(orgId, t('guard.action.install'), () => d.orgs.installPlugin(orgId));
  });
  h('updateOrg', async (orgId: OrgId) => {
    await d.guard.run(orgId, t('guard.action.update'), () => d.orgs.updateOrg(orgId));
  });
  h('openTerminal', () => openTerminal());
  h('getHealth', (orgId: OrgId) => d.orgs.getHealth(orgId));
  h('getAppUpdate', (force?: boolean) => d.appUpdate.check(force === true));
  h('updateApp', () => d.appUpdate.update());
  h('getUsage', () => d.orgs.usage.get());
  h('refreshUsage', () => d.orgs.usageRefresh.refresh());
  h('retryPush', (orgId: OrgId) => d.orgs.retryPush(orgId));
  h('cleanUpIgnoredRules', (orgId: OrgId) => d.orgs.cleanUpIgnoredRules(orgId));
  h('stopLeftoverProcess', (orgId: OrgId, pid: number) => (typeof orgId === 'string' && Number.isInteger(pid) ? d.orgs.stopLeftoverProcess(orgId, pid) : false));
  h('newSession', (orgId: OrgId) => d.orgs.newSession(orgId));
  h('sync', (orgId: OrgId) => d.orgs.sync(orgId));
  // The page is fixed here: nothing from the window or from gh's output is opened.
  h('signInGithub', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.signInGithub(orgId, () => void shell.openExternal(DEVICE_PAGE)) : undefined));
  h('cancelGithubSignIn', () => d.orgs.cancelGithubSignIn());
  h('startHistory', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.startHistory(orgId) : { ok: false, reason: 'failed' }));
  if (d.uiLanguage) {
    const ui = d.uiLanguage;
    h('getUiLanguage', () => ui.info());
    h('setUiLanguage', (setting: string) => (typeof setting === 'string' ? ui.set(setting) : null));
  }
  h('getSettings', (orgId: OrgId) => d.orgs.getSettings(orgId));
  h('resetSettings', (orgId: OrgId) => d.orgs.resetSettings(orgId));
  h('restartApp', () => d.restart?.());
  h('setSettings', (orgId: OrgId, patch: SettingsPatch) => d.orgs.setSettings(orgId, patch && typeof patch === 'object' ? patch : {}));
  h('getTips', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.getTips(orgId) : null));
  h('dismissTip', (orgId: OrgId, tipId: string) => {
    if (typeof orgId === 'string' && typeof tipId === 'string') d.orgs.dismissTip(orgId, tipId);
  });
  h('applySettings', async (orgId: OrgId) => {
    await d.guard.run(orgId, t('guard.action.apply'), () => d.orgs.applySettings(orgId));
  });
  h('getPermissionRules', (orgId: OrgId) => d.orgs.getPermissionRules(orgId));
  h('removeSavedRule', (orgId: OrgId, rule: string) => d.orgs.removeSavedRule(orgId, rule));
  h('getAbout', (orgId: OrgId) => d.orgs.getAbout(orgId, app.getVersion()));
  h('getScheduled', (orgId: OrgId, force: boolean) => d.orgs.getScheduled(typeof orgId === 'string' ? orgId : '', force === true));
  // What the renderer sends is read field by field; anything but a string is an empty one.
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  const field = (v: unknown, key: string): string => text(typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined);
  h('getScheduledStored', (orgId: unknown) => d.orgs.getScheduledStored(text(orgId)));
  h('getScheduledTask', (orgId: unknown, id: unknown) => d.orgs.getScheduledTask(text(orgId), text(id)));
  h('getScheduledReports', (orgId: unknown, id: unknown) => d.orgs.getScheduledReports(text(orgId), text(id)));
  h('recordScheduledResults', (orgId: unknown) => d.orgs.recordScheduledResults(text(orgId)));
  // The renderer sends the task's id: the path is the app's own.
  h('openScheduledNote', async (orgId: unknown, id: unknown) => {
    const file = d.orgs.scheduledNotePath(text(orgId), text(id));
    return file !== null && (await shell.openPath(file)) === '';
  });
  h('readScheduledForAdd', (orgId: unknown, source: unknown) => d.orgs.readScheduledForAdd(text(orgId), field(source, 'link') ? { link: field(source, 'link') } : { id: field(source, 'id') }));
  h('addScheduledTask', (orgId: unknown, input: unknown) => d.orgs.addScheduledTask(text(orgId), { id: field(input, 'id'), token: field(input, 'token'), owner: field(input, 'owner') }));
  h('keepScheduledChange', (orgId: unknown, input: unknown) => d.orgs.keepScheduledChange(text(orgId), { id: field(input, 'id'), token: field(input, 'token') }));
  h('pauseScheduledTask', (orgId: unknown, input: unknown) => d.orgs.pauseScheduledTask(text(orgId), { id: field(input, 'id') }));
  h('resumeScheduledTask', (orgId: unknown, input: unknown) => d.orgs.resumeScheduledTask(text(orgId), { id: field(input, 'id') }));
  h('withdrawScheduledApproval', (orgId: unknown, input: unknown) => d.orgs.withdrawScheduledApproval(text(orgId), { id: field(input, 'id') }));
  h('getScheduledReapproval', (orgId: unknown, input: unknown) => d.orgs.getScheduledReapproval(text(orgId), { id: field(input, 'id') }));
  h('reapproveScheduledTask', (orgId: unknown, input: unknown) => d.orgs.reapproveScheduledTask(text(orgId), { id: field(input, 'id'), token: field(input, 'token') }));
  h('saveScheduledTask', (orgId: unknown, input: unknown) => d.orgs.saveScheduledTask(text(orgId), { id: field(input, 'id') }));
  h('runScheduledTask', (orgId: unknown, input: unknown) => {
    const seenRunning = field(input, 'seenRunning');
    const onlyCheck = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).onlyCheck : undefined;
    // Anything else is not the app's screen: a press that was meant only to check must never start a run.
    if (onlyCheck !== undefined && onlyCheck !== true) return { ok: false, reason: 'notStarted', running: false };
    return d.orgs.runScheduledTask(text(orgId), { id: field(input, 'id'), ...(seenRunning ? { seenRunning } : {}), ...(onlyCheck ? { onlyCheck } : {}) });
  });
  h('setScheduledTime', (orgId: unknown, input: unknown) => {
    const object = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined);
    const seen = object(input, 'seen');
    return d.orgs.setScheduledTime(text(orgId), {
      id: field(input, 'id'),
      schedule: scheduleFormOf(object(input, 'schedule')),
      seen: { ...(field(seen, 'cron') ? { cron: field(seen, 'cron') } : {}), ...(field(seen, 'once') ? { once: field(seen, 'once') } : {}) },
    });
  });
  h('deleteScheduledTask', (orgId: unknown, input: unknown) => d.orgs.deleteScheduledTask(text(orgId), { id: field(input, 'id') }));
  h('deleteOtherScheduledTask', (orgId: unknown, input: unknown) => d.orgs.deleteOtherScheduledTask(text(orgId), { id: field(input, 'id') }));
  h('dismissScheduledTask', (orgId: unknown, input: unknown) => d.orgs.dismissScheduledTask(text(orgId), { id: field(input, 'id') }));
  h('planScheduledTask', (orgId: unknown, input: unknown) => d.orgs.planScheduledTask(text(orgId), input));
  h('createScheduledTask', (orgId: unknown, input: unknown) => d.orgs.createScheduledTask(text(orgId), { planId: field(input, 'planId') }));
  h('planScheduledEdit', (orgId: unknown, input: unknown) => d.orgs.planScheduledEdit(text(orgId), input));
  h('saveScheduledEdit', (orgId: unknown, input: unknown) => d.orgs.saveScheduledEdit(text(orgId), input));
  h('approveScheduledEdit', (orgId: unknown, input: unknown) => d.orgs.approveScheduledEdit(text(orgId), { planId: field(input, 'planId') }));
  h('getScheduledConnectors', (orgId: unknown, owner: unknown) => d.orgs.getScheduledConnectors(text(orgId), text(owner)));
  h('getScheduledOrgAccess', (orgId: unknown) => d.orgs.getScheduledOrgAccess(text(orgId)));
  h('chooseScheduledOrg', (orgId: unknown, input: unknown) => d.orgs.chooseScheduledOrg(text(orgId), { repository: field(input, 'repository'), visibility: field(input, 'visibility') }));
  h('discardScheduledPlan', (orgId: unknown, planId: unknown) => d.orgs.discardScheduledPlan(text(orgId), text(planId)));
  h('getScheduledTrial', (orgId: unknown, input: unknown) => d.orgs.getScheduledTrial(text(orgId), { planId: field(input, 'planId') }));
  h('tryScheduledPlan', (orgId: unknown, input: unknown) => d.orgs.tryScheduledPlan(text(orgId), { planId: field(input, 'planId') }));
  h('stopScheduledTrial', (orgId: unknown, input: unknown) => d.orgs.stopScheduledTrial(text(orgId), { planId: field(input, 'planId') }));
  h('dismissScheduledCreation', (orgId: unknown, key: unknown) => d.orgs.dismissScheduledCreation(text(orgId), text(key)));
  h('dismissScheduledProblem', (orgId: unknown, input: unknown) => d.orgs.dismissScheduledProblem(text(orgId), { taskId: field(input, 'taskId'), kind: field(input, 'kind'), key: field(input, 'key') }));
  h('getDispatches', (orgId: OrgId) => d.orgs.getDispatches(orgId));
  h('ackDispatches', (orgId: OrgId, ids: string[]) => {
    if (Array.isArray(ids) && ids.every((x) => typeof x === 'string')) d.orgs.ackDispatches(orgId, ids);
  });
  h('getConnectors', (orgId: OrgId) => d.orgs.getConnectors(orgId));
  h('addConnector', (orgId: OrgId, spec: unknown) => connectors.add(orgId, spec));
  h('removeConnector', (orgId: OrgId, name: string) => connectors.remove(orgId, name));
  h('signInConnector', (orgId: OrgId, name: string) => connectors.signIn(orgId, name));
  h('connectCatalog', (orgId: OrgId, id: unknown) => connectors.connectCatalog(orgId, id));
  h('addConnectorToClaudeAi', (orgId: OrgId, input: unknown) => connectors.addToClaudeAi(orgId, input));
  h('refreshConnectors', (orgId: OrgId) => connectors.refresh(orgId));
  h('setClaudeAiConnectorOff', (orgId: OrgId, name: unknown, off: unknown) => connectors.setClaudeAiOff(orgId, name, off));
  h('setupData', () => d.setup.data());
  h('installSetupPlugin', () => d.setup.installPlugin());
  h('pickSetupFolder', () => d.setup.pickFolder(d.win()));
  h('pickNotesFolder', () => d.setup.pickNotesFolder(d.win()));
  h('startSetup', (answers: SetupAnswers | ExpressAnswers, folder: string) =>
    answers && typeof answers === 'object' && typeof folder === 'string' ? d.setup.start(answers, folder) : { error: t('setup.err.noRun') },
  );
  h('retrySetup', (runId: string, answers: SetupAnswers | ExpressAnswers) =>
    typeof runId === 'string' && answers && typeof answers === 'object' ? d.setup.retry(runId, answers) : { error: t('setup.err.noRun'), movedTo: [] },
  );
  h('installSetupOrgPlugin', (runId: string) => (typeof runId === 'string' ? d.setup.installOrgPlugin(runId) : { ok: false, offline: false, error: t('setup.err.noRun'), detail: null }));
  h('sendSetup', (runId: string, text: string) => {
    if (typeof runId === 'string' && typeof text === 'string') d.setup.send(runId, text);
  });
  h('stopSetup', (runId: string) => (typeof runId === 'string' ? d.setup.stop(runId) : undefined));
  h('finishSetup', (runId: string) => (typeof runId === 'string' ? d.setup.finish(runId) : null));
  h('getSetupThread', (runId: string) => {
    if (typeof runId !== 'string') return null;
    const info = d.setup.thread(runId);
    // A reloaded window has lost its permission cards: send the ones still waiting for this run again.
    if (info) {
      setImmediate(() => {
        for (const r of d.broker.pending(threadKey(SETUP_ORG_ID, setupThreadId(runId)))) {
          d.emit({ type: 'permission', request: { requestId: r.requestId, orgId: SETUP_ORG_ID, threadId: setupThreadId(runId), toolName: r.toolName, input: r.input, summary: r.summary, rule: r.rule, details: r.details } });
        }
      });
    }
    return info;
  });
  h('getSetupState', (runId: string) => (typeof runId === 'string' ? d.setup.status(runId) : null));
  h('setWaitingFocusAvailable', (available: boolean) => d.setWaitingFocusAvailable?.(available === true));
  h('setHeldNotesAvailable', (available: boolean) => d.setHeldNotesAvailable?.(available === true));
  h('setReplySelectionAvailable', (available: boolean) => d.setReplySelectionAvailable?.(available === true));
  h('setNeedsInputCount', (count: number) => d.setNeedsInputCount?.(count));
  h('readDecision', (orgId: OrgId, number: string) => d.orgs.readDecision(orgId, number));
  // ---- Chat chapters. The renderer is not trusted: the org, the cap, the slug and the quote are checked again in main. The backfill never starts by itself, only from `startChapterBackfill`.
  h('getChapters', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.getChapters(orgId) : { cards: [], backfillChapters: [], backfill: { ...EMPTY_BACKFILL }, dismissed: false, periods: { summaries: dict<PeriodSummary>(), problems: [] }, notReady: 'updateOrg' as const }));
  h('estimateChapterBackfill', (orgId: OrgId, cap: BackfillCap, mode?: BackfillMode) => (typeof orgId === 'string' ? d.orgs.estimateChapterBackfill(orgId, cap, mode) : { ok: false as const, reason: 'unknownOrg' as const }));
  h('startChapterBackfill', (orgId: OrgId, cap: BackfillCap, mode?: BackfillMode) => (typeof orgId === 'string' ? d.orgs.startChapterBackfill(orgId, cap, mode) : { ok: false as const, reason: 'unknownOrg' as const }));
  h('pauseChapterBackfill', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.pauseChapterBackfill(orgId) : null));
  h('dismissChapterBackfill', (orgId: OrgId) => {
    if (typeof orgId === 'string') d.orgs.dismissChapterBackfill(orgId);
  });
  h('resumeChapter', (orgId: OrgId, slug: string, text: string, quote?: ResumeQuoteInput) => (typeof orgId === 'string' ? d.orgs.resumeChapter(orgId, slug, text, quote) : { ok: false as const, reason: 'unknownOrg' as const }));
  // ---- Streams. The renderer is not trusted: the org, the slug and the ids are checked again in main. The search never starts by itself, only from `startStreamFind`.
  const noStreams = (): StreamsInfo => ({ state: 'hidden', open: [], everOpened: false, aliases: {}, topicCount: 0, topicStreams: null, readOnly: false, find: { ...EMPTY_STREAM_FIND }, dismissed: false });
  h('getStreams', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.getStreams(orgId) : noStreams()));
  h('getStream', (orgId: OrgId, slug: string) => (typeof orgId === 'string' && isStreamSlug(slug) ? d.orgs.getStream(orgId, slug) : { ok: false as const, reason: 'gone' as const }));
  h('closeStream', (orgId: OrgId, slug: string) => (typeof orgId === 'string' && isStreamSlug(slug) ? d.orgs.closeStream(orgId, slug) : { ok: false as const, reason: 'gone' as const }));
  h('setPendingStreamCloses', (pending: unknown) => {
    // A list that is not one is read as none: nothing is then closed at quit.
    const list = Array.isArray(pending) && pending.length <= MAX_PENDING_CLOSES ? (pending as unknown[]) : [];
    d.orgs.setPendingStreamCloses(list.filter((p): p is PendingStreamClose => {
      const x = p as Partial<PendingStreamClose> | null;
      return typeof x?.orgId === 'string' && isStreamSlug(x.slug);
    }));
  });
  h('estimateStreamFind', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.estimateStreamFind(orgId) : { ok: false as const, reason: 'unknownOrg' as const }));
  h('startStreamFind', (orgId: OrgId, opts?: { retry?: boolean }) => (typeof orgId === 'string' ? d.orgs.startStreamFind(orgId, { retry: typeof opts === 'object' && opts !== null && opts.retry === true }) : { ok: false as const, reason: 'unknownOrg' as const }));
  h('pauseStreamFind', (orgId: OrgId) => (typeof orgId === 'string' ? d.orgs.pauseStreamFind(orgId) : null));
  h('createStreams', (orgId: OrgId, ids: string[]) =>
    typeof orgId === 'string' && Array.isArray(ids) && ids.length <= 500 && ids.every((x) => typeof x === 'string' && x.length <= 20) ? d.orgs.createStreams(orgId, ids) : { created: [], failed: [], existing: [] });
  h('dismissStreamFind', (orgId: OrgId) => {
    if (typeof orgId === 'string') d.orgs.dismissStreamFind(orgId);
  });
  h('openExternal', (url: string) => {
    if (typeof url === 'string' && /^https:\/\//.test(url)) void shell.openExternal(url);
  });
  return results;
}
