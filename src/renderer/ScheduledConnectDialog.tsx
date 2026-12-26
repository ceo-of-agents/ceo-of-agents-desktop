// Giving an org's scheduled tasks the whole org: what it means, said before it is chosen. The dialog only shows and asks;
// main records the choice, and only while what was shown still holds.
import { useEffect, useState } from 'react';
import { Button, Dialog, FactList, LinkButton, Skeleton, SkeletonGroup } from '@ceo-of-agents/design-system';
import type { ScheduledOrgAccess, ScheduledOrgChoiceResult } from '../shared/scheduled-plan';
import { t } from '../shared/strings';
import type { OrgId } from '../shared/types';
import { api } from './api';

/** Claude's GitHub app: where the repositories Claude may read are chosen. */
const GITHUB_APP_URL = 'https://github.com/apps/claude';
const PRIVACY_URL = 'https://claude.ai/settings/data-privacy-controls';

interface Props {
  /** With `ready`. */
  access: ScheduledOrgAccess;
  /** For a task that is there already: there is no "only the instructions", so the other button cancels. */
  adding?: boolean;
  onUse(): Promise<ScheduledOrgChoiceResult>;
  onInstructions(): void;
  onClose(): void;
}

export function ScheduledConnectDialog({ access, adding, onUse, onInstructions, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const repo = access.repository ?? '';
  const github = access.githubAccount;
  const out = (label: string, url: string) => ({ label, accessibleName: `${label}, ${t('scheduled.opensBrowser')}`, onClick: () => void api().openExternal(url) });

  const use = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const result = await onUse().catch((): ScheduledOrgChoiceResult => ({ ok: false, reason: 'writeFailed' }));
    setBusy(false);
    if (!result.ok) setError(t(result.reason === 'changed' ? 'scheduled.connect.changed' : 'scheduled.connect.notSaved', { button: t('scheduled.connect.useOrg') }));
  };

  return (
    <Dialog
      open
      size="sm"
      title={t('scheduled.connect.title')}
      // While the choice is being saved it cannot be taken back: the dialog waits for the answer.
      onClose={() => !busy && onClose()}
      error={error || undefined}
      actions={
        <>
          <Button variant="quiet" data-autofocus disabled={busy} onClick={adding ? onClose : onInstructions}>
            {t(adding ? 'tab.closeDialog.cancel' : 'scheduled.connect.useInstructions')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void use()}>
            {t('scheduled.connect.useOrg')}
          </Button>
        </>
      }
    >
      <FactList
        items={[
          ...(access.account ? [{ id: 'account', label: t('scheduled.plan.account'), value: access.account }] : []),
          {
            id: 'github',
            label: t('scheduled.connect.githubAccount'),
            value: github || t('scheduled.connector.unknown'),
            // The repository's owner is a hint only, never the account.
            detail: github ? t('scheduled.connect.githubFrom') : t('scheduled.connect.githubUnknown', { owner: repo.split('/')[0] }),
          },
          { id: 'choose', label: t('scheduled.connect.toChoose'), value: repo, action: out(t('scheduled.connect.link'), GITHUB_APP_URL) },
          { id: 'read', label: t('scheduled.connect.canRead'), value: t('scheduled.connect.notChecked') },
          { id: 'happens', label: t('scheduled.connect.happensLabel'), value: t('scheduled.connect.happens') },
          { id: 'writes', label: t('scheduled.connect.writesLabel'), value: t('scheduled.connect.writes') },
          { id: 'kept', label: t('scheduled.connect.keptLabel'), value: t('scheduled.connect.kept'), action: out(t('scheduled.connect.privacyLink'), PRIVACY_URL) },
          { id: 'stop', label: t('scheduled.connect.stopLabel'), value: t('scheduled.connect.stop') },
        ]}
        notes={[
          t('scheduled.connect.help', { repo }),
          ...(access.visibility === 'private' ? [] : [t(access.visibility === 'public' ? 'scheduled.connect.public' : 'scheduled.connect.visibilityUnknown', { repo })]),
          t('scheduled.connect.confidential'),
        ]}
      />
    </Dialog>
  );
}

/** The dialog for a task that reads the org already: looks up what would be shared, then records the choice. */
export function ScheduledChooseOrg({ orgId, onClose, onChosen }: { orgId: OrgId; onClose(): void; onChosen(): void }) {
  const [access, setAccess] = useState<ScheduledOrgAccess | 'failed' | null>(null);
  useEffect(() => {
    let alive = true;
    api()
      .getScheduledOrgAccess(orgId)
      .then((found) => alive && setAccess(found))
      .catch(() => alive && setAccess('failed'));
    return () => {
      alive = false;
    };
  }, [orgId]);

  if (access && access !== 'failed' && access.state === 'ready') {
    const { repository, visibility } = access;
    return (
      <ScheduledConnectDialog
        access={access}
        adding
        onUse={async () => {
          const result = await api().chooseScheduledOrg(orgId, { repository: repository!, visibility: visibility! });
          if (result.ok) onChosen();
          return result;
        }}
        onInstructions={onClose}
        onClose={onClose}
      />
    );
  }
  const state = access === 'failed' ? 'failed' : access?.state;
  return (
    <Dialog
      open
      size="sm"
      title={t('scheduled.connect.title')}
      onClose={onClose}
      actions={
        <Button variant="quiet" data-autofocus onClick={onClose}>
          {t(state ? 'scheduled.delete.close' : 'tab.closeDialog.cancel')}
        </Button>
      }
    >
      {state ? (
        <p>{t(state === 'notOnGithub' ? 'scheduled.org.notOnGithub' : state === 'several' ? 'scheduled.org.several' : state === 'insideAnother' ? 'scheduled.org.insideAnother' : 'scheduled.connect.unread')}</p>
      ) : (
        <SkeletonGroup label={t('scheduled.loading')}>
          <Skeleton variant="line" width="70%" />
        </SkeletonGroup>
      )}
    </Dialog>
  );
}

/** Said where a task with the whole org is made or shown, when the org has changes GitHub may not have. */
export function ScheduledSyncLine({ unsynced, onSync }: { unsynced: boolean | null | undefined; onSync(): void }) {
  if (unsynced !== true) return null;
  return (
    <p className="scheduled-line">
      {t('scheduled.org.notSynced')} <LinkButton onClick={onSync}>{t('scheduled.org.syncNow')}</LinkButton>
    </p>
  );
}
