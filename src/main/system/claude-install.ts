// Installs Claude Code the way its official install script does, without running a downloaded script: version and
// manifest from downloads.claude.ai, the binary checked (size, SHA-256, publisher's code signature) and only then run with
// `install <that version>`, which puts it in ~/.local/bin. Never a channel word (it would overwrite the person's channel)
// and never a plain `install`.
import fs from 'node:fs';
import path from 'node:path';
import { SUPPORTED_CLAUDE } from '../config';
import { t } from '../../shared/strings';
import { NATIVE_RELEASES_URL } from './claude-latest';
import { downloadFailed, FixFailure, type FixContext } from './fix-context';
import { updateCommandFor, type ClaudeUpdateChannel } from '../../shared/claude-update';
import type { ClaudeStatus } from '../../shared/types';
import { compareVersions, inRange } from './version';
import { downloadToFile, readSmall, type DownloadFailureCode } from './verified-download';

export const CLAUDE_HOSTS = ['downloads.claude.ai'] as const;
/** Anthropic's Apple team and the binary's identifier. */
export const MAC_REQUIREMENT = 'anchor apple generic and certificate leaf[subject.OU] = "Q6L2SF6YDW" and identifier "com.anthropic.claude-code"';
/** The name on the certificate that signs the Windows build. */
export const WINDOWS_SIGNER = 'Anthropic, PBC';
export const VERIFY_FILE_ENV = 'COA_VERIFY_FILE';
/** Fixed text: the file's path goes in the environment, never in here. */
export const POWERSHELL_VERIFY = `$s = Get-AuthenticodeSignature -LiteralPath $env:${VERIFY_FILE_ENV}; "$($s.Status)"; "$($s.SignerCertificate.GetNameInfo('SimpleName', $false))"`;

const VERSION = /^\d+\.\d+\.\d+$/;
const VERSION_MAX_BYTES = 64 * 1024;
const MANIFEST_MAX_BYTES = 256 * 1024;
const BINARY_MAX_BYTES = 1536 * 1024 * 1024;
const OUTPUT_DETAIL_MAX = 500;

/** The answers of a service that is not offered here: the person can also see where Claude is available. */
const NOT_SERVED: readonly DownloadFailureCode[] = ['forbidden', 'notFound'];

const unavailable = (next: 'retry' | 'seeCountries', detail: string): FixFailure => new FixFailure(t('prereqFix.claude.unavailable'), next, detail);

async function fetched<T>(read: () => Promise<T>, notServed = NOT_SERVED): Promise<T> {
  try {
    return await read();
  } catch (e) {
    throw downloadFailed(e, (d) => unavailable(notServed.includes(d.code) ? 'seeCountries' : 'retry', d.message));
  }
}

const small = (x: FixContext, url: string, maxBytes: number): Promise<string> => readSmall(url, { hosts: CLAUDE_HOSTS, signal: x.signal, hop: x.hop, stallMs: x.stallMs, maxBytes });

async function version(x: FixContext, channel: ClaudeUpdateChannel): Promise<string> {
  // An answer too long to be a version is not a version either.
  const body = (await fetched(() => small(x, `${NATIVE_RELEASES_URL}/${channel}`, VERSION_MAX_BYTES), [...NOT_SERVED, 'tooLarge'])).trim();
  if (!VERSION.test(body)) throw unavailable('seeCountries', 'the answer was not a version');
  return body;
}

/** A copy the app cannot update itself (Homebrew, npm, WinGet): installing puts the native one beside it. */
const native = (c: ClaudeStatus): boolean => updateCommandFor(c.path, c.realPath).native;

const supported = (v: string): boolean => inRange(v, SUPPORTED_CLAUDE.min, SUPPORTED_CLAUDE.maxExclusive);

/** The version of the person's channel if this app runs it, else the other channel's. */
async function choose(x: FixContext, channel: ClaudeUpdateChannel): Promise<string> {
  const other: ClaudeUpdateChannel = channel === 'latest' ? 'stable' : 'latest';
  const first = await version(x, channel);
  if (supported(first)) return first;
  x.ensureAlive();
  const second = await version(x, other);
  if (supported(second)) return second;
  throw new FixFailure(t('prereqFix.claude.appTooOld'), 'updateApp', `${channel} ${first}, ${other} ${second}`);
}

async function manifestEntry(x: FixContext, v: string, platform: string): Promise<{ checksum: string; size: number }> {
  const body = await fetched(() => small(x, `${NATIVE_RELEASES_URL}/${v}/manifest.json`, MANIFEST_MAX_BYTES));
  let entry: { checksum?: unknown; size?: unknown } | undefined;
  try {
    entry = (JSON.parse(body) as { platforms?: Record<string, { checksum?: unknown; size?: unknown }> } | null)?.platforms?.[platform];
  } catch {
    throw unavailable('retry', 'the manifest could not be read');
  }
  const { checksum, size } = entry ?? {};
  if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum) || typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > BINARY_MAX_BYTES) {
    throw unavailable('retry', `the manifest has no valid entry for ${platform}`);
  }
  return { checksum, size };
}

