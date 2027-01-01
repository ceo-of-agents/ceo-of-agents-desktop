// Installs Git. macOS: Apple's own installer of the Command Line Tools, where the person confirms. Windows: the pinned Git
// for Windows installer (git-pin.ts), where Windows may ask for permission.
import path from 'node:path';
import { t } from '../../shared/strings';
import { downloadFailed, FixFailure, type FixContext } from './fix-context';
import { GIT_DOWNLOAD_HOSTS } from './git-pin';
import { downloadToFile } from './verified-download';

export const XCODE_SELECT = '/usr/bin/xcode-select';
export const PGREP = '/usr/bin/pgrep';
export const APPLE_INSTALLER_NAME = 'Install Command Line Developer Tools';
export const GIT_INSTALLER_ARGS = ['/SP-', '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'];
/** Checks in a row without Apple's window, after it was seen, before it counts as closed. */
const CLOSED_AFTER = 3;

async function installOnMac(x: FixContext): Promise<void> {
  const r = await x.runner(XCODE_SELECT, ['--install'], { timeoutMs: 60_000 });
  x.ensureAlive();
  if (r.code !== 0 || r.error) {
    const said = `${r.stderr}\n${r.stdout}\n${r.error ?? ''}`.trim();
    if (!/already installed/i.test(said)) throw new FixFailure(t('prereqFix.git.appleStart'), 'retry', said);
    const git = await x.git();
    x.ensureAlive();
    if (git.found) return;
    throw new FixFailure(t('prereqFix.git.alreadyInstalled'), 'openSoftwareUpdate', said);
  }
  x.set({ phase: 'waiting', canCancel: true });
  const deadline = x.now() + x.timings.waitMs;
  let seen = false;
  let absent = 0;
  for (;;) {
    await x.sleep(x.timings.pollMs);
    x.ensureAlive();
    const git = await x.git();
    x.ensureAlive();
    if (git.found) return;
    const window = await x.runner(PGREP, ['-f', APPLE_INSTALLER_NAME], { timeoutMs: 10_000 });
    x.ensureAlive();
    // 0: running. 1: no such process. Anything else says nothing.
    if (window.code === 0 && !window.error) {
      seen = true;
      absent = 0;
    } else if (window.code === 1 && seen) absent++;
    if (absent >= CLOSED_AFTER) throw new FixFailure(t('prereqFix.git.windowClosed'), 'retry');
    if (x.now() >= deadline) throw new FixFailure(t('prereqFix.git.appleSlow'), 'retry');
  }
}

async function installOnWindows(x: FixContext): Promise<void> {
  const pin = x.arm ? x.gitPin.arm64 : x.gitPin.x64;
  const folder = x.folder();
  const file = path.join(folder, pin.name);
  x.set({ phase: 'downloading', received: 0, total: pin.size, canCancel: true });
  try {
    await downloadToFile(`${x.gitPin.baseUrl}/${pin.name}`, {
      hosts: GIT_DOWNLOAD_HOSTS,
      signal: x.signal,
      hop: x.hop,
      stallMs: x.stallMs,
      file,
      size: pin.size,
      sha256: pin.sha256,
      onProgress: (n) => x.progress(n, pin.size),
    });
  } catch (e) {
    throw downloadFailed(e, (d) => new FixFailure(t('prereqFix.git.download'), d.code === 'status' ? 'retry' : 'openDownloadPage', d.message));
  }
  x.ensureAlive();
  x.startInstaller(file, GIT_INSTALLER_ARGS, { cwd: folder, env: x.env(), windowsHide: false, output: false });
  await finishGit(x);
}

/** Windows: waits for the installer that is running, then checks Git. Also where a later run picks it up again. */
export async function finishGit(x: FixContext): Promise<void> {
  x.set({ phase: 'waiting', canCancel: true });
  const ran = await x.waitInstaller();
  x.ensureAlive();
  if (ran === 'slow') throw new FixFailure(t('prereqFix.git.windowsSlow', { retry: t('prereqFix.tryAgain') }), 'retry');
  const git = ran.code === 0 && !ran.error ? await x.git() : null;
  x.ensureAlive();
  if (!git?.found) throw new FixFailure(t('prereqFix.git.notInstalled'), 'retry', ran.error ?? `exit code ${ran.code}`);
}

export async function installGit(x: FixContext): Promise<void> {
  if (x.platform !== 'darwin' && x.platform !== 'win32') throw new FixFailure(t('prereqFix.unsupportedComputer'));
  const now = await x.git();
  x.ensureAlive();
  if (now.found) return;
  await (x.platform === 'darwin' ? installOnMac(x) : installOnWindows(x));
}
