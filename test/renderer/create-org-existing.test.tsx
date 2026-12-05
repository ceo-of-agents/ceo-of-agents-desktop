// "I already have a system": the first choice, the intro with the notes folder, and `existing` in both answers files.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import en from '../../src/shared/strings/en.json';
import { CreateOrgStep } from '../../src/renderer/create-org/CreateOrgStep';
import { ExistingStep } from '../../src/renderer/create-org/steps-existing';
import { firstInvalidExpress, flowSteps, listedSteps, toExpressAnswers, validateFlowStep } from '../../src/renderer/create-org-express';
import { currentStage, nextStep, prevStep } from '../../src/renderer/create-org-flow';
import { changePurposeOrLevel, emptyDraft, existingOf, renameOrg, toAnswers, type Draft } from '../../src/renderer/create-org-logic';
import { toAnswersYaml, toExpressYaml, type SetupData } from '../../src/shared/setup';
import { t } from '../../src/shared/strings';

const table = en as Record<string, string>;
const data: SetupData = {
  pluginVersion: '0.32.0',
  catalog: ['engineering', 'design-brand', 'growth-social', 'business'].map((id) => ({ id, role: id, purpose: id, advisory: false, personalOnly: false })),
  gates: [],
  tiers: ['opus', 'sonnet', 'haiku'],
};

function answered(over: (d: Draft) => void = () => undefined): Draft {
  let d = emptyDraft();
  d.mode = 'express';
  d.language.chat = 'it';
  d = changePurposeOrLevel(d, { purpose: 'product' }).draft;
  renameOrg(d, 'Acme Labs');
  d.expressDepartments = 'suggested';
  over(d);
  return d;
}
const express = (d: Draft) => parse(toExpressYaml(toExpressAnswers(d, data))) as Record<string, unknown>;
const noop = () => undefined;

describe('the first choice', () => {
  it('opens the flow with neither choice preselected', () => {
    expect(flowSteps(emptyDraft())).toEqual(['start']);
    const html = renderToStaticMarkup(<CreateOrgStep step="start" draft={emptyDraft()} data={data} errors={{}} update={noop} changePurpose={noop} onEdit={noop} />);
    expect(html).toContain(t('createOrg.o.start.fresh'));
    expect(html).toContain(t('createOrg.o.start.existing'));
    expect(html).not.toMatch(/checked=""/);
  });
  it('needs an answer', () => {
    expect(validateFlowStep('start', emptyDraft(), data)).toEqual({ 'setup.start': 'createOrg.err.required' });
    expect(validateFlowStep('start', { ...emptyDraft(), existing: 'fresh' }, data)).toEqual({});
  });
  it('start fresh goes straight to the choice of way', () => {
    const d = { ...emptyDraft(), existing: 'fresh' as const };
    expect(flowSteps(d)).toEqual(['start', 'mode']);
    expect(nextStep(flowSteps(d), 'start')).toBe('mode');
  });
  it('a system adds the intro screen between the choice and the choice of way, and Back returns to it', () => {
    const d = { ...emptyDraft(), existing: 'existing' as const };
    expect(flowSteps(d)).toEqual(['start', 'existing', 'mode']);
    expect(nextStep(flowSteps(d), 'existing')).toBe('mode');
    expect(prevStep(flowSteps(d), 'mode')).toBe('existing');
  });
  it('the step list and count leave the first screens out, so the stage bar stays on "Describe your company"', () => {
    const d = answered((x) => void (x.existing = 'existing'));
    expect(listedSteps(d)).toEqual(['x-language', 'x-purpose', 'x-name', 'x-departments', 'x-summary', 'folder']);
    expect(currentStage({ ready: true, running: false, phase: null })).toBe('describe');
  });
  it('every new screen has a label and says what it unlocks', () => {
    for (const k of ['start', 'existing']) {
      expect(table[`createOrg.step.${k}`], k).toBeTruthy();
      expect(table[`createOrg.unlock.${k}`], k).toBeTruthy();
    }
  });
});

