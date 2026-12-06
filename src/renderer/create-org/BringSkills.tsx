// "Bring your skills" on the done screen of "Create a new org": optional, nothing is connected until the user chooses.
import { t } from '../../shared/strings';
import { FolderOpen, Link } from '../icons';
import { SkillImportDialogs, useSkillImport } from '../skills/useSkillImport';
import type { Notify } from '../skills/skills-logic';
import type { SkillsData } from '../skills/useSkillsData';
import { Button } from '../ui/Button';

export interface BringSkillsProps {
  data: SkillsData;
  onNotify: Notify;
  /** Adds the new org to the app (once) so the connect dialog can offer its roles; false when that failed. */
  beforeConnect(): Promise<boolean>;
  /** The new org's id in the app once it has been added (null before); connections are matched against it. */
  orgId?: string | null;
}

export function BringSkills({ data, onNotify, beforeConnect, orgId = null }: BringSkillsProps) {
  const imp = useSkillImport(data, onNotify, beforeConnect);
  // Skills synced from the user's account are already their personal skills: they are not copied, only offered for connecting.
  // Only those not yet connected to a role of this new org are offered; connections to other orgs do not count.
  const account = data.items.filter((i) => i.source.kind === 'personal' && !(orgId && i.connections.some((c) => c.orgId === orgId)));
  return (
    <section className="co-skills" aria-labelledby="co-skills-title">
      <h3 className="co-skills-title" id="co-skills-title">
        {t('createOrg.done.skills.heading')}
      </h3>
      <p className="muted">{t('createOrg.done.skills.hint')}</p>
      <div className="co-run-actions">
        <Button icon={<FolderOpen size={14} />} onClick={() => void imp.importFolder()}>
          {t('createOrg.done.skills.folder')}
        </Button>
        <Button icon={<Link size={14} />} onClick={imp.openLink}>
          {t('createOrg.done.skills.link')}
        </Button>
      </div>
      {account.length > 0 && (
        <div className="co-skills-account">
          <span>{account.length === 1 ? t('createOrg.done.skills.account.one') : t('createOrg.done.skills.account.many', { count: account.length })}</span>
          <Button onClick={() => void imp.startConnectKeys(account.map((i) => i.key))}>{t('createOrg.done.skills.connect')}</Button>
        </div>
      )}
      <SkillImportDialogs imp={imp} data={data} onNotify={onNotify} onCreateOrg={() => undefined} />
    </section>
  );
}
