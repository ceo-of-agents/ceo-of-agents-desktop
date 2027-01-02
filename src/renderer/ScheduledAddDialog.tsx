// "Add one you already have": the link of a task that the list does not show. Closing while it reads drops the answer.
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Dialog, FormField, TextInput } from '@ceo-of-agents/design-system';
import type { ScheduledAddCard, ScheduledAddRead } from '../shared/scheduled';
import { t } from '../shared/strings';
import type { OrgId } from '../shared/types';
import { api } from './api';
import { addErrorText } from './scheduled-add';
import { SignInNotice } from './SignInNotice';

interface Props {
  orgId: OrgId;
  open: boolean;
  onClose(): void;
  /** The link is of a task already in the org. */
  onOwn(id: string): void;
  onCard(card: ScheduledAddCard): void;
}

/** What a reading that gave no card says by the field, or (`dialog`) above the buttons. */
export function addReadError(read: ScheduledAddRead): { field: string } | { dialog: string; retry: boolean } | null {
  switch (read.kind) {
    case 'notLink':
      return { field: t('scheduled.add.notLink') };
    case 'notFound':
      return { field: read.account ? t('scheduled.add.notFound', { email: read.account }) : t('scheduled.add.notFoundNoAccount') };
    case 'otherOrg':
      return { field: t('scheduled.add.otherOrg', { org: read.org }) };
    case 'refused':
      return { dialog: addErrorText(read.error), retry: false };
    case 'failed':
      return { dialog: t(read.reason === 'notSignedIn' ? 'scheduled.notSignedIn' : 'scheduled.readFailed'), retry: true };
    default:
      return null;
  }
}

export function ScheduledAddDialog({ orgId, open, onClose, onOwn, onCard }: Props) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReturnType<typeof addReadError>>(null);
  /** The last reading found no sign-in: "Sign in" is then the main button. */
  const [signedOut, setSignedOut] = useState(false);
  const form = useId();
  /** The reading under way; closing moves it on. */
  const latest = useRef(0);
  const reading = useRef(false);

  useEffect(
    () => () => {
      latest.current++;
    },
    [],
  );
  const close = () => {
    latest.current++;
    reading.current = false;
    onClose();
  };

  const read = async () => {
    if (reading.current) return;
    setError(null);
    setSignedOut(false);
    const address = link.trim();
    if (!address) return setError({ field: t('scheduled.add.notLink') });
    reading.current = true;
    setBusy(true);
    const mine = ++latest.current;
    const answer = await api()
      .readScheduledForAdd(orgId, { link: address })
      .catch((): ScheduledAddRead => ({ kind: 'failed', reason: 'other' }));
    if (mine !== latest.current) return;
    reading.current = false;
    setBusy(false);
    if (answer.kind === 'card') onCard(answer.card);
    else if (answer.kind === 'own') onOwn(answer.id);
    else if (answer.kind === 'failed' && answer.reason === 'notSignedIn') setSignedOut(true);
    else setError(addReadError(answer));
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={t('scheduled.add.title')}
      error={error && 'dialog' in error ? error.dialog : undefined}
      errorActionLabel={error && 'retry' in error && error.retry ? t('scheduled.tryAgain') : undefined}
      onErrorAction={() => void read()}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('tab.closeDialog.cancel')}
          </Button>
          <Button type="submit" form={form} variant={signedOut ? 'quiet' : 'primary'} loading={busy}>
            {busy ? t('scheduled.add.reading') : t('scheduled.add.read')}
          </Button>
        </>
      }
    >
      <form
        id={form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void read();
        }}
      >
        <FormField label={t('scheduled.add.link')} hint={t('scheduled.add.linkHelp')} error={error && 'field' in error ? error.field : undefined}>
          {(control) => (
            <TextInput
              {...control}
              spellCheck={false}
              readOnly={busy}
              value={link}
              onChange={(e) => {
                setLink(e.target.value);
                setError(null);
              }}
            />
          )}
        </FormField>
      </form>
      {signedOut && <SignInNotice primary covers text={t('scheduled.notSignedIn')} onSignedIn={() => void read()} />}
    </Dialog>
  );
}
