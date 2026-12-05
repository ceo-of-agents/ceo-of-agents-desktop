import { t } from '../shared/strings';
import type { DecisionRecord } from '../shared/types';
import { X } from './icons';
import { Markdown } from './Markdown';
import { stripMarkdown } from './markdown-safety';
import { Modal } from './ui/Modal';

/**
 * One decision record, read-only, in a dialog (opened by a `coa:decision/<number>` link in chat). The record is already read
 * (`readDecision`); the title comes from its heading, then the Summary line when the record has one, then the body as the chat's safe Markdown.
 * The decision number is not shown.
 */
export function DecisionView({ record, open, onClose }: { record: DecisionRecord; open: boolean; onClose(): void }) {
  const title = record.title || t('md.decision.fallback', { number: record.number });
  return (
    <Modal open={open} onClose={onClose} label={stripMarkdown(title)}>
      <div className="iv-head">
        <h2>{title}</h2>
        <button className="icon-btn" aria-label={t('decision.view.close')} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="iv-body md">
        {record.summary && <p className="dv-summary">{record.summary}</p>}
        <Markdown text={record.body} />
      </div>
    </Modal>
  );
}
