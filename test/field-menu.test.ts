import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, ContextMenuParams, MenuItemConstructorOptions } from 'electron';

const electron = vi.hoisted(() => {
  const popup = vi.fn();
  return { popup, buildFromTemplate: vi.fn((_template: unknown) => ({ popup })) };
});
vi.mock('electron', () => ({ app: { name: 'CEO of Agents' }, Menu: { buildFromTemplate: electron.buildFromTemplate } }));

import { attachFieldMenu, buildFieldMenu } from '../src/main/field-menu';
import { buildMenuTemplate } from '../src/main/menu';

const FLAGS = { canUndo: true, canRedo: true, canCut: true, canCopy: true, canPaste: true, canDelete: true, canSelectAll: true, canEditRichly: false };
const params = (over: Record<string, unknown> = {}): ContextMenuParams =>
  ({ x: 40, y: 700, isEditable: true, editFlags: FLAGS, misspelledWord: '', dictionarySuggestions: [], menuSourceType: 'mouse', linkURL: '', selectionText: '', mediaType: 'none', ...over }) as unknown as ContextMenuParams;
const shape = (items: MenuItemConstructorOptions[]) => items.map((i) => i.role ?? i.type ?? i.label);
const ORDER = ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectAll'];

describe('field menu', () => {
  it('nothing outside an editable field: plain text, a selection, a link, a picture, a misspelled word', () => {
    for (const over of [{}, { selectionText: 'some words' }, { linkURL: 'https://example.com/' }, { mediaType: 'image', srcURL: 'file:///a.png' }, { misspelledWord: 'teh', dictionarySuggestions: ['the'] }])
      expect(buildFieldMenu(params({ ...over, isEditable: false }), vi.fn())).toEqual([]);
  });

  it('a field gets the edit items in order, with no label of its own and no developer item', () => {
    const menu = buildFieldMenu(params(), vi.fn());
    expect(shape(menu)).toEqual(ORDER);
    expect(menu.every((i) => i.label === undefined && i.click === undefined)).toBe(true);
  });

  it('each item follows its edit flag', () => {
    const flags = { undo: 'canUndo', redo: 'canRedo', cut: 'canCut', copy: 'canCopy', paste: 'canPaste', selectAll: 'canSelectAll' } as const;
    for (const [role, flag] of Object.entries(flags)) {
      for (const on of [true, false]) {
        const menu = buildFieldMenu(params({ editFlags: { ...FLAGS, [flag]: on } }), vi.fn());
        expect(menu.find((i) => i.role === role)?.enabled, `${role} ${on}`).toBe(on);
        expect(menu.filter((i) => i.role && i.role !== role).every((i) => i.enabled)).toBe(true);
      }
    }
  });

  it.each([
    ['macOS', true],
    ['Windows', false],
  ])('the roles are those of the Edit menu (%s)', (_name, isMac) => {
    const edit = buildMenuTemplate(vi.fn(), isMac).find((m) => m.role === 'editMenu')!;
    const inEdit = (edit.submenu as MenuItemConstructorOptions[]).map((i) => i.role);
    const roles = buildFieldMenu(params(), vi.fn()).flatMap((i) => (i.role ? [i.role] : []));
    expect(inEdit.filter((r) => r && roles.includes(r))).toEqual(roles);
  });

  it('a misspelled word puts its suggestions first; a click replaces it', () => {
    const replace = vi.fn();
    const menu = buildFieldMenu(params({ misspelledWord: 'teh', dictionarySuggestions: ['the', 'R&D'] }), replace);
    expect(shape(menu)).toEqual(['the', 'R&&D', 'separator', ...ORDER]);
    (menu[1] as { click: () => void }).click();
    expect(replace).toHaveBeenCalledWith('R&D');
    expect(shape(buildFieldMenu(params({ misspelledWord: 'teh' }), replace))).toEqual(ORDER);
    expect(shape(buildFieldMenu(params({ dictionarySuggestions: ['the'] }), replace))).toEqual(ORDER);
  });
});

describe('field menu on the window', () => {
  let fire: (p: ContextMenuParams) => void;
  let destroyed = false;
  const replaceMisspelling = vi.fn();
  const win = {
    isDestroyed: () => destroyed,
    webContents: {
      on: (name: string, listener: (e: unknown, p: ContextMenuParams) => void) => {
        expect(name).toBe('context-menu');
        fire = (p) => listener({}, p);
      },
      replaceMisspelling,
    },
  } as unknown as BrowserWindow;

  beforeEach(() => {
    destroyed = false;
    vi.clearAllMocks();
    attachFieldMenu(win);
  });

  it('pops up once for a field, at the place of the event, without a frame', () => {
    fire(params({ menuSourceType: 'keyboard' }));
    expect(electron.popup.mock.calls).toEqual([[{ window: win, x: 40, y: 700, sourceType: 'keyboard' }]]);
  });

  it('never outside a field, never for a destroyed window', () => {
    fire(params({ isEditable: false, linkURL: 'https://example.com/' }));
    fire(params({ isEditable: false, selectionText: 'words' }));
    destroyed = true;
    fire(params());
    expect(electron.buildFromTemplate).not.toHaveBeenCalled();
    expect(electron.popup).not.toHaveBeenCalled();
  });

  it('a suggestion replaces the word in the window, not once it is gone', () => {
    fire(params({ misspelledWord: 'teh', dictionarySuggestions: ['the'] }));
    const [first] = electron.buildFromTemplate.mock.calls[0][0] as Array<{ click: () => void }>;
    first.click();
    destroyed = true;
    first.click();
    expect(replaceMisspelling.mock.calls).toEqual([['the']]);
  });
});
