import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import en from '../../src/shared/strings/en.json';
import { CreateOrgStep } from '../../src/renderer/create-org/CreateOrgStep';
import { nextLabelKey, stepLabelKey, stepUnlockKey } from '../../src/renderer/create-org-flow';
import {
  expressSummary,
  firstInvalidExpress,
  flowSteps,
  listedSteps,
  suggestedDepartments,
  summaryStepOf,
  toExpressAnswers,
  validateFlowStep,
  withExpressDefaults,
} from '../../src/renderer/create-org-express';
import { changePurposeOrLevel, emptyDraft, renameOrg, stepsFor, type Draft, type StepId } from '../../src/renderer/create-org-logic';
import { toExpressYaml, type SetupData } from '../../src/shared/setup';
import { t } from '../../src/shared/strings';

const table = en as Record<string, string>;
const cat = (id: string, role: string, personalOnly = false) => ({ id, role, purpose: `${role} work`, advisory: false, personalOnly });
const data: SetupData = {
  pluginVersion: '0.32.0',
  catalog: [cat('engineering', 'Engineering'), cat('design-brand', 'Design and brand'), cat('growth-social', 'Growth'), cat('business', 'Business'), cat('legal', 'Legal'), cat('finance', 'Finance'), cat('tax', 'Tax'), cat('operations', 'Operations'), cat('health', 'Health', true), cat('money', 'Money', true), cat('paperwork', 'Paperwork', true)],
  gates: [],
  tiers: ['opus', 'sonnet', 'haiku'],
};

/** A draft with the four express answers given. */
function answered(purpose: NonNullable<Draft['purpose']>, over: (d: Draft) => void = () => undefined): Draft {
  let d = emptyDraft();
  d.mode = 'express';
  d.language.chat = 'it';
  d = changePurposeOrLevel(d, { purpose }).draft;
  renameOrg(d, 'Acme Labs');
  d.expressDepartments = 'suggested';
  over(d);
  return d;
}
const file = (d: Draft) => parse(toExpressYaml(toExpressAnswers(d, data))) as Record<string, unknown>;

describe('express answers file', () => {
  it('is minimal: mode, language, purpose, name, departments suggested', () => {
    expect(file(answered('product'))).toEqual({
      schema: 'setup-answers/1',
      mode: 'express',
      language: { chat: 'it' },
      org: { purpose: 'product', name: 'Acme Labs' },
      departments: 'suggested',
    });
  });
  it('writes a picked list of catalog departments, and an empty list for none', () => {
    const picked = answered('startup', (d) => {
      d.expressDepartments = 'pick';
      d.catalog = ['engineering', 'legal'];
    });
    expect(file(picked).departments).toEqual([{ from: 'catalog', id: 'engineering' }, { from: 'catalog', id: 'legal' }]);
    expect(file(picked).names).toBeUndefined();
    const none = answered('startup', (d) => {
      d.expressDepartments = 'pick';
      d.noDepartments = true;
    });
    expect(file(none).departments).toEqual([]);
  });
  it('includes an edited default and only that one', () => {
    const d = answered('company', (x) => {
      x.profile = 'technical';
      x.models.cos = 'sonnet';
      x.models.departments = 'opus';
      x.about.what = 'A tool for bakers';
    });
    const f = file(d);
    expect(f.ceo).toEqual({ profile: 'technical' });
    expect(f.models).toEqual({ cos: 'sonnet', departments: 'opus' });
    expect(f.about).toEqual({ what: 'A tool for bakers' });
    for (const k of ['gates', 'destructive', 'names', 'remote', 'attribution', 'enable_plugin', 'repos', 'roadmap', 'policy']) expect(f, k).not.toHaveProperty(k);
  });
  it('a default edited back to its value is left out', () => {
    expect(file(withExpressDefaults(answered('product'), data))).toEqual(file(answered('product')));
  });
  it('writes the org id only when it differs from the derived one, and a file language only when it differs from the chat language', () => {
    const f = file(answered('personal', (d) => {
      d.id = 'LABS';
      d.language.files = 'en';
    }));
    expect(f.org).toEqual({ purpose: 'personal', id: 'LABS', name: 'Acme Labs' });
    expect(f.language).toEqual({ chat: 'it', files: 'en' });
  });
  it('writes edited repositories with their issues home, and a custom attribution', () => {
    const d = answered('product', (x) => {
      x.repos = { mode: 'list', items: [{ slug: 'me/app', role: 'The app', visibility: 'private', protected: false, exists: true }] };
      x.issuesHome = 'me/app';
      x.attribution = { mode: 'none', commit: '', pr: '' };
    });
    const f = file(d);
    expect(f.repos).toEqual([{ slug: 'me/app', role: 'The app', visibility: 'private', protected: false, exists: true }]);
    expect(f.issues_home).toBe('me/app');
    expect(f.attribution).toBe('none');
  });
  it('quotes values a YAML 1.1 reader would misread', () => {
    const d = answered('product');
    d.language.chat = 'no';
    expect(toExpressYaml(toExpressAnswers(d, data))).toContain('chat: "no"');
  });
  it('is never a holding: the level is not written', () => {
    const d = answered('company');
    d.level = 'holding';
    expect(file(d).org).toEqual({ purpose: 'company', name: 'Acme Labs' });
  });
});

