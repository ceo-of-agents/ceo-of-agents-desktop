// The look IPC handlers: validation of what the renderer sends, the picture picker, the writes and the refresh. Electron is a stub.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
const dialogStub = vi.hoisted(() => ({ showOpenDialog: vi.fn() }));
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: dialogStub,
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));
import { registerIpc } from '../src/main/ipc';
import { MAX_PICTURE_FILE, PICTURE_SIZE } from '../src/main/hq/looks';
import { MAX_ORG_ICON_UPLOAD } from '../src/main/hq/org-icon';
import type { LooksContext, LooksState } from '../src/shared/looks';

const call = (name: string, ...args: unknown[]) => handlers.get(name)!({}, ...args) as Promise<unknown>;
const pngOf = (w: number, h: number, extra = 0): Buffer => {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(w, 8);
  ihdr.writeUInt32BE(h, 12);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.alloc(extra)]);
};
const PNG = pngOf(PICTURE_SIZE, PICTURE_SIZE, 8);
const b64 = (b: Buffer) => b.toString('base64');
const CTX: LooksContext = { ceoName: 'Sam', cosName: 'Ada', departments: [{ id: 'legal', name: 'Nora', catalogRole: 'legal' }, { id: 'engineering', name: 'Max', catalogRole: 'engineering' }] };
const LEGAL = { kind: 'department', id: 'legal' };

let tmp: string;
let hq: string;
let refreshLooks: ReturnType<typeof vi.fn>;
let emitOrgs: ReturnType<typeof vi.fn>;

beforeEach(() => {
  handlers.clear();
  dialogStub.showOpenDialog.mockReset();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-ipc-looks-'));
  hq = path.join(tmp, 'hq');
  fs.mkdirSync(path.join(hq, 'company'), { recursive: true });
  refreshLooks = vi.fn();
  emitOrgs = vi.fn();
  const orgs = { hqPathFor: (id: string) => (id === 'o1' ? hq : null), looksContext: (id: string) => (id === 'o1' ? CTX : null), refreshLooks, emitOrgs };
  registerIpc({ win: () => null, orgs: orgs as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, claudeUpdate: {} as never });
  return () => fs.rmSync(tmp, { recursive: true, force: true });
});

const looksFile = () => path.join(hq, 'company', 'looks.yaml');

describe('getLooks', () => {
  it('the resolved state of the org, read fresh; null for an unknown org or a bad id', async () => {
    fs.writeFileSync(looksFile(), 'schema: looks/1\nceo: {colour: lime}\n');
    const s = (await call('getLooks', 'o1')) as LooksState;
    expect(s.source).toBe('file');
    expect(s.ceo.entry).toEqual({ colour: 'lime' });
    expect(s.departments.legal.resolved.icon).toBe('scale');
    fs.writeFileSync(looksFile(), 'schema: looks/1\nceo: {colour: navy}\n');
    expect(((await call('getLooks', 'o1')) as LooksState).ceo.entry).toEqual({ colour: 'navy' });
    expect(await call('getLooks', 'nope')).toBeNull();
    expect(await call('getLooks', 5)).toBeNull();
  });
});

describe('saveLook and resetLook', () => {
  it('saves one entry, refreshes, and reports a conflict with the disk entry', async () => {
    expect(await call('saveLook', 'o1', LEGAL, { icon: 'gavel', colour: '#abc' }, { expected: null })).toEqual({ ok: true });
    expect(fs.readFileSync(looksFile(), 'utf8')).toContain('colour: "#AABBCC"');
    expect(refreshLooks).toHaveBeenCalledWith('o1');
    refreshLooks.mockClear();
    const r = await call('saveLook', 'o1', LEGAL, { icon: 'wrench' }, { expected: { icon: 'scale' } });
    expect(r).toEqual({ ok: false, error: 'conflict', current: { icon: 'gavel', colour: '#AABBCC' } });
    expect(refreshLooks).not.toHaveBeenCalled();
    expect(await call('saveLook', 'o1', LEGAL, { icon: 'wrench' }, { expected: { icon: 'scale' }, force: true })).toEqual({ ok: true });
    expect(fs.readFileSync(looksFile(), 'utf8')).toContain('icon: wrench');
  });
  it('validates what it is sent', async () => {
    const bad = { ok: false, error: 'writeFailed' };
    expect(await call('saveLook', 'nope', LEGAL, { icon: 'code' }, { expected: null })).toEqual(bad);
    expect(await call('saveLook', 5, LEGAL, { icon: 'code' }, { expected: null })).toEqual(bad);
    expect(await call('saveLook', 'o1', { kind: 'department', id: '../x' }, { icon: 'code' }, { expected: null })).toEqual(bad);
    expect(await call('saveLook', 'o1', 'ceo', { icon: 'code' }, { expected: null })).toEqual(bad);
    expect(await call('saveLook', 'o1', LEGAL, { icon: 'code' }, undefined)).toEqual(bad);
    expect(await call('saveLook', 'o1', LEGAL, { icon: 'code' }, { expected: 'x' })).toEqual(bad);
    expect(await call('saveLook', 'o1', { kind: 'department', id: 'ghost' }, { icon: 'code' }, { expected: null })).toEqual({ ok: false, error: 'unknownTarget' });
    expect(await call('saveLook', 'o1', LEGAL, { icon: 'sparkles' }, { expected: null })).toEqual({ ok: false, error: 'invalidEntry' });
    expect(fs.existsSync(looksFile())).toBe(false);
    expect(refreshLooks).not.toHaveBeenCalled();
  });
  it('force is only true when it is exactly true', async () => {
    fs.writeFileSync(looksFile(), 'schema: looks/1\nceo: {icon: user}\n');
    expect(await call('saveLook', 'o1', { kind: 'ceo' }, { icon: 'code' }, { expected: null, force: 'yes' })).toMatchObject({ ok: false, error: 'conflict' });
  });
  it('reset removes the entry and the picture and refreshes', async () => {
    await call('saveLook', 'o1', LEGAL, { picture: true, icon: 'scale' }, { expected: null });
    await call('savePicture', 'o1', LEGAL, b64(PNG));
    const pic = path.join(hq, 'company', 'avatars', 'departments', 'legal.png');
    expect(fs.existsSync(pic)).toBe(true);
    refreshLooks.mockClear();
    expect(await call('resetLook', 'o1', LEGAL, { expected: { picture: true, icon: 'scale' } })).toEqual({ ok: true });
    expect(fs.existsSync(pic)).toBe(false);
    expect(((await call('getLooks', 'o1')) as LooksState).departments.legal.entry).toBeNull();
    expect(refreshLooks).toHaveBeenCalledWith('o1');
    expect(await call('resetLook', 'o1', LEGAL, null)).toEqual({ ok: false, error: 'writeFailed' });
  });
});

