// Pure logic of the express path of "Create a new org": the steps it lists, the defaults every other question takes, the summary of those
// defaults and the express answers file (the four answers plus only the defaults the person edited). The defaults mirror the plugin's
// schema (`mode: express` in schemas/setup-answers.yaml); the file leaves a default out so the plugin applies it itself.
import type { ExpressAnswers, OrgPurpose, SetupAnswers, SetupData } from '../shared/setup';
import { SETUP_SCHEMA } from '../shared/setup';
import {
  deriveOrgId,
  emptyDraft,
  EXPRESS_STEP_IDS,
  stagesFor,
  stepsFor,
  summaryRows,
  toAnswers,
  validateStep,
  type Draft,
  type StepId,
  type SummaryBlock,
} from './create-org-logic';

/** The departments `departments: suggested` stands for, by purpose (the plugin's "Express suggested sets"). */
const SUGGESTED: Record<OrgPurpose, readonly string[]> = {
  job: ['operations'],
  product: ['engineering', 'design-brand', 'growth-social', 'business'],
  startup: ['engineering', 'business', 'design-brand', 'growth-social', 'legal', 'finance'],
  company: ['engineering', 'business', 'legal', 'finance', 'tax', 'operations'],
  personal: ['health', 'money', 'paperwork'],
};

/** The suggested set of a purpose (a job adds engineering for a technical profile). With the plugin data, ids the catalog does not list are left out. */
export function suggestedDepartments(purpose: OrgPurpose | null, profile: Draft['profile'], data?: SetupData): string[] {
  if (purpose === null) return [];
  const ids = purpose === 'job' && profile === 'technical' ? [...SUGGESTED.job, 'engineering'] : [...SUGGESTED[purpose]];
  return data ? ids.filter((id) => data.catalog.some((c) => c.id === id && (!c.personalOnly || purpose === 'personal'))) : ids;
}

/** The default about.stage of a purpose. */
export const defaultStage = (purpose: OrgPurpose | null): string => (purpose === 'job' ? 'new in the role' : purpose === 'personal' ? 'setting up' : 'idea');

export const ABOUT_DEFAULT = 'not decided yet';
export const COS_DEFAULT = 'Chief of staff';

/**
 * The steps of the flow: "Start fresh" or "I already have a system" first, the intro and notes folder when there is a system, then the
 * choice of way, then the express questions or the full wizard's steps.
 */
export function flowSteps(d: Draft): StepId[] {
  if (d.existing === null && d.mode === null) return ['start'];
  const lead: StepId[] = d.existing === 'existing' ? ['start', 'existing', 'mode'] : ['start', 'mode'];
  if (d.mode === null) return lead;
  return [...lead, ...(d.mode === 'express' ? EXPRESS_STEP_IDS : stepsFor(d))];
}

/** The screens before the questions; the step list and the step count leave them out. */
const LEAD_STEPS: readonly StepId[] = ['start', 'existing', 'mode'];

/** The steps shown in the list (the first choices are not part of it). */
export const listedSteps = (d: Draft): StepId[] => flowSteps(d).filter((s) => !LEAD_STEPS.includes(s));

/** The summary screen of the chosen way. */
export const summaryStepOf = (d: Draft): StepId => (d.mode === 'express' ? 'x-summary' : 'summary');

/**
 * The draft with every blank answer set to its express default (a copy). An answer the person gave or edited stays. The level is always company
 * (express is never a holding), a stage that does not fit the purpose goes back to the default, and `suggested` departments follow purpose and profile.
 */
