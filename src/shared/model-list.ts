// The model list Claude Code reports, and what the model picker shows for it. Pure.
// Model names and descriptions come from Claude Code; the app writes none of its own.
import { isSpecificModel, modelLabel, tierOf } from './model-label';
import { t } from './strings';
import type { EffortLevel, RunChoice } from './types';

/** A model name or alias the app passes to `--model` and accepts in its stored settings. */
export const MODEL_VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]]*$/;

/** One model as Claude Code reports it, already cleaned (`main/claude/model-list.ts`). */
export interface ReportedModel {
  value: string;
  displayName: string;
  description?: string;
  /** The model the value stands for. */
  resolvedModel?: string;
  supportsEffort?: boolean;
  supportedEffortLevels?: string[];
  /** Undocumented: Claude Code lists this model under "More models". */
  overflow?: boolean;
}

export type ModelListFailure = 'notReady' | 'commandFailed' | 'timeout' | 'tooLarge' | 'unexpectedMessage' | 'refused' | 'badOutput' | 'noModels';

export interface ModelListState {
  /** The last list read well; null when none was read yet. It stays while a new reading runs and after one fails. */
  models: ReportedModel[] | null;
  loading: boolean;
  /** Why the latest reading gave no list; null when it did (or none has ended). */
  reason: ModelListFailure | null;
}

export interface PickerRow {
  /** The model value. */
  id: string;
  name: string;
  description?: string;
  /** Under "More models". */
  more?: boolean;
  /** The org default: choosing it follows the default again (`storedModel`). */
  isDefault?: boolean;
  /** Not in the reported list. */
  outside?: boolean;
}

export interface PickerEffort {
  levels: EffortLevel[];
  /** The level in use, or the nearest one the model has. */
  level: EffortLevel;
  /** The org default's level on this model. */
  defaultLevel: EffortLevel;
}

export interface PickerView {
  /** In the reported order; a row for a model outside the list is last. */
  rows: PickerRow[];
  /** The id of the one checked row. */
  checked: string;
  /** Null: the chosen model has no effort setting. */
  effort: PickerEffort | null;
}

export interface PickerInput {
  /** `ModelListState.models`. */
  models: ReportedModel[] | null;
  loading?: boolean;
  /** What the user chose (for a chat, `runChoice`); null values follow the org default. */
  choice: RunChoice;
  /** What "org default" means here; a null model is Claude Code's own default. */
  orgDefault: { model: string | null; effort: EffortLevel };
  /** What the next turn runs on, when the main process said (`ThreadState.model`): it holds the `COA_MODEL` override. */
  running?: string | null;
  /** The model id of the chat's latest init message. */
  resolved?: string | null;
  /** org.yaml `models.tiers`, offered first when the list cannot be read. */
  tiers?: string[];
}

const LEVELS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];
/** The model aliases Claude Code documents (https://code.claude.com/docs/en/cli-reference, `--model`). */
const ALIASES = ['opus', 'sonnet', 'haiku', 'fable'];
const DEFAULT_VALUE = 'default';

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const nameFor = (m: string): string => (isSpecificModel(m) ? modelLabel(m) : capitalise(m));

interface Group {
  row: PickerRow;
  entry?: ReportedModel;
  /** Every value and model id that means this row. */
  names: Set<string>;
}

function reportedGroups(models: ReportedModel[]): Group[] {
  const def = models.find((m) => m.value === DEFAULT_VALUE);
  const target = def?.resolvedModel;
  // An entry that only means "default" is a mark on the model it stands for, when that model is listed.
  const covered = !!target && models.some((m) => m !== def && (m.value === target || m.resolvedModel === target));
  const groups: Group[] = [];
  for (const m of models) {
    if (covered && m === def) continue;
    const names = m.resolvedModel ? [m.value, m.resolvedModel] : [m.value];
    const same = groups.find((g) => names.some((n) => g.names.has(n)));
    if (same) {
      for (const n of names) same.names.add(n);
      continue;
    }
    const row: PickerRow = { id: m.value, name: m.displayName };
    if (m.description) row.description = m.description;
    if (m.overflow === true) row.more = true;
    groups.push({ row, entry: m, names: new Set(names) });
  }
  if (covered) groups.find((g) => g.names.has(target))?.names.add(DEFAULT_VALUE);
  // A main list with nothing in it helps nobody.
  if (groups.every((g) => g.row.more)) for (const g of groups) delete g.row.more;
  return groups;
}

