// Copying a plugin skill into an org (spec 6.1, engineering test T6). In a copy under `.claude/skills/` Claude Code fills in
// `${CLAUDE_SKILL_DIR}` but leaves `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}` as text, and relative paths resolve from the
// project, not the skill folder. So on copy:
//   1. `${CLAUDE_PLUGIN_ROOT}/skills/<name>` becomes `${CLAUDE_SKILL_DIR}` (every text file);
//   2. a bare relative path to a file that exists in the skill folder, inside a code span or a fenced code block of a Markdown file
//      (`bash scripts/run.sh`), becomes `${CLAUDE_SKILL_DIR}/scripts/run.sh`;
//   3. any `${CLAUDE_PLUGIN_ROOT}` left (a path outside `skills/<name>/`) or any `${CLAUDE_PLUGIN_DATA}` marks the copy
//      `needsPluginFiles` ("Needs plugin files": it still works as text, the steps that use those files will fail).
// The same rewrite is applied to the base and to the current original before fingerprinting them for a comparison, so a rewritten
// copy counts as "Same as the original".
import { fingerprintFiles } from './fingerprint';
import { looksBinary } from './safe-fs';

const SKILL_DIR = '${CLAUDE_SKILL_DIR}';
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface RewriteResult {
  text: string;
  /** Still uses `${CLAUDE_PLUGIN_ROOT}` outside `skills/<name>/` or `${CLAUDE_PLUGIN_DATA}`. */
  needsPluginFiles: boolean;
}

/** True when a text still uses `${CLAUDE_PLUGIN_ROOT}` or `${CLAUDE_PLUGIN_DATA}` (after a rewrite: files that are not in the skill folder). */
export const usesPluginFiles = (text: string): boolean => /\$\{?CLAUDE_PLUGIN_(ROOT|DATA)\}?/.test(text);

const isMarkdown = (rel: string): boolean => /\.(md|markdown)$/i.test(rel);

/** Rewrites bare relative paths of `files` inside the code of one Markdown text. */
function rewriteCodePaths(text: string, files: readonly string[]): string {
  const known = files.filter((f) => f !== 'SKILL.md').sort((a, b) => b.length - a.length);
  if (known.length === 0) return text;
  const alt = known.map(escapeRe).join('|');
  // Not preceded by a path character, `$`, `}` (an existing variable) or `.` + `/` is accepted as the optional ./ prefix; not followed by a path character.
  const re = new RegExp(`(?<![\\w./$}~-])(?:\\./)?(${alt})(?![\\w/-]|\\.\\w)`, 'g');
  const sub = (code: string): string => code.replace(re, (_m, p: string) => `${SKILL_DIR}/${p}`);

  const lines = text.split('\n');
  let fence: { ch: string; len: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len && line.slice(m[0].length).trim() === '') fence = null;
      else lines[i] = sub(line);
      continue;
    }
    if (m) {
      fence = { ch: m[1][0], len: m[1].length };
      continue;
    }
    lines[i] = line.replace(/(`+)(?!`)([^`\n]|[^`\n][^\n]*?[^`\n])\1(?!`)/g, (_all, ticks: string, inner: string) => `${ticks}${sub(inner)}${ticks}`);
  }
  return lines.join('\n');
}

/**
 * The rewrite of one text file of the skill `skillName`. `files` are the relative paths of the whole skill folder (to know which bare
 * paths are the skill's own files).
 */
export function rewritePluginText(text: string, relPath: string, skillName: string, files: readonly string[]): RewriteResult {
  let out = text.replace(new RegExp(`\\$\\{CLAUDE_PLUGIN_ROOT\\}/skills/${escapeRe(skillName)}(?![A-Za-z0-9_.-])`, 'g'), SKILL_DIR);
  if (isMarkdown(relPath)) out = rewriteCodePaths(out, files);
  return { text: out, needsPluginFiles: usesPluginFiles(out) };
}

/** Rewrites the bytes of one file when it is text that survives a UTF-8 round trip (binary and other encodings are left as they are). */
export function rewriteBytes(relPath: string, bytes: Buffer, skillName: string, files: readonly string[]): { bytes: Buffer; needsPluginFiles: boolean } {
  if (looksBinary(bytes)) return { bytes, needsPluginFiles: false };
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) return { bytes, needsPluginFiles: false };
  const r = rewritePluginText(text, relPath, skillName, files);
  return { bytes: r.text === text ? bytes : Buffer.from(r.text, 'utf8'), needsPluginFiles: r.needsPluginFiles };
}

/** The same rewrite for a whole folder held in memory. */
export function rewritePluginFiles(files: ReadonlyArray<{ path: string; bytes: Buffer }>, skillName: string): { files: Array<{ path: string; bytes: Buffer }>; needsPluginFiles: boolean } {
  const paths = files.map((f) => f.path);
  let needs = false;
  const out = files.map((f) => {
    const r = rewriteBytes(f.path, f.bytes, skillName, paths);
    if (r.needsPluginFiles) needs = true;
    return { path: f.path, bytes: r.bytes };
  });
  return { files: out, needsPluginFiles: needs };
}

/** Fingerprint of a plugin skill folder after the rewrite (what the base holds when the copy was made from it). */
export function rewrittenFingerprint(files: ReadonlyArray<{ path: string; bytes: Buffer }>, skillName: string): string {
  return fingerprintFiles(rewritePluginFiles(files, skillName).files);
}