export function withExpressDefaults(d: Draft, data?: SetupData): Draft {
  const o = structuredClone(d);
  if (o.purpose !== null) o.level = 'company';
  if (o.language.files.trim() === '') o.language.files = o.language.chat;
  o.profile ??= 'non-technical';
  if (o.about.what.trim() === '') o.about.what = ABOUT_DEFAULT;
  if (o.about.why.trim() === '') o.about.why = ABOUT_DEFAULT;
  if (o.about.stage === null || !stagesFor(o.purpose, o.level).includes(o.about.stage)) o.about.stage = defaultStage(o.purpose);
  if (o.names.cos.trim() === '') o.names.cos = COS_DEFAULT;
  o.names.ceo.mode ??= 'later';
  o.gates.mode ??= 'accept';
  o.destructive ??= 'deny';
  o.models.cos ??= 'opus';
  o.models.departments ??= 'opus';
  o.policy.mode ??= 'none';
  o.employerRules.mode ??= 'none';
  o.remoteHq.mode ??= 'none';
  if (o.purpose === 'job') o.hostedOn ??= 'undecided';
  o.repos.mode ??= 'none';
  o.roadmap.mode ??= 'none';
  o.attribution.mode ??= 'default';
  o.enablePlugin ??= true;
  if (o.expressDepartments === 'suggested') {
    o.catalog = suggestedDepartments(o.purpose, o.profile, data);
    o.noDepartments = false;
  }
  for (const id of o.catalog) {
    if ((o.names.departments[id] ?? '').trim() === '') o.names.departments[id] = data?.catalog.find((c) => c.id === id)?.role ?? id;
  }
  return o;
}

/** The ids of the express questions, in order, that carry answers (the rest of the summary lists defaults). */
const ANSWERED_KEYS = ['language.chat', 'org.purpose', 'org.name', 'org.id', 'departments'] as const;

/** The step "Edit" opens for each answered row of the express summary. */
export const ANSWER_EDIT_STEP: Record<(typeof ANSWERED_KEYS)[number], StepId> = {
  'language.chat': 'x-language',
  'org.purpose': 'x-purpose',
  'org.name': 'x-name',
  'org.id': 'x-name',
  departments: 'x-departments',
};

export interface ExpressSummary {
  /** The four questions' answers, each with the step that edits it. */
  answers: Array<{ edit: StepId; row: SummaryBlock['rows'][number] }>;
  /** Every default, grouped by the step that edits it (the question steps of the full wizard; the plugin question has its own). */
  defaults: SummaryBlock[];
}

/** What the express summary lists: the four answers, then every default with the step to edit it. */
export function expressSummary(d: Draft, data: SetupData): ExpressSummary {
  const full = withExpressDefaults(d, data);
  const blocks = summaryRows(full, data);
  const all = blocks.flatMap((b) => b.rows);
  const answers = ANSWERED_KEYS.flatMap((k) => {
    const row = all.find((r) => r.key === k);
    return row ? [{ edit: ANSWER_EDIT_STEP[k], row }] : [];
  });
  const defaults = blocks
    .map((b): SummaryBlock => ({ step: b.step === 'summary' ? 'x-plugin' : b.step, rows: b.rows.filter((r) => !(ANSWERED_KEYS as readonly string[]).includes(r.key) && r.key !== 'org.level') }))
    .filter((b) => b.rows.length > 0);
  return { answers, defaults };
}

// ---------- checks ----------

/**
 * The errors of one step of the flow. The choice of way needs an answer; each express question checks what the wizard checks for it
 * (the express language question only the chat language); any other step is the full wizard's, checked on the draft with defaults.
 */
export function validateFlowStep(step: StepId, d: Draft, data: SetupData): Record<string, string> {
  switch (step) {
    case 'start':
      return d.existing === null ? { 'setup.start': 'createOrg.err.required' } : {};
    case 'existing':
      return d.notes.mode === null || (d.notes.mode === 'picked' && d.notes.path.trim() === '') ? { 'existing.notes': 'createOrg.err.notesNeeded' } : {};
    case 'mode':
      return d.mode === null ? { 'setup.mode': 'createOrg.err.required' } : {};
    case 'x-language': {
      const e = validateStep('language-profile', d, data);
      return 'language.chat' in e ? { 'language.chat': e['language.chat'] } : {};
    }
    case 'x-purpose': {
      const e = validateStep('purpose-level', d, data);
      return 'org.purpose' in e ? { 'org.purpose': e['org.purpose'] } : {};
    }
    case 'x-name':
      return validateStep('name-id', d, data);
    case 'x-departments':
      if (d.expressDepartments === null) return { 'departments.express': 'createOrg.err.required' };
      return d.expressDepartments === 'pick' ? validateStep('departments', d, data) : {};
    case 'x-summary':
    case 'x-plugin':
      return {};
    default:
      return d.mode === 'express' ? validateStep(step, withExpressDefaults(d, data), data) : validateStep(step, d, data);
  }
}

