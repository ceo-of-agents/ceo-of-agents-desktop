import { describe, expect, it } from 'vitest';
import { isModel } from '../../src/main/settings';
import { resolveRun } from '../../src/main/org/thread-run';
import { effortFor, modelPicker, storedEffort, storedModel, type PickerInput, type ReportedModel } from '../../src/shared/model-list';

const ALL = ['low', 'medium', 'high', 'xhigh', 'max'];
// Invented data in the reported shape.
const LIST: ReportedModel[] = [
  { value: 'default', displayName: 'Default', resolvedModel: 'claude-large-9' },
  { value: 'huge', displayName: 'Huge 9', resolvedModel: 'claude-huge-9', supportsEffort: true, supportedEffortLevels: ALL },
  { value: 'large', displayName: 'Large 9', description: 'For hard work', resolvedModel: 'claude-large-9', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] },
  { value: 'claude-large-9', displayName: 'Large 9 again', resolvedModel: 'claude-large-9' },
  { value: 'mid[1m]', displayName: 'Mid 9', resolvedModel: 'claude-mid-9[1m]', supportsEffort: true, supportedEffortLevels: ['medium', 'max'] },
  { value: 'small', displayName: 'Small 9', resolvedModel: 'claude-small-9' },
  { value: 'claude-large-8', displayName: 'Large 8', overflow: true, supportsEffort: true },
];

const view = (over: Partial<PickerInput> = {}) => modelPicker({ models: LIST, choice: { model: null, effort: null }, orgDefault: { model: null, effort: 'high' }, ...over });
const ids = (v: ReturnType<typeof view>) => v.rows.map((r) => r.id);
const row = (v: ReturnType<typeof view>, id: string) => v.rows.find((r) => r.id === id)!;
const choose = (model: string | null, over: Partial<PickerInput> = {}) => view({ choice: { model, effort: null }, ...over });

describe('modelPicker rows', () => {
  it('keeps the reported order, shows each model once and hides a covered default', () => {
    const v = view();
    expect(ids(v)).toEqual(['huge', 'large', 'mid[1m]', 'small', 'claude-large-8']);
    expect(row(v, 'large')).toEqual({ id: 'large', name: 'Large 9', description: 'For hard work', isDefault: true });
    expect(row(v, 'claude-large-8').more).toBe(true);
    expect(v.checked).toBe('large');
  });

  it('shows a default that no other entry stands for', () => {
    const v = view({ models: [{ value: 'default', displayName: 'Default', resolvedModel: 'claude-other' }, LIST[5]] });
    expect(ids(v)).toEqual(['default', 'small']);
    expect(v.checked).toBe('default');
    expect(storedModel(row(v, 'default'))).toBeNull();
  });

  it('lands the check on the one row, by alias or by full id', () => {
    for (const m of ['large', 'claude-large-9', 'default']) expect(choose(m).checked).toBe('large');
    expect(choose('claude-mid-9[1m]').checked).toBe('mid[1m]');
  });

  it('marks the org default, which can differ from the Claude Code default', () => {
    const v = view({ orgDefault: { model: 'claude-small-9', effort: 'high' } });
    expect(v.rows.filter((r) => r.isDefault).map((r) => r.id)).toEqual(['small']);
    expect(v.checked).toBe('small');
  });

  it('adds one row at the end for a choice outside the list', () => {
    const v = choose('claude-old-3');
    expect(v.rows[v.rows.length - 1]).toEqual({ id: 'claude-old-3', name: 'Old 3', outside: true });
    expect(v.checked).toBe('claude-old-3');
    expect(choose('mystery').rows.at(-1)).toMatchObject({ name: 'Mystery', outside: true });
    expect(ids(choose(null))).not.toContain('claude-old-3');
  });

  it('keeps a row for an org default outside the list', () => {
    const v = choose('small', { orgDefault: { model: 'elsewhere', effort: 'high' } });
    expect(v.rows.at(-1)).toEqual({ id: 'elsewhere', name: 'Elsewhere', outside: true, isDefault: true });
    expect(v.checked).toBe('small');
    const only = view({ orgDefault: { model: 'elsewhere', effort: 'high' } });
    expect(only.rows.filter((r) => r.outside)).toHaveLength(1);
    expect(only.checked).toBe('elsewhere');
  });

  it('takes an alias with no entry of its own to the model the chat resolved it to', () => {
    const models = LIST.filter((m) => m.value === 'claude-large-8' || m.value === 'small');
    expect(view({ models, orgDefault: { model: 'large', effort: 'high' }, resolved: 'claude-large-8' }).checked).toBe('large');
    expect(view({ models, orgDefault: { model: 'opus', effort: 'high' }, resolved: 'claude-opus-9', choice: { model: 'small', effort: null } }).rows.at(-1)).toMatchObject({ id: 'opus', isDefault: true });
    const withOpus: ReportedModel[] = [{ value: 'claude-opus-9', displayName: 'Opus 9' }, LIST[5]];
    expect(view({ models: withOpus, orgDefault: { model: 'opus', effort: 'high' }, resolved: 'claude-opus-9' }).checked).toBe('claude-opus-9');
  });

  it('follows COA_MODEL the way the run does', () => {
    const choice = { model: 'small', effort: null };
    const running = resolveRun({ choice, orgModel: 'huge', orgEffort: 'high', devModel: 'huge' }).model;
    expect(view({ choice, orgDefault: { model: 'huge', effort: 'high' }, running }).checked).toBe('huge');
  });

  it('is flat without the split, and when everything would be under More', () => {
    expect(view({ models: LIST.map(({ overflow: _, ...m }) => m) }).rows.some((r) => r.more)).toBe(false);
    expect(view({ models: [LIST[6]] }).rows.some((r) => r.more)).toBe(false);
  });

  it('falls back to the accepted aliases by plain name when there is no list', () => {
    const v = view({ models: null });
    expect(v.rows.map((r) => r.name)).toEqual(['Opus', 'Sonnet', 'Haiku', 'Fable', 'Claude Code default']);
    expect(v.rows.at(-1)).toEqual({ id: 'default', name: 'Claude Code default', isDefault: true });
    const tiers = view({ models: null, tiers: ['big', 'tiny'], orgDefault: { model: 'tiny', effort: 'high' } });
    expect(tiers.rows.map((r) => r.id)).toEqual(['big', 'tiny', 'opus', 'sonnet', 'haiku', 'fable']);
    expect(tiers.rows.filter((r) => r.isDefault).map((r) => r.id)).toEqual(['tiny']);
    expect(tiers.effort?.levels).toEqual(ALL);
    // A tier that is also an alias is listed once, in the tiers' place.
    expect(view({ models: null, tiers: ['sonnet', 'opus', 'sonnet'], orgDefault: { model: 'opus', effort: 'high' } }).rows.map((r) => r.id))
      .toEqual(['sonnet', 'opus', 'haiku', 'fable']);
  });

  it('shows only the current model while loading', () => {
    expect(view({ models: null, loading: true, orgDefault: { model: 'opus', effort: 'high' } }).rows).toEqual([{ id: 'opus', name: 'Opus', isDefault: true }]);
  });

  it('has exactly one check and one default in every case', () => {
    for (const models of [LIST, null]) {
      for (const orgModel of [null, 'large', 'sonnet', 'x']) {
        for (const model of [null, 'small', 'sonnet', 'y']) {
          const v = view({ models, choice: { model, effort: null }, orgDefault: { model: orgModel, effort: 'high' } });
          expect(v.rows.filter((r) => r.id === v.checked)).toHaveLength(1);
          expect(v.rows.filter((r) => r.isDefault)).toHaveLength(1);
          expect(new Set(ids(v)).size).toBe(v.rows.length);
        }
      }
    }
  });
});

