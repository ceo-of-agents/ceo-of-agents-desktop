import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import en from '../src/shared/strings/en.json';
import { t } from '../src/shared/strings';

describe('t', () => {
  it('fills placeholders', () => {
    expect(t('cos.msg.approve', { code: 'X-A1' })).toBe('approve X-A1');
  });
  it('returns the key when unknown', () => {
    expect(t('nope.key')).toBe('nope.key');
  });
});

describe('skills strings built from a code', () => {
  const has = (key: string) => expect(t(key), key).not.toBe(key);
  it('every reason of a check, an import, a skipped skill, an account problem and a directory has a text', () => {
    for (const r of ['unknownSkill', 'notNeeded', 'problems', 'busy', 'commandFailed', 'notSignedIn', 'timeout', 'badOutput', 'tooLarge', 'changedDuring', 'copyFailed', 'unsafeFolder', 'writeFailed']) has(`skills.checkErr.${r}`);
    for (const r of ['notALink', 'notHttps', 'badHost', 'unsupported', 'network', 'timeout', 'notFound', 'badStatus', 'redirect', 'tooLarge', 'tooManyFiles', 'symlink', 'unsafePath', 'badArchive', 'pinMismatch', 'writeFailed', 'canceled', 'noSkills', 'unknownStage', 'notAFolder', 'unreadable']) has(`skills.dl.${r}`);
    for (const r of ['exists', 'badName', 'problems', 'symlink', 'tooLarge', 'tooManyFiles', 'writeFailed', 'unknown']) has(`skills.skip.${r}`);
    for (const r of ['name', 'description', 'keys']) has(`skills.account.problem.${r}`);
    for (const r of ['network', 'timeout', 'notFound', 'badStatus', 'tooLarge', 'badFile', 'commandFailed', 'redirect', 'unknown']) has(`skills.discover.reason.${r}`);
  });
});

describe('chapters strings built from a code', () => {
  const has = (key: string) => expect(t(key), key).not.toBe(key);
  it('every backfill failure, refusal, resume refusal and card problem has a text', () => {
    for (const r of ['timeout', 'commandFailed', 'notSignedIn', 'badOutput', 'unsafeFolder']) has(`chapters.backfill.err.${r}`);
    for (const r of ['updateOrg', 'unknownOrg', 'cantStart']) has(`chapters.backfill.refused.${r}`);
    for (const r of ['badSlug', 'empty', 'unknownOrg']) has(`chapters.resume.err.${r}`);
    for (const r of ['unknownSchema', 'badState', 'tooManyWords', 'invalidFrontmatter', 'missingTitle', 'badTheme', 'badDate', 'badLine', 'badResumedFrom', 'badSource', 'tooLarge', 'unreadable', 'badPeriodsFile', 'badPeriodSummary']) has(`chapters.problem.${r}`);
    expect(t('chapters.resumedFrom', { date: '14 Dec' })).toBe('Resumed from 14 Dec');
  });
});

/** Every call of t() or tn() under src whose first argument is a string literal (both branches of a condition); a template with ${} is skipped. */
function literalKeys(): { file: string; key: string; plural: boolean; vars: boolean }[] {
  const out: { file: string; key: string; plural: boolean; vars: boolean }[] = [];
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
  const literals = (n: ts.Expression): string[] => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return [n.text];
    if (ts.isConditionalExpression(n)) return [...literals(n.whenTrue), ...literals(n.whenFalse)];
    if (ts.isParenthesizedExpression(n)) return literals(n.expression);
    return [];
  };
  for (const file of walk('src')) {
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && (n.expression.text === 't' || n.expression.text === 'tn') && n.arguments.length > 0) {
        for (const key of literals(n.arguments[0])) out.push({ file, key, plural: n.expression.text === 'tn', vars: n.arguments.length > 1 });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

describe('strings used in code', () => {
  const found = literalKeys();
  const table = en as Record<string, string>;
  it('finds the calls (the scan itself works)', () => {
    expect(found.length).toBeGreaterThan(1000);
    expect(found.some((k) => k.plural)).toBe(true);
  });
  it('every literal key of t() and tn() has an English text (tn: the .one and .many forms)', () => {
    const missing = found.flatMap((k) => (k.plural ? [`${k.key}.one`, `${k.key}.many`] : [k.key]).filter((x) => !table[x]).map((x) => `${k.file}: ${x}`));
    expect(missing).toEqual([]);
  });
  it('a literal key whose text has placeholders is given values', () => {
    const bare = found.filter((k) => !k.plural && !k.vars && /\{\w+\}/.test(table[k.key] ?? '')).map((k) => `${k.file}: ${k.key}`);
    expect(bare).toEqual([]);
  });
  it('the backfill pass buttons exist', () => {
    for (const p of ['redo', 'lines']) expect(t(`timeline.backfill.${p}`)).not.toBe(`timeline.backfill.${p}`);
  });
});

// The labels of buttons, tabs and links that other texts name. A text takes them as a {placeholder}, so it follows the label.
const NAMED_LABELS = [
  'prereq.checkAgain', 'prereq.signIn', 'prereq.signIn.again', 'prereq.signIn.openTerminal', 'prereq.signIn.openTerminalWindows', 'prereq.signIn.codeShown', 'prereq.signIn.startWindow', 'prereq.signIn.startWindowWindows', 'prereq.plugin.install', 'prereq.plugin.tryAgain', 'prereq.plugin.copyDetails',
  'plugin.retry', 'plugin.update', 'thread.contextFull.continue', 'skills.connect', 'skills.tab.discover', 'sidebar.skills', 'sidebar.settings', 'createOrg.later',
  'createOrg.advanced', 'permission.always', 'menu.newSession', 'req.claude.install', 'req.claude.installLatest', 'req.claude.installAgain', 'req.git.install', 'req.git.installAgain', 'req.plugin.download', 'prereqFix.openDownloadPage', 'prereqFix.openSoftwareUpdate', 'scheduled.title', 'settings.section.general',
] as const;

describe('a text takes the label of a button as a parameter', () => {
  const table = en as Record<string, string>;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // After a word that points at a control, after ">" in a path, or (three words or more) anywhere.
  const pointed = (label: string) => {
    const lead = label.split(' ').length > 2 ? '' : "(?:\\b(?:[Cc]lick(?:ed)?|[Cc]hoose|[Pp]ress|[Uu]se|[Oo]pen|[Tt]ap|[Ss]elect|[Pp]ick|with|under|in|app's) |> )[“\"]?";
    return new RegExp(`${lead}${escape(label)}(?![\\w-])`);
  };
  it('no English text writes such a label by hand', () => {
    const patterns = NAMED_LABELS.map((k) => ({ label: table[k], re: pointed(table[k]) }));
    const byHand = Object.entries(table).flatMap(([key, text]) => patterns.filter((p) => text !== p.label && p.re.test(text)).map((p) => `${key}: ${p.label}`));
    expect(byHand).toEqual([]);
  });
});
