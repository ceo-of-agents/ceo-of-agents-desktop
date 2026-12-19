// Step 13 (spec section 7): where the hq lives. The folder must be empty (only .git or .claude/settings.json inside); the app never overwrites.
import { WizardFolder } from '@ceo-of-agents/design-system';
import type { SetupFolderPick } from '../../shared/setup';
import { t } from '../../shared/strings';
import { shortList } from '../create-org-flow';
import { Notice } from './fields';

export function FolderStep({ pick, error, reposGiven, onChoose }: { pick: SetupFolderPick | null; error: string | null; reposGiven: boolean; onChoose(): void }) {
  const { shown, more } = shortList(pick?.entries ?? []);
  const dsStore = pick && !pick.ok && pick.entries.some((e) => e === '.DS_Store' || e.endsWith('/.DS_Store'));
  const problem = pick && !pick.ok ? `${t(pick.symlink ? 'createOrg.symlink' : 'createOrg.notEmpty')}${dsStore ? ` ${t('createOrg.dsStore')}` : ''}` : error;
  return (
    <>
      <div id="co-folder" data-invalid={pick && !pick.ok ? 'true' : undefined}>
        <WizardFolder
          text={t('createOrg.folderText')}
          chooseLabel={t('createOrg.folderButton')}
          changeLabel={t('createOrg.change')}
          onChoose={onChoose}
          path={pick?.path}
          pathLabel={t('createOrg.folderLabel')}
          error={problem ?? undefined}
          entries={pick && !pick.ok ? shown : undefined}
          moreLabel={more > 0 ? t('createOrg.moreEntries', { n: more }) : undefined}
        />
      </div>
      {reposGiven && <Notice>{t('createOrg.n.reposFolder')}</Notice>}
    </>
  );
}
