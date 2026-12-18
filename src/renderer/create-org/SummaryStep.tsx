// Step 12 (spec section 6): every answer by step with Edit, the to-dos the setup adds, and the question the wizard asks at summary time.
import { WizardSummary, type SummaryItem, type SummarySection, type SummaryTodos } from '@ceo-of-agents/design-system';
import { t } from '../../shared/strings';
import { questionKey, summaryRows, todos, type StepId, type SummaryRow, type Todo } from '../create-org-logic';
import { stepLabelKey } from '../create-org-flow';
import { ChoiceField } from './fields';
import type { StepProps } from './types';

/** One question and its answer (a deferred answer shows the "Later" chip). */
export const summaryItem = (r: SummaryRow): SummaryItem => ({ id: r.key, question: t(questionKey(r.key)), answer: r.valueKey ? t(r.valueKey) : r.value, code: r.mono, later: r.later });

/** A section of the summary: the step's name, its rows and an Edit button that opens that step. */
export const summarySection = (id: string, title: string, rows: SummaryRow[], onEdit: () => void): SummarySection => ({
  id,
  title,
  editLabel: t('createOrg.edit'),
  editAriaLabel: `${t('createOrg.edit')}: ${title}`,
  onEdit,
  items: rows.map(summaryItem),
});

/** The to-dos the setup adds to the new hq. */
export const summaryTodos = (list: Todo[]): SummaryTodos => ({
  title: t('createOrg.todos', { count: list.length }),
  levels: list.map((x, i) => ({ id: String(i), label: t(x.label, x.vars), urgency: x.urgency, urgencyLabel: t(`createOrg.urgency.${x.urgency}`) })),
  emptyText: t('createOrg.todosNone'),
});

export function SummaryStep({ draft, data, errors, update, onEdit }: StepProps & { onEdit(step: StepId): void }) {
  const blocks = summaryRows(draft, data).filter((b) => b.step !== 'summary');
  return (
    <>
      <WizardSummary
        laterLabel={t('createOrg.later')}
        laterNote={t('createOrg.deferred')}
        sections={blocks.map((b) => summarySection(b.step, t(stepLabelKey(b.step)), b.rows, () => onEdit(b.step)))}
        todos={summaryTodos(todos(draft))}
      />
      <ChoiceField
        k="enable_plugin"
        errors={errors}
        columns={2}
        value={draft.enablePlugin === null ? null : draft.enablePlugin ? 'yes' : 'no'}
        options={[{ value: 'yes', label: t('createOrg.o.yes') }, { value: 'no', label: t('createOrg.o.no') }]}
        onChange={(v) => update((d) => void (d.enablePlugin = v === 'yes'))}
      />
    </>
  );
}
