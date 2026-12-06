import { describe, expect, it } from 'vitest';
import {
  checkReasons,
  classifyInvocation,
  computeCheckStatus,
  computeForkState,
  estimateTokens,
  formatRef,
  isRoleRef,
  isScriptFile,
  isSkillName,
  isTrustedSource,
  marketplaceRepoOf,
  pathsOf,
  parseRef,
  sessionName,
  splitToolList,
  toolNamesOf,
  trustOf,
  type CheckRecord,
} from '../../src/shared/skills';
import { parseSkillsYaml, validRoleIds } from '../../src/shared/skills-yaml';
import { suggestRoles, words, type SuggestRole } from '../../src/shared/skills-suggest';
import { t } from '../../src/shared/strings';

const FP = (c: string) => `sha256:${c.repeat(64)}`;

describe('names and references', () => {
  it('kebab-case names up to 64 characters', () => {
    for (const ok of ['a', 'brand-review', 'a1-b2-c3', 'x'.repeat(64)]) expect(isSkillName(ok)).toBe(true);
    for (const bad of ['', 'Brand', 'brand_review', '-a', 'a-', 'a--b', 'a b', 'x'.repeat(65), '../x', 5, null]) expect(isSkillName(bad)).toBe(false);
  });
  it('parses and formats every reference form', () => {
    const forms = ['personal/brand-review', 'computer/notes', 'plugin/ceo-of-agents/intake', 'org/meeting-notes', 'org/ACME/brand-review', 'link/https://example.com/a/b?x=1', 'folder/My Skills'];
    for (const f of forms) {
      const p = parseRef(f);
      expect(p, f).not.toBeNull();
      expect(formatRef(p!)).toBe(f);
    }
    expect(parseRef('plugin/ceo-of-agents/intake')).toEqual({ kind: 'plugin', plugin: 'ceo-of-agents', name: 'intake' });
    expect(parseRef('org/ACME/brand-review')).toEqual({ kind: 'org', orgId: 'ACME', name: 'brand-review' });
  });
  it('refuses malformed references', () => {
    for (const bad of ['', 'personal', 'personal/', 'personal/Bad Name', 'personal/a/b', 'plugin/x', 'org/a/b/c', 'link/ftp://x', 'folder/a/b', 'folder/..', 'nope/x', 'org/x\n', 5, null, undefined]) expect(parseRef(bad), String(bad)).toBeNull();
  });
  it('only org/<name> and plugin refs are role refs; session names follow the table', () => {
    expect(isRoleRef('org/brand-review')).toBe(true);
    expect(isRoleRef('plugin/ceo-of-agents/intake')).toBe(true);
    expect(isRoleRef('org/ACME/brand-review')).toBe(false);
    expect(isRoleRef('personal/x')).toBe(false);
    expect(sessionName('org/brand-review')).toBe('brand-review');
    expect(sessionName('plugin/ceo-of-agents/intake')).toBe('ceo-of-agents:intake');
    expect(sessionName('personal/x')).toBeNull();
  });
});

describe('when a skill is used', () => {
  it('classifies the invocation from the frontmatter', () => {
    expect(classifyInvocation({})).toBe('auto-and-named');
    expect(classifyInvocation({ 'disable-model-invocation': true })).toBe('named-only');
    expect(classifyInvocation({ 'disable-model-invocation': 'true' })).toBe('named-only');
    expect(classifyInvocation({ 'user-invocable': false })).toBe('auto-only');
    expect(classifyInvocation({ 'user-invocable': true })).toBe('auto-and-named');
    expect(classifyInvocation({ 'disable-model-invocation': true, 'user-invocable': false })).toBe('named-only');
  });
  it('reads paths, tool lists and the token estimate', () => {
    expect(pathsOf({ paths: ['src/**', ' docs/*.md '] })).toEqual(['src/**', 'docs/*.md']);
    expect(pathsOf({ paths: 'a/**, b/**' })).toEqual(['a/**', 'b/**']);
    expect(pathsOf({})).toBeUndefined();
    expect(splitToolList('Read Bash(git add *) Grep')).toEqual(['Read', 'Bash(git add *)', 'Grep']);
    expect(splitToolList('Read, Bash(a, b)')).toEqual(['Read', 'Bash(a, b)']);
    expect(splitToolList(['Read', 'Edit'])).toEqual(['Read', 'Edit']);
    expect(toolNamesOf(['Bash(git *)', 'Read', 'Bash(ls)'])).toEqual(['Bash', 'Read']);
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(401)).toBe(101);
  });
});

