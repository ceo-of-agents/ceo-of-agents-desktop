// The app's own update: the newest GitHub release of the app's repo is read over HTTPS (with the user's `gh` when that
// fails), downloaded, checked for size and SHA-256 and staged BEFORE the app quits, and installed by a detached shell
// helper once the app has exited (see CLAUDE.md, "Release flow"). Nothing here runs in an unpackaged (dev) app. Pure
// helpers are exported for the tests; every request goes through the injected Hop and every command through the Runner.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_REPO } from '../config';
import { t } from '../../shared/strings';
import type { AppUpdateStatus } from '../../shared/types';
import { run, type RunResult, type Runner } from './exec';
import { checkFile, downloadToFile, readSmall, type Expected, type Hop } from './verified-download';
import { compareVersions, parseVersion } from './version';

const CACHE_MS = 60 * 60 * 1000;
const VIEW_TIMEOUT_MS = 10_000;
const MAX_ANSWER_BYTES = 1024 * 1024;
const MAX_ASSET_BYTES = 1024 * 1024 * 1024;
const API_HOSTS = ['api.github.com'];
/** A release's file answers on github.com and redirects to GitHub's file hosts. */
const DOWNLOAD_HOSTS = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'];
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const STEP_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * Pure: whether this is a packaged build. The bundle keeps the Electron executable name, so `app.isPackaged` can be false there.
 * Positive check, because a wrong "packaged" would install a dmg over another app: report packaged only when the executable is
 * `<X>.app/Contents/MacOS/<name>` AND the app runs from the SAME bundle, i.e. `resourcesPath` is exactly `<X>.app/Contents/Resources`
 * and `appPath` (where the app code lives, normally `Resources/app.asar`) is under it. `resourcesPath` alone is not enough: a dev run
 * launched by a standalone Electron.app has its resourcesPath inside that bundle, but its appPath is the project folder, outside it.
 * A bare Electron.app running its own `default_app.asar` is not an app build either. In every other case defer to `isPackaged`.
 */
export function isPackagedBuild(o: { execPath: string; appPath: string; resourcesPath: string; isPackaged: boolean }): boolean {
  const bundle = /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(o.execPath);
  if (bundle) {
    const resources = `${bundle[1]}/Contents/Resources`;
    const defaultApp = o.appPath.split('/').includes('default_app.asar');
    if (!defaultApp && o.resourcesPath === resources && (o.appPath === resources || o.appPath.startsWith(`${resources}/`))) return true;
  }
  return o.isPackaged;
}

export const assetName = (version: string): string => `CEO-of-Agents-${version}.dmg`;

export interface Release {
  version: string;
  /** The release's tag exactly as GitHub reports it (with or without a leading v). */
  tag: string;
  /** What the .dmg must be; null when GitHub gives no usable size or digest, and then the app does not install it itself. */
  asset: Expected | null;
  /** How the release was read, which is also how it is downloaded. */
  source: 'direct' | 'gh';
}

export type InstallableRelease = Release & { asset: Expected };

/** What is read of one release, under the names of either source. */
interface ReleaseDoc {
  tag: unknown;
  draft: unknown;
  prerelease: unknown;
  assets: unknown;
}

function usableAsset(a: { size?: unknown; digest?: unknown }): Expected | null {
  const { size, digest } = a;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || size > MAX_ASSET_BYTES) return null;
  if (typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest)) return null;
  return { size, sha256: digest.slice('sha256:'.length) };
}

/** Pure: a published release with an exact x.y.z tag and the exact .dmg asset, else null. */
function toRelease(doc: ReleaseDoc, source: Release['source']): Release | null {
  if (typeof doc.tag !== 'string' || doc.draft !== false || doc.prerelease !== false || !Array.isArray(doc.assets)) return null;
  const bare = doc.tag.replace(/^v/, '');
  if (parseVersion(bare) !== bare) return null;
  const want = assetName(bare);
  const asset = (doc.assets as unknown[]).find((a): a is object => !!a && typeof a === 'object' && (a as { name?: unknown }).name === want);
  return asset ? { version: bare, tag: doc.tag, asset: usableAsset(asset), source } : null;
}