describe('pickPictureSource', () => {
  const pick = (name: string, content: Buffer) => {
    const f = path.join(tmp, name);
    fs.writeFileSync(f, content);
    dialogStub.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [f] });
  };
  it('cancelled: null; a picked image: bytes and type, nothing written; filters png, jpg, jpeg, webp', async () => {
    dialogStub.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await call('pickPictureSource', 'o1')).toBeNull();
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
    pick('p.jpg', jpg);
    expect(await call('pickPictureSource', 'o1')).toEqual({ ok: true, mediaType: 'image/jpeg', data: b64(jpg) });
    const opts = dialogStub.showOpenDialog.mock.calls[1][0] as { properties: string[]; filters: Array<{ extensions: string[] }> };
    expect(opts.properties).toEqual(['openFile']);
    expect(opts.filters[0].extensions).toEqual(['png', 'jpg', 'jpeg', 'webp']);
    expect(fs.existsSync(path.join(hq, 'company', 'avatars'))).toBe(false);
  });
  it('typed errors: notAFile, tooLarge, unsupported', async () => {
    dialogStub.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [tmp] });
    expect(await call('pickPictureSource', 'o1')).toEqual({ ok: false, error: 'notAFile' });
    const f = path.join(tmp, 'big.png');
    fs.closeSync(fs.openSync(f, 'w'));
    fs.truncateSync(f, MAX_ORG_ICON_UPLOAD + 1);
    dialogStub.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [f] });
    expect(await call('pickPictureSource', 'o1')).toEqual({ ok: false, error: 'tooLarge' });
    pick('doc.png', Buffer.from('GIF89a-not-allowed'));
    expect(await call('pickPictureSource', 'o1')).toEqual({ ok: false, error: 'unsupported' });
  });
  it('an unknown org does not open the dialog', async () => {
    expect(await call('pickPictureSource', 'nope')).toEqual({ ok: false, error: 'writeFailed' });
    expect(dialogStub.showOpenDialog).not.toHaveBeenCalled();
  });
});

describe('savePicture, removePicture, getLookPicture', () => {
  it('validates, writes at the fixed path, refreshes, and serves it back', async () => {
    expect(await call('savePicture', 'o1', { kind: 'ceo' }, b64(PNG))).toEqual({ ok: true });
    expect(fs.existsSync(path.join(hq, 'company', 'avatars', 'ceo.png'))).toBe(true);
    expect(refreshLooks).toHaveBeenCalledWith('o1');
    expect(await call('getLookPicture', 'o1', { kind: 'ceo' })).toBe(`data:image/png;base64,${b64(PNG)}`);
    expect(await call('getLookPicture', 'o1', { kind: 'cos' })).toBeNull();
    expect(await call('getLookPicture', 'o1', { kind: 'department', id: '../x' })).toBeNull();
    expect(await call('getLookPicture', 'nope', { kind: 'ceo' })).toBeNull();
    refreshLooks.mockClear();
    expect(await call('removePicture', 'o1', { kind: 'ceo' })).toEqual({ ok: true });
    expect(fs.existsSync(path.join(hq, 'company', 'avatars', 'ceo.png'))).toBe(false);
    expect(refreshLooks).toHaveBeenCalledWith('o1');
  });
  it('does not trust the renderer: wrong type, size, oversize text, unknown target or org', async () => {
    expect(await call('savePicture', 'o1', { kind: 'ceo' }, 5)).toEqual({ ok: false, error: 'writeFailed' });
    expect(await call('savePicture', 'o1', { kind: 'ceo' }, b64(pngOf(100, 100)))).toEqual({ ok: false, error: 'unsupported' });
    expect(await call('savePicture', 'o1', { kind: 'ceo' }, 'x'.repeat(Math.ceil((MAX_PICTURE_FILE * 4) / 3) + 10))).toEqual({ ok: false, error: 'tooLarge' });
    expect(await call('savePicture', 'o1', { kind: 'department', id: 'ghost' }, b64(PNG))).toEqual({ ok: false, error: 'writeFailed' });
    expect(await call('savePicture', 'o1', { kind: 'department', id: '../x' }, b64(PNG))).toEqual({ ok: false, error: 'writeFailed' });
    expect(await call('savePicture', 'nope', { kind: 'ceo' }, b64(PNG))).toEqual({ ok: false, error: 'writeFailed' });
    expect(await call('removePicture', 'o1', { kind: 'department', id: '../x' })).toEqual({ ok: false });
    expect(await call('removePicture', 'nope', { kind: 'ceo' })).toEqual({ ok: false });
    expect(fs.existsSync(path.join(hq, 'company', 'avatars'))).toBe(false);
    expect(refreshLooks).not.toHaveBeenCalled();
  });
});
