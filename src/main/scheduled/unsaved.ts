// Saving in the org what Claude has confirmed: the record (its approval too), and the approval of a new time. Only writes: no process, nothing
// repeated on Claude. A reading that no longer shows that state or time drops it first (`readings.ts`).
import { localTimeZone } from '../../shared/format';
import { approvedFile, putApproval } from './approved';
import type { Context } from './readings';
import { APPROVAL_IN_APP, readRecords, setRecordState } from './record';

/** True when nothing of the task is left to save. */
export function saveUnsaved(dataDir: string, orgId: string, hq: string | null, context: Context, id: string): boolean {
  const action = context.actions.get(id);
  const unsaved = action?.unsaved;
  if (!action || !unsaved) return true;
  let ok = hq !== null;
  if (unsaved.time) {
    // `time` stays on the action until its approval is written.
    const approval = context.approvals.get(id);
    if (action.time && approval && approval.account === action.account) {
      const { cron: _cron, once: _once, ...rest } = approval;
      const { zone: _zone, ...time } = action.time;
      const next = { ...rest, ...time };
      if (putApproval(approvedFile(dataDir, orgId), id, next)) context.approvals.set(id, next);
      else ok = false;
    }
  }
  if (ok) {
    const time = unsaved.when === undefined ? {} : { when: unsaved.when, timezone: localTimeZone() };
    const { withdrawn, approved, over } = unsaved;
    // A new approval never takes the place of a withdrawal made after it.
    const now = approved ? readRecords(hq!).tasks.find((t) => t.id === id)?.withdrawn : undefined;
    const approval = withdrawn ? { approval: `withdrawn ${withdrawn}` } : approved && (now === undefined || now === over) ? { approved, approval: APPROVAL_IN_APP } : {};
    ok = setRecordState(hq!, action.slug, { id, ...(unsaved.status ? { status: unsaved.status } : {}), ...time, ...approval });
  }
  if (ok) {
    const { unsaved: _saved, time, ...rest } = action;
    if (context.keep({ ...rest, ...(unsaved.time || !time ? {} : { time }) })) return true;
  }
  context.keep(action);
  return false;
}
