// What is known of a plan's trial: what gives it another fingerprint, and when a task can be created.
import { describe, expect, it } from 'vitest';
import { trialFingerprint, Trials, type TrialOutcome, type TrialSubject } from '../../src/main/scheduled/trial-state';
import { writesShared, type TrialStatus } from '../../src/shared/scheduled-trial';

const mail = { name: 'mail', url: 'https://mail.example/mcp' };
const docs = { name: 'docs', url: 'https://docs.example/mcp' };
const subject: TrialSubject = { instructions: 'Write the digest', scope: { connectors: [mail, docs], repository: 'acme/app' }, account: 'acc' };
const scoped = (scope: Partial<TrialSubject['scope']>): TrialSubject => ({ ...subject, scope: { ...subject.scope, ...scope } });

const passed: TrialOutcome = { status: 'passed', report: { read: ['mail'], would: [], unsure: [], refused: [] } };
const failed: TrialOutcome = { status: 'failed', failure: 'unreadable', said: 'no' };
const impossible: TrialOutcome = { status: 'impossible', silent: ['mail'] };

const reached = (status: TrialStatus, trials = new Trials()): Trials => {
  if (status === 'none') return trials;
  const end = trials.begin('org', subject)!;
  if (status !== 'running') end({ passed, failed, impossible }[status]);
  return trials;
};

describe('the fingerprint', () => {
  it.each<[string, TrialSubject]>([
    ['a character of the instructions', { ...subject, instructions: 'Write the digesT' }],
    ['a space after them', { ...subject, instructions: 'Write the digest ' }],
    ['a connector name', scoped({ connectors: [{ ...mail, name: 'mails' }, docs] })],
    ['a connector address', scoped({ connectors: [{ ...mail, url: `${mail.url}/` }, docs] })],
    ['one connector more', scoped({ connectors: [mail, docs, { name: 'chat', url: 'https://chat.example/mcp' }] })],
    ['one connector less', scoped({ connectors: [mail] })],
    ['another repository', scoped({ repository: 'acme/hr' })],
    ['no repository', scoped({ repository: null })],
    ['another account', { ...subject, account: 'acd' }],
  ])('changes with %s, and the pass does not count', (_what, other) => {
    const trials = reached('passed');
    expect(trialFingerprint(other)).not.toBe(trialFingerprint(subject));
    expect(trials.state('org', other, true)).toMatchObject({ status: 'none', canCreate: false });
  });

  it('does not change with the order of the connectors', () => {
    expect(trialFingerprint(scoped({ connectors: [docs, mail] }))).toBe(trialFingerprint(subject));
  });

  it('keeps apart texts that would run together', () => {
    const one = scoped({ connectors: [{ name: 'a', url: 'bc' }] });
    const two = scoped({ connectors: [{ name: 'ab', url: 'c' }] });
    expect(trialFingerprint(one)).not.toBe(trialFingerprint(two));
  });
});

describe('writing in a shared place', () => {
  it('is naming a place it updates that others use', () => {
    expect(writesShared({ updates: 'the board' })).toBe(true);
    expect(writesShared({ updates: 'the board', connectors: [] })).toBe(true);
    expect(writesShared({ updates: 'the board', onlyMe: true })).toBe(false);
    expect(writesShared({ updates: ' ' })).toBe(true);
  });

  it('is assumed with a connector when no place is stated', () => {
    expect(writesShared({ connectors: [mail] })).toBe(true);
    expect(writesShared({ connectors: [mail], onlyMe: true })).toBe(false);
    expect(writesShared({ connectors: [] })).toBe(false);
    expect(writesShared({})).toBe(false);
  });

  it('is not when it is said to update nothing', () => {
    expect(writesShared({ updates: '', connectors: [mail] })).toBe(false);
  });
});