describe('check rules', () => {
  it('R1: script extensions, the executable bit and anything under scripts/', () => {
    for (const f of ['a.sh', 'x/Y.PY', 'run.command', 'lib.wasm', 'tool.exe', 'a.ps1']) expect(isScriptFile(f, false), f).toBe(true);
    expect(isScriptFile('notes.md', false)).toBe(false);
    expect(isScriptFile('notes.md', true)).toBe(true);
    expect(isScriptFile('scripts/data.txt', false)).toBe(true);
    expect(isScriptFile('a/scripts/b/data.txt', false)).toBe(true);
    expect(isScriptFile('myscripts/data.txt', false)).toBe(false);
  });
  it('R1 and R2 give reasons; a text-only skill with no tools needs nothing', () => {
    const plain = { files: [{ path: 'SKILL.md', isScript: false }], allowedTools: [], origin: { kind: 'folder' } as const };
    expect(checkReasons(plain)).toEqual([]);
    expect(checkReasons({ ...plain, files: [...plain.files, { path: 'scripts/run.sh', isScript: true }] })).toEqual([{ rule: 'R1', files: ['scripts/run.sh'] }]);
    expect(checkReasons({ ...plain, allowedTools: ['Bash(git *)'] })).toEqual([{ rule: 'R2', tools: ['Bash(git *)'] }]);
  });
  it('R3: a link, a non-official marketplace, an account skill that is not the user\'s or the provider\'s', () => {
    const base = { files: [], allowedTools: [] };
    expect(checkReasons({ ...base, origin: { kind: 'link' } })).toEqual([{ rule: 'R3', why: 'link' }]);
    expect(checkReasons({ ...base, origin: { kind: 'plugin', plugin: 'x', marketplace: 'some-market' } })).toEqual([{ rule: 'R3', why: 'marketplace' }]);
    expect(checkReasons({ ...base, origin: { kind: 'plugin', plugin: 'x', marketplace: 'm', official: true } })).toEqual([]);
    // names alone never make a plugin trusted
    expect(checkReasons({ ...base, origin: { kind: 'plugin', plugin: 'x', marketplace: 'claude-plugins-official' } })).toEqual([{ rule: 'R3', why: 'marketplace' }]);
    expect(checkReasons({ ...base, origin: { kind: 'plugin', plugin: 'ceo-of-agents', marketplace: 'claude-plugins-official' } })).toEqual([{ rule: 'R3', why: 'marketplace' }]);
    expect(checkReasons({ ...base, origin: { kind: 'plugin', plugin: 'ceo-of-agents', marketplace: 'ceo-of-agents', official: false } })).toEqual([{ rule: 'R3', why: 'marketplace' }]);
    expect(checkReasons({ ...base, origin: { kind: 'personal', manifestSource: 'anthropic' } })).toEqual([]);
    expect(checkReasons({ ...base, origin: { kind: 'personal', manifestSource: 'custom' } })).toEqual([]);
    expect(checkReasons({ ...base, origin: { kind: 'personal', manifestSource: 'custom', creatorType: 'organization' } })).toEqual([{ rule: 'R3', why: 'account-source' }]);
    // unknown values are treated conservatively (engineering test T1 is unverified)
    expect(checkReasons({ ...base, origin: { kind: 'personal', manifestSource: 'brand-new-value' } })).toEqual([{ rule: 'R3', why: 'account-source' }]);
    expect(checkReasons({ ...base, origin: { kind: 'personal' } })).toEqual([{ rule: 'R3', why: 'account-source' }]);
  });
  it('trust: provider, official plugin, ceo-of-agents, org skills; or own', () => {
    expect(trustOf({ kind: 'personal', manifestSource: 'anthropic-example' })).toBe('trusted');
    expect(trustOf({ kind: 'plugin', plugin: 'a', marketplace: 'm', official: true })).toBe('trusted');
    expect(trustOf({ kind: 'plugin', plugin: 'a', marketplace: 'claude-plugins-official' })).toBeNull();
    expect(trustOf({ kind: 'plugin', plugin: 'ceo-of-agents', marketplace: 'claude-plugins-official' })).toBeNull();
    expect(trustOf({ kind: 'plugin', plugin: 'ceo-of-agents' })).toBeNull();
    expect(trustOf({ kind: 'org' })).toBe('trusted');
    expect(trustOf({ kind: 'folder' })).toBeNull();
    expect(trustOf({ kind: 'link' }, true)).toBe('own');
  });
});

