// Before a chat is renewed (see `continuation.ts`), the hq may hold record changes nobody has committed yet: the
// session that knows about them is about to be dropped. This finds them and builds the one short turn that asks for them to be saved.
import { run, type Runner } from '../system/exec';

/** The hq folders that hold records. */
export const RECORD_FOLDERS = ['company', 'decisions', 'initiatives', 'streams', 'inbox'] as const;

/** How many paths the save turn names before it says how many more there are. */
export const MAX_LISTED_PATHS = 10;

/** How long the git check may take (ms); a slower check counts as "nothing to save". */
export const CHECK_TIMEOUT_MS = 5000;

/** The changed paths under the record folders (uncommitted, tracked or not), or an empty list when clean, not a git repo, git is missing or the check fails or times out. */
export async function unsavedRecordPaths(hq: string, runner: Runner = run): Promise<string[]> {
  try {
    const r = await runner('git', ['-C', hq, 'status', '--porcelain', '--', ...RECORD_FOLDERS], { timeoutMs: CHECK_TIMEOUT_MS });
    if (r.code !== 0 || r.error) return [];
    return r.stdout
      .split('\n')
      .map((l) => l.slice(3).trim())
      .filter(Boolean)
      .map((p) => (p.includes(' -> ') ? (p.split(' -> ').pop() as string) : p).replace(/^"|"$/g, ''));
  } catch {
    return [];
  }
}

/** The text of the save turn for these paths. */
export function saveTurnText(paths: string[]): string {
  const shown = paths.slice(0, MAX_LISTED_PATHS).join(', ');
  const more = paths.length > MAX_LISTED_PATHS ? `, +${paths.length - MAX_LISTED_PATHS} more` : '';
  return `Before this chat is renewed: unsaved hq record changes exist (${shown}${more}). Record and commit them now, briefly.`;
}

/** The save turn for the hq at `hq`, or null when there is nothing to save. */
export async function saveTurnFor(hq: string, runner: Runner = run): Promise<string | null> {
  const paths = await unsavedRecordPaths(hq, runner);
  return paths.length > 0 ? saveTurnText(paths) : null;
}
