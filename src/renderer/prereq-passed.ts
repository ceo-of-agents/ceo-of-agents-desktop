// "This org's checks passed once": the Get ready screen is for an org whose checks never passed. After that, a failing
// check shows a banner over the normal view instead. Remembered per org in localStorage (as the side panel's hidden state is),
// so it survives restarts and needs no new IPC or settings key. Pure: tested in test/renderer/prereq-passed.test.ts.
import type { OrgId } from '../shared/types';
import type { KeyValueStorage } from './logic';

export const prereqPassedKey = (orgId: OrgId): string => `coa.prereqPassed.${orgId}`;

/** True when the org's checks passed at least once. Missing or bad data means never. */
export function loadPrereqPassed(storage: KeyValueStorage, orgId: OrgId): boolean {
  try {
    return storage.getItem(prereqPassedKey(orgId)) === '1';
  } catch {
    return false;
  }
}

export function savePrereqPassed(storage: KeyValueStorage, orgId: OrgId): void {
  try {
    storage.setItem(prereqPassedKey(orgId), '1');
  } catch {
    // storage full or blocked: the org just shows Get ready again if a check fails
  }
}

/** The full Get ready screen replaces the org only while a check fails and the checks never passed for this org. */
export const showGetReady = (blocking: boolean, passedBefore: boolean): boolean => blocking && !passedBefore;

/** The banner over the normal view: a check fails in an org whose checks passed before. */
export const showPrereqBanner = (blocking: boolean, passedBefore: boolean): boolean => blocking && passedBefore;

/** A failing Python pauses nothing, so it is a banner over the org whether or not the checks ever passed. */
export const showPythonBanner = (failing: boolean, getReady: boolean): boolean => failing && !getReady;