describe('check status table', () => {
  const R = [{ rule: 'R1', files: ['a.sh'] }] as const;
  const rec = (status: CheckRecord['status'], fingerprint: string, date = '2026-12-01'): CheckRecord => ({ status, date, by: 'app-check', fingerprint });
  const st = (over: Partial<Parameters<typeof computeCheckStatus>[0]>) => computeCheckStatus({ reasons: R.map((x) => ({ ...x, files: [...x.files] })), trust: null, fingerprint: FP('a'), records: [], ...over });
  it('not needed, own and trusted do not block', () => {
    expect(st({ reasons: [] })).toMatchObject({ status: 'not-needed', blocks: false });
    expect(st({ trust: 'own' })).toMatchObject({ status: 'own', blocks: false });
    expect(st({ trust: 'trusted' })).toMatchObject({ status: 'trusted', blocks: false });
  });
  it('needed and running block', () => {
    expect(st({})).toMatchObject({ status: 'needed', blocks: true });
    expect(st({ running: true })).toMatchObject({ status: 'running', blocks: true });
  });
  it('a record for this fingerprint decides: passed and allowed pass, failed blocks', () => {
    expect(st({ records: [rec('passed', FP('a'))] })).toMatchObject({ status: 'passed', blocks: false });
    expect(st({ records: [rec('allowed', FP('a'))] })).toMatchObject({ status: 'allowed', blocks: false });
    expect(st({ records: [rec('failed', FP('a'))] })).toMatchObject({ status: 'failed', blocks: true });
  });
  it('a record for another fingerprint is "Changed since check" and blocks', () => {
    const r = st({ records: [rec('passed', FP('b'), '2026-11-01'), rec('allowed', FP('c'), '2026-12-02')] });
    expect(r.status).toBe('changed');
    expect(r.blocks).toBe(true);
    expect(r.record?.fingerprint).toBe(FP('c'));
  });
  it('a record for this fingerprint wins over older ones', () => {
    expect(st({ records: [rec('passed', FP('b')), rec('passed', FP('a'))] }).status).toBe('passed');
  });
});

describe('fork state table', () => {
  const s = (over: Partial<Parameters<typeof computeForkState>[0]>) => computeForkState({ copy: FP('a'), base: FP('a'), original: FP('a'), ...over });
  it('same as the original', () => {
    expect(s({})).toMatchObject({ adapted: false, originalChanged: false, originalAvailable: true, skipped: false });
  });
  it('adapted when the copy differs from the base', () => {
    expect(s({ copy: FP('b') })).toMatchObject({ adapted: true, originalChanged: false });
  });
  it('the original changed when it differs from the base and from seen', () => {
    expect(s({ original: FP('c') })).toMatchObject({ originalChanged: true, skipped: false });
    expect(s({ original: FP('c'), seen: FP('c') })).toMatchObject({ originalChanged: false, skipped: true });
    expect(s({ original: FP('c'), seen: FP('d') }).originalChanged).toBe(true);
  });
  it('states combine', () => {
    expect(s({ copy: FP('b'), original: FP('c') })).toMatchObject({ adapted: true, originalChanged: true });
  });
  it('original not available is information only', () => {
    expect(s({ original: null })).toMatchObject({ originalAvailable: false, originalChanged: false, needsCheck: false });
  });
  it('carries the incoming check and plugin files flags', () => {
    expect(s({ incomingNeedsCheck: true, needsPluginFiles: true })).toMatchObject({ needsCheck: true, needsPluginFiles: true });
  });
});

