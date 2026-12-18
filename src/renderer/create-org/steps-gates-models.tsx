// Steps 8 and 9: approval gates (what agents may do on their own) and model tiers.
import { t } from '../../shared/strings';
import type { GateAction, GateTier } from '../../shared/setup';
import { WizardGateChanges, WizardGates, WizardHelp, WizardSubhead } from '@ceo-of-agents/design-system';
import { departmentEntries, helpKey, questionKey, type Draft } from '../create-org-logic';
import { ChoiceField, MultiField, Notice, SelectField } from './fields';
import type { StepProps } from './types';

/** The question's help line, or nothing when the strings have none. */
const helpOf = (q: string): string | undefined => {
  const h = t(helpKey(q));
  return h === '' || h === helpKey(q) ? undefined : h;
};

const TIERS: GateTier[] = ['free', 'notice', 'ok'];
const rank = (tier: GateTier): number => TIERS.indexOf(tier);

/** The tiers an action can move to: the stricter ones and the looser ones, never its own. */
const targets = (g: GateAction): GateTier[] => TIERS.filter((x) => x !== g.tier);

export function GatesStep({ draft, data, errors, update }: StepProps) {
  const advisory = departmentEntries(draft, data)
    .filter((e) => e.from === 'catalog' && data.catalog.find((c) => c.id === e.id)?.advisory)
    .map((e) => e.role);
  const gatesError = errors.gates ?? errors[Object.keys(errors).find((k) => k.startsWith('gates.')) ?? ''];
  return (
    <>
      <WizardGates
        mode={{
          legend: t(questionKey('gates')),
          help: helpOf('gates'),
          columns: 1,
          options: (['accept', 'custom'] as const).map((m) => ({ id: m, title: t(`createOrg.o.gates.${m}`) })),
          value: draft.gates.mode === null ? [] : [draft.gates.mode],
          onChange: (v) => v[0] !== undefined && update((d) => void (d.gates.mode = v[0] as Draft['gates']['mode'])),
        }}
        changes={
          draft.gates.mode === 'custom' ? (
            <WizardGateChanges
              gates={data.gates.filter((g) => !g.locked).map((g) => ({ id: g.id, currentTier: t(`createOrg.o.tier.${g.tier}`), options: targets(g).map((x) => ({ value: x, label: t(`createOrg.o.tier.${x}`) })) }))}
              values={Object.fromEntries(data.gates.map((g) => [g.id, draft.gates.stricter[g.id] ?? draft.gates.looser[g.id] ?? '']))}
              gatePlaceholder={t('createOrg.gates.keep')}
              onGateChange={(id, v) =>
                update((d) => {
                  delete d.gates.stricter[id];
                  delete d.gates.looser[id];
                  const g = data.gates.find((x) => x.id === id);
                  if (v !== '' && g) d.gates[rank(v as GateTier) > rank(g.tier) ? 'stricter' : 'looser'][id] = v as GateTier;
                })
              }
            />
          ) : undefined
        }
        error={gatesError ? t(gatesError) : undefined}
        groups={TIERS.map((tier) => ({
          id: tier,
          title: t(`createOrg.o.tier.${tier}`),
          rows: data.gates.filter((g) => g.tier === tier).map((g) => ({ id: g.id, action: g.id, meaning: g.meaning })),
        }))}
        actionHeader={t('createOrg.gates.action')}
        meaningHeader={t('createOrg.gates.meaning')}
        notice={advisory.length > 0 ? t('createOrg.n.advisory', { names: advisory.join(', ') }) : undefined}
      />
      <ChoiceField
        k="destructive"
        errors={errors}
        value={draft.destructive}
        options={(['deny', 'ask'] as const).map((x) => ({ value: x, label: t(`createOrg.o.destructive.${x}`) }))}
        onChange={(v) => update((d) => void (d.destructive = v as Draft['destructive']))}
      />
    </>
  );
}

export function ModelsStep({ draft, data, errors, update }: StepProps) {
  const tier = (id: string) => ({ value: id, label: t(`createOrg.o.tier.${id}`) });
  const mine = departmentEntries(draft, data).filter((e) => e.from !== 'own');
  return (
    <>
      <Notice>{t('createOrg.n.workers')}</Notice>
      <ChoiceField k="models.cos" errors={errors} value={draft.models.cos} options={data.tiers.map(tier)} onChange={(v) => update((d) => void (d.models.cos = v))} />
      <ChoiceField k="models.departments" errors={errors} value={draft.models.departments} options={data.tiers.map(tier)} onChange={(v) => update((d) => void (d.models.departments = v))} />
      {mine.length > 0 && (
        <>
          <>
            <WizardSubhead>{t('createOrg.q.models.overrides')}</WizardSubhead>
            <WizardHelp>{t('createOrg.h.models.overrides')}</WizardHelp>
          </>
          {mine.map((e) => (
            <SelectField
              key={e.id}
              k={`models.overrides.${e.id}`}
              label={`${e.role} (${e.id})`}
              errors={errors}
              value={draft.models.overrides[e.id] ?? ''}
              options={data.tiers.map(tier)}
              onChange={(v) =>
                update((d) => {
                  if (v === '') delete d.models.overrides[e.id];
                  else {
                    d.models.overrides[e.id] = v;
                    d.models.topWorkers = d.models.topWorkers.filter((x) => x !== e.id);
                  }
                })
              }
            />
          ))}
          <MultiField
            k="models.top_workers"
            errors={errors}
            values={draft.models.topWorkers}
            options={mine.map((e) => ({ value: e.id, label: `${e.role} (${e.id})`, disabled: e.id in draft.models.overrides }))}
            onToggle={(id, on) => update((d) => void (d.models.topWorkers = on ? [...d.models.topWorkers, id] : d.models.topWorkers.filter((x) => x !== id)))}
          />
        </>
      )}
    </>
  );
}
