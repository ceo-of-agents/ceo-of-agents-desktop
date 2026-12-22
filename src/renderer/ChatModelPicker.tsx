import { ModelPicker } from '@ceo-of-agents/design-system';
import { storedEffort } from '../shared/model-list';
import { t } from '../shared/strings';
import type { EffortLevel, OrgId, ThreadId, ThreadInfo } from '../shared/types';
import { api } from './api';
import { chatPickerInput, modelPatch, pickerData, pickerLabels } from './model-picker-logic';
import { useModels } from './useModels';

const labelsOf = () =>
  pickerLabels(
    (model, effort) => (effort ? t('picker.label', { model, effort }) : t('picker.labelNoEffort', { model })),
    (model, effort) => (effort ? t('picker.changed', { model, effort }) : t('picker.changedNoEffort', { model })),
  );

/** The model and effort of one chat, in the composer footer. */
export function ChatModelPicker({ orgId, threadId, thread, disabled }: { orgId: OrgId; threadId: ThreadId; thread: ThreadInfo; disabled: boolean }) {
  const { list, refresh, retry } = useModels(orgId);
  const defaults = thread.runDefaults;
  if (!defaults) return null;
  const { view, props } = pickerData(chatPickerInput(thread, defaults), list);
  return (
    <ModelPicker
      {...props}
      disabled={disabled}
      labels={labelsOf()}
      onOpenChange={(open) => open && refresh()}
      onRetry={retry}
      onModelChange={(id) => {
        const row = view.rows.find((r) => r.id === id);
        if (row) void api().setThreadRun(orgId, threadId, modelPatch(row, thread.runChoice, list));
      }}
      onEffortChange={(level) => {
        if (view.effort) void api().setThreadRun(orgId, threadId, { effort: storedEffort(level as EffortLevel, view.effort) });
      }}
    />
  );
}