describe('the state', () => {
  it.each<[TrialStatus, boolean]>([
    ['none', false],
    ['running', false],
    ['passed', true],
    ['failed', false],
    ['impossible', false],
  ])('%s: created when needed only if passed, always when not needed', (status, can) => {
    const trials = reached(status);
    expect(trials.state('org', subject, true)).toMatchObject({ status, needed: true, canCreate: can, fingerprint: trialFingerprint(subject) });
    expect(trials.state('org', subject, false)).toMatchObject({ status, needed: false, canCreate: true });
  });

  it('gives what the trial ended with', () => {
    expect(reached('passed').state('org', subject, true).report).toEqual({ read: ['mail'], would: [], unsure: [], refused: [] });
    expect(reached('failed').state('org', subject, true)).toMatchObject({ failure: 'unreadable', said: 'no' });
    expect(reached('impossible').state('org', subject, true).silent).toEqual(['mail']);
  });

  it('is never needed when trials are only offered', () => {
    for (const status of ['none', 'running', 'failed'] as const)
      expect(reached(status, new Trials('offered')).state('org', subject, true)).toMatchObject({ status, needed: false, canCreate: true });
  });

  it('skips only an impossible trial, until a new one begins', () => {
    for (const status of ['none', 'running', 'passed', 'failed'] as const) {
      const trials = reached(status);
      expect(trials.skip('org', subject)).toBe(false);
      expect(trials.state('org', subject, true).skipped).toBeUndefined();
    }
    const trials = reached('impossible');
    expect(trials.skip('org', subject)).toBe(true);
    expect(trials.state('org', subject, true)).toMatchObject({ status: 'impossible', skipped: true, canCreate: true });
    trials.begin('org', subject);
    expect(trials.state('org', subject, true)).toMatchObject({ status: 'running', canCreate: false });
    expect(trials.state('org', subject, true).skipped).toBeUndefined();
  });

  it('runs one trial of a plan at a time, and a new one drops the earlier pass', () => {
    const trials = reached('passed');
    const end = trials.begin('org', subject)!;
    expect(trials.begin('org', subject)).toBeNull();
    expect(trials.state('org', subject, true)).toMatchObject({ status: 'running', canCreate: false });
    expect(trials.state('org', subject, true).report).toBeUndefined();
    end(failed);
    expect(trials.state('org', subject, true)).toMatchObject({ status: 'failed', canCreate: false });
  });

  it('ignores a second ending, a late one and one after forget', () => {
    const trials = new Trials();
    const first = trials.begin('org', subject)!;
    first(failed);
    first(passed);
    expect(trials.state('org', subject, true).status).toBe('failed');
    const second = trials.begin('org', subject)!;
    first(passed);
    expect(trials.state('org', subject, true).status).toBe('running');
    trials.forget('org');
    second(passed);
    expect(trials.state('org', subject, true).status).toBe('none');
    trials.begin('org', subject);
    second(passed);
    expect(trials.state('org', subject, true).status).toBe('running');
  });

  it('is not seen by another org', () => {
    const trials = reached('passed');
    expect(trials.state('other', subject, true)).toMatchObject({ status: 'none', canCreate: false });
    trials.forget('other');
    expect(trials.state('org', subject, true).status).toBe('passed');
  });

  it('holds twenty per org, the oldest out and never a running one', () => {
    const trials = new Trials();
    const nth = (n: number): TrialSubject => ({ ...subject, instructions: `task ${n}` });
    const status = (n: number): TrialStatus => trials.state('org', nth(n), true).status;
    trials.begin('org', nth(0));
    for (let n = 1; n <= 20; n++) trials.begin('org', nth(n))!(passed);
    expect([status(0), status(1), status(2), status(20)]).toEqual(['running', 'none', 'passed', 'passed']);
    // Begun again, it is the newest.
    trials.begin('org', nth(2))!(passed);
    trials.begin('org', nth(21))!(passed);
    expect([status(2), status(3), status(4)]).toEqual(['passed', 'none', 'passed']);
  });
});
