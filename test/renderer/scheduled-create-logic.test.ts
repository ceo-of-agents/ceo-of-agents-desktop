// The pure rules of creating a task: what each answer means, the words of a summary, when "Schedule again" is offered.
import { describe, expect, it } from 'vitest';
import { blockedText, canScheduleAgain, createOutcome, placeValuesOf, placesOf, planErrorText, saidOfUpdates, updatesNothingOf } from '../../src/renderer/scheduled-create-logic';
import { planGroups, whatGroups } from '../../src/renderer/scheduled-detail-logic';
import type { ScheduledOwnTask } from '../../src/shared/scheduled';
import { REMOVED_TOOLS } from '../../src/shared/scheduled-plan';
import type { ScheduledPlanCard } from '../../src/shared/scheduled-plan';
import { t } from '../../src/shared/strings';

const NOW = new Date(2027, 2, 10, 12, 0);
const ok = { ok: true, id: 't1', name: 'Morning brief', recordSaved: true, once: false };

describe('createOutcome', () => {
  it('says the first run of a repeating task, the run of a single one, and neither when not known', () => {
    const run = new Date(2027, 2, 11, 8, 30).toISOString();
    expect(createOutcome({ ...ok, firstRun: run }, 'Morning brief', NOW, 'en-GB').text).toBe('Created: Morning brief. First run tomorrow at 08:30');
    expect(createOutcome({ ...ok, once: true, firstRun: run }, 'Morning brief', NOW, 'en-GB').text).toBe('Created: Morning brief. It runs tomorrow at 08:30');
    expect(createOutcome(ok, 'Morning brief', NOW).text).toBe('Created: Morning brief.');
    expect(createOutcome({ ...ok, firstRun: 'soon' }, 'Morning brief', NOW).text).toBe('Created: Morning brief.');
  });

  it('takes anything that is not an answer as one that may have reached Claude', () => {
    for (const answer of [null, undefined, 'x', {}, { ok: true }, { ok: false }, { ok: false, reason: 'somethingNew' }]) {
      expect(createOutcome(answer, 'A', NOW)).toMatchObject({ stand: 'banner', primary: null, change: false, check: true, sticky: true, text: t('scheduled.create.unconfirmed') });
    }
  });

  it('never offers to send again what may exist', () => {
    for (const reason of ['unconfirmed', 'switchedOff', 'notSwitchedOff']) expect(createOutcome({ ok: false, reason }, 'A', NOW)).toMatchObject({ primary: null, check: true, sticky: true });
    expect(createOutcome({ ...ok, recordSaved: false }, 'A', NOW)).toMatchObject({ primary: null, check: true, sticky: true });
  });

  it('names the button that is the way out with the label of that button', () => {
    for (const reason of ['past', 'tooSoon', 'badOwner', 'blocked']) expect(createOutcome({ ok: false, reason }, 'A', NOW).text).toContain(t('scheduled.create.change'));
    for (const reason of ['expired', 'account']) expect(createOutcome({ ok: false, reason }, 'A', NOW).text).toContain(t('scheduled.create.again'));
    expect(createOutcome({ ok: false, reason: 'trial' }, 'A', NOW).text).toContain(`“${t('scheduled.try')}”`);
    expect(createOutcome({ ok: false, reason: 'tooSoon' }, 'A', NOW).text).toContain('less than 5 minutes');
  });

  it('keeps an unasked call on any answer', () => {
    expect(createOutcome({ ...ok, alarm: 'unasked' }, 'A', NOW).unasked).toBe(true);
    expect(createOutcome({ ok: false, reason: 'refused', alarm: 'unasked' }, 'A', NOW).unasked).toBe(true);
  });
});

it('says why a summary could not be made', () => {
  const why = (error?: Parameters<typeof planErrorText>[0], field?: Parameters<typeof planErrorText>[1]) => planErrorText(error, field, t('scheduled.form.submit'));
  expect(why('tooLong', 'name')).toBe('Keep it within 100 characters.');
  expect(why('tooLong', 'what')).toBe('Keep it within 4000 characters.');
  expect(why('missing', 'name')).toBe(t('scheduled.form.nameMissing'));
  expect(why(undefined)).toBe('We could not prepare the summary. Choose “See the summary” again.');
  expect(why('tooSoon', 'schedule')).toBe('The first run could be less than 5 minutes away. Set a later time.');
});

