import { ModelPicker, SettingsRow } from '@ceo-of-agents/design-system';
import { storedModel } from '../shared/model-list';
import { t } from '../shared/strings';
import type { OrgId, Settings, SettingsPatch } from '../shared/types';
import { modelSourceNote } from './logic';
import { pickerData, pickerLabels, settingsPickerInput } from './model-picker-logic';
import { useModels } from './useModels';

/** "Default chief of staff model": the chat's picker as a field, without the effort (its own setting). */
export function SettingsModelRow({ orgId, settings, onChange }: { orgId: OrgId; settings: Settings; onChange(patch: SettingsPatch): void }) {
  const { list, refresh, retry } = useModels(orgId);
  const { view, props } = pickerData(settingsPickerInput(settings), list);
  const chosen = view.rows.find((r) => r.id === view.checked);
  const name = (model: string) => t('picker.fieldLabel', { label: t('settings.model'), model });
  const labels = pickerLabels(name, (model) => t('picker.fieldChanged', { model, when: t('settings.when.chats') }));
  return (
    <SettingsRow label={t('settings.model')} note={`${modelSourceNote(settings, chosen?.name ?? '')}. ${t('settings.when.chats')}`}>
      {(control) => (
        <ModelPicker
          {...props}
          variant="field"
          aria-describedby={control['aria-describedby']}
          labels={labels}
          onOpenChange={(open) => open && refresh()}
          onRetry={retry}
          onModelChange={(id) => {
            const row = view.rows.find((r) => r.id === id);
            if (row) onChange({ model: storedModel(row) });
          }}
        />
      )}
    </SettingsRow>
  );
}
