// The express path's screens: the choice of way, its four questions (language, purpose, name, departments), the summary of defaults and
// the plugin question. The name question and the department list are the full wizard's own components.
import { t } from '../../shared/strings';
import { expressSummary, suggestedDepartments, withExpressDefaults } from '../create-org-express';
import type { OrgPurpose } from '../../shared/setup';
import { questionKey, todos } from '../create-org-logic';
import { stepLabelKey } from '../create-org-flow';
import { Button } from '../ui/Button';
import { ChoiceField, LanguageField, MultiField, Notice } from './fields';
import { NameIdStep } from './steps-basic';
import { SummaryList, TodoList } from './SummaryStep';
import type { StepProps } from './types';
import type { StepId } from '../create-org-logic';

const PURPOSES = ['job', 'product', 'startup', 'company', 'personal'] as const;

/** After the requirements screen: Express or Advanced, neither preselected. */
export function ModeStep({ draft, errors, update }: StepProps) {
  return (
    <ChoiceField
      k="setup.mode"
      errors={errors}
      columns={2}
      value={draft.mode}
      options={(['express', 'advanced'] as const).map((m) => ({ value: m, label: t(`createOrg.o.mode.${m}`), meaning: t(`createOrg.o.mode.${m}.m`) }))}
      onChange={(v) => update((d) => void (d.mode = v as 'express' | 'advanced'))}
    />
  );
}

export function ExpressLanguageStep({ draft, errors, update }: StepProps) {
  return (
    <>
      <LanguageField k="language.chat" errors={errors} value={draft.language.chat} onChange={(v) => update((d) => void (d.language.chat = v))} />
      <Notice>{t('createOrg.n.expressFiles')}</Notice>
    </>
  );
}

export function ExpressPurposeStep({ draft, errors, changePurpose }: StepProps) {
  return (
    <ChoiceField
      k="org.purpose"
      errors={errors}
      value={draft.purpose}
      options={PURPOSES.map((p) => ({ value: p, label: t(`createOrg.o.purpose.${p}`), meaning: t(`createOrg.o.purpose.${p}.m`) }))}
      onChange={(v) => changePurpose({ purpose: v as OrgPurpose })}
    />
  );
}

export const ExpressNameStep = NameIdStep;

export function ExpressDepartmentsStep({ draft, data, errors, update }: StepProps) {
  const personal = draft.purpose === 'personal';
  const suggested = suggestedDepartments(draft.purpose, draft.profile ?? 'non-technical', data);
  const names = suggested.map((id) => data.catalog.find((c) => c.id === id)?.role ?? id).join(', ');
  const catalog = data.catalog.filter((c) => !c.personalOnly || personal);
  return (
    <>
      <ChoiceField
        k="departments.express"
        errors={errors}
        columns={2}
        value={draft.expressDepartments}
        options={[
          { value: 'suggested', label: t('createOrg.o.expressDepartments.suggested'), meaning: names !== '' ? names : t('createOrg.o.expressDepartments.suggested.m') },
          { value: 'pick', label: t('createOrg.o.expressDepartments.pick'), meaning: t('createOrg.o.expressDepartments.pick.m') },
        ]}
        onChange={(v) =>
          update((d) => {
            d.expressDepartments = v as 'suggested' | 'pick';
            // Switching to a pick starts from the suggestion, so nothing is lost.
            if (v === 'pick' && d.catalog.length === 0 && !d.noDepartments) d.catalog = suggestedDepartments(d.purpose, d.profile ?? 'non-technical', data);
          })
        }
      />
      {draft.expressDepartments === 'pick' && (
        <MultiField
          k="departments"
          errors={errors}
          values={draft.catalog}
          options={[
            ...catalog.map((c) => ({ value: c.id, label: c.role, meaning: c.purpose, suggested: suggested.includes(c.id) })),
            { value: 'none', label: t('createOrg.o.noDepartments'), disabled: draft.catalog.length > 0 && !draft.noDepartments },
          ]}
          onToggle={(id, on) =>
            update((d) => {
              if (id === 'none') {
                d.noDepartments = on;
                return;
              }
              d.catalog = on ? [...d.catalog, id] : d.catalog.filter((x) => x !== id);
              if (on) d.noDepartments = false;
            })
          }
        />
      )}
    </>
  );
}

/** The four answers and every default, each with "Edit": an edit opens that question (the full wizard's) and comes back here. */
export function ExpressSummaryStep({ draft, data, onEdit }: StepProps & { onEdit(step: StepId): void }) {
  const s = expressSummary(draft, data);
  const list = todos(withExpressDefaults(draft, data));
  return (
    <>
      <section className="co-sum" aria-labelledby="co-sum-answers">
        <h3 id="co-sum-answers">{t('createOrg.expressAnswers')}</h3>
        {s.answers.map(({ edit, row }) => (
          <div className="co-sum-head" key={row.key}>
            <SummaryList rows={[row]} />
            <Button variant="quiet" small aria-label={`${t('createOrg.edit')}: ${t(questionKey(row.key))}`} onClick={() => onEdit(edit)}>
              {t('createOrg.edit')}
            </Button>
          </div>
        ))}
      </section>
      <p className="co-help">{t('createOrg.expressDefaults')}</p>
      {s.defaults.map((b) => (
        <section className="co-sum" key={b.step} aria-labelledby={`co-sum-${b.step}`}>
          <div className="co-sum-head">
            <h3 id={`co-sum-${b.step}`}>{t(stepLabelKey(b.step))}</h3>
            <Button variant="quiet" small aria-label={`${t('createOrg.edit')}: ${t(stepLabelKey(b.step))}`} onClick={() => onEdit(b.step)}>
              {t('createOrg.edit')}
            </Button>
          </div>
          <SummaryList rows={b.rows} />
        </section>
      ))}
      <TodoList list={list} />
    </>
  );
}

/** The plugin question, opened from "Edit" on the express summary (the default is yes). */
export function ExpressPluginStep({ draft, errors, update }: StepProps) {
  return (
    <ChoiceField
      k="enable_plugin"
      errors={errors}
      columns={2}
      value={draft.enablePlugin === null ? null : draft.enablePlugin ? 'yes' : 'no'}
      options={[{ value: 'yes', label: t('createOrg.o.yes') }, { value: 'no', label: t('createOrg.o.no') }]}
      onChange={(v) => update((d) => void (d.enablePlugin = v === 'yes'))}
    />
  );
}
