import { afterAll, describe, expect, it } from 'vitest';
import { cronOf, formOf, moreRuns, onceAt, runsPerDay, scheduleFormOf, zoneOf, type ScheduleForm, type Zone } from '../../src/shared/scheduled-form';
import { formatTime } from '../../src/shared/format';
import { frequencyOf, parseCron, planned } from '../../src/shared/scheduled-when';

const before = process.env.TZ;
afterAll(() => {
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
});

const L = 'en-GB';
const clock = (at: string) => {
  const [h, m] = at.split(':').map(Number);
  return formatTime(new Date(2027, 0, 15, h, m), L);
};
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function words(form: ScheduleForm): string {
  if (form.kind === 'daily') return `Every day at ${clock(form.at)}`;
  if (form.kind === 'weekdays') return `Every weekday at ${clock(form.at)}`;
  if (form.kind === 'weekly') return `Every ${WEEKDAY[form.day]} at ${clock(form.at)}`;
  if (form.kind === 'monthly') return `Every month on day ${form.day} at ${clock(form.at)}`;
  if (form.kind !== 'hours') throw new Error('not repeating');
  const last = form.from + (runsPerDay(form) - 1) * form.every;
  const days = form.days === 'daily' ? 'every day' : 'Monday to Friday';
  const every = form.every === 1 ? 'Every hour' : `Every ${form.every} hours`;
  return `${every} from ${clock(`${form.from}:00`)} to ${clock(`${last}:00`)}, ${days}`;
}

const FORMS: ScheduleForm[] = [
  { kind: 'daily', at: '00:30' },
  { kind: 'daily', at: '23:30' },
  { kind: 'weekdays', at: '00:30' },
  { kind: 'weekdays', at: '09:00' },
  { kind: 'weekdays', at: '23:30' },
  { kind: 'weekly', day: 0, at: '00:00' },
  { kind: 'weekly', day: 6, at: '23:30' },
  { kind: 'monthly', day: 2, at: '00:30' },
  { kind: 'monthly', day: 27, at: '23:30' },
  { kind: 'monthly', day: 15, at: '08:30' },
  { kind: 'hours', every: 3, from: 9, to: 22, days: 'daily' },
  { kind: 'hours', every: 1, from: 9, to: 12, days: 'weekdays' },
  { kind: 'hours', every: 6, from: 0, to: 23, days: 'daily' },
  { kind: 'hours', every: 2, from: 18, to: 22, days: 'daily' },
];

/** Well away from a clock change, and a day or two before one (Europe: 28 March; America: 14 March). */
const MOMENTS = ['2027-01-12T10:00:00Z', '2027-03-13T12:00:00Z', '2027-03-27T12:00:00Z', '2027-10-30T12:00:00Z'];