/** The first express question whose answer does not pass, with its errors; null when all pass. */
export function firstInvalidExpress(d: Draft, data: SetupData): { step: StepId; errors: Record<string, string> } | null {
  for (const step of ['x-language', 'x-purpose', 'x-name', 'x-departments'] as const) {
    const errors = validateFlowStep(step, d, data);
    if (Object.keys(errors).length > 0) return { step, errors };
  }
  return null;
}

// ---------- the express answers file ----------

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The draft holding only the four answers (the departments as resolved), to know which values are defaults. */
function answersOnly(full: Draft): Draft {
  const o = emptyDraft();
  o.language.chat = full.language.chat;
  o.purpose = full.purpose;
  o.name = full.name;
  o.id = full.id;
  o.catalog = [...full.catalog];
  o.noDepartments = full.noDepartments;
  o.expressDepartments = 'pick';
  return o;
}

/**
 * The express answers file for a draft whose express questions pass: `mode: express`, the language, the purpose, the name, the departments
 * (`suggested` or the picked list), and only the other keys whose value is not the default (so an edited default is in the file, an untouched one is not).
 */
export function toExpressAnswers(d: Draft, data?: SetupData): ExpressAnswers {
  const full = withExpressDefaults(d, data);
  const a = toAnswers(full);
  const b: SetupAnswers = toAnswers(withExpressDefaults(answersOnly(full), data));
  const out: ExpressAnswers = {
    schema: SETUP_SCHEMA,
    mode: 'express',
    language: { chat: a.language.chat },
    org: { purpose: a.org.purpose, name: a.org.name, ...(a.org.id !== deriveOrgId(a.org.name) ? { id: a.org.id } : {}) },
    departments: d.expressDepartments === 'suggested' ? 'suggested' : a.departments,
  };
  if (a.language.files !== b.language.files) out.language.files = a.language.files;
  if (!same(a.ceo, b.ceo)) out.ceo = a.ceo;
  const about: Partial<SetupAnswers['about']> = {};
  for (const k of ['what', 'why', 'stage'] as const) if (a.about[k] !== b.about[k]) about[k] = a.about[k];
  if (Object.keys(about).length > 0) out.about = about;
  const names: Partial<SetupAnswers['names']> = {};
  if (a.names.cos !== b.names.cos) names.cos = a.names.cos;
  if (a.names.ceo !== b.names.ceo) names.ceo = a.names.ceo;
  if (!same(a.names.departments, b.names.departments)) names.departments = a.names.departments;
  if (Object.keys(names).length > 0) out.names = names;
  if (!same(a.gates, b.gates)) out.gates = a.gates;
  if (a.destructive !== b.destructive) out.destructive = a.destructive;
  if (!same(a.models, b.models)) out.models = a.models;
  if (!same(a.policy, b.policy)) out.policy = a.policy;
  if (a.employer_rules !== b.employer_rules) out.employer_rules = a.employer_rules;
  if (!same(a.remote, b.remote)) out.remote = a.remote;
  if (!same(a.repos, b.repos)) {
    out.repos = a.repos;
    if (a.issues_home !== undefined) out.issues_home = a.issues_home;
  }
  if (!same(a.roadmap, b.roadmap)) out.roadmap = a.roadmap;
  if (!same(a.attribution, b.attribution)) out.attribution = a.attribution;
  if (a.enable_plugin !== b.enable_plugin) out.enable_plugin = a.enable_plugin;
  if (a.existing !== undefined) out.existing = a.existing;
  return out;
}