describe('company/skills.yaml parsing', () => {
  const GOOD = `schema: skills/1
roles:
  cos:
    skills: [org/meeting-notes, plugin/ceo-of-agents/intake]
  design-brand:
    mode: only-assigned
    skills: [org/brand-review]
copies:
  brand-review:
    origin:
      kind: personal
      provider: claude
      ref: personal/brand-review
      version: "2026-11-30T10:12:00Z"
      fingerprint: "${FP('a')}"
    copied: 2026-12-05
    seen: "${FP('b')}"
    check:
      status: passed
      date: 2026-12-05
      by: app-check
off: [org/old-checklist]
`;
  const DEPTS = ['design-brand', 'engineering'];
  it('reads the documented example', () => {
    const r = parseSkillsYaml(GOOD, DEPTS);
    expect(r.fileProblem).toBeNull();
    expect(r.problems).toEqual([]);
    expect(r.file.roles.cos.skills).toEqual(['org/meeting-notes', 'plugin/ceo-of-agents/intake']);
    expect(r.file.roles['design-brand']).toEqual({ mode: 'only-assigned', skills: ['org/brand-review'] });
    expect(r.file.copies['brand-review']).toEqual({
      origin: { kind: 'personal', provider: 'claude', ref: 'personal/brand-review', version: '2026-11-30T10:12:00Z', fingerprint: FP('a') },
      copied: '2026-12-05',
      seen: FP('b'),
      check: { status: 'passed', date: '2026-12-05', by: 'app-check' },
    });
    expect(r.file.off).toEqual(['org/old-checklist']);
  });
  it('a file problem gives an empty result and never throws', () => {
    for (const [text, code] of [
      [': : :\n  - [', 'invalidYaml'],
      ['schema: skills/2\n', 'unknownSchema'],
      ['', 'unknownSchema'],
      ['roles: {}\n', 'unknownSchema'],
      ['- a\n- b\n', 'notMapping'],
      [`schema: skills/1\n# ${'x'.repeat(70 * 1024)}\n`, 'tooLarge'],
    ] as const) {
      const r = parseSkillsYaml(text, DEPTS);
      expect(r.fileProblem, code).toBe(code);
      expect(Object.keys(r.file.roles)).toEqual([]);
    }
  });
  it('role ids: cos or a department id of org.yaml matching the pattern', () => {
    const r = parseSkillsYaml('schema: skills/1\nroles:\n  ghost: {skills: []}\n  Bad_Id: {skills: []}\n  engineering: {skills: [org/a]}\n  cos: {}\n', DEPTS);
    expect(Object.keys(r.file.roles).sort()).toEqual(['cos', 'engineering']);
    expect(r.problems.filter((p) => p.code === 'badRole').map((p) => p.role).sort()).toEqual(['Bad_Id', 'ghost']);
    expect([...validRoleIds(['ok-id', 'Bad', '-x'])].sort()).toEqual(['cos', 'ok-id']);
  });
  it('bad references, duplicates and non-role references are problems and left out', () => {
    const r = parseSkillsYaml('schema: skills/1\nroles:\n  cos:\n    mode: weird\n    skills: [org/a, org/a, "org/Bad Name", personal/x, org/ACME/y, plugin/p/q, 5]\n', DEPTS);
    expect(r.file.roles.cos.skills).toEqual(['org/a', 'plugin/p/q']);
    expect(r.file.roles.cos.mode).toBeUndefined();
    expect(r.problems.map((p) => p.code).sort()).toEqual(['badMode', 'badRef', 'badRef', 'duplicateRef', 'notRoleRef', 'notRoleRef']);
  });
  it('at most 32 per role', () => {
    const list = Array.from({ length: 40 }, (_, i) => `org/s${i}`).join(', ');
    const r = parseSkillsYaml(`schema: skills/1\nroles:\n  cos:\n    skills: [${list}]\n`, DEPTS);
    expect(r.file.roles.cos.skills).toHaveLength(32);
    expect(r.problems.filter((p) => p.code === 'tooMany')).toHaveLength(1);
  });
  it('copies need a kebab key and a valid origin; unknown keys are ignored; __proto__ is just a key', () => {
    const r = parseSkillsYaml(`schema: skills/1\nextra: 1\ncopies:\n  Bad Name: {origin: {kind: personal, ref: personal/a, fingerprint: "${FP('a')}"}}\n  ok-one: {origin: {kind: nope, ref: personal/a, fingerprint: "${FP('a')}"}}\n  fine: {origin: {kind: computer, ref: computer/fine, fingerprint: "${FP('c')}"}, copied: 2026-01-02}\n`, DEPTS);
    expect(Object.keys(r.file.copies)).toEqual(['fine']);
    expect(r.problems.map((p) => p.code).sort()).toEqual(['badCopy', 'badCopyName']);
    const proto = parseSkillsYaml('schema: skills/1\nroles:\n  __proto__: {skills: [org/a]}\n', DEPTS);
    expect(Object.keys(proto.file.roles)).toEqual([]);
    expect(({} as Record<string, unknown>).skills).toBeUndefined();
  });
});