describe('form, expression and words', () => {
  it.each(['Europe/Rome', 'America/Los_Angeles', 'Asia/Kolkata', 'UTC'])('go round in %s', (zoneName) => {
    process.env.TZ = zoneName;
    let written = 0;
    for (const at of MOMENTS) {
      const now = new Date(at);
      for (const zone of ['utc', 'local'] as Zone[]) {
        for (const form of FORMS) {
          const cron = cronOf(form, zone, now);
          // Days that move apart from each other cannot be written.
          if (cron === null) {
            expect(form.kind === 'hours' && form.days === 'weekdays', `${zoneName} ${zone} ${JSON.stringify(form)}`).toBe(true);
            continue;
          }
          written++;
          const label = `${zoneName} ${zone} ${at} ${JSON.stringify(form)} ${cron}`;
          const back = formOf({ cron }, zone, now);
          expect(back && cronOf(back, zone, now), label).toBe(cron);
          if (form.kind === 'hours') expect(back && runsPerDay(back), label).toBe(runsPerDay(form));
          else expect(back, label).toEqual(form);
          // The next run, and the one past a clock change that is a day away: one of the two is what the form says.
          const said = [0, 2].map((skip) => {
            const next = planned(parseCron(cron)!, zone, now.getTime() + skip * 86_400_000, now.getTime() + 70 * 86_400_000, 1)[0].toISOString();
            return { next, text: frequencyOf({ cron, nextRun: next }, now, L) };
          });
          // Where both readings fit the next run, no time is said.
          if (said.every((s) => s.text !== undefined && /\d/.test(s.text))) expect(said.map((s) => s.text), label).toContain(words(form));
          else expect(said.some((s) => zoneOf([{ cron, nextRun: s.next }], now) === null), label).toBe(true);
        }
      }
    }
    expect(written).toBeGreaterThan(FORMS.length * 6);
  });

  it('moves the days with a time on another day in UTC', () => {
    process.env.TZ = 'Europe/Rome';
    const now = new Date('2027-01-12T10:00:00Z');
    expect(cronOf({ kind: 'weekdays', at: '00:30' }, 'utc', now)).toBe('30 23 * * 0-4');
    expect(cronOf({ kind: 'weekly', day: 1, at: '00:30' }, 'utc', now)).toBe('30 23 * * 0');
    expect(cronOf({ kind: 'monthly', day: 1, at: '00:30' }, 'utc', now)).toBeNull();
    process.env.TZ = 'America/Los_Angeles';
    expect(cronOf({ kind: 'weekdays', at: '23:30' }, 'utc', now)).toBe('30 7 * * 2-6');
    expect(cronOf({ kind: 'monthly', day: 28, at: '23:30' }, 'utc', now)).toBeNull();
    process.env.TZ = 'Asia/Kolkata';
    expect(cronOf({ kind: 'daily', at: '09:00' }, 'utc', now)).toBe('30 3 * * *');
  });

  it('takes the offset of the next run near a clock change', () => {
    process.env.TZ = 'Europe/Rome';
    const nine: ScheduleForm = { kind: 'daily', at: '09:00' };
    expect(cronOf(nine, 'utc', new Date('2027-03-27T06:00:00Z'))).toBe('0 8 * * *');
    expect(cronOf(nine, 'utc', new Date('2027-03-27T12:00:00Z'))).toBe('0 7 * * *');
  });

  it('counts the runs of a day and compares two expressions', () => {
    expect(runsPerDay({ kind: 'hours', every: 3, from: 9, to: 22, days: 'daily' })).toBe(5);
    expect(moreRuns('0 9 * * *', '0 10 * * 1-5')).toBe(false);
    expect(moreRuns('0 9 * * 1-5', '0 9 * * 0-4')).toBe(false);
    expect(moreRuns('0 9 1 * *', '0 9 * * 1')).toBe(true);
    expect(moreRuns('@daily', '0 9 * * *')).toBe(true);
  });

  it('reads only a whole form, and a day that exists', () => {
    expect(scheduleFormOf({ kind: 'daily', at: '09:00', more: 1 })).toEqual({ kind: 'daily', at: '09:00' });
    for (const bad of [null, {}, { kind: 'daily', at: '9:00' }, { kind: 'monthly', day: 29, at: '09:00' }, { kind: 'weekly', day: 7, at: '09:00' }, { kind: 'hours', every: 5, from: 1, to: 9, days: 'daily' }, { kind: 'once', date: 'today', at: '09:00' }])
      expect(scheduleFormOf(bad), JSON.stringify(bad)).toBeNull();
    expect(onceAt({ date: '2027-02-30', at: '09:00' })).toBeNull();
    expect(cronOf({ kind: 'hours', every: 6, from: 9, to: 10, days: 'daily' }, 'local', new Date())).toBeNull();
  });

  it('gives no form for another shape', () => {
    for (const cron of ['*/5 * * * *', '0 9 1,15 * *', '0 9 * 3 *', '0 9 * * 1,3', '0 9,10,13 * * *']) expect(formOf({ cron }, 'local', new Date()), cron).toBeNull();
  });
});
