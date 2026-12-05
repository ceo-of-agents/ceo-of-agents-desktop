// Role suggestions for a skill: local, deterministic, no model call. A score from the overlap between the skill's words (name,
// description, when-to-use) and a role's words (display name, id, persona, the charter's purpose line, and a keyword list per
// catalog id). A suggestion is never acted on and never pre-ticked: the UI shows it with its reason.
import { COS_ROLE } from './skills';

export interface SuggestRole {
  /** `cos` or a department id. */
  roleId: string;
  displayName?: string;
  personaName?: string;
  /** The first line under "## Purpose" of `departments/<id>/charter.md`. */
  purpose?: string;
  /** `from_catalog` of org.yaml (design-brand, engineering, legal, ...), else the department id is used for the keyword list. */
  catalogId?: string;
}

export interface SuggestSkill {
  name: string;
  description: string;
  whenToUse?: string;
}

export interface Suggestion {
  roleId: string;
  score: number;
  /** The shared words, for "Suggested: mentions brand, logo". */
  matched: string[];
}

/** A hit on a keyword or on the role's own name counts 2 (3 when the word is in the skill's name); a hit on the purpose line counts 1. */
export const SUGGEST_THRESHOLD = 3;
export const MAX_SUGGESTIONS = 3;

const STOP_WORDS = new Set(
  ('a an and are as at be but by can do does for from has have how if in into is it its of on or our so that the their them then there these they this to up use used uses using was we what when where which while who will with you your ' +
    'any all each every other more most some such than too very also just about after again before between both during here only own same should would could may might must need needs not no yes ' +
    'skill skills help helps make makes work works task tasks request requests user users file files').split(' '),
);

/** Keywords of a role kind. Catalog ids first; the chief of staff has its own list. */
export const CATALOG_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  'design-brand': ['design', 'brand', 'logo', 'colour', 'typography', 'visual', 'video', 'copy', 'identity', 'palette', 'font', 'graphic'],
  engineering: ['code', 'test', 'release', 'ci', 'review', 'security', 'bug', 'refactor', 'deploy', 'build', 'lint', 'commit', 'pull', 'debug'],
  legal: ['contract', 'terms', 'privacy', 'policy', 'compliance', 'gdpr', 'licence', 'clause', 'liability', 'legal'],
  finance: ['invoice', 'budget', 'expense', 'payment', 'accounting', 'ledger', 'revenue', 'forecast', 'cash', 'finance'],
  tax: ['tax', 'vat', 'deduction', 'filing', 'return'],
  marketing: ['campaign', 'audience', 'social', 'seo', 'newsletter', 'launch', 'content', 'marketing', 'growth'],
  sales: ['lead', 'pipeline', 'prospect', 'quote', 'deal', 'crm', 'sales', 'outreach'],
  support: ['ticket', 'customer', 'support', 'incident', 'helpdesk', 'faq'],
  data: ['data', 'query', 'sql', 'dashboard', 'metric', 'analysis', 'report', 'analytics'],
  product: ['roadmap', 'feature', 'backlog', 'spec', 'requirement', 'user', 'research', 'product'],
  hr: ['hiring', 'recruiting', 'onboarding', 'candidate', 'interview', 'payroll', 'people'],
  [COS_ROLE]: ['brief', 'decision', 'priority', 'inbox', 'handoff', 'agenda', 'delegate', 'triage'],
};

/** Words of a text: lower case, letters and digits, `color` read as `colour`, a final plural `s` dropped, stop words and one-letter words removed. */
export function words(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    let w = raw === 'color' || raw === 'colors' ? 'colour' : raw;
    if (w.length > 3 && w.endsWith('s') && !/(ss|is|us)$/.test(w)) w = w.slice(0, -1);
    if (w.length < 2 || STOP_WORDS.has(w) || STOP_WORDS.has(raw)) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

const keywordsFor = (r: SuggestRole): string[] => {
  const list = CATALOG_KEYWORDS[r.catalogId ?? ''] ?? CATALOG_KEYWORDS[r.roleId] ?? [];
  return list.flatMap((k) => words(k));
};

/** The score of one role for a skill, with the words that matched. */
export function scoreRole(skill: SuggestSkill, role: SuggestRole): Suggestion {
  const nameWords = words(skill.name.replace(/-/g, ' '));
  const bodyWords = words(`${skill.description} ${skill.whenToUse ?? ''}`);
  const strong = new Set([...keywordsFor(role), ...words(`${role.displayName ?? ''} ${role.roleId.replace(/-/g, ' ')} ${role.personaName ?? ''}`)]);
  const weak = new Set(words(role.purpose ?? ''));
  let score = 0;
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const w of [...nameWords, ...bodyWords]) {
    if (seen.has(w)) continue;
    seen.add(w);
    const inName = nameWords.includes(w);
    if (strong.has(w)) score += inName ? 3 : 2;
    else if (weak.has(w)) score += 1;
    else continue;
    matched.push(w);
  }
  return { roleId: role.roleId, score, matched };
}

/** At most 3 roles whose score passes the threshold, best first (ties by role id). Generic skills get none. */
export function suggestRoles(skill: SuggestSkill, roles: readonly SuggestRole[]): Suggestion[] {
  return roles
    .map((r) => scoreRole(skill, r))
    .filter((s) => s.score >= SUGGEST_THRESHOLD)
    .sort((a, b) => b.score - a.score || a.roleId.localeCompare(b.roleId))
    .slice(0, MAX_SUGGESTIONS);
}