describe('express defaults', () => {
  it('fill every blank with the plugin defaults', () => {
    const f = withExpressDefaults(answered('product'), data);
    expect(f.language.files).toBe('it');
    expect(f.profile).toBe('non-technical');
    expect(f.about).toEqual({ what: 'not decided yet', why: 'not decided yet', stage: 'idea' });
    expect(f.names.cos).toBe('Chief of staff');
    expect(f.names.ceo.mode).toBe('later');
    expect([f.gates.mode, f.destructive, f.models.cos, f.models.departments]).toEqual(['accept', 'deny', 'opus', 'opus']);
    expect([f.remoteHq.mode, f.repos.mode, f.roadmap.mode, f.attribution.mode, f.enablePlugin]).toEqual(['none', 'none', 'none', 'default', true]);
    expect(f.catalog).toEqual(['engineering', 'design-brand', 'growth-social', 'business']);
    expect(f.names.departments.engineering).toBe('Engineering');
  });
  it('the stage follows the purpose', () => {
    expect(withExpressDefaults(answered('job'), data).about.stage).toBe('new in the role');
    expect(withExpressDefaults(answered('personal'), data).about.stage).toBe('setting up');
    expect(withExpressDefaults(answered('job'), data).hostedOn).toBe('undecided');
  });
  it('the suggested sets match the plugin, and a technical job adds engineering', () => {
    expect(suggestedDepartments('job', 'non-technical')).toEqual(['operations']);
    expect(suggestedDepartments('job', 'technical')).toEqual(['operations', 'engineering']);
    expect(suggestedDepartments('startup', null)).toEqual(['engineering', 'business', 'design-brand', 'growth-social', 'legal', 'finance']);
    expect(suggestedDepartments('company', null)).toEqual(['engineering', 'business', 'legal', 'finance', 'tax', 'operations']);
    expect(suggestedDepartments('personal', null)).toEqual(['health', 'money', 'paperwork']);
  });
  it('an answer already given is kept', () => {
    const f = withExpressDefaults(answered('product', (d) => void (d.names.cos = 'Chief')), data);
    expect(f.names.cos).toBe('Chief');
  });
});