describe('suggestions', () => {
  const roles: SuggestRole[] = [
    { roleId: 'cos', displayName: 'Chief of Staff', personaName: 'Ada', purpose: 'Frames, routes, records and challenges' },
    { roleId: 'design-brand', displayName: 'Design and brand', personaName: 'Dsgn', catalogId: 'design-brand', purpose: 'Identity, assets and voice rules' },
    { roleId: 'engineering', displayName: 'Engineering', personaName: 'Engr', catalogId: 'engineering', purpose: 'Code, CI and releases' },
    { roleId: 'legal', displayName: 'Legal', personaName: 'Lgl', catalogId: 'legal' },
  ];
  it('words drops stop words, plurals and reads color as colour', () => {
    expect(words('The Brand colors and the logos for a team')).toEqual(['brand', 'colour', 'logo', 'team']);
  });
  it('a brand skill is suggested for design and brand, with the matched words', () => {
    const s = suggestRoles({ name: 'brand-review', description: 'Review a logo and the colours against the brand guide' }, roles);
    expect(s[0].roleId).toBe('design-brand');
    expect(s[0].matched).toEqual(expect.arrayContaining(['brand', 'logo']));
    expect(s.length).toBeLessThanOrEqual(3);
  });
  it('a contract skill is suggested for legal and a bug skill for engineering', () => {
    expect(suggestRoles({ name: 'contract-summary', description: 'Summarise the terms of a contract and the privacy clauses' }, roles)[0].roleId).toBe('legal');
    expect(suggestRoles({ name: 'bug-triage', description: 'Reproduce a bug, write a test and prepare the release note' }, roles)[0].roleId).toBe('engineering');
  });
  it('a generic skill with a vague description gets none', () => {
    expect(suggestRoles({ name: 'notes', description: 'Keep notes in a tidy way for any kind of meeting or idea' }, roles)).toEqual([]);
    expect(suggestRoles({ name: 'summariser', description: 'Make things shorter and clearer for people', whenToUse: 'When the user wants a summary' }, roles)).toEqual([]);
    // one passing mention of a keyword is not enough
    expect(suggestRoles({ name: 'notes', description: 'Review your notes before the meeting' }, roles)).toEqual([]);
  });
  it('at most three, best first, deterministic', () => {
    const many: SuggestRole[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ roleId: id, displayName: 'Brand design', catalogId: 'design-brand' }));
    const a = suggestRoles({ name: 'brand-design-kit', description: 'logo colour typography' }, many);
    expect(a.map((x) => x.roleId)).toEqual(['a', 'b', 'c']);
    expect(suggestRoles({ name: 'brand-design-kit', description: 'logo colour typography' }, many)).toEqual(a);
  });
});