const card = (patch: Partial<ScheduledPlanCard> = {}): ScheduledPlanCard => ({
  planId: 'p1',
  input: { name: 'Morning brief', what: 'Line one\nLine two', schedule: { kind: 'weekdays', at: '08:30' }, owner: 'cos' },
  task: { id: 'p1', name: 'Morning brief', cron: '30 8 * * 1-5', enabled: true, connectors: [], repositories: [], time: { form: { kind: 'weekdays', at: '08:30' }, blocked: null } },
  stated: { never: 'Never write to people', ifUnsure: 'Say so' },
  scope: { knows: 'instructions', shared: false, readsOthers: false, trial: 'notNeeded', connectors: [] },
  instructions: 'All of it',
  account: 'sam@example.com',
  blocked: [],
  ...patch,
});

describe('planGroups', () => {
  it('has the rows of an opened task, with the text asked for first', () => {
    const [set, asked] = planGroups(card(), NOW, 'en-GB');
    expect(set.items.map((r) => r.id)).toEqual(['runsOn', 'knows', 'when', 'uses', 'account']);
    expect(asked.items.map((r) => r.id)).toEqual(['text', 'never', 'ifUnsure']);
    expect(asked.items[0].value).toBe('Line one\nLine two');
    const detail = whatGroups({ task: { ...card().task, owner: 'cos', readAt: NOW.toISOString() }, runs: [], approvedAccount: 'same', stated: card().stated, matches: true, canChange: false }, 'sam@example.com', NOW, 'en-GB');
    expect(set.items).toEqual(detail[0].items);
    expect(asked.notes).toEqual(detail[1].notes);
    expect(set.notes).toEqual([]);
  });

  it('says the tools are removed only when the request removes every one of them', () => {
    const all = Object.values(REMOVED_TOOLS).flat();
    const row = (blockedTools?: string[]) => planGroups(card({ task: { ...card().task, ...(blockedTools ? { blockedTools } : {}) } }), NOW)[0].items.find((r) => r.id === 'tools');
    expect(row([...all, 'mcp__*'])).toEqual({ id: 'tools', label: 'Tools removed', value: 'Web, changing files, commands, publishing, messages' });
    expect(row(all.slice(1))).toBeUndefined();
    expect(row()).toBeUndefined();
    const ids = planGroups(card({ task: { ...card().task, blockedTools: [...all] } }), NOW)[0].items.map((r) => r.id);
    expect(ids.indexOf('tools')).toBe(ids.indexOf('uses') + 1);
  });

  it('says whose place and model a new task takes', () => {
    expect(planGroups(card({ like: 'Weekly review' }), NOW)[0].notes).toEqual(['Taken from your task “Weekly review”: where it runs on Claude, and which model it uses.']);
  });
});

it('has words for each thing in the way', () => {
  expect(blockedText(card(), 'Ada')).toBeUndefined();
  expect(blockedText(card({ blocked: ['noEnvironment'] }), 'Ada')).toContain(t('scheduled.refresh'));
  expect(blockedText(card({ blocked: ['listUnread'] }), 'Ada')).toBe(t('scheduled.create.listUnread'));
  expect(blockedText(card({ blocked: ['unknownAccount'] }), 'Ada')).toBe(t('scheduled.create.unknownAccount'));
  expect(blockedText(card({ blocked: ['roleFiles'] }), 'Ada')).toBe('The rules of Ada cannot be read in this org, so the task could not follow them. Choose “Change something” to put someone else in charge, or to start it without the org.');
});

it('names the picked connectors in the way, and the one in charge', () => {
  const scope: ScheduledPlanCard['scope'] = {
    knows: 'instructions',
    shared: false,
    readsOthers: false,
    trial: 'notNeeded',
    connectors: [
      { id: 'a', name: 'Alpha', state: 'ready' },
      { id: 'b', name: 'Beta', state: 'missing' },
      { id: 'c', name: 'Gamma', state: 'notGiven' },
      { id: 'd', name: 'Delta', state: 'forbidden' },
    ],
  };
  const said = (blocked: ScheduledPlanCard['blocked'][number]) => blockedText(card({ blocked: [blocked], scope }), 'Ada');
  expect(said('connectorMissing')).toBe('Not connected on this account: Beta. Connect on Claude first, then choose “Check now”.');
  expect(said('connectorNotGiven')).toBe('Ada does not have Gamma. Choose “Change something” to pick other connectors.');
  expect(said('connectorForbidden')).toBe('Not allowed in this org: Delta. Choose “Change something” to pick other connectors.');
  expect(said('connectorUnclear')).toBe('The app cannot include one of these connectors. Choose “Change something” to pick others.');
  expect(said('orgNotOnGithub')).toBe(t('scheduled.org.notOnGithub'));
  expect(said('orgSeveralRepos')).toBe(t('scheduled.org.several'));
  expect(said('orgInsideAnother')).toBe(t('scheduled.org.insideAnother'));
});

