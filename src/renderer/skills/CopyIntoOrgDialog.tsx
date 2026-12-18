import { useState } from 'react';
import { Banner, Button, Dialog, FormField, Radio, RadioGroup, TextInput } from '@ceo-of-agents/design-system';
import { isSkillName } from '../../shared/skills';
import type { ConnectRequest, ConnectResult } from '../../shared/skills-api';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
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
    if (!org || busy) return;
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

  const confirm =
    step.kind === 'clash' ? (
      <Button variant="primary" loading={busy} onClick={() => copyAs(step)}>
        {t('skills.clash.copy', { name: step.value.trim() || step.name })}
      </Button>
    ) : step.kind === 'large' ? (
      <Button variant="primary" loading={busy} onClick={() => void send({ confirmLarge: true })}>
        {t('skills.apply.continue')}
      </Button>
    ) : (
      <Button variant="primary" disabled={!org || tooLarge} loading={busy} onClick={() => void send()}>
        {t('skills.copyInto.yes')}
      </Button>
    );

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('skills.copyInto.title', { name: item.skill.name })}
      error={error ?? undefined}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('skills.cancel')}
          </Button>
          {orgs.length > 0 && confirm}
        </>
      }
    >
      {orgs.length === 0 ? (
        <p>{t('skills.connect.noOrg')}</p>
      ) : (
        <>
          <p>{t('skills.copyInto.intro')}</p>
          <RadioGroup
            name="copy-into-org"
            aria-label={t('skills.copyInto.org')}
            value={orgId}
            onValueChange={(id) => {
              setOrgId(id);
              setStep({ kind: 'pick' });
              setError(null);
            }}
            disabled={busy}
          >
            {orgs.map((o) => (
              <Radio key={o.id} value={o.id} label={o.name} hint={o.skills?.closed === true ? t('skills.tree.closed') : undefined} disabled={o.skills?.closed === true || busy} />
            ))}
          </RadioGroup>
          {step.kind === 'clash' && (
            <>
              <Banner tone="warning" role="alert">
                {t('skills.copyInto.clash', { name: step.name })}
              </Banner>
              <FormField label={t('skills.clash.name')} error={step.error}>
                {(control) => <TextInput {...control} value={step.value} onChange={(e) => setStep({ ...step, value: e.target.value, error: undefined })} />}
              </FormField>
            </>
          )}
          {step.kind === 'large' && (
            <Banner tone="warning" role="alert">
              {t('skills.large.ask', { size: sizeText(step.bytes) })}
            </Banner>
          )}
          {tooLarge && (
            <Banner tone="warning" role="alert">
              {t('skills.copyInto.tooLarge')}
            </Banner>
          )}
        </>
      )}
    </Dialog>
  );
}
