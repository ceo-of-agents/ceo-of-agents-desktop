import { useState } from 'react';
import { isSkillName } from '../../shared/skills';
import type { ConnectRequest, ConnectResult } from '../../shared/skills-api';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { OrgTile } from './parts';
import { reasonText, sizeText, type Notify, type SkillItem } from './skills-logic';
import type { SkillsData } from './useSkillsData';

type Step = { kind: 'pick' } | { kind: 'clash'; name: string; value: string; error?: string } | { kind: 'large'; bytes: number };

/**
 * "Copy into an org to adapt it": the connect flow without a role. The org gets its own copy of a plugin skill (paths rewritten, base and origin
 * record kept, as when connecting) and no role is given it. A name clash asks for a new name; a copy over 5 MB asks first.
 */
export function CopyIntoOrgDialog({ item, data, onClose, onNotify }: { item: SkillItem; data: SkillsData; onClose(): void; onNotify: Notify }) {
  const orgs = data.orgs;
  const open = orgs.filter((o) => o.skills?.closed !== true);
  const [orgId, setOrgId] = useState<string>(open[0]?.id ?? '');
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const org = orgs.find((o) => o.id === orgId);
  // Over the hard cap: nothing can be copied, so say why and offer no Copy.
  const tooLarge = item.skill.problems.includes('tooLarge');
  const send = async (extra: Partial<ConnectRequest> = {}) => {
    if (!org) return;
    setBusy(true);
    setError(null);
    try {
      const r: ConnectResult = await api().connectSkill({ orgId: org.id, sourceId: item.source.id, name: item.folder, copyOnly: true, ...extra });
      if (r.ok) {
        onNotify(t('skills.copyInto.done', { skill: r.name, org: org.name }));
        data.reloadOrg(org.id);
        onClose();
      } else if (r.reason === 'clash') setStep({ kind: 'clash', name: r.name, value: r.suggestedName });
      else if (r.reason === 'large') setStep({ kind: 'large', bytes: r.bytes });
      else setError(reasonText(r.reason));
    } catch (e) {
      setError(ipcReason(e));
    } finally {
      setBusy(false);
    }
  };
  const copyAs = (s: Extract<Step, { kind: 'clash' }>) => {
    const name = s.value.trim();
    if (!isSkillName(name)) setStep({ ...s, error: t('skills.err.badName') });
    else void send({ targetName: name });
  };

  return (
    <Modal open onClose={onClose} label={t('skills.copyInto.title', { name: item.skill.name })}>
      <div className="skills-connect">
        <h2>{t('skills.copyInto.title', { name: item.skill.name })}</h2>
        {orgs.length === 0 ? (
          <>
            <p>{t('skills.connect.noOrg')}</p>
            <div className="row end">
              <Button onClick={onClose}>{t('skills.cancel')}</Button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">{t('skills.copyInto.intro')}</p>
            <div role="radiogroup" aria-label={t('skills.copyInto.org')} className="skills-tree">
              {orgs.map((o) => {
                const closed = o.skills?.closed === true;
                return (
                  <label key={o.id} className="skills-tree-row org">
                    <input type="radio" name="copy-into-org" checked={orgId === o.id} disabled={closed || busy} onChange={() => { setOrgId(o.id); setStep({ kind: 'pick' }); setError(null); }} />
                    <OrgTile org={o} />
                    <span className="skills-tree-name">{o.name}</span>
                    {closed && <span className="skills-note">{t('skills.tree.closed')}</span>}
                  </label>
                );
              })}
            </div>
            {step.kind === 'clash' && (
              <div className="skills-plate attention" role="alert">
                <p>{t('skills.copyInto.clash', { name: step.name })}</p>
                <input className="input" aria-label={t('skills.clash.name')} value={step.value} onChange={(e) => setStep({ ...step, value: e.target.value, error: undefined })} />
                {step.error && <p className="error-text">{step.error}</p>}
                <div className="row end">
                  <Button variant="primary" disabled={busy} loading={busy} onClick={() => copyAs(step)}>
                    {t('skills.clash.copy', { name: step.value.trim() || step.name })}
                  </Button>
                </div>
              </div>
            )}
            {step.kind === 'large' && (
              <div className="skills-plate attention" role="alert">
                <span>{t('skills.large.ask', { size: sizeText(step.bytes) })}</span>
                <Button disabled={busy} loading={busy} onClick={() => void send({ confirmLarge: true })}>
                  {t('skills.apply.continue')}
                </Button>
              </div>
            )}
            {tooLarge && (
              <div className="skills-plate attention" role="alert">
                {t('skills.copyInto.tooLarge')}
              </div>
            )}
            {error && (
              <div className="skills-plate attention" role="alert">
                {error}
              </div>
            )}
            <div className="skills-connect-foot">
              <span />
              <div className="row end">
                <Button onClick={onClose}>{t('skills.cancel')}</Button>
                {step.kind === 'pick' && (
                  <Button variant="primary" disabled={!org || busy || tooLarge} loading={busy} onClick={() => void send()}>
                    {t('skills.copyInto.yes')}
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