/** True only for a file its publisher signed. */
async function signedByPublisher(x: FixContext, file: string): Promise<string | null> {
  if (x.platform === 'darwin') {
    const r = await x.runner('/usr/bin/codesign', ['--verify', '--strict', `-R=${MAC_REQUIREMENT}`, file], { timeoutMs: 120_000 });
    return r.code === 0 && !r.error ? null : r.stderr.trim() || r.error || `codesign exit ${r.code}`;
  }
  const env: NodeJS.ProcessEnv = { ...x.env(), [VERIFY_FILE_ENV]: file };
  // A module path inherited from a newer PowerShell stops Windows PowerShell from loading the signature module.
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const powershell = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = await x.runner(powershell, ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_VERIFY], { env, timeoutMs: 120_000 });
  const [status, signer] = r.stdout.split(/\r?\n/).map((l) => l.trim());
  if (r.code === 0 && !r.error && status === 'Valid' && signer === WINDOWS_SIGNER) return null;
  return `signature ${status || r.error || r.stderr.trim() || 'unreadable'}${signer ? `, ${signer}` : ''}`;
}

export async function installClaude(x: FixContext): Promise<void> {
  if (x.platform !== 'darwin' && x.platform !== 'win32') throw new FixFailure(t('prereqFix.unsupportedComputer'));
  const before = await x.refresh();
  x.ensureAlive();
  // A native copy that works is left alone. Any other copy that works is replaced on the click: the app cannot update it.
  const working = before.claude.found && before.claude.supported ? before.claude : null;
  if (working && native(working)) return;
  // Read also for a first install: the channel and the limits hold there too. `disabled` is DISABLE_UPDATES only (with it
  // the installer ends well without installing); DISABLE_AUTOUPDATER does not set it.
  const policy = await x.policy();
  x.ensureAlive();
  if (policy.disabled) throw new FixFailure(t('claudeUpdate.disabled'));
  const chosen = await choose(x, policy.channel);
  x.ensureAlive();
  const tooNew = policy.maximumVersion && compareVersions(chosen, policy.maximumVersion) > 0;
  const tooOld = policy.minimumVersion && compareVersions(chosen, policy.minimumVersion) < 0;
  if (tooNew || tooOld) throw new FixFailure(t('claudeUpdate.limited', { latest: chosen }));
  // Never a downgrade of a copy that works.
  if (working?.version && compareVersions(chosen, working.version) < 0) throw new FixFailure(t('prereqFix.claude.notNewer', { version: working.version }));

  const platform = `${x.platform}-${x.arm ? 'arm64' : 'x64'}`;
  const entry = await manifestEntry(x, chosen, platform);
  x.ensureAlive();
  const name = x.platform === 'win32' ? 'claude.exe' : 'claude';
  const folder = x.folder();
  const file = path.join(folder, name);
  x.set({ phase: 'downloading', received: 0, total: entry.size, canCancel: true });
  await fetched(() =>
    downloadToFile(`${NATIVE_RELEASES_URL}/${chosen}/${platform}/${name}`, {
      hosts: CLAUDE_HOSTS,
      signal: x.signal,
      hop: x.hop,
      stallMs: x.stallMs,
      file,
      size: entry.size,
      sha256: entry.checksum,
      onProgress: (n) => x.progress(n, entry.size),
    }),
  );
  x.ensureAlive();

  x.set({ phase: 'checking', canCancel: true });
  const problem = await signedByPublisher(x, file);
  if (problem !== null) {
    await fs.promises.rm(file, { force: true }).catch(() => undefined);
    throw new FixFailure(t('prereqFix.claude.publisher'), 'retry', problem);
  }
  x.ensureAlive();

  x.set({ phase: 'installing', canCancel: false });
  if (x.platform === 'darwin') await fs.promises.chmod(file, 0o700);
  x.ensureAlive();
  x.startInstaller(file, ['install', chosen], { cwd: folder, env: x.env(), windowsHide: true, output: true });
  await finishClaude(x);
}

/** Waits for the installer that is running, then checks what is there. Also where a later run picks it up again. */
export async function finishClaude(x: FixContext): Promise<void> {
  // Only the wait can be stopped: the installer is never killed.
  x.set({ phase: 'installing', canCancel: true });
  const ran = await x.waitInstaller();
  x.ensureAlive();
  if (ran === 'slow') throw new FixFailure(t('prereqFix.claude.stillRunning', { retry: t('prereqFix.tryAgain') }), 'retry');
  const after = await x.refresh();
  // The app looks in the native folder first: anything else found now means the new copy is not in use.
  if (ran.code === 0 && !ran.error && after.claude.found && after.claude.supported && native(after.claude)) return;
  const how = ran.error ?? `exit code ${ran.code}`;
  throw new FixFailure(t('prereqFix.claude.stopped'), 'retry', `${how}\n${ran.output.trim().slice(-OUTPUT_DETAIL_MAX)}`.trim());
}
