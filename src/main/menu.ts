// The application menu. Cmd+W closes the selected department tab (the renderer decides), so the window's own
// close moves to Cmd+Shift+W. Cmd+Shift+O toggles the Org chart view (it is not a tab), Cmd+Shift+S the Scheduled view (only with the section on), View > Waiting on you: focus view (Cmd+Shift+F) opens the focus view of the waiting items (enabled only when something waits), View > Timeline (Cmd+J) toggles the chat timeline, Cmd+, opens Settings. Edit > Reply to selection (Cmd+Shift+R, so Force Reload is Shift+F5) is enabled only while the chat has a selection that can be quoted. Chat > New Session (Cmd+Shift+N) asks for a new chief of staff session. The Edit menu is needed for copy and paste.
import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import { t } from '../shared/strings';
import type { AppEvent } from '../shared/types';
import { SCHEDULED_SECTION } from './config';

const REPLY_ITEM = 'reply-to-selection';

export function buildMenuTemplate(
  emit: (e: AppEvent) => void,
  isMac = process.platform === 'darwin',
  focusAvailable = false,
  onCheckForUpdates: () => void = () => undefined,
  replyAvailable = false,
  scheduledSection: boolean = SCHEDULED_SECTION,
): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = [];
  const checkItem: MenuItemConstructorOptions = { label: t('menu.checkForUpdates'), click: () => onCheckForUpdates() };
  // The app menu is spelled out (not `role: 'appMenu'`) to add "Check for Updates…" after About (macOS only: the in-app update is hidden elsewhere); Quit stays the quit role (app.quit, which `before-quit` in index.ts routes through the usual quit path).
  if (isMac) {
    template.push({
      label: app.name,
      submenu: [{ role: 'about' }, checkItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }],
    });
  }
  template.push(
    {
      label: t('menu.file'),
      submenu: [
        { label: t('menu.settings'), accelerator: 'CmdOrCtrl+,', click: () => emit({ type: 'menu', command: 'settings' }) },
        { label: t('menu.orgChart'), accelerator: 'CmdOrCtrl+Shift+O', click: () => emit({ type: 'menu', command: 'org-chart' }) },
        ...((scheduledSection ? [{ label: t('menu.scheduled'), accelerator: 'CmdOrCtrl+Shift+S', click: () => emit({ type: 'menu', command: 'scheduled' }) }] : []) as MenuItemConstructorOptions[]),
        { label: t('menu.closeTab'), accelerator: 'CmdOrCtrl+W', click: () => emit({ type: 'menu', command: 'close-tab' }) },
        // Off macOS there is no app menu to quit from: File > Exit (the quit role is labelled Exit on Windows).
        ...(isMac ? [] : ([{ type: 'separator' }, { role: 'quit' }] as MenuItemConstructorOptions[])),
      ],
    },
    {
      label: t('menu.chat'),
      submenu: [{ label: t('menu.newSession'), accelerator: 'CmdOrCtrl+Shift+N', click: () => emit({ type: 'menu', command: 'new-session' }) }],
    },
    // The Edit menu is spelled out (Electron's own items) to add "Reply to selection".
    {
      role: 'editMenu',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...((isMac
          ? [{ role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' }]
          : [{ role: 'delete' }, { type: 'separator' }, { role: 'selectAll' }]) as MenuItemConstructorOptions[]),
        { type: 'separator' },
        { id: REPLY_ITEM, label: t('selection.menu'), accelerator: 'CmdOrCtrl+Shift+R', enabled: replyAvailable, click: () => emit({ type: 'menu', command: 'reply-to-selection' }) },
        ...((isMac
          ? [
              { type: 'separator' },
              { label: t('menu.substitutions'), submenu: [{ role: 'showSubstitutions' }, { type: 'separator' }, { role: 'toggleSmartQuotes' }, { role: 'toggleSmartDashes' }, { role: 'toggleTextReplacement' }] },
              { label: t('menu.speech'), submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] },
            ]
          : []) as MenuItemConstructorOptions[]),
      ],
    },
    {
      label: t('menu.view'),
      submenu: [
        { label: t('menu.focusWaiting'), accelerator: 'CmdOrCtrl+Shift+F', enabled: focusAvailable, click: () => emit({ type: 'menu', command: 'focus-waiting' }) },
        // Toggles the chat timeline of the chief of staff chat; in a department chat the renderer ignores it. The shortcut works with focus in the composer.
        { label: t('timeline.menu'), accelerator: 'CmdOrCtrl+J', click: () => emit({ type: 'menu', command: 'toggle-timeline' }) },
        { type: 'separator' },
        { role: 'reload' },
        // Moved off its default Shift+CmdOrCtrl+R, which is "Reply to selection".
        { role: 'forceReload', accelerator: 'Shift+F5' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      role: 'windowMenu',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close', accelerator: 'CmdOrCtrl+Shift+W' }],
    },
  );
  return template;
}

let emitter: ((e: AppEvent) => void) | null = null;
let focusAvailable = false;
let replyAvailable = false;
let checkHandler: () => void = () => undefined;

const rebuild = () => {
  if (emitter) Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate(emitter, process.platform === 'darwin', focusAvailable, checkHandler, replyAvailable)));
};

export function setAppMenu(emit: (e: AppEvent) => void, onCheckForUpdates: () => void = () => undefined): void {
  emitter = emit;
  checkHandler = onCheckForUpdates;
  rebuild();
}

/** Builds the menu again (the interface language changed: the labels are read from t() when it is built). */
export const rebuildMenu = (): void => rebuild();

/** Enables or disables View > Waiting on you: focus view (no org open, or nothing waiting). Rebuilds the menu only when the value changes. */
export function setWaitingFocusAvailable(available: boolean): void {
  if (available === focusAvailable) return;
  focusAvailable = available;
  rebuild();
}

/** Enables or disables Edit > Reply to selection. The item changes in place: a selection changes too often to rebuild the menu. */
export function setReplySelectionAvailable(available: boolean): void {
  replyAvailable = available;
  const item = Menu.getApplicationMenu()?.getMenuItemById(REPLY_ITEM);
  if (item) item.enabled = available;
}
