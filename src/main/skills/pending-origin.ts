// The origin of a skill waiting to be added to the account: what the check rules (R1 to R3) see and what the origin record of an org
// copy carries. Without a record (a skill the app prepared itself) it is the account's own skill name, as before.
import type { CheckOrigin } from '../../shared/skills';
import type { OriginKind } from '../../shared/skills-yaml';
import type { PendingMeta } from './records';

export interface PendingOrigin {
  kind: OriginKind;
  /** The reference the origin record and the check records use. */
  ref: string;
  version?: string;
  check: CheckOrigin;
}

export function pendingOrigin(meta: PendingMeta | undefined, name: string): PendingOrigin {
  if (!meta) return { kind: 'personal', ref: `personal/${name}`, check: { kind: 'pending' } };
  const base = meta.version ? { version: meta.version } : {};
  if (meta.kind === 'link') return { kind: 'link', ref: meta.ref, ...base, check: { kind: 'link' } };
  if (meta.kind === 'folder') return { kind: 'folder', ref: meta.ref, check: { kind: 'folder' } };
  return { kind: 'plugin', ref: meta.ref, ...base, check: { kind: 'plugin', plugin: meta.plugin, marketplace: meta.marketplace, official: meta.official === true } };
}