describe('strings', () => {
  it('every skills code has a sentence', () => {
    const codes = [
      ...['invalidFrontmatter', 'missingName', 'missingDescription', 'notKebab', 'nameMismatch', 'unreadable', 'symlink', 'tooLarge', 'tooManyFiles', 'badRole', 'badMode', 'badRef', 'notRoleRef', 'duplicateRef', 'tooMany', 'badCopyName', 'badCopy', 'badOff', 'missingOrgSkill', 'missingBase', 'baseEdited'].map((c) => `skills.problem.${c}`),
      ...['invalidYaml', 'notMapping', 'unknownSchema', 'tooLarge'].map((c) => `skills.fileProblem.${c}`),
      ...['not-signed-in', 'api-key', 'oauth-token', 'third-party', 'sync-off', 'command-failed'].map((c) => `skills.account.${c}`),
      ...['unknownOrg', 'unknownRole', 'unknownSource', 'unknownSkill', 'closedOrg', 'badName', 'badRef', 'orgUnreadable', 'fileProblem', 'tooLargeFile', 'conflict', 'writeFailed', 'problems', 'symlink', 'tooLarge', 'tooManyFiles', 'exists', 'missing', 'cosHasNoMode', 'notADraft', 'blocked', 'clash', 'full', 'large', 'needs-tool-grant'].map((c) => `skills.err.${c}`),
    ];
    for (const k of codes) expect(t(k), k).not.toBe(k);
  });
});

describe('verified marketplace source', () => {
  it('marketplaceRepoOf: github repo, github url (with .git), anything else is null', () => {
    expect(marketplaceRepoOf({ source: 'github', repo: 'Anthropics/Claude-Plugins-Official' })).toBe('anthropics/claude-plugins-official');
    expect(marketplaceRepoOf({ source: 'git', url: 'https://github.com/owner/repo.git' })).toBe('owner/repo');
    expect(marketplaceRepoOf({ source: 'url', url: 'https://github.com/owner/repo' })).toBe('owner/repo');
    expect(marketplaceRepoOf({ source: 'directory', path: '/x/y' })).toBeNull();
    expect(marketplaceRepoOf({ source: 'file', path: '/x/y.json' })).toBeNull();
    expect(marketplaceRepoOf({ source: 'git', url: 'https://gitlab.com/owner/repo.git' })).toBeNull();
    expect(marketplaceRepoOf({ source: 'git', url: 'https://github.com.evil.io/owner/repo' })).toBeNull();
    expect(marketplaceRepoOf({ source: 'github', repo: 'a/b/c' })).toBeNull();
    expect(marketplaceRepoOf({ source: 'github', repo: '../x' })).toBeNull();
    expect(marketplaceRepoOf({ source: 'github', repo: 'o wner/r' })).toBeNull();
    expect(marketplaceRepoOf({ source: 'github' })).toBeNull();
    expect(marketplaceRepoOf('anthropics/x')).toBeNull();
    expect(marketplaceRepoOf(null)).toBeNull();
    expect(marketplaceRepoOf([])).toBeNull();
  });
  it('isTrustedSource: provider owners, the listed repos of a plugin, nothing else', () => {
    expect(isTrustedSource('probe', 'anthropics/claude-plugins-official')).toBe(true);
    expect(isTrustedSource('probe', 'evil/claude-plugins-official')).toBe(false);
    expect(isTrustedSource('ceo-of-agents', 'ceo-of-agents/ceo-of-agents-core')).toBe(true);
    expect(isTrustedSource('ceo-of-agents', 'IamGiolaga/CEO-of-Agents')).toBe(true);
    expect(isTrustedSource('ceo-of-agents', 'evil/ceo-of-agents')).toBe(false);
    expect(isTrustedSource('other', 'ceo-of-agents/ceo-of-agents-core')).toBe(false);
    expect(isTrustedSource('ceo-of-agents', null)).toBe(false);
    expect(isTrustedSource('ceo-of-agents', undefined)).toBe(false);
    expect(isTrustedSource('__proto__', 'x/y')).toBe(false);
    expect(isTrustedSource('constructor', 'x/y')).toBe(false);
  });
});
