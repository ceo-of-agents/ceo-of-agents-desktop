// The temporary folder Claude Code gives a session, `scratchpad_path` of its init message (#301): pictures in it may be shown too.
// Checked again at each use: the agent can write there, so it could put a link in its place. No Electron.
import fs from 'node:fs';
import path from 'node:path';

export interface SessionFolder {
  path: string;
  sessionId: string;
}

const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CLAUDE_DIR = /^claude(-\d+)?$/;
const SHORT_ID = /^\d{12}$/;

/**
 * The folder as one that may be read from, else null. It ends in `claude[-uid]/<project>/<session id>/scratchpad` or in
 * `claude[-uid]/s/<12 digits>/scratchpad`, with no link in those four names (links above them are fine). Never throws.
 */
export function sessionFolderRoot(f: SessionFolder | null | undefined): { given: string; real: string } | null {
  try {
    if (!f || !path.isAbsolute(f.path) || !SESSION_ID.test(f.sessionId)) return null;
    const given = path.resolve(f.path);
    const last = given.split(path.sep).slice(-4);
    const [top, middle, id, name] = last;
    if (name !== 'scratchpad' || !CLAUDE_DIR.test(top)) return null;
    if (id !== f.sessionId && !(middle === 's' && SHORT_ID.test(id))) return null;
    const real = fs.realpathSync.native(given);
    const base = fs.realpathSync.native(path.resolve(given, '..', '..', '..', '..'));
    // Compared as paths: Windows ignores case.
    if (path.relative(path.join(base, ...last), real) !== '' || !fs.statSync(real).isDirectory()) return null;
    return { given, real };
  } catch {
    return null;
  }
}