describe('modelPicker effort', () => {
  const effort = (model: string, level: PickerInput['choice']['effort'], orgEffort: PickerInput['orgDefault']['effort'] = 'high') => view({ choice: { model, effort: level }, orgDefault: { model: null, effort: orgEffort } }).effort;

  it('offers the reported levels, else the five', () => {
    expect(effort('large', null)?.levels).toEqual(['low', 'medium', 'high']);
    expect(effort('claude-large-8', null)?.levels).toEqual(ALL);
    expect(effort('elsewhere', null)?.levels).toEqual(ALL);
  });

  it('has none for a model without effort', () => {
    expect(effort('small', null)).toBeNull();
    const one = (m: Partial<ReportedModel>) => view({ models: [{ value: 'a', displayName: 'A', ...m }], choice: { model: 'a', effort: null } }).effort;
    expect(one({ supportsEffort: false })).toBeNull();
    expect(one({})?.levels).toEqual(ALL);
  });

  it('uses the nearest lower level, else the lowest', () => {
    expect(effort('large', 'max')?.level).toBe('high');
    expect(effort('mid[1m]', 'xhigh')?.level).toBe('medium');
    expect(effort('mid[1m]', 'low')).toEqual({ levels: ['medium', 'max'], level: 'medium', defaultLevel: 'medium' });
  });

  it('stores null for the default level', () => {
    const e = effort('large', 'low')!;
    expect(storedEffort('high', e)).toBeNull();
    expect(storedEffort('low', e)).toBe('low');
  });
});

describe('effortFor', () => {
  it('keeps a level the model has, lowers one it has not, and gives none to a model without effort', () => {
    expect(effortFor(LIST, 'large', 'medium')).toBe('medium');
    expect(effortFor(LIST, 'large', 'max')).toBe('high');
    expect(effortFor(LIST, 'claude-large-9', 'max')).toBe('high');
    expect(effortFor(LIST, null, 'xhigh')).toBe('high');
    expect(effortFor(LIST, 'mid[1m]', 'low')).toBe('medium');
    expect(effortFor(LIST, 'small', 'high')).toBeNull();
  });
  it('keeps the level with no list or a model the list does not hold', () => {
    expect(effortFor(null, 'large', 'max')).toBe('max');
    expect(effortFor(LIST, 'claude-other-1', 'max')).toBe('max');
  });
});

describe('stored values', () => {
  it('every row stores null or a value the stored validator and --model accept', () => {
    for (const v of [view(), view({ models: null }), choose('claude-old-3[1m]')]) {
      for (const r of v.rows) {
        const stored = storedModel(r);
        if (r.isDefault) expect(stored).toBeNull();
        else expect(isModel(stored)).toBe(true);
      }
    }
  });
});
