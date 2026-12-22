// What the design system's ModelPicker is given, for the chat footer and for Settings. Pure.
import type { ModelPickerProps, ModelPickerStatus } from '@ceo-of-agents/design-system';
import { effortFor, modelPicker, storedModel, type ModelListState, type PickerInput, type PickerRow, type PickerView } from '../shared/model-list';
import { t } from '../shared/strings';
import type { EffortLevel, RunChoice, Settings, ThreadInfo } from '../shared/types';

/** Loading only while there is no list yet; failed only when there is none and the reading failed. A list kept from before stays ready. */
export function pickerStatus(list: ModelListState): ModelPickerStatus {
  if (list.models) return 'ready';
  return !list.loading && list.reason ? 'failed' : 'loading';
}

type Shown = Pick<ModelPickerProps, 'models' | 'value' | 'efforts' | 'effort' | 'status'>;

/** The view and the picker's data props. */
export function pickerData(input: Omit<PickerInput, 'models' | 'loading'>, list: ModelListState): { view: PickerView; props: Shown } {
  const status = pickerStatus(list);
  const view = modelPicker({ ...input, models: list.models, loading: status === 'loading' });
  const effort = view.effort;
  return {
    view,
    props: {
      status,
      models: view.rows,
      value: view.checked,
      efforts: effort?.levels.map((l) => ({ value: l, label: t(`settings.effort.${l}`), isDefault: l === effort.defaultLevel })),
      effort: effort?.level,
    },
  };
}

/** A chat: its choice over the org default, and what it runs on now. */
export function chatPickerInput(thread: ThreadInfo, defaults: NonNullable<ThreadInfo['runDefaults']>): Omit<PickerInput, 'models' | 'loading'> {
  return {
    choice: thread.runChoice ?? { model: null, effort: null },
    orgDefault: { model: defaults.model, effort: defaults.effort },
    running: thread.model,
    resolved: thread.resolvedModel,
    tiers: thread.modelTiers,
  };
}

/** Settings, the default model of the chief of staff: the app's own choice over org.yaml. */
export function settingsPickerInput(s: Settings): Omit<PickerInput, 'models' | 'loading'> {
  return { choice: { model: s.model, effort: null }, orgDefault: { model: s.orgYamlModel, effort: s.effort }, tiers: s.modelTiers };
}

/**
 * What choosing a model changes in a chat. The effort is sent only when the user had chosen a level the new model does not have:
 * the nearest lower one. An unchosen effort stays unchosen, and a model with no effort setting keeps the choice for later.
 */
export function modelPatch(row: PickerRow, choice: RunChoice | undefined, list: ModelListState): { model: string | null; effort?: EffortLevel } {
  const model = storedModel(row);
  const chosen = choice?.effort;
  if (!chosen) return { model };
  const level = effortFor(list.models, row.id, chosen);
  return level && level !== chosen ? { model, effort: level } : { model };
}

/** The picker's strings. `name` and `changed` say what the control sets: a chat, or a setting. */
export function pickerLabels(name: ModelPickerProps['labels']['trigger'], changed: ModelPickerProps['labels']['changed']): ModelPickerProps['labels'] {
  return {
    trigger: name,
    changed,
    modelGroup: t('picker.group.model'),
    effort: t('picker.effort'),
    more: t('picker.more'),
    orgDefault: t('picker.orgDefault'),
    effortDefault: t('picker.effortDefault'),
    outside: t('picker.outside'),
    loading: t('picker.loading'),
    failed: t('picker.failed'),
    retry: t('picker.retry'),
  };
}
