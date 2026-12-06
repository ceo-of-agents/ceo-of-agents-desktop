import { describe, expect, it } from 'vitest';
import { itemOwner, itemOwnerView } from '../../src/renderer/item-owner';
import type { OrgChart, WaitingItem } from '../../src/shared/types';

const deps = [{ id: 'engineering' }, { id: 'design-brand' }];
const decision = (card: Partial<NonNullable<WaitingItem['card']>> | null, kind: WaitingItem['kind'] = 'D'): WaitingItem => ({
  code: 'ACME-D1', kind, urgency: 'normal', text: 't', since: null, escalate: false, action: 'decide',
  ...(card ? { card: { context: '', options: [], recommendation: '', proposedBy: null, escalate: false, ...card } } : {}),
});

describe('itemOwner', () => {
  it('uses proposed_by: a department id in any case, and cos', () => {
    expect(itemOwner(decision({ proposedBy: ' Engineering ' }), deps)).toEqual({ kind: 'department', id: 'engineering' });
    expect(itemOwner(decision({ proposedBy: 'COS' }), deps)).toEqual({ kind: 'cos' });
  });
  it('falls back to needs analysis by when there is no proposed_by', () => {
    expect(itemOwner(decision({ analysisBy: 'design-brand' }), deps)).toEqual({ kind: 'department', id: 'design-brand' });
    expect(itemOwner(decision({ analysisBy: 'cos' }), deps)).toEqual({ kind: 'cos' });
  });
  it('does not fall back when proposed_by is set but not reliable', () => {
    expect(itemOwner(decision({ proposedBy: 'Max', analysisBy: 'engineering' }), deps)).toBeNull();
  });
  it('gives null for agent names, free text and unknown ids', () => {
    expect(itemOwner(decision({ proposedBy: 'max' }), deps)).toBeNull();
    expect(itemOwner(decision({ proposedBy: 'the legal team' }), deps)).toBeNull();
    expect(itemOwner(decision({ analysisBy: 'finance' }), deps)).toBeNull();
    expect(itemOwner(decision({}), deps)).toBeNull();
  });
  it('gives null for T items and for a D item without a card', () => {
    expect(itemOwner(decision({ proposedBy: 'cos' }, 'T'), deps)).toBeNull();
    expect(itemOwner(decision(null), deps)).toBeNull();
  });
  describe('action items', () => {
    const action = (owner?: string): WaitingItem => ({ code: 'ACME-A1', kind: 'A', urgency: 'normal', text: 't', since: null, escalate: false, action: 'ok', ...(owner === undefined ? {} : { owner }) });
    it('uses the owner marker: cos and a department id in any case', () => {
      expect(itemOwner(action('cos'), deps)).toEqual({ kind: 'cos' });
      expect(itemOwner(action('Engineering'), deps)).toEqual({ kind: 'department', id: 'engineering' });
      expect(itemOwner(action(' DESIGN-BRAND '), deps)).toEqual({ kind: 'department', id: 'design-brand' });
    });
    it('gives null for an unknown, empty or missing owner', () => {
      expect(itemOwner(action('finance'), deps)).toBeNull();
      expect(itemOwner(action('the team'), deps)).toBeNull();
      expect(itemOwner(action(''), deps)).toBeNull();
      expect(itemOwner(action(), deps)).toBeNull();
    });
    it('ignores the card of an A item', () => {
      expect(itemOwner({ ...action(), card: { context: '', options: [], recommendation: '', proposedBy: 'cos', escalate: false } }, deps)).toBeNull();
    });
  });
});

describe('itemOwnerView', () => {
  const chart = { departments: [{ id: 'engineering', displayName: 'Max', look: undefined }], looks: undefined } as unknown as OrgChart;
  it('names the department and the chief of staff, and is null without a chart', () => {
    expect(itemOwnerView(decision({ proposedBy: 'engineering' }), chart, 'Ada')).toMatchObject({ name: 'Max', target: { kind: 'department', id: 'engineering' } });
    expect(itemOwnerView(decision({ proposedBy: 'cos' }), chart, 'Ada')).toMatchObject({ name: 'Ada', target: { kind: 'cos' } });
    expect(itemOwnerView(decision({ proposedBy: 'cos' }), null, 'Ada')).toBeNull();
  });
});
