import { describe, expect, it, vi } from 'vitest';
import type { SetupData, SetupDataError, SetupPluginInstall } from '../../src/shared/setup';
import type { PrereqStatus } from '../../src/shared/types';
import { requirementRows, type PluginReady } from '../../src/renderer/requirements-logic';
import { readSetupDataWithInstall } from '../../src/renderer/setup-plugin-check';

const data = { pluginVersion: '1.0.0' } as unknown as SetupData;
const missing: SetupDataError = { error: 'no add-on', code: 'missing' };
const good: PrereqStatus = { claude: { found: true, path: '/c', version: '2.1.330', supported: true, range: '>=2.1.326 <2.2.0' }, signedIn: true, git: { found: true, version: '2.45', devToolsMissing: false }, plugin: null, checkedAt: 'now' };
const addonRow = (pluginReady: PluginReady) => requirementRows({ prereq: good, signIn: { running: false, url: null, error: null }, pluginAction: null, rechecking: false, windows: false, pluginReady }).find((r) => r.id === 'plugin')!;

function setup(reads: Array<SetupData | SetupDataError>, install: SetupPluginInstall | Error) {
  const rest = [...reads];
  const rows: Array<ReturnType<typeof addonRow>> = [];
  const io = {
    setupData: vi.fn(async () => rest.shift() as SetupData | SetupDataError),
    installSetupPlugin: vi.fn(async () => {
      if (install instanceof Error) throw install;
      return install;
    }),
    onInstalling: vi.fn(() => rows.push(addonRow({ ok: false, error: null, installing: true }))),
  };
  return { io, rows };
}

describe('readSetupDataWithInstall', () => {
  it('missing, install ok, then data: installing row is neutral, then ready', async () => {
    const { io, rows } = setup([missing, data], { ok: true });
    const r = await readSetupDataWithInstall(io);
    expect(r).toEqual({ data });
    expect(io.onInstalling).toHaveBeenCalledTimes(1);
    expect(io.installSetupPlugin).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ mark: 'checking', textKey: 'req.plugin.installing' });
    expect(rows[0].retry).toBeUndefined();
    expect(rows[0].detail).toBeUndefined();
    expect(addonRow({ ok: true, error: null }).mark).toBe('done');
  });
  it('install offline: code offline, row with Try again only', async () => {
    const { io } = setup([missing], { ok: false, offline: true, error: 'x', detail: 'getaddrinfo ENOTFOUND' });
    const r = await readSetupDataWithInstall(io);
    expect(r).toMatchObject({ code: 'offline' });
    const row = addonRow({ ok: false, error: (r as { error: string }).error, code: 'offline' });
    expect(row).toMatchObject({ textKey: 'req.plugin.offline', retry: true, detail: null });
    expect(row.download).toBeUndefined();
  });
  it('another install failure: installFailed, row with Try again, details and download', async () => {
    const { io } = setup([missing], { ok: false, offline: false, error: 'short', detail: 'long detail' });
    const r = await readSetupDataWithInstall(io);
    expect(r).toEqual({ error: 'long detail', code: 'installFailed' });
    const row = addonRow({ ok: false, ...(r as { error: string; code: 'installFailed' }) });
    expect(row).toMatchObject({ textKey: 'req.plugin.installFailed', retry: true, detail: 'long detail', download: true });
  });
  it('a throwing install counts as an other failure', async () => {
    const { io } = setup([missing], new Error('ipc down'));
    expect(await readSetupDataWithInstall(io)).toEqual({ error: 'ipc down', code: 'installFailed' });
  });
  it('still missing after a successful install: installFailed, one install only', async () => {
    const { io } = setup([missing, missing, missing], { ok: true });
    expect(await readSetupDataWithInstall(io)).toMatchObject({ code: 'installFailed' });
    expect(io.installSetupPlugin).toHaveBeenCalledTimes(1);
    expect(io.setupData).toHaveBeenCalledTimes(2);
  });
  it('an unreadable result after the install keeps its cause', async () => {
    const { io } = setup([missing, { error: 'bad files', code: 'unreadable' }], { ok: true });
    expect(await readSetupDataWithInstall(io)).toEqual({ error: 'bad files', code: 'unreadable' });
  });
  it('a first read that works or fails for another reason never installs', async () => {
    const a = setup([data], { ok: true });
    expect(await readSetupDataWithInstall(a.io)).toEqual({ data });
    for (const code of ['claude', 'unreadable'] as const) {
      const b = setup([{ error: 'e', code }], { ok: true });
      expect(await readSetupDataWithInstall(b.io)).toEqual({ error: 'e', code });
      expect(b.io.installSetupPlugin).not.toHaveBeenCalled();
      expect(b.io.onInstalling).not.toHaveBeenCalled();
    }
  });
});
