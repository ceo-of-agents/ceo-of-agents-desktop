import { useMemo, useState } from 'react';
import { QuestionCard as QuestionCardView, type QuestionAnswer, type QuestionBlock } from '@ceo-of-agents/design-system';
import type { PermissionRequest } from '../shared/types';
import { buildAnswers, displayLabel, isRecommended, parseQuestions } from '../shared/questions';
import { t } from '../shared/strings';
import { api } from './api';

/** The card for an AskUserQuestion call: the user answers here, the model gets the answers instead of "did not answer". The package's question card. */
export function QuestionCard({ request }: { request: PermissionRequest }) {
  const questions = useMemo(() => parseQuestions(request.input) ?? [], [request.input]);
  const blocks = useMemo<QuestionBlock[]>(
    () =>
      questions.map((q, i) => ({
        id: String(i),
        header: q.header,
        question: q.question,
        hint: q.multiSelect ? t('question.pickMany') : t('question.pickOne'),
        multiple: q.multiSelect,
        otherLabel: `${t('question.other')}: ${q.question}`,
        // The value is the label as Claude Code sent it, so the model sees its own words.
        options: q.options.map((o) => ({ value: o.label, label: displayLabel(o.label), description: o.description || undefined, recommended: isRecommended(o.label), preview: o.preview })),
      })),
    [questions],
  );
  const [sending, setSending] = useState(false);
  const send = (given: QuestionAnswer[]) => {
    if (sending) return;
    const selections = questions.map((_, i) => {
      const a = given.find((x) => x.id === String(i));
      return { labels: a?.values ?? [], other: a?.other ?? '' };
    });
    const answers = buildAnswers(questions, selections);
    if (!answers) return;
    setSending(true);
    // The card goes away when the app resolves the request; if the answers were refused, let the user try again.
    api()
      .answerQuestion(request.requestId, answers)
      .then((ok) => {
        if (!ok) setSending(false);
      })
      .catch(() => setSending(false));
  };
  return (
    <QuestionCardView
      title={t('question.title')}
      questions={blocks}
      recommendedLabel={t('question.recommended')}
      previewLabel={t('question.preview')}
      otherPlaceholder={t('question.otherPlaceholder')}
      sendLabel={t('question.send')}
      skipLabel={t('question.skip')}
      sending={sending}
      sendingLabel={t('question.sending')}
      onSend={send}
      onSkip={() => void api().respondPermission(request.requestId, 'deny')}
    />
  );
}
