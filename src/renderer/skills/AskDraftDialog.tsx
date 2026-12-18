import { useState } from 'react';
import { Button, Dialog, FormField, Select, Textarea } from '@ceo-of-agents/design-system';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { codeSpan } from '../settings-logic';
import type { Notify, OrgData } from './skills-logic';

/** "Ask a chief of staff to draft one…": which org and what the skill should teach, sent as a message to that org's chief of staff. The app writes nothing. */
export function AskDraftDialog({ orgs, onClose, onNotify, onCreateOrg }: { orgs: readonly OrgData[]; onClose(): void; onNotify: Notify; onCreateOrg(): void }) {
  const [orgId, setOrgId] = useState(orgs[0]?.id ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const org = orgs.find((o) => o.id === orgId);
  const cosName = org?.chart?.cos.displayName || t('cos.role');
  const send = async () => {
    if (!org || !text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api().send(org.id, 'cos', t('cos.msg.skillDraft', { text: codeSpan(text, 500) }));
      onNotify(t('skills.ask.sent', { cosName, org: org.name }));
      onClose();
    } catch (e) {
      setError(t('settings.connectors.sendFailed', { reason: ipcReason(e) }));
    } finally {
      setBusy(false);
    }
  };
  if (orgs.length === 0) {
    return (
      <Dialog
        open
        onClose={onClose}
        title={t('skills.ask.title')}
        actions={
          <>
            <Button variant="quiet" onClick={onClose}>
              {t('skills.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                onClose();
                onCreateOrg();
              }}
            >
              {t('skills.connect.createOrg')}
            </Button>
          </>
        }
      >
        <p>{t('skills.connect.noOrg')}</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('skills.ask.title')}
      error={error ?? undefined}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('skills.cancel')}
          </Button>
          <Button type="submit" form="skill-ask-form" variant="primary" loading={busy} disabled={!text.trim()}>
            {t('skills.ask.send')}
          </Button>
        </>
      }
    >
      <form
        id="skill-ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <FormField label={t('skills.ask.org')}>
          {(control) => (
            <Select {...control} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label={t('skills.ask.what')} hint={t('skills.ask.note', { cosName })}>
          {(control) => <Textarea {...control} rows={4} value={text} onChange={(e) => setText(e.target.value)} />}
        </FormField>
      </form>
    </Dialog>
  );
}