function asObject(text: string): Record<string, unknown> | null {
  try {
    const doc: unknown = JSON.parse(text);
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? (doc as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Pure: `gh release view --json tagName,isDraft,isPrerelease,assets` output. */
export function parseRelease(stdout: string): Release | null {
  const d = asObject(stdout);
  return d ? toRelease({ tag: d.tagName, draft: d.isDraft, prerelease: d.isPrerelease, assets: d.assets }, 'gh') : null;
}

/** How one look for the latest release ended. */
export type ReleaseOutcome = { kind: 'release'; release: Release } | { kind: 'noRelease' } | { kind: 'failed' };

const outcomeOf = (release: Release | null): ReleaseOutcome => (release ? { kind: 'release', release } : { kind: 'noRelease' });

/** Pure: how `gh release view` ended. A gh that is missing or signed out is a failure like any other. */
export function classifyRelease(r: RunResult): ReleaseOutcome {
  if (r.error || r.code !== 0) return { kind: 'failed' };
  return outcomeOf(parseRelease(r.stdout));
}

/** GitHub's public API, no account needed. Null when the read itself failed (network, certificate, proxy, limit, status). */
async function readDirect(hop: Hop | undefined, repo: string): Promise<ReleaseOutcome | null> {
  try {
    const text = await readSmall(`https://api.github.com/repos/${repo}/releases/latest`, { hosts: API_HOSTS, signal: AbortSignal.timeout(VIEW_TIMEOUT_MS), maxBytes: MAX_ANSWER_BYTES, hop });
    const d = asObject(text);
    // Something else answering in GitHub's place (a sign-in page of the network) is a failed read too.
    return d ? outcomeOf(toRelease({ tag: d.tag_name, draft: d.draft, prerelease: d.prerelease, assets: d.assets }, 'direct')) : null;
  } catch (err) {
    console.warn('app update: could not read the latest release', err);
    return null;
  }
}

/**
 * Reads the latest release directly; only when that fails, with `gh`, which also works behind a system proxy (the app's
 * own requests do not). Never throws.
 */
export async function fetchLatestOutcome(runner: Runner = run, hop?: Hop, repo = APP_REPO): Promise<ReleaseOutcome> {
  const direct = await readDirect(hop, repo);
  if (direct) return direct;
  try {
    return classifyRelease(await runner('gh', ['release', 'view', '--repo', repo, '--json', 'tagName,isDraft,isPrerelease,assets'], { timeoutMs: VIEW_TIMEOUT_MS }));
  } catch {
    return { kind: 'failed' };
  }
}

/** The result of the menu's "Check for Updates…". `reason` is already translated. */
export type ManualCheckResult =
  | { kind: 'upToDate'; current: string }
  /** With `next`, the app cannot install it itself and `reason` says what to do. */
  | { kind: 'available'; current: string; latest: string; next?: 'download'; reason?: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'dev' }
  | { kind: 'busy' };

const FAIL_KEYS: Record<'noRelease' | 'failed', string> = {
  failed: 'appUpdate.check.err.network',
  noRelease: 'appUpdate.check.err.noRelease',
};

/** Pure: the update is offered when `latest` is newer than `current`. */
export function isNewer(latest: string | null, current: string): boolean {
  return !!latest && compareVersions(latest, current) > 0;
}

export type BundleResult = { ok: true; app: string } | { ok: false; error: 'notFound' | 'translocated' | 'notWritable' };

export interface BundleFs {
  realpath(p: string): string;
  /** Throws when the folder is not writable. */
  accessWritable(p: string): void;
}

const realFs: BundleFs = {
  realpath: (p) => fs.realpathSync(p),
  accessWritable: (p) => fs.accessSync(p, fs.constants.W_OK),
};

/** Pure (fs injected): the running app's bundle, from the executable's path, and whether it can be replaced. */
export function resolveBundle(execPath: string, bfs: BundleFs = realFs): BundleResult {
  let dir = execPath;
  let found: string | null = null;
  for (;;) {
    if (dir.endsWith('.app') && path.basename(dir).length > 4) {
      found = dir;
      break;
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (!found) return { ok: false, error: 'notFound' };
  let app: string;
  try {
    app = bfs.realpath(found);
  } catch {
    return { ok: false, error: 'notFound' };
  }
  if (app.includes('/AppTranslocation/') || found.includes('/AppTranslocation/')) return { ok: false, error: 'translocated' };
  try {
    bfs.accessWritable(path.dirname(app));
  } catch {
    return { ok: false, error: 'notWritable' };
  }
  return { ok: true, app };
}

/**
 * The install helper. Every value comes in as a positional argument, never inside the script text:
 * $1 pid of the app, $2 staged app, $3 target app, $4 relaunch (1 or 0), $5 temp folder (deleted at the very end).
 * The new copy is built next to the target ("$3.new", same volume) and the target is never written in place: the old
 * one is renamed to "$3.old", the new one renamed into place, and "$3.old" is deleted only after both renames worked.
 * A failure puts the old one back; a run that was interrupted between the renames is repaired at the next start.
 * If the app is still running after 60 s the helper gives up and deletes its temp folder.
 */
export const INSTALL_SCRIPT = `set -u
n=0
while kill -0 "$1" 2>/dev/null; do
  n=$((n + 1))
  if [ "$n" -ge 120 ]; then
    rm -rf "$5"
    exit 0
  fi
  sleep 0.5
done
new="$3.new"
old="$3.old"
if [ ! -e "$3" ] && [ -e "$old" ]; then
  mv "$old" "$3"
fi
rm -rf "$new" "$old"
if ditto "$2" "$new"; then
  if mv "$3" "$old"; then
    if mv "$new" "$3"; then
      rm -rf "$old"
    else
      if [ -e "$3" ]; then rm -rf "$3"; fi
      mv "$old" "$3"
      rm -rf "$new"
    fi
  else
    rm -rf "$new"
  fi
else
  rm -rf "$new"
fi
if [ "$4" = "1" ]; then
  open "$3"
fi
rm -rf "$5"
`;

export interface StagedUpdate {
  stagedApp: string;
  targetApp: string;
  tmpDir: string;
}

/** Pure: the arguments for `/bin/sh <script> ...`. */
export function helperArgs(script: string, pid: number, staged: StagedUpdate, relaunch: boolean): string[] {
  return [script, String(pid), staged.stagedApp, staged.targetApp, relaunch ? '1' : '0', staged.tmpDir];
}

export interface StageFs {
  mkdtemp(prefix: string): string;
  readdir(p: string): string[];
  rm(p: string): void;
}

const realStageFs: StageFs = {
  mkdtemp: (prefix) => fs.mkdtempSync(prefix),
  readdir: (p) => fs.readdirSync(p),
  rm: (p) => fs.rmSync(p, { recursive: true, force: true }),
};

export type StageResult = { ok: true; staged: StagedUpdate } | { ok: false; error: string };

export interface StageDeps {
  runner: Runner;
  hop?: Hop;
  fsx?: StageFs;
  repo?: string;
  tmpRoot?: string;
}

/**
 * Downloads release `release` (by its exact tag), checks its size and SHA-256 before it is mounted, checks the app in it and
 * copies it to a staging folder. Nothing outside the temp folder changes. The disk image is always detached; on any failure
 * the temp folder is removed.
 */
export async function stageUpdate(release: InstallableRelease, targetApp: string, d: StageDeps): Promise<StageResult> {
  const { runner } = d;
  const { version } = release;
  const fsx = d.fsx ?? realStageFs;
  const repo = d.repo ?? APP_REPO;
  const tmp = fsx.mkdtemp(path.join(d.tmpRoot ?? os.tmpdir(), 'coa-app-update-'));
  const mnt = path.join(tmp, 'mnt');
  let mounted = false;
  let success = false;
  const fail = (key: string, vars: Record<string, string> = {}): StageResult => ({ ok: false, error: t(key, vars) });
  const plist = (app: string, key: string) => runner('plutil', ['-extract', key, 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')], { timeoutMs: STEP_TIMEOUT_MS });
  try {
    const dmg = path.join(tmp, assetName(version));
    // A file that is not the release's throws here and is never mounted.
    if (release.source === 'direct') {
      // Built from the constants and the checked tag, never an address from the answer. No overall limit: a stall ends it.
      const url = `https://github.com/${repo}/releases/download/${release.tag}/${assetName(version)}`;
      await downloadToFile(url, { hosts: DOWNLOAD_HOSTS, signal: new AbortController().signal, hop: d.hop, file: dmg, ...release.asset });
    } else {
      const dl = await runner('gh', ['release', 'download', release.tag, '--repo', repo, '--pattern', assetName(version), '--dir', tmp], { timeoutMs: DOWNLOAD_TIMEOUT_MS });
      if (dl.error || dl.code !== 0) return fail('appUpdate.err.download');
      await checkFile(dmg, release.asset);
    }

    const attach = await runner('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, dmg], { timeoutMs: STEP_TIMEOUT_MS });
    if (attach.error || attach.code !== 0) return fail('appUpdate.err.mount');
    mounted = true;

    const apps = fsx.readdir(mnt).filter((n) => n.endsWith('.app'));
    if (apps.length !== 1) return fail('appUpdate.err.noApp');
    const mountedApp = path.join(mnt, apps[0]);

    const [wantId, id, ver] = await Promise.all([plist(targetApp, 'CFBundleIdentifier'), plist(mountedApp, 'CFBundleIdentifier'), plist(mountedApp, 'CFBundleShortVersionString')]);
    if (wantId.code !== 0 || id.code !== 0 || wantId.stdout.trim() === '' || id.stdout.trim() !== wantId.stdout.trim()) return fail('appUpdate.err.bundleId');
    if (ver.code !== 0 || ver.stdout.trim() !== version) return fail('appUpdate.err.version', { version });

    const stagedApp = path.join(tmp, 'staged', apps[0]);
    const copy = await runner('ditto', [mountedApp, stagedApp], { timeoutMs: STEP_TIMEOUT_MS });
    if (copy.error || copy.code !== 0) return fail('appUpdate.err.copy');
    await detach(runner, mnt);
    mounted = false;

    const sig = await runner('codesign', ['--verify', '--deep', '--strict', stagedApp], { timeoutMs: STEP_TIMEOUT_MS });
    if (sig.error || sig.code !== 0) return fail('appUpdate.err.signature');
    success = true;
    return { ok: true, staged: { stagedApp, targetApp, tmpDir: tmp } };
  } catch (err) {
    console.warn('app update: staging failed', err);
    return fail('appUpdate.err.download');
  } finally {
    if (mounted) await detach(runner, mnt);
    // Success keeps the folder (the helper deletes it); every failure removes it.
    if (!success) {
      try {
        fsx.rm(tmp);
      } catch {
        // best effort
      }
    }
  }
}

async function detach(runner: Runner, mnt: string): Promise<void> {
  const r = await runner('hdiutil', ['detach', mnt], { timeoutMs: STEP_TIMEOUT_MS }).catch(() => null);
  if (r && !r.error && r.code === 0) return;
  await runner('hdiutil', ['detach', '-force', mnt], { timeoutMs: STEP_TIMEOUT_MS }).catch(() => null);
}

export interface AppUpdaterDeps {
  packaged: boolean;
  version: string;
  execPath: string;
  pid: number;
  emit: (s: AppUpdateStatus) => void;
  /** The usual quit path (QuitCoordinator.request): handover check, run guard, shutdown. True when the quit went through. */
  requestQuit: () => Promise<boolean>;
  runner?: Runner;
  hop?: Hop;
  spawner?: (cmd: string, args: string[]) => void;
  now?: () => number;
  stageFs?: StageFs;
  bundleFs?: BundleFs;
  tmpRoot?: string;
}

/** App-wide state of the update: the cached check, the staged copy and what happens at exit. */
export class AppUpdater {
  private state: AppUpdateStatus;
  private checkedAt = 0;
  private staged: StagedUpdate | null = null;
  /** The release `state.latest` came from; the download uses exactly this. */
  private release: Release | null = null;
  private relaunch = false;
  private started = false;
  private checking: Promise<void> | null = null;
  private lastOutcome: ReleaseOutcome = { kind: 'noRelease' };

  constructor(private readonly d: AppUpdaterDeps) {
    this.state = { state: d.packaged ? 'idle' : 'dev', current: d.version, latest: null, error: null };
  }

  status(): AppUpdateStatus {
    return this.state;
  }

  private set(patch: Partial<AppUpdateStatus>): void {
    this.state = { ...this.state, ...patch };
    this.d.emit(this.state);
  }

  /** Why the app cannot install this release itself (the person downloads it instead), or null when it can. */
  private blocked(release: Release): { app: string } | { reason: string } {
    const bundle = resolveBundle(this.d.execPath, this.d.bundleFs);
    if (!bundle.ok) return { reason: t(`appUpdate.err.${bundle.error}`) };
    return release.asset ? { app: bundle.app } : { reason: t('appUpdate.err.unverified') };
  }

  /** Reads the latest release (cached for an hour unless `force`). Never throws; a packaged app only. */
  async check(force = false): Promise<AppUpdateStatus> {
    if (!this.d.packaged) return this.state;
    if (this.state.state !== 'idle' && this.state.state !== 'available' && this.state.state !== 'error') return this.state;
    const now = (this.d.now ?? Date.now)();
    if (!force && this.checkedAt && now - this.checkedAt < CACHE_MS) return this.state;
    if (!this.checking) {
      this.checking = (async () => {
        const outcome = await fetchLatestOutcome(this.d.runner ?? run, this.d.hop);
        this.lastOutcome = outcome;
        const release = outcome.kind === 'release' ? outcome.release : null;
        const latest = release?.version ?? null;
        this.checkedAt = (this.d.now ?? Date.now)();
        // A click may have started a download meanwhile: the check never overwrites that.
        if (this.state.state !== 'idle' && this.state.state !== 'available' && this.state.state !== 'error') return;
        const next = isNewer(latest, this.d.version) ? 'available' : 'idle';
        this.release = next === 'available' ? release : null;
        const way = this.release ? this.blocked(this.release) : null;
        const reason = way && 'reason' in way ? way.reason : null;
        if (next !== this.state.state || latest !== this.state.latest || reason !== this.state.error)
          this.set({ state: next, latest: next === 'available' ? latest : null, error: reason, next: reason ? 'download' : undefined });
      })().finally(() => {
        this.checking = null;
      });
    }
    await this.checking;
    return this.state;
  }

  /** The menu's "Check for Updates…": always asks GitHub (skips the cache) through the same path as `check`, then says what happened. */
  async checkNow(): Promise<ManualCheckResult> {
    if (!this.d.packaged) return { kind: 'dev' };
    const busy = () => this.state.state === 'downloading' || this.state.state === 'ready';
    if (busy()) return { kind: 'busy' };
    await this.check(true);
    if (busy()) return { kind: 'busy' };
    const o = this.lastOutcome;
    if (o.kind !== 'release') return { kind: 'failed', reason: t(FAIL_KEYS[o.kind]) };
    const { state, latest, next, error } = this.state;
    if (state === 'available' && latest) return { kind: 'available', current: this.d.version, latest, ...(next ? { next, reason: error ?? '' } : {}) };
    return { kind: 'upToDate', current: this.d.version };
  }

  /** The "Update app" button: stage, then ask to quit. When already staged, only asks to quit again. */
  async update(): Promise<void> {
    if (!this.d.packaged) return;
    const s = this.state;
    if (s.state === 'ready' && this.staged) {
      await this.quitFromButton();
      return;
    }
    const release = this.release;
    if ((s.state !== 'available' && s.state !== 'error') || !release) return;
    const way = this.blocked(release);
    if ('reason' in way) {
      this.set({ state: 'available', error: way.reason, next: 'download' });
      return;
    }
    this.set({ state: 'downloading', error: null, next: undefined });
    const r = await stageUpdate(release as InstallableRelease, way.app, { runner: this.d.runner ?? run, hop: this.d.hop, fsx: this.d.stageFs, tmpRoot: this.d.tmpRoot });
    if (!r.ok) {
      this.set({ state: 'error', error: r.error });
      return;
    }
    this.staged = r.staged;
    this.set({ state: 'ready', error: null });
    await this.quitFromButton();
  }

  /**
   * Asks to quit the usual way. `relaunch` is set first: the exit (and so `installAtExit`) runs inside the quit, before it
   * resolves. When the quit did not go through (cancelled, or queued with "Wait"), a later plain quit still installs the
   * staged update but does not relaunch.
   */
  private async quitFromButton(): Promise<void> {
    this.relaunch = true;
    let quitting = false;
    try {
      quitting = await this.d.requestQuit();
    } finally {
      if (!quitting) this.relaunch = false;
    }
  }

  /** Called right before the app exits. Installs a staged update with the detached helper; `shutdown` (macOS going down) installs nothing. */
  installAtExit(shutdown: boolean, restart = false): boolean {
    if (!this.staged || this.started || shutdown) return false;
    this.started = true;
    const staged = this.staged;
    try {
      const script = path.join(staged.tmpDir, 'install.sh');
      fs.writeFileSync(script, INSTALL_SCRIPT, { mode: 0o700 });
      const args = helperArgs(script, this.d.pid, staged, this.relaunch || restart);
      (this.d.spawner ?? defaultSpawner)('/bin/sh', args);
      return true;
    } catch (err) {
      console.warn('app update: could not start the installer', err);
      return false;
    }
  }
}

/** Starts the install helper and lets it run on its own. A start that fails is only logged. */
export function defaultSpawner(cmd: string, args: string[]): void {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.on('error', (err) => console.warn('app update: could not start the installer', err));
  child.unref();
}