describe('the notes folder', () => {
  it('needs a folder or "no notes folder" before Next', () => {
    expect(validateFlowStep('existing', { ...emptyDraft(), existing: 'existing' }, data)).toEqual({ 'existing.notes': 'createOrg.err.notesNeeded' });
    const picked = { ...emptyDraft(), existing: 'existing' as const, notes: { mode: 'picked' as const, path: '/Users/me/Notes' } };
    expect(validateFlowStep('existing', picked, data)).toEqual({});
    expect(validateFlowStep('existing', { ...picked, notes: { mode: 'none', path: '' } }, data)).toEqual({});
    expect(validateFlowStep('existing', { ...picked, notes: { mode: 'picked', path: '' } }, data)).toHaveProperty('existing.notes');
  });
  it('the intro says what is read, why, what is never read, and what to expect from macOS', () => {
    const html = renderToStaticMarkup(<ExistingStep mode={null} path="" problem={null} errors={{}} onChoose={noop} onNone={noop} />);
    for (const k of ['reads.1', 'reads.2', 'reads.3', 'why', 'never', 'chatAsks', 'access', 'local']) expect(html, k).toContain(t(`createOrg.existing.${k}`).replace(/'/g, '&#x27;'));
    expect(t('createOrg.existing.access')).toMatch(/Documents.*Desktop.*iCloud Drive/);
    expect(t('createOrg.existing.access')).toMatch(/Allow/);
    expect(t('createOrg.existing.access')).toMatch(/skipped/);
    expect(html).toContain(t('createOrg.existing.choose'));
    expect(html).toContain(t('createOrg.existing.none'));
  });
  it('a declined or cancelled pick is shown in plain words with Try again and Skip', () => {
    for (const problem of ['cancelled', 'unreadable'] as const) {
      const html = renderToStaticMarkup(<ExistingStep mode={null} path="" problem={problem} errors={{}} onChoose={noop} onNone={noop} />);
      expect(html).toContain(t(`createOrg.existing.${problem}`));
      expect(html).toContain(t('createOrg.existing.tryAgain'));
      expect(html).toContain(t('createOrg.existing.skip'));
    }
  });
  it('shows the picked folder, or that there is none', () => {
    expect(renderToStaticMarkup(<ExistingStep mode="picked" path="/Users/me/Notes" problem={null} errors={{}} onChoose={noop} onNone={noop} />)).toContain('/Users/me/Notes');
    expect(renderToStaticMarkup(<ExistingStep mode="none" path="" problem={null} errors={{}} onChoose={noop} onNone={noop} />)).toContain(t('createOrg.existing.noneChosen'));
  });
});

describe('`existing` in the answers files', () => {
  const system = (mode: 'picked' | 'none', path = '') => (d: Draft) => {
    d.existing = 'existing';
    d.notes = { mode, path };
  };
  it('start fresh leaves it out of both files', () => {
    expect(express(answered((d) => void (d.existing = 'fresh')))).not.toHaveProperty('existing');
    expect(existingOf(answered())).toEqual({});
  });
  it('a system without a notes folder is `existing: true` in both files', () => {
    expect(express(answered(system('none')))).toMatchObject({ existing: true });
    const full = answered(system('none'));
    expect(toAnswers(full).existing).toBe(true);
    expect(parse(toAnswersYaml(toAnswers(full)))).toMatchObject({ existing: true });
  });
  it('a system with a notes folder carries its absolute path in both files', () => {
    expect(express(answered(system('picked', '/Users/me/Notes')))).toMatchObject({ existing: { notes_path: '/Users/me/Notes' } });
    expect(toAnswers(answered(system('picked', 'C:\\Users\\me\\Notes'))).existing).toEqual({ notes_path: 'C:\\Users\\me\\Notes' });
    const y = toAnswersYaml(toAnswers(answered(system('picked', '/Users/me/My Notes'))));
    expect(parse(y)).toMatchObject({ existing: { notes_path: '/Users/me/My Notes' } });
  });
  it('switching back to start fresh forgets a picked folder (the file has no notes path)', () => {
    const d = answered(system('picked', '/Users/me/Notes'));
    d.existing = 'fresh';
    expect(JSON.stringify(express(d))).not.toContain('Notes');
  });
  it('the express file stays valid when only `existing` is added', () => {
    const d = answered(system('none'));
    expect(firstInvalidExpress(d, data)).toBeNull();
  });
});
