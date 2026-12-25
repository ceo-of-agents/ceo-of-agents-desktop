import { describe, expect, it, vi } from 'vitest';
import { canTryAgain, failureText, planTrialProps, trialAnnouncement, trialFacts } from '../../src/renderer/scheduled-trial-logic';
import type { TrialFailure, TrialState, TrialStatus } from '../../src/shared/scheduled-trial';
import en from '../../src/shared/strings/en.json';
import { t } from '../../src/shared/strings';

const STATUSES: TrialStatus[] = ['none', 'running', 'passed', 'failed', 'impossible'];
/** A record, so that a new reason does not compile until it is listed here. */
const FAILURES = Object.keys({
  off: 1, expired: 1, closedOrg: 1, account: 1, notSignedIn: 1, commandFailed: 1, unsafeFolder: 1, timeout: 1, tooLarge: 1, stopped: 1, orgUnread: 1,
  connectorMissing: 1, noReading: 1, rulesUnread: 1, unreadable: 1, unexpectedCall: 1,
} satisfies Record<TrialFailure, 1>) as TrialFailure[];

const state = (status: TrialStatus, needed: boolean, more: Partial<TrialState> = {}): TrialState => ({ fingerprint: 'f', needed, status, canCreate: !needed || status === 'passed', ...more });
const actions = () => ({ create: vi.fn(), tryIt: vi.fn() });
const props = (s: TrialState, on = actions()) => planTrialProps(s, on, { label: 'Create task' });

describe('planTrialProps', () => {
  it('offers creating and a trial when the task can be created, with no reason', () => {
    for (const s of [state('none', false), state('failed', false), state('passed', false), state('passed', true)]) {
      const on = actions();
      const p = props(s, on);
      expect([p.primary?.label, p.secondary?.label, p.blocked, p.primary?.blockedReason, p.secondary?.blockedReason]).toEqual(['Create task', 'Try it first', undefined, undefined, undefined]);
      p.primary?.onClick?.();
      p.secondary?.onClick?.();
      expect([on.create.mock.calls.length, on.tryIt.mock.calls.length]).toEqual([1, 1]);
    }
  });

  it('asks for the trial first when one is needed and none passed', () => {
    for (const s of [state('none', true), state('failed', true)]) {
      const on = actions();
      const p = props(s, on);
      expect([p.primary?.label, p.secondary, p.blocked]).toEqual(['Try it first', undefined, { label: 'Create task', reason: 'Others use the place it writes in: choose “Try it first” first.' }]);
      p.primary?.onClick?.();
      expect([on.tryIt.mock.calls.length, on.create.mock.calls.length]).toEqual([1, 0]);
    }
  });

  it('while it runs: busy and blocked when needed, else creating stays possible', () => {
    const needed = props(state('running', true));
    expect([needed.primary?.label, needed.primary?.busy, needed.blocked?.reason]).toEqual(['Try it first', true, t('scheduled.trial.wait')]);
    expect(needed.primary?.busyLabel).toBe('Trying it');
    const free = props(state('running', false));
    expect([free.primary?.label, free.primary?.busy, free.primary?.blockedReason, free.blocked]).toEqual(['Create task', undefined, undefined, undefined]);
    expect(free.secondary).toEqual({ label: 'Try it first', blockedReason: 'Trying it on this computer' });
  });

  it('blocks what cannot be tried when a trial is needed, with no way on', () => {
    const on = actions();
    const needed = props(state('impossible', true), on);
    expect([needed.primary, needed.secondary, needed.blocked]).toEqual([undefined, undefined, { label: 'Create task', reason: 'Others use the place it writes in, and this task cannot be tried, so it cannot be created. Choose “Change something”.' }]);
    const free = props(state('impossible', false), on);
    expect([free.primary?.label, free.secondary, free.blocked]).toEqual(['Create task', undefined, undefined]);
    free.primary?.onClick?.();
    expect([on.create.mock.calls.length, on.tryIt.mock.calls.length]).toEqual([1, 0]);
  });

  it('never lets a needed task with no pass be created', () => {
    for (const status of STATUSES.filter((x) => x !== 'passed')) {
      const on = actions();
      const p = props(state(status, true), on);
      p.primary?.onClick?.();
      p.secondary?.onClick?.();
      expect(on.create, status).not.toHaveBeenCalled();
    }
  });

  it('shows creating as under way', () => {
    expect(planTrialProps(state('passed', true), actions(), { label: 'Create task', busy: true }).primary?.busy).toBe(true);
  });
});

describe('the words of a trial', () => {
  it('has a sentence for every failure, and no second try where one cannot help', () => {
    for (const f of FAILURES) {
      expect(failureText(f), f).not.toBe(`scheduled.trial.failed.${f}`);
      expect(failureText(f), f).not.toContain('{');
    }
    expect(FAILURES.filter((f) => !canTryAgain(f))).toEqual(['off', 'expired', 'closedOrg']);
    expect(failureText('stopped')).toBe('You stopped the trial. It does not count.');
    expect(failureText('rulesUnread')).toBe('The trial did not read the rules of the one in charge, so it does not count. If those files were just added or renamed, sync the org, then choose “Try again”.');
  });

  it('says Nothing for an empty list, and Refused only when something was', () => {
    const empty = trialFacts({ read: [], would: [], unsure: [], refused: [] });
    expect(empty.map((f) => [f.id, f.value])).toEqual([['read', 'Nothing'], ['would', 'Nothing'], ['unsure', 'Nothing']]);
    const full = trialFacts({ read: [], nothingRead: true, would: ['a'], unsure: ['b'], refused: ['send'] });
    expect(full.map((f) => f.value)).toEqual(['It found nothing to read.', ['a'], ['b'], ['send']]);
  });

  it('announces its own line, never a text of the run', () => {
    expect(STATUSES.map((s) => trialAnnouncement(state(s, false, { failure: 'unreadable', said: 'RUN TEXT' })))).toEqual([
      '', t('scheduled.trial.running'), t('scheduled.trial.title'), failureText('unreadable'), t('scheduled.trial.unavailable'),
    ]);
  });

  it('names a button only through a parameter filled from its label', () => {
    const table = en as Record<string, string>;
    const labels = ['scheduled.create', 'scheduled.create.confirm', 'scheduled.try', 'scheduled.trial.stop', 'scheduled.tryAgain'];
    const mine = Object.keys(table).filter((k) => /^scheduled\.(create|try|nothing|trial\.)/.test(k) && !labels.includes(k));
    expect(mine.length).toBeGreaterThan(20);
    for (const label of labels) {
      const words = new RegExp(`\\b${table[label]}\\b`, 'i');
      expect(mine.filter((k) => words.test(table[k])), label).toEqual([]);
    }
    for (const k of mine) expect(table[k], k).not.toMatch(/\b(MCP|process|command|tool call)\b/i);
  });
});
