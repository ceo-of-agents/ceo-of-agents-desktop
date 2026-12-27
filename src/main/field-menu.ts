// The right-click menu of an editable field in the app's window: the system's native menu, nothing anywhere else.
// The isolated preview pages have their own web contents and get none. No frame goes to popup(): with one, macOS adds items of its own.
import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron';

export function buildFieldMenu(params: ContextMenuParams, replace: (word: string) => void): MenuItemConstructorOptions[] {
  if (!params.isEditable) return [];
  const can = params.editFlags;
  // "&" marks a mnemonic in a menu label: doubled, it shows as itself.
  const suggestions: MenuItemConstructorOptions[] = (params.misspelledWord ? params.dictionarySuggestions : []).map((word) => ({ label: word.replaceAll('&', '&&'), click: () => replace(word) }));
  return [
    ...suggestions,
    ...((suggestions.length ? [{ type: 'separator' }] : []) as MenuItemConstructorOptions[]),
    // Electron's own items, as in the application's Edit menu.
    { role: 'undo', enabled: can.canUndo },
    { role: 'redo', enabled: can.canRedo },
    { type: 'separator' },
    { role: 'cut', enabled: can.canCut },
    { role: 'copy', enabled: can.canCopy },
    { role: 'paste', enabled: can.canPaste },
    { type: 'separator' },
    { role: 'selectAll', enabled: can.canSelectAll },
  ];
}

export function attachFieldMenu(win: BrowserWindow): void {
  win.webContents.on('context-menu', (_e, params) => {
    if (win.isDestroyed()) return;
    const template = buildFieldMenu(params, (word) => {
      if (!win.isDestroyed()) win.webContents.replaceMisspelling(word);
    });
    if (!template.length) return;
    // The position of the event: a menu opened from the keyboard appears at the field, not at the mouse.
    Menu.buildFromTemplate(template).popup({ window: win, x: params.x, y: params.y, sourceType: params.menuSourceType });
  });
}
