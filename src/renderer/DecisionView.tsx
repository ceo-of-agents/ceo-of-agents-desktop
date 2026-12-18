import { DecisionRecordDialog } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { DecisionRecord } from '../shared/types';
import { Markdown } from './Markdown';

/**
 * One decision record, read-only, in the package's record dialog (opened by a `coa:decision/<number>` link in chat). The record is already read
 * (`readDecision`); the title comes from its heading, then the Summary line when the record has one, then the body as the chat's safe Markdown.
 * The decision number is not shown.
 */
export function DecisionView({ record, open, onClose }: { record: DecisionRecord; open: boolean; onClose(): void }) {
  const title = record.title || t('md.decision.fallback', { number: record.number });
  return (
    <DecisionRecordDialog open={open} onClose={onClose} title={title} summary={record.summary || undefined} closeLabel={t('decision.view.close')}>
      <Markdown text={record.body} />
    </DecisionRecordDialog>
  );
}