/** The effort levels of a model: the reported ones, else the app's five; none when it has no effort setting. */
function levelsOf(entry: ReportedModel | undefined, models: ReportedModel[] | null): EffortLevel[] {
  if (!entry) return LEVELS;
  if (entry.supportsEffort === false) return [];
  const reported = LEVELS.filter((l) => entry.supportedEffortLevels?.includes(l));
  if (reported.length > 0) return reported;
  if (entry.supportsEffort === true || entry.supportedEffortLevels) return LEVELS;
  // A model with no word on effort in a list that reports it for others has none.
  return models?.some((m) => m.supportsEffort === true || m.supportedEffortLevels) ? [] : LEVELS;
}

/** `level` when the model has it, else the nearest lower one, else its lowest. */
function nearest(level: EffortLevel, levels: EffortLevel[]): EffortLevel {
  if (levels.includes(level)) return level;
  const lower = levels.filter((l) => LEVELS.indexOf(l) < LEVELS.indexOf(level));
  return lower[lower.length - 1] ?? levels[0];
}

export function modelPicker(i: PickerInput): PickerView {
  const listed = i.models !== null;
  const groups = i.models
    ? reportedGroups(i.models)
    : i.loading
      ? []
      : [...new Set([...(i.tiers ?? []), ...ALIASES])].map((a): Group => ({ row: { id: a, name: capitalise(a) }, names: new Set([a]) }));
  const find = (m: string | null | undefined): Group | undefined => (m ? groups.find((g) => g.names.has(m)) : undefined);
  const wanted = i.running || i.choice.model || i.orgDefault.model || null;
  /** The row of a wanted name; an alias with no entry of its own is the model the running chat resolved it to. */
  const match = (m: string | null): Group | undefined => {
    const own = find(m ?? DEFAULT_VALUE);
    if (own || m !== wanted || !i.resolved) return own;
    const tier = tierOf(m);
    return m === null || (!isSpecificModel(m) && tier !== null && tierOf(i.resolved) === tier) ? find(i.resolved) : undefined;
  };
  const extra = (m: string | null): Group => {
    const row: PickerRow = { id: m ?? DEFAULT_VALUE, name: m ? nameFor(m) : t('settings.model.cliDefault') };
    if (listed && m) row.outside = true;
    const g = { row, names: new Set([row.id]) };
    groups.push(g);
    return g;
  };

  let current = match(wanted);
  let fallback = match(i.orgDefault.model);
  if (!current) {
    current = extra(wanted);
    if (i.orgDefault.model === wanted) fallback = current;
  }
  // The org default keeps a row, so that the user can always go back to it.
  fallback ??= extra(i.orgDefault.model);
  fallback.row.isDefault = true;

  const levels = levelsOf(current.entry, i.models);
  return {
    rows: groups.map((g) => g.row),
    checked: current.row.id,
    effort:
      levels.length === 0
        ? null
        : { levels, level: nearest(i.choice.effort ?? i.orgDefault.effort, levels), defaultLevel: nearest(i.orgDefault.effort, levels) },
  };
}

/**
 * The effort a run on `model` (null: Claude Code's default model) can be given: `level` when the model has it, else the nearest lower one
 * (else its lowest); null when it has no effort setting. With no list, or a model the list does not hold, `level` stays.
 */
export function effortFor(models: ReportedModel[] | null, model: string | null, level: EffortLevel): EffortLevel | null {
  if (!models) return level;
  const entry = reportedGroups(models).find((g) => g.names.has(model ?? DEFAULT_VALUE))?.entry;
  const levels = levelsOf(entry, models);
  return levels.length > 0 ? nearest(level, levels) : null;
}

/** What choosing a model row stores: null (follow the org default) for the default's row, else the row's value. */
export const storedModel = (row: PickerRow): string | null => (row.isDefault ? null : row.id);

/** What choosing a level stores: null for the default level. */
export const storedEffort = (level: EffortLevel, effort: PickerEffort): EffortLevel | null => (level === effort.defaultLevel ? null : level);
