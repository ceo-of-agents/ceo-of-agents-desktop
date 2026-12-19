// The held department rows (see side-departments.ts) as App hands them to the side panel once an org is resolved.
import type { DepartmentsShown } from '../../src/renderer/side-departments';
import type { ResolvedLook } from '../../src/shared/looks';
import type { Department } from '../../src/shared/types';

export const heldOf = (orgId: string, departments: Department[], looks: Record<string, ResolvedLook | null> = {}): DepartmentsShown => ({ orgId, departments, looks, pictures: {} });
