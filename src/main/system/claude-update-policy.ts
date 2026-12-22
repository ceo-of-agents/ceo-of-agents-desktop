// What limits Claude Code updates on this computer. Only these keys are read, from the user's Claude Code settings file and
// the managed settings of the machine: `autoUpdatesChannel`, `minimumVersion`, `requiredMaximumVersion` (managed only) and
// `env.DISABLE_UPDATES`; plus DISABLE_UPDATES of the app's own environment. DISABLE_AUTOUPDATER is ignored on purpose: a
// manual update still works with it. A policy set centrally on claude.ai cannot be seen from here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClaudeUpdateChannel } from '../../shared/claude-update';
import { userSettingsFile } from '../settings';
import { run, type Runner } from './exec';
import { compareVersions } from './version';

export interface ClaudeUpdatePolicy {
  disabled: boolean;
  channel: ClaudeUpdateChannel;
  /** The highest `minimumVersion` of any source. */
  minimumVersion: string | null;
  /** The lowest managed `requiredMaximumVersion` (inclusive). */
  maximumVersion: string | null;
}

export interface PolicyDeps {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  username?: string;
  /** Folder of managed-settings.json and managed-settings.d. */
  managedDir?: string;
  /** macOS managed preference files, the lower precedence first. */
  plists?: string[];
  runner?: Runner;
}

type Doc = Record<string, unknown>;
const VERSION = /^\d+\.\d+\.\d+$/;
const TRUTHY = ['1', 'true', 'yes', 'on'];
const PLIST = 'com.anthropic.claudecode.plist';

const truthy = (v: unknown): boolean => v === true || v === 1 || (typeof v === 'string' && TRUTHY.includes(v.trim().toLowerCase()));
const asDoc = (v: unknown): Doc | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Doc) : null);

function parseDoc(text: string): Doc | null {
  try {
    return asDoc(JSON.parse(text));
  } catch {
    return null;
  }
}

function readDoc(file: string): Doc | null {
  try {
    return parseDoc(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function defaultManagedDir(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode';
  if (platform === 'win32') return 'C:\\Program Files\\ClaudeCode';
  return '/etc/claude-code';
}

function defaultPlists(username: string): string[] {
  return [`/Library/Managed Preferences/${PLIST}`, `/Library/Managed Preferences/${username}/${PLIST}`];
}

function currentUser(): string {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

/** The managed documents of this computer, the lower precedence first. */
async function managedDocs(d: PolicyDeps, platform: NodeJS.Platform): Promise<Doc[]> {
  const dir = d.managedDir ?? defaultManagedDir(platform);
  const files = [path.join(dir, 'managed-settings.json')];
  const dropIns = path.join(dir, 'managed-settings.d');
  try {
    for (const name of fs.readdirSync(dropIns).sort()) if (name.endsWith('.json') && !name.startsWith('.')) files.push(path.join(dropIns, name));
  } catch {
    // no drop-ins
  }
  const docs = files.map(readDoc);
  const runner = d.runner ?? run;
  try {
    if (platform === 'darwin') {
      for (const plist of d.plists ?? defaultPlists(d.username ?? currentUser())) {
        if (!fs.existsSync(plist)) continue;
        const r = await runner('plutil', ['-convert', 'json', '-o', '-', plist], { timeoutMs: 5000 });
        if (r.code === 0 && !r.error) docs.push(parseDoc(r.stdout));
      }
    } else if (platform === 'win32') {
      const r = await runner('reg', ['query', 'HKLM\\SOFTWARE\\Policies\\ClaudeCode', '/v', 'Settings'], { timeoutMs: 5000 });
      const value = r.code === 0 && !r.error ? /^\s*Settings\s+REG_(?:EXPAND_)?SZ\s+([\s\S]*)$/m.exec(r.stdout)?.[1] : undefined;
      if (value) docs.push(parseDoc(value.trim()));
    }
  } catch {
    // unreadable: no limit
  }
  return docs.filter((x): x is Doc => x !== null);
}

const versionOf = (doc: Doc, key: string): string | null => {
  const v = doc[key];
  return typeof v === 'string' && VERSION.test(v) ? v : null;
};
const channelOf = (doc: Doc | null): ClaudeUpdateChannel | null => (doc?.autoUpdatesChannel === 'latest' || doc?.autoUpdatesChannel === 'stable' ? doc.autoUpdatesChannel : null);

/** Never throws: a missing or unreadable source sets no limit. */
export async function readUpdatePolicy(d: PolicyDeps = {}): Promise<ClaudeUpdatePolicy> {
  const env = d.env ?? process.env;
  const platform = d.platform ?? process.platform;
  const user = readDoc(userSettingsFile(env, d.home ?? os.homedir()));
  const managed = await managedDocs(d, platform);
  const all = user ? [user, ...managed] : managed;
  const pickVersion = (docs: Doc[], key: string, side: 1 | -1): string | null =>
    docs.reduce<string | null>((best, doc) => {
      const v = versionOf(doc, key);
      return v && (!best || compareVersions(v, best) === side) ? v : best;
    }, null);
  return {
    disabled: truthy(env.DISABLE_UPDATES) || all.some((doc) => truthy(asDoc(doc.env)?.DISABLE_UPDATES)),
    channel: managed.reduce<ClaudeUpdateChannel | null>((c, doc) => channelOf(doc) ?? c, null) ?? channelOf(user) ?? 'latest',
    minimumVersion: pickVersion(all, 'minimumVersion', 1),
    maximumVersion: pickVersion(managed, 'requiredMaximumVersion', -1),
  };
}
