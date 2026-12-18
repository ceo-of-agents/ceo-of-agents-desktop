// Steps 8 and 9: approval gates (what agents may do on their own) and model tiers.
import { t } from '../../shared/strings';
import type { GateAction, GateTier } from '../../shared/setup';
import { FormField, WizardGates } from '@ceo-of-agents/design-system';
import { departmentEntries, helpKey, questionKey, type Draft } from '../create-org-logic';
import { ChoiceField, Field, MultiField, Notice, SelectField, Subhead } from './fields';
import type { StepProps } from './types';

/** The question's help line, or nothing when the strings have none. */
const helpOf = (q: string): string | undefined => {
  const h = t(helpKey(q));
  return h === '' || h === helpKey(q) ? undefined : h;
};

const TIERS: GateTier[] = ['free', 'notice', 'ok'];
const rank = (tier: GateTier): number => TIERS.indexOf(tier);

/** One list of moves ("stricter" or "looser"): each action that can move that way has a select of the groups it can move to. */
function MoveList({ kind, draft, data, errors, update }: { kind: 'stricter' | 'looser' } & Pick<StepProps, 'draft' | 'data' | 'errors' | 'update'>) {
  const moves = draft.gates[kind];
  const targets = (g: GateAction): GateTier[] => TIERS.filter((x) => (kind === 'stricter' ? rank(x) > rank(g.tier) && x !== 'free' : rank(x) < rank(g.tier) && x !== 'ok'));
  const rows = data.gates.filter((g) => !g.locked && targets(g).length > 0);
  return (
    <Field k={`gates.${kind}`} q={`gates.${kind}`} errors={errors}>
      {rows.map((g) => (
        <SelectField
          key={g.id}
          k={`gates.${g.id}.${kind}`}
          label={`${g.id} (${t(`createOrg.o.tier.${g.tier}`)})`}
          errors={g.id in moves && (kind === 'stricter' || !(g.id in draft.gates.stricter)) ? { [`gates.${g.id}.${kind}`]: errors[`gates.${g.id}`] ?? '' } : {}}
          value={moves[g.id] ?? ''}
          options={targets(g).map((x) => ({ value: x, label: t(`createOrg.o.tier.${x}`) }))}
          onChange={(v) =>
            update((d) => {
              if (v === '') delete d.gates[kind][g.id];
              else d.gates[kind][g.id] = v as GateTier;
            })
          }
        />
      ))}
    </Field>
  );
}

export function GatesStep({ draft, data, errors, update }: StepProps) {
  const advisory = departmentEntries(draft, data)
    .filter((e) => e.from === 'catalog' && data.catalog.find((c) => c.id === e.id)?.advisory)
    .map((e) => e.role);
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
          <>
            {errors.gates && (
              <FormField variant="inline" label="" data-invalid="true" error={t(errors.gates)}>
                {null}
              </FormField>
            )}
            {draft.gates.mode === 'custom' && (
              <>
                <MoveList kind="stricter" draft={draft} data={data} errors={errors} update={update} />
                <MoveList kind="looser" draft={draft} data={data} errors={errors} update={update} />
              </>
            )}
          </>
        }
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
          <Subhead help={t('createOrg.h.models.overrides')}>{t('createOrg.q.models.overrides')}</Subhead>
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
