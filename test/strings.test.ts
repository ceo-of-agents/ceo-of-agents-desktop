import { describe, expect, it } from 'vitest';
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
    for (const s of ['open', 'waiting', 'closed']) has(`chapters.state.${s}`);
    expect(t('chapters.resumedFrom', { date: '14 Dec' })).toBe('Resumed from 14 Dec');
  });
});
