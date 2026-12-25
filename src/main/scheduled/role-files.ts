// The two files that say how a department works, as a task of its reads them from the org's repository at each run. The
// department is one of the app's own list, never a name from free text: both paths go into the instructions.
import { LOOK_ID_PATTERN } from '../../shared/looks';
import { findAgentFile } from '../skills/org-facts';
import { readHqText } from '../skills/safe-fs';

/** Relative to the org's folder, with `/`. */
export interface RoleFiles {
  agent: string;
  charter: string;
}

const MAX_PART = 100;
/** No space, no line break, no folder, no leading dot: it is written into a rule of the task. */
const AGENT_FILE = /^[A-Za-z0-9_][\w.-]*\.md$/i;
const MAX_BYTES = 256 * 1024;

/** Null unless both files of the department in charge can be read, without a link on the way. Never throws. */
export function roleFilesOf(hq: string, departments: readonly { id: string; agent: string }[], owner: string): RoleFiles | null {
  try {
    const department = departments.find((d) => d.id === owner);
    if (!department || department.id.length > MAX_PART || !LOOK_ID_PATTERN.test(department.id)) return null;
    const file = findAgentFile(hq, department.agent);
    if (file === null || file.length > MAX_PART || !AGENT_FILE.test(file)) return null;
    const agent = ['.claude', 'agents', file];
    const charter = ['departments', department.id, 'charter.md'];
    if (![agent, charter].every((parts) => readHqText(hq, parts, MAX_BYTES).kind === 'ok')) return null;
    return { agent: agent.join('/'), charter: charter.join('/') };
  } catch {
    return null;
  }
}
