import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ app: { name: 'CEO of Agents' }, Menu: {} }));

import { buildMenuTemplate } from '../src/main/menu';

describe('application menu', () => {
  it('Close Tab is Cmd+W and sends the close-tab event; the window closes with Cmd+Shift+W', () => {
    const emit = vi.fn();
    const tpl = buildMenuTemplate(emit, true);
    expect(tpl[0].label).toBe('CEO of Agents');
    const file = tpl.find((m) => m.label === 'File');
    const items = file?.submenu as Array<{ label: string; accelerator: string; click: () => void }>;
    const item = items.find((i) => i.label === 'Close Tab')!;
    expect(item).toMatchObject({ label: 'Close Tab', accelerator: 'CmdOrCtrl+W' });
    item.click();
    expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'close-tab' });
    expect(tpl.some((m) => m.role === 'editMenu')).toBe(true);
    const win = tpl.find((m) => m.role === 'windowMenu');
    const close = (win?.submenu as Array<{ role: string; accelerator?: string }>).find((i) => i.role === 'close');
    expect(close?.accelerator).toBe('CmdOrCtrl+Shift+W');
  });

  it('Org Chart is Cmd+Shift+O and sends the org-chart event; no other item uses that key', () => {
    const emit = vi.fn();
    const tpl = buildMenuTemplate(emit, true);
    const file = tpl.find((m) => m.label === 'File');
    const items = file?.submenu as Array<{ label: string; accelerator: string; click: () => void }>;
    const item = items.find((i) => i.label === 'Org Chart')!;
    expect(item.accelerator).toBe('CmdOrCtrl+Shift+O');
    item.click();
    expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'org-chart' });
    const accelerators = tpl.flatMap((m) => (Array.isArray(m.submenu) ? (m.submenu as Array<{ accelerator?: string }>).map((i) => i.accelerator) : []));
    expect(accelerators.filter((a) => a === 'CmdOrCtrl+Shift+O')).toHaveLength(1);
  });

  it('Chat > New Session is Cmd+Shift+N, sits between File and Edit and sends the new-session event', () => {
    const emit = vi.fn();
    const tpl = buildMenuTemplate(emit, true);
    const labels = tpl.map((m) => m.label ?? m.role);
    expect(labels.indexOf('Chat')).toBe(labels.indexOf('File') + 1);
    expect(labels.indexOf('editMenu')).toBe(labels.indexOf('Chat') + 1);
    const items = tpl.find((m) => m.label === 'Chat')?.submenu as Array<{ label: string; accelerator: string; click: () => void }>;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ label: 'New Session', accelerator: 'CmdOrCtrl+Shift+N' });
    items[0].click();
    expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'new-session' });
    const accelerators = tpl.flatMap((m) => (Array.isArray(m.submenu) ? (m.submenu as Array<{ accelerator?: string }>).map((i) => i.accelerator) : []));
    expect(accelerators.filter((a) => a === 'CmdOrCtrl+Shift+N')).toHaveLength(1);
  });

  it('Settings is Cmd+, and sends the settings event; no other item uses that key', () => {
    const emit = vi.fn();
    const tpl = buildMenuTemplate(emit, true);
    const file = tpl.find((m) => m.label === 'File');
    const items = file?.submenu as Array<{ label: string; accelerator: string; click: () => void }>;
    const item = items.find((i) => i.label === 'Settings…')!;
    expect(item.accelerator).toBe('CmdOrCtrl+,');
    item.click();
    expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'settings' });
    const accelerators = tpl.flatMap((m) => (Array.isArray(m.submenu) ? (m.submenu as Array<{ accelerator?: string }>).map((i) => i.accelerator) : []));
    expect(accelerators.filter((a) => a === 'CmdOrCtrl+,')).toHaveLength(1);
  });

  it('View > Waiting on you: focus view is Cmd+Shift+F, disabled until something waits, and sends the focus-waiting event', () => {
    const emit = vi.fn();
    type Item = { label?: string; accelerator?: string; enabled?: boolean; click?: () => void };
    const view = (tpl: ReturnType<typeof buildMenuTemplate>) => (tpl.find((m) => m.label === 'View')?.submenu as Item[]).find((i) => i.label === 'Waiting on you: focus view')!;
    const off = view(buildMenuTemplate(emit, true));
    expect(off).toMatchObject({ accelerator: 'CmdOrCtrl+Shift+F', enabled: false });
    const on = view(buildMenuTemplate(emit, true, true));
    expect(on.enabled).toBe(true);
    on.click?.();
    expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'focus-waiting' });
    const tpl = buildMenuTemplate(emit, true, true);
    const accelerators = tpl.flatMap((m) => (Array.isArray(m.submenu) ? (m.submenu as Array<{ accelerator?: string }>).map((i) => i.accelerator) : []));
    expect(accelerators.filter((a) => a === 'CmdOrCtrl+Shift+F')).toHaveLength(1);
  });

  it('Mac app menu: About, Check for Updates…, then the usual items, Quit last; the item calls the injected handler', () => {
    const emit = vi.fn();
    const check = vi.fn();
    const tpl = buildMenuTemplate(emit, true, false, check);
    type Item = { label?: string; role?: string; type?: string; click?: () => void };
    const items = tpl[0].submenu as Item[];
    expect(items.map((i) => i.label ?? i.role ?? i.type)).toEqual(['about', 'Check for Updates…', 'separator', 'services', 'separator', 'hide', 'hideOthers', 'unhide', 'separator', 'quit']);
    items[1].click?.();
    expect(check).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
  });

  it('other platforms have no update item and no Help menu, and File ends with Exit', () => {
    const check = vi.fn();
    const tpl = buildMenuTemplate(vi.fn(), false, false, check);
    expect(tpl.some((m) => m.role === 'help')).toBe(false);
    const labels = JSON.stringify(tpl.map((m) => (Array.isArray(m.submenu) ? m.submenu.map((i) => (i as { label?: string }).label ?? '') : [])));
    expect(labels).not.toContain('Check for Updates');
    expect(tpl[0].label).toBe('File');
    const file = tpl[0].submenu as Array<{ label?: string; role?: string; type?: string }>;
    expect(file.slice(-2).map((i) => i.type ?? i.role)).toEqual(['separator', 'quit']);
  });

  it('the Mac File menu has no Exit item', () => {
    const file = buildMenuTemplate(vi.fn(), true).find((m) => m.label === 'File')?.submenu as Array<{ role?: string }>;
    expect(file.some((i) => i.role === 'quit')).toBe(false);
    expect(file).toHaveLength(4);
  });
  it('View > Timeline is Cmd+J (Ctrl+J elsewhere), sends the toggle-timeline event and no other item uses that key', () => {
    for (const mac of [true, false]) {
      const emit = vi.fn();
      const tpl = buildMenuTemplate(emit, mac);
      const view = tpl.find((m) => m.label === 'View')?.submenu as Array<{ label?: string; accelerator?: string; enabled?: boolean; click?: () => void }>;
      const item = view.find((i) => i.label === 'Timeline')!;
      expect(item.accelerator).toBe('CmdOrCtrl+J');
      expect(item.enabled).not.toBe(false);
      item.click!();
      expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'toggle-timeline' });
      const accelerators = tpl.flatMap((m) => (Array.isArray(m.submenu) ? (m.submenu as Array<{ accelerator?: string }>).map((i) => i.accelerator) : []));
      expect(accelerators.filter((a) => a === 'CmdOrCtrl+J' || a === 'Ctrl+J' || a === 'Cmd+J')).toHaveLength(1);
    }
  });

  it('Edit > Reply to selection is Cmd+Shift+R, off until there is a selection; Force Reload no longer takes that key', () => {
    const emit = vi.fn();
    type Item = { label?: string; role?: string; accelerator?: string; enabled?: boolean; click?: () => void };
    const find = (tpl: ReturnType<typeof buildMenuTemplate>) => (tpl.find((m) => m.role === 'editMenu')!.submenu as Item[]).find((i) => i.label === 'Reply to selection')!;
    for (const mac of [true, false]) {
      const tpl = buildMenuTemplate(emit, mac);
      expect(find(tpl)).toMatchObject({ accelerator: 'CmdOrCtrl+Shift+R', enabled: false });
      const roles = (tpl.find((m) => m.role === 'editMenu')!.submenu as Item[]).map((i) => i.role);
      expect(roles).toEqual(expect.arrayContaining(['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll']));
      // Electron's forceReload role is on Shift+CmdOrCtrl+R unless told otherwise.
      const view = tpl.find((m) => m.label === 'View')!.submenu as Item[];
      expect(view.find((i) => i.role === 'forceReload')?.accelerator).toBe('Shift+F5');
    }
    const on = find(buildMenuTemplate(emit, true, false, () => undefined, true));
    expect(on.enabled).toBe(true);
    on.click!();
    expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'reply-to-selection' });
  });

  it('Scheduled is Cmd+Shift+S under Org Chart, only with the section on; no other item uses that key', () => {
    type Item = { label?: string; accelerator?: string; click?: () => void };
    for (const mac of [true, false]) {
      const emit = vi.fn();
      const tpl = buildMenuTemplate(emit, mac, false, () => undefined, false, true);
      const items = tpl.find((m) => m.label === 'File')!.submenu as Item[];
      const index = items.findIndex((i) => i.label === 'Scheduled');
      expect(items[index - 1].label).toBe('Org Chart');
      expect(items[index].accelerator).toBe('CmdOrCtrl+Shift+S');
      items[index].click!();
      expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'scheduled' });
      const accelerators = tpl.flatMap((m) => (Array.isArray(m.submenu) ? (m.submenu as Item[]).map((i) => i.accelerator) : []));
      expect(accelerators.filter((a) => a === 'CmdOrCtrl+Shift+S')).toHaveLength(1);
    }
  });

  it('as shipped, the section is on: File has Scheduled', () => {
    for (const mac of [true, false]) {
      const items = buildMenuTemplate(vi.fn(), mac).find((m) => m.label === 'File')!.submenu as Array<{ label?: string; accelerator?: string }>;
      expect(items.find((i) => i.label === 'Scheduled')).toMatchObject({ accelerator: 'CmdOrCtrl+Shift+S' });
    }
  });

  it('with isolated pages on, reload, developer tools and zoom act on the window, never on what has the keyboard', () => {
    type Item = { label?: string; role?: string; accelerator?: string; click?: (item: unknown, window: unknown, focused?: unknown) => void };
    const viewOf = (pages: boolean) => buildMenuTemplate(vi.fn(), true, false, () => undefined, false, true, pages).find((m) => m.label === 'View')!.submenu as Item[];
    expect(viewOf(false).map((i) => i.role)).toEqual(expect.arrayContaining(['reload', 'forceReload', 'toggleDevTools', 'resetZoom', 'zoomIn', 'zoomOut']));
    const items = viewOf(true);
    expect(items.some((i) => ['reload', 'forceReload', 'toggleDevTools', 'resetZoom', 'zoomIn', 'zoomOut'].includes(i.role ?? ''))).toBe(false);
    const contents = { reload: vi.fn(), reloadIgnoringCache: vi.fn(), toggleDevTools: vi.fn(), setZoomLevel: vi.fn(), getZoomLevel: () => 1 };
    const page = { reload: vi.fn(), setZoomLevel: vi.fn() };
    const press = (accelerator: string) => items.find((i) => i.accelerator === accelerator)!.click!(undefined, { webContents: contents }, page);
    for (const key of ['CmdOrCtrl+R', 'Shift+F5', 'Alt+Command+I', 'CmdOrCtrl+0', 'CmdOrCtrl+Plus', 'CmdOrCtrl+-']) press(key);
    expect(contents.reload).toHaveBeenCalledTimes(1);
    expect(contents.reloadIgnoringCache).toHaveBeenCalledTimes(1);
    expect(contents.toggleDevTools).toHaveBeenCalledTimes(1);
    expect(contents.setZoomLevel.mock.calls).toEqual([[0], [1.5], [0.5]]);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.setZoomLevel).not.toHaveBeenCalled();
  });

  it('with the section off, no item and no shortcut exist', () => {
    for (const mac of [true, false]) {
      const all = JSON.stringify(buildMenuTemplate(vi.fn(), mac, false, () => undefined, false, false));
      expect(all).not.toContain('Scheduled');
      expect(all).not.toContain('CmdOrCtrl+Shift+S');
    }
  });

  it('Chat > Set Aside for Later has no key, is disabled until a note is on hold, and sends held-notes', () => {
    const emit = vi.fn();
    type Item = { label?: string; accelerator?: string; enabled?: boolean; click: () => void };
    const item = (tpl: ReturnType<typeof buildMenuTemplate>) => (tpl.find((m) => m.label === 'Chat')?.submenu as Item[]).find((i) => i.label === 'Set Aside for Later…')!;
    expect(item(buildMenuTemplate(emit, true)).enabled).toBe(false);
    const on = item(buildMenuTemplate(emit, true, false, undefined, false, false, false, true));
    expect(on.enabled).toBe(true);
    expect(on.accelerator).toBeUndefined();
    on.click();
    expect(emit).toHaveBeenCalledWith({ type: 'menu', command: 'held-notes' });
  });
});