describe('express step flow', () => {
  it('starts on the choice of way with nothing preselected', () => {
    expect(flowSteps(emptyDraft())).toEqual(['start']);
    expect(flowSteps({ ...emptyDraft(), existing: 'fresh' })).toEqual(['start', 'mode']);
    const html = renderToStaticMarkup(<CreateOrgStep step="mode" draft={emptyDraft()} data={data} errors={{}} update={() => undefined} changePurpose={() => undefined} onEdit={() => undefined} />);
    expect(html).toContain(t('createOrg.o.mode.express'));
    expect(html).toContain(t('createOrg.o.mode.advanced'));
    expect(html).not.toMatch(/checked=""/);
  });
  it('the choice needs an answer', () => {
    expect(validateFlowStep('mode', emptyDraft(), data)).toEqual({ 'setup.mode': 'createOrg.err.required' });
    expect(validateFlowStep('mode', { ...emptyDraft(), mode: 'advanced' }, data)).toEqual({});
  });
  it('express lists the four questions, the summary and the folder', () => {
    const d = { ...emptyDraft(), mode: 'express' as const };
    expect(listedSteps(d)).toEqual(['x-language', 'x-purpose', 'x-name', 'x-departments', 'x-summary', 'folder']);
    expect(flowSteps(d)[0]).toBe('start');
    expect(summaryStepOf(d)).toBe('x-summary');
  });
  it('advanced is the full wizard, unchanged', () => {
    const d = { ...emptyDraft(), mode: 'advanced' as const };
    expect(listedSteps(d)).toEqual(stepsFor(d));
    expect(summaryStepOf(d)).toBe('summary');
  });
  it('each question checks only its own answer', () => {
    const d = { ...emptyDraft(), mode: 'express' as const };
    expect(Object.keys(validateFlowStep('x-language', d, data))).toEqual(['language.chat']);
    expect(Object.keys(validateFlowStep('x-purpose', d, data))).toEqual(['org.purpose']);
    expect(Object.keys(validateFlowStep('x-name', d, data))).toContain('org.name');
    expect(Object.keys(validateFlowStep('x-departments', d, data))).toEqual(['departments.express']);
    expect(validateFlowStep('x-departments', { ...d, expressDepartments: 'suggested' }, data)).toEqual({});
    expect(validateFlowStep('x-departments', { ...d, expressDepartments: 'pick' }, data)).toHaveProperty('departments');
  });
  it('finds the first express question that does not pass, and none when all pass', () => {
    expect(firstInvalidExpress({ ...emptyDraft(), mode: 'express' }, data)?.step).toBe('x-language');
    expect(firstInvalidExpress(answered('product'), data)).toBeNull();
  });
  it('an edited full-wizard step is checked on the draft with defaults', () => {
    expect(validateFlowStep('about', answered('product'), data)).toEqual({});
    expect(validateFlowStep('names', answered('product'), data)).toEqual({});
    expect(validateFlowStep('gates', answered('product'), data)).toEqual({});
  });
  it('the footer leads to the folder from the express summary, and back to it from an edit', () => {
    expect(nextLabelKey('x-summary', false)).toBe('createOrg.chooseFolder');
    expect(nextLabelKey('models', true)).toBe('createOrg.backToSummary');
    expect(nextLabelKey('x-plugin', true)).toBe('createOrg.backToSummary');
  });
  it('every express screen has a label and says what it unlocks', () => {
    for (const s of ['start', 'existing', 'mode', 'x-language', 'x-purpose', 'x-name', 'x-departments', 'x-summary', 'x-plugin'] as StepId[]) {
      expect(table[stepLabelKey(s)], s).toBeTruthy();
      expect(table[stepUnlockKey(s)], s).toBeTruthy();
    }
  });
});

describe('express summary', () => {
  it('lists the four answers, each with the step that edits it', () => {
    const s = expressSummary(answered('product'), data);
    expect(s.answers.map((a) => [a.row.key, a.edit])).toEqual([['language.chat', 'x-language'], ['org.purpose', 'x-purpose'], ['org.name', 'x-name'], ['org.id', 'x-name'], ['departments', 'x-departments']]);
  });
  it('lists every default with the step that edits it, and none of the answers', () => {
    const s = expressSummary(answered('product'), data);
    const keys = s.defaults.flatMap((b) => b.rows.map((r) => r.key));
    expect(keys).toEqual(
      expect.arrayContaining(['ceo.profile', 'language.files', 'about.what.product', 'about.why.product', 'about.stage.product', 'names.cos', 'names.ceo', 'gates', 'destructive', 'models.cos', 'models.departments', 'remote.hq', 'repos', 'roadmap', 'attribution', 'enable_plugin']),
    );
    for (const k of ['language.chat', 'org.purpose', 'org.name', 'org.id', 'departments', 'org.level']) expect(keys, k).not.toContain(k);
    expect(s.defaults.map((b) => b.step)).toEqual(['language-profile', 'about', 'file-language', 'names', 'gates', 'models', 'policy', 'repos-attribution', 'x-plugin']);
  });
  it('a job lists its employer rules and where the hq is hosted', () => {
    const keys = expressSummary(answered('job'), data).defaults.flatMap((b) => b.rows.map((r) => r.key));
    expect(keys).toEqual(expect.arrayContaining(['employer_rules', 'remote.hosted_on', 'about.stage.job']));
  });
  it('shows the defaults on screen with an Edit link on each block', () => {
    const html = renderToStaticMarkup(<CreateOrgStep step="x-summary" draft={answered('product')} data={data} errors={{}} update={() => undefined} changePurpose={() => undefined} onEdit={() => undefined} />);
    expect(html).toContain(t('createOrg.expressAnswers'));
    expect(html).toContain(t('createOrg.q.ceo.profile'));
    expect(html.match(new RegExp(`>${t('createOrg.edit')}<`, 'g'))?.length).toBeGreaterThanOrEqual(5 + 9);
  });
  it('counts the to-dos the defaults add', () => {
    const html = renderToStaticMarkup(<CreateOrgStep step="x-summary" draft={answered('product')} data={data} errors={{}} update={() => undefined} changePurpose={() => undefined} onEdit={() => undefined} />);
    expect(html).toContain(t('createOrg.todo.deferred.names.ceo'));
  });
});
