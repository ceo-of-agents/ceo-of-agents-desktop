import { describe, expect, it } from 'vitest';
import { chatPickerInput, modelPatch, pickerData, pickerStatus, settingsPickerInput } from '../../src/renderer/model-picker-logic';
import type { ModelListState, PickerInput } from '../../src/shared/model-list';
import type { Settings, ThreadInfo } from '../../src/shared/types';
import { SAMPLE_MODELS } from './model-picker-sample';

const LIST: ModelListState = { models: SAMPLE_MODELS, loading: false, reason: null };
const input: Omit<PickerInput, 'models' | 'loading'> = { choice: { model: null, effort: null }, orgDefault: { model: 'opus', effort: 'high' } };
const row = (id: string, list = LIST) => pickerData(input, list).view.rows.find((r) => r.id === id)!;

describe('pickerStatus', () => {
  it('is loading only while there is no list, failed only with no list and a failed reading', () => {
    expect(pickerStatus({ models: null, loading: true, reason: null })).toBe('loading');
    expect(pickerStatus({ models: null, loading: false, reason: null })).toBe('loading');
    expect(pickerStatus({ models: null, loading: true, reason: 'timeout' })).toBe('loading');
    expect(pickerStatus({ models: null, loading: false, reason: 'timeout' })).toBe('failed');
    expect(pickerStatus({ ...LIST, loading: true })).toBe('ready');
    expect(pickerStatus({ ...LIST, reason: 'timeout' })).toBe('ready');
  });
});

describe('pickerData', () => {
  it('gives the rows, the checked one, the levels and the default', () => {
    const { props } = pickerData(input, LIST);
    expect(props.status).toBe('ready');
    expect(props.value).toBe('opus');
    expect(props.effort).toBe('high');
    expect(props.efforts?.map((e) => e.label)).toEqual(['Low', 'Medium', 'High', 'Extra high', 'Max']);
    expect(props.efforts?.find((e) => e.isDefault)?.value).toBe('high');
    expect(props.models.find((m) => m.isDefault)?.id).toBe('opus');
  });

  it('gives no effort for a model that has none, and no empty string anywhere', () => {
    const { props } = pickerData({ ...input, choice: { model: 'claude-haiku-4-5-20251001', effort: null } }, LIST);
    expect(props.efforts).toBeUndefined();
    expect(props.effort).toBeUndefined();
    for (const list of [LIST, { models: null, loading: true, reason: null }, { models: null, loading: false, reason: 'timeout' as const }]) {
      const data = pickerData({ choice: { model: null, effort: null }, orgDefault: { model: null, effort: 'high' } }, list);
      for (const m of data.props.models) expect([m.name, m.description ?? 'none']).not.toContain('');
    }
  });

  it('keeps the five levels for a model outside the list', () => {
    const { props } = pickerData({ ...input, choice: { model: 'claude-opus-4-1', effort: null } }, LIST);
    expect(props.models.at(-1)).toMatchObject({ id: 'claude-opus-4-1', outside: true });
    expect(props.efforts).toHaveLength(5);
  });
});

describe('modelPatch', () => {
  it('stores null for the default row', () => {
    expect(modelPatch(row('opus'), { model: 'sonnet', effort: null }, LIST)).toEqual({ model: null });
    expect(modelPatch(row('sonnet'), undefined, LIST)).toEqual({ model: 'sonnet' });
  });

  it('lowers only an effort the user chose', () => {
    expect(modelPatch(row('claude-opus-4-6'), { model: null, effort: 'xhigh' }, LIST)).toEqual({ model: 'claude-opus-4-6', effort: 'high' });
    expect(modelPatch(row('claude-opus-4-6'), { model: null, effort: null }, LIST)).toEqual({ model: 'claude-opus-4-6' });
    expect(modelPatch(row('claude-opus-4-6'), { model: null, effort: 'max' }, LIST)).toEqual({ model: 'claude-opus-4-6' });
    // no effort setting: the choice stays for a model that has one; the run passes none
    expect(modelPatch(row('claude-haiku-4-5-20251001'), { model: null, effort: 'max' }, LIST)).toEqual({ model: 'claude-haiku-4-5-20251001' });
  });
});

describe('picker inputs', () => {
  it('a chat: its choice, its default, what runs', () => {
    const thread = { runChoice: { model: 'sonnet', effort: null }, model: 'sonnet', resolvedModel: 'claude-sonnet-5-6', modelTiers: ['opus'] } as unknown as ThreadInfo;
    expect(chatPickerInput(thread, { model: 'haiku', effort: 'low' })).toEqual({ choice: thread.runChoice, orgDefault: { model: 'haiku', effort: 'low' }, running: 'sonnet', resolved: 'claude-sonnet-5-6', tiers: ['opus'] });
  });
  it('settings: the override over org.yaml', () => {
    const s = { model: 'sonnet', orgYamlModel: 'opus', effort: 'medium', modelTiers: [] } as unknown as Settings;
    const { view } = pickerData(settingsPickerInput(s), LIST);
    expect(view.checked).toBe('sonnet');
    expect(view.rows.find((r) => r.isDefault)?.id).toBe('opus');
  });
});
