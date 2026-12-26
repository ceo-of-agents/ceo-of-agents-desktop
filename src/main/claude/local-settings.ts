import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_AI_NAME } from '../../shared/connector-spec';
import { t } from '../../shared/strings';

export type JsonObject = Record<string, unknown>;

export function asObject(v: unknown): JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as JsonObject) : {};
}

/** Reads a JSON object from a file. Returns {} when the file is missing or is not a JSON object. */
export function readJsonObject(file: string): JsonObject {
  try {
    return asObject(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return {};
  }
}

export function hqLocalSettingsFile(hqPath: string): string {
  return path.join(hqPath, '.claude', 'settings.local.json');
}

export function hqSettingsFile(hqPath: string): string {
  return path.join(hqPath, '.claude', 'settings.json');
}

/** Writes a file atomically (temp file in the same folder, then rename). */
export function writeFileAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/**
 * Edits <hq>/.claude/settings.local.json by merging: reads the file, lets `mutate` change the object
 * (return false for "nothing changed": then nothing is written), and writes it back atomically.
 * Every key `mutate` does not touch is kept. Only a missing or blank file starts empty: one that exists but cannot be read, is not
 * valid JSON or does not hold a JSON object is left alone (throws).
 */
export function updateHqLocalSettings(hqPath: string, mutate: (data: JsonObject) => boolean | void): void {
  const file = hqLocalSettingsFile(hqPath);
  let data: JsonObject = {};
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    // Any other error means there may be a file: the rename in writeFileAtomic would replace it even without permission on it.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(t('settings.error.localUnreadable'));
  }
  if (text.trim() !== '') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(t('settings.error.localInvalid'));
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(t('settings.error.localInvalid'));
    data = parsed as JsonObject;
  }
  if (mutate(data) === false) return;
  writeFileAtomic(file, JSON.stringify(data, null, 2) + '\n');
}

/**
 * The claude.ai connectors turned off for this org: the `serverName` of every `{ serverName }` entry of `deniedMcpServers` in the hq's
 * git-ignored settings.local.json that is a claude.ai name (`claude.ai <display name>`). Names only; never throws.
 */
export function readClaudeAiTurnedOff(hqPath: string): string[] {
  const list = readJsonObject(hqLocalSettingsFile(hqPath)).deniedMcpServers;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const e of list) {
    const n = asObject(e).serverName;
    if (typeof n === 'string' && CLAUDE_AI_NAME.test(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * Edits `deniedMcpServers` for one claude.ai name (see `updateHqLocalSettings`). Off: adds `{ serverName }` when missing. On: removes only
 * the entries whose exact shape is `{ serverName: name }`, and the key itself only when that leaves it empty. Every other entry and key is kept.
 * Returns false when nothing changes; throws when `deniedMcpServers` exists but is not a list (nothing is written then).
 */
export function mutateClaudeAiOff(data: JsonObject, name: string, off: boolean): boolean {
  const cur = data.deniedMcpServers;
  if (cur !== undefined && !Array.isArray(cur)) throw new Error(t('settings.error.deniedNotList'));
  const list: unknown[] = Array.isArray(cur) ? cur : [];
  const isOurs = (e: unknown): boolean => {
    const o = asObject(e);
    const keys = Object.keys(o);
    return keys.length === 1 && keys[0] === 'serverName' && o.serverName === name;
  };
  if (off) {
    if (list.some((e) => asObject(e).serverName === name)) return false;
    data.deniedMcpServers = [...list, { serverName: name }];
    return true;
  }
  if (!list.some(isOurs)) return false;
  const rest = list.filter((e) => !isOurs(e));
  if (rest.length === 0) delete data.deniedMcpServers;
  else data.deniedMcpServers = rest;
  return true;
}