it('offers "Schedule again" for a single time that is over, and only then', () => {
  const past = new Date(2027, 2, 8, 9, 0).toISOString();
  const later = new Date(2027, 2, 12, 9, 0).toISOString();
  const task = (patch: Partial<ScheduledOwnTask>): ScheduledOwnTask => ({ id: 'a', owner: 'cos', readAt: past, ...patch });
  expect(canScheduleAgain(task({ once: past, enabled: false, endedReason: 'run_once_fired' }), NOW)).toBe(true);
  expect(canScheduleAgain(task({ once: past, enabled: false }), NOW)).toBe(true);
  expect(canScheduleAgain(task({ once: later, enabled: false }), NOW)).toBe(false);
  expect(canScheduleAgain(task({ once: later, enabled: true }), NOW)).toBe(false);
  expect(canScheduleAgain(task({ cron: '0 9 * * *', enabled: false }), NOW)).toBe(false);
  expect(canScheduleAgain(task({ once: past, enabled: false, readAt: null }), NOW)).toBe(false);
});

describe('the places of a summary put back in the form', () => {
  const again = (input: Parameters<typeof placeValuesOf>[0]) => placesOf(placeValuesOf(input));

  it('sends as not stated what was not', () => {
    expect(again({ connectors: ['c1'] })).toStrictEqual({ connectors: ['c1'] });
    expect(again({ updates: 'the board', connectors: ['c1'] })).toStrictEqual({ updates: 'the board', connectors: ['c1'] });
  });

  it('keeps what was stated', () => {
    expect(again({ reads: '', updates: '', connectors: ['c1'] })).toStrictEqual({ reads: '', updates: '', connectors: ['c1'] });
    expect(again({ reads: 'a', updates: 'b', onlyMe: true })).toStrictEqual({ reads: 'a', updates: 'b', onlyMe: true });
  });

  it('does not count "nothing" said with no connector to write to as a word about one picked later', () => {
    const values = placeValuesOf({ updates: '' });
    expect(placesOf(values)).toStrictEqual({ updates: '' });
    expect(placesOf({ ...values, connectors: ['c1'] })).toStrictEqual({ connectors: ['c1'] });
  });
});

describe('"updates nothing" taken from a record', () => {
  const choices = [{ id: 'c1', name: 'Drive' }, { id: 'c2', name: 'Mail' }, { id: 'c3', name: 'Board' }];
  const values = (connectors: string[], recorded: string[] | undefined = ['Drive', 'Mail']) => ({ reads: '', updates: '', onlyMe: false, connectors, ...updatesNothingOf(recorded) });
  const sent = (v: ReturnType<typeof values>, offered = choices) => placesOf({ ...v, updatesSaid: saidOfUpdates(v, offered) });

  it('holds for the same connectors, in any order', () => {
    expect(sent(values(['c2', 'c1']))).toMatchObject({ updates: '' });
    expect(sent(values(['c1'], ['drive']))).toMatchObject({ updates: '' });
  });

  it.each([['another one', ['c1', 'c3']], ['some of them', ['c1']], ['one more', ['c1', 'c2', 'c3']]])('is not stated with %s', (_what, ids) => {
    expect(sent(values(ids))).not.toHaveProperty('updates');
  });

  it('is not stated where the record does not say its connectors, or a picked one has no known name', () => {
    expect(sent(values(['c1'], undefined))).not.toHaveProperty('updates');
    expect(sent(values(['c1', 'c2']), [])).not.toHaveProperty('updates');
  });

  it('is sent as nothing with no connector picked', () => {
    expect(sent(values([]))).toStrictEqual({ reads: '', updates: '' });
    expect(sent(values([], undefined))).toStrictEqual({ reads: '', updates: '' });
  });

  it('is left behind by the person’s own edit: the field says what it holds', () => {
    const { nothingWith: _gone, ...edited } = values(['c3']);
    expect(sent(edited)).toMatchObject({ updates: '' });
  });
});
