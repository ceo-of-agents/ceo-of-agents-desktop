import { useState } from 'react';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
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
    if (!org || !text.trim()) return;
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
  return (
    <Modal open onClose={onClose} label={t('skills.ask.title')}>
      <h2>{t('skills.ask.title')}</h2>
      {orgs.length === 0 ? (
        <>
          <p>{t('skills.connect.noOrg')}</p>
          <div className="row end">
            <Button onClick={onClose}>{t('skills.cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                onClose();
                onCreateOrg();
              }}
            >
              {t('skills.connect.createOrg')}
            </Button>
          </div>
        </>
      ) : (
        <form
          className="skills-ask"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="skills-field">
            <span>{t('skills.ask.org')}</span>
            <select className="input" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label className="skills-field">
            <span>{t('skills.ask.what')}</span>
            <textarea className="input skills-textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <p className="muted">{t('skills.ask.note', { cosName })}</p>
          {error && <p className="error-text">{error}</p>}
          <div className="row end">
            <Button type="button" onClick={onClose}>
              {t('skills.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>
              {t('skills.ask.send')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
