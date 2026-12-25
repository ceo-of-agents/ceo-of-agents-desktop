// "Bring your skills" on the done screen of "Create a new org": optional, nothing is connected until the user chooses.
// The section itself is the design system's (inside `CreateOrgDone`); this hook feeds it and holds the import dialogs.
import type { ReactNode } from 'react';
import type { CreateOrgDoneProps } from '@ceo-of-agents/design-system';
import { t } from '../../shared/strings';
import { SkillImportDialogs, useSkillImport } from '../skills/useSkillImport';
import { blocksConnect, type Notify } from '../skills/skills-logic';
import type { SkillsData } from '../skills/useSkillsData';

export interface BringSkillsProps {
  data: SkillsData;
  onNotify: Notify;
  /** Adds the new org to the app (once) so the connect dialog can offer its roles; false when that failed. */
  beforeConnect(): Promise<boolean>;
  /** The new org's id in the app once it has been added (null before); connections are matched against it. */
  orgId?: string | null;
}

/** What the done screen needs: the section's data for `CreateOrgDone`, and the import dialogs to draw next to it. */
export interface BringSkills {
  skills: Pick<CreateOrgDoneProps, 'skills'>['skills'];
  dialogs: ReactNode;
}

export function useBringSkills({ data, onNotify, beforeConnect, orgId = null }: BringSkillsProps): BringSkills {
  const imp = useSkillImport(data, onNotify, beforeConnect);
  // Skills synced from the user's account are already their personal skills: they are not copied, only offered for connecting.
  // Only those not yet connected to a role of this new org are offered; connections to other orgs do not count.
  const account = data.items.filter((i) => i.source.kind === 'personal' && !(orgId && i.connections.some((c) => c.orgId === orgId)));
  // A skill that still needs a check cannot be copied into an org (the connect dialog would refuse it, and the check is run from the
  // Skills view), so it is not queued: it is only mentioned.
  const ready = account.filter((i) => !blocksConnect(i));
  const needCheck = account.length - ready.length;
  const skills = {
    title: t('createOrg.done.skills.heading'),
    hint: t('createOrg.done.skills.hint'),
    importFolderLabel: t('createOrg.done.skills.folder'),
    importLinkLabel: t('createOrg.done.skills.link'),
    accountLine: ready.length > 0 ? (ready.length === 1 ? t('createOrg.done.skills.account.one') : t('createOrg.done.skills.account.many', { count: ready.length })) : undefined,
    connectLabel: ready.length > 0 ? t('createOrg.done.skills.connect') : undefined,
    checkLine: needCheck > 0 ? (needCheck === 1 ? t('createOrg.done.skills.needCheck.one', { skills: t('sidebar.skills') }) : t('createOrg.done.skills.needCheck.many', { count: needCheck, skills: t('sidebar.skills') })) : undefined,
    onImportFolder: () => void imp.importFolder(),
    onImportLink: imp.openLink,
    onConnect: () => void imp.startConnectKeys(ready.map((i) => i.key)),
  };
  const dialogs = <SkillImportDialogs imp={imp} data={data} onNotify={onNotify} onCreateOrg={() => undefined} />;
  return { skills, dialogs };
}
