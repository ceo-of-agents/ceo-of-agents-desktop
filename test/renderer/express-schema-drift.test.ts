// Guards drift between the app's express defaults and the plugin's answers-file schema: the defaults are read from the
// schema text (its "Express path" section) in test/fixtures/plugin-schemas/setup-answers.yaml and compared with the app's.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ABOUT_DEFAULT, COS_DEFAULT, defaultStage, suggestedDepartments, toExpressAnswers, withExpressDefaults } from '../../src/renderer/create-org-express';
import { changePurposeOrLevel, emptyDraft, renameOrg, type Draft } from '../../src/renderer/create-org-logic';
import { SETUP_SCHEMA, type OrgPurpose } from '../../src/shared/setup';

const text = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'plugin-schemas', 'setup-answers.yaml'), 'utf8');
const section = text.slice(text.indexOf('# Express path (`mode: express`)'), text.indexOf('# Conventions'));
/** The default text of one key in the schema's list ("#     <key>   <text>", continuation lines indented further). */
function defaultOf(key: string): string {
  const lines = section.split('\n');
  const i = lines.findIndex((l) => l.startsWith(`#     ${key} `));
  expect(i, `schema lists a default for ${key}`).toBeGreaterThan(-1);
  const out = [lines[i].slice(`#     ${key}`.length).trim()];
  for (let j = i + 1; j < lines.length && /^#\s{20,}\S/.test(lines[j]); j++) out.push(lines[j].replace(/^#\s+/, ''));
  return out.join(' ');
}

const PURPOSES: OrgPurpose[] = ['job', 'product', 'startup', 'company', 'personal'];
function express(purpose: OrgPurpose, profile: Draft['profile'] = null): Draft {
  let d = emptyDraft();
  d.mode = 'express';
  d.language.chat = 'en';
  d = changePurposeOrLevel(d, { purpose }).draft;
  renameOrg(d, 'Acme Labs');
  d.profile = profile;
  d.expressDepartments = 'suggested';
  return withExpressDefaults(d);
}

describe('express defaults match the plugin schema', () => {
  it('the fixture is the schema with the express section', () => {
    expect(text).toContain(`schema: ${SETUP_SCHEMA}`);
    expect(section.length).toBeGreaterThan(500);
  });
  it('the scalar defaults', () => {
    const d = express('product');
    expect(defaultOf('language.files')).toMatch(/^the same as language\.chat/);
    expect(d.language.files).toBe(d.language.chat);
    expect(defaultOf('ceo.profile')).toMatch(/^non-technical/);
    expect(d.profile).toBe('non-technical');
    expect(defaultOf('org.level')).toMatch(/^company/);
    expect(d.level).toBe('company');
    expect(defaultOf('about.what, about.why')).toContain(`"${ABOUT_DEFAULT}"`);
    expect(d.about.what).toBe(ABOUT_DEFAULT);
    expect(d.about.why).toBe(ABOUT_DEFAULT);
    expect(defaultOf('names.cos')).toBe(COS_DEFAULT);
    expect(d.names.cos).toBe(COS_DEFAULT);
    expect(defaultOf('names.ceo')).toMatch(/^later/);
    expect(d.names.ceo.mode).toBe('later');
    expect(defaultOf('gates')).toMatch(/^accept .*destructive: deny/);
    expect(d.gates.mode).toBe('accept');
    expect(d.destructive).toBe('deny');
    expect(defaultOf('models')).toMatch(/^cos opus, departments opus/);
    expect(d.models.cos).toBe('opus');
    expect(d.models.departments).toBe('opus');
    expect(defaultOf('policy')).toMatch(/^none/);
    expect(d.policy.mode).toBe('none');
    expect(defaultOf('employer_rules')).toMatch(/^none/);
    expect(d.employerRules.mode).toBe('none');
    expect(defaultOf('remote.hq')).toMatch(/^none; for purpose job also remote\.hosted_on: undecided/);
    expect(d.remoteHq.mode).toBe('none');
    expect(express('job').hostedOn).toBe('undecided');
    expect(defaultOf('repos, roadmap')).toMatch(/^none/);
    expect(d.repos.mode).toBe('none');
    expect(d.roadmap.mode).toBe('none');
    expect(defaultOf('attribution')).toBe('default');
    expect(d.attribution.mode).toBe('default');
    expect(defaultOf('enable_plugin')).toBe('true');
    expect(d.enablePlugin).toBe(true);
  });
  it('the stage by purpose', () => {
    const text = defaultOf('about.stage');
    expect(text).toMatch(/^idea; for purpose job: new in the role; for personal: setting up/);
    for (const p of PURPOSES) expect(express(p).about.stage).toBe(p === 'job' ? 'new in the role' : p === 'personal' ? 'setting up' : 'idea');
    expect(defaultStage('job')).toBe('new in the role');
    expect(defaultStage('personal')).toBe('setting up');
    expect(defaultStage('product')).toBe('idea');
  });
  it('the suggested departments by purpose', () => {
    const lines = section.split('\n');
    for (const p of PURPOSES) {
      const l = lines.find((x) => new RegExp(`^#\\s+${p}\\s{2,}`).test(x));
      expect(l, `schema lists the suggested set of ${p}`).toBeDefined();
      const ids = (l as string).replace(/^#\s+\w+\s+/, '').replace(/\(.*\)/, '').split(',').map((s) => s.trim().split(' ')[0]).filter(Boolean);
      expect(suggestedDepartments(p, 'non-technical'), p).toEqual(ids);
    }
    expect(suggestedDepartments('job', 'technical')).toEqual(['operations', 'engineering']);
    expect(section).toContain('operations (plus engineering when ceo.profile is technical)');
  });
  it('the file the app writes names this schema and mode, and leaves defaults out', () => {
    const out = toExpressAnswers(express('product'));
    expect(out.schema).toBe(SETUP_SCHEMA);
    expect(out.mode).toBe('express');
    expect(Object.keys(out).sort()).toEqual(['departments', 'language', 'mode', 'org', 'schema']);
  });
});
