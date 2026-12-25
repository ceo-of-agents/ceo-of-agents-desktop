// What the instructions of a task ask a run to end with: the prose in the interface's language, the block in the format's own
// words, never translated. Pure.
import { MAX_PROPOSES, MAX_SUMMARY, REPORT_FENCE, REPORT_KEYS, REPORT_NONE, REPORT_OPENING, REPORT_OUTCOMES, type ReportKey } from '../../shared/scheduled-report';
import { t } from '../../shared/strings';

/** What stands for each value. None is a valid value, so the block as asked never reads as a report. */
const PLACEHOLDERS: Record<ReportKey, string> = {
  outcome: `<${REPORT_OUTCOMES.join(' | ')}>`,
  read: '<count>',
  period: '<from> to <to>',
  changed: '<count>',
  skipped: '<count>',
  unsure: '<count>',
  marker: '<last item processed: a date-time or an opaque id>',
  where: `<https link of the place changed, or ${REPORT_NONE}>`,
  proposes: `<${REPORT_NONE}, or one line, at most ${MAX_PROPOSES} characters>`,
  summary: `<one line, at most ${MAX_SUMMARY} characters>`,
};

/** The last rule of the instructions. */
export function reportRequest(): string {
  const [, nothingToDo, , failed] = REPORT_OUTCOMES;
  return [
    t('scheduled.text.end'),
    REPORT_FENCE,
    REPORT_OPENING,
    ...REPORT_KEYS.map((key) => `${key}: ${PLACEHOLDERS[key]}`),
    REPORT_FENCE,
    t('scheduled.text.values', { none: REPORT_NONE, failed, nothingToDo }),
  ].join('\n');
}
