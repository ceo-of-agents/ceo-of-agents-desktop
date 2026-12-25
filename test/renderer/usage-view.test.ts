import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reducer, initialState } from '../../src/renderer/logic';
import { span, usageView, USAGE_DIM_MS } from '../../src/renderer/usage-view';
import { resetTime, type PlanUsage } from '../../src/shared/usage';

const now = new Date(2026, 10, 18, 10, 0);
const usage: PlanUsage = {
  status: 'allowed_warning',
  limitType: 'seven_day',
  resetsAt: null,
  at: new Date(2026, 10, 18, 9, 58).toISOString(),
  windows: [
    { key: 'five_hour', utilization: 0.13, resetsAt: new Date(2026, 10, 18, 15, 0).toISOString(), status: 'allowed' },
    { key: 'seven_day', utilization: 0.89, resetsAt: new Date(2026, 10, 20, 9, 0).toISOString(), status: 'allowed_warning' },
    { key: 'seven_day_opus', utilization: 1, resetsAt: null, status: 'rejected' },
  ],
};

describe('usageView', () => {
  it('shows "usage unknown" before the first report', () => {
    expect(usageView(null, now)).toMatchObject({ chips: [], aria: 'Plan usage: Usage unknown' });
  });
  it('one chip per window with its level, reset times in the rows', () => {
    const v = usageView(usage, now);
    expect(v.chips).toEqual([
      { key: 'five_hour', text: 'Session 13%, 5 h', shortText: 'Session 13%', level: 'ok' },
      { key: 'seven_day', text: 'Week 89%, 47 h', shortText: 'Week 89%', level: 'warn' },
      // unknown reset time: no countdown
      { key: 'seven_day_opus', text: 'Opus 100%', level: 'full' },
    ]);
    expect(v.rows).toHaveLength(5);
    expect(v.rows[0]).toBe(`5-hour window: 13% used, resets at ${resetTime(usage.windows[0].resetsAt, now)} (in 5 h)`);
    expect(v.rows[1]).toBe(`Weekly limit: 89% used, resets at ${resetTime(usage.windows[1].resetsAt, now)} (in 47 h)`);
    expect(v.rows[2]).toBe('Weekly Opus limit: 100% used, resets at an unknown time');
    expect(v.rows[3]).toMatch(/^As of 2 min ago\./);
    expect(v.rows[4]).toMatch(/^Click to refresh now: .*no model call/);
    expect(v.stale).toBe(false);
    expect(v.aria.startsWith('Plan usage: 5-hour window: 13% used')).toBe(true);
  });
  it('the age and the countdown move with the clock; a passed reset waits for a new reading', () => {
    const later = new Date(2026, 10, 18, 15, 30);
    const v = usageView(usage, later);
    expect(v.chips[0]).toEqual({ key: 'five_hour', text: 'Session ?%', level: 'ok' });
    expect(v.chips[1].text).toBe('Week 89%, 41 h 30 min');
    expect(v.rows[0]).toBe(`5-hour window: reset at ${resetTime(usage.windows[0].resetsAt, later)}, waiting for a new reading`);
    expect(v.rows.some((r) => r.startsWith('As of'))).toBe(true);
  });
  it('the chip counts down to the reset with the clock, without a new reading', () => {
    const at = (h: number, m: number) => new Date(2026, 10, 18, h, m).toISOString();
    const u: PlanUsage = {
      ...usage,
      windows: [
        { key: 'five_hour', utilization: 0.13, resetsAt: at(12, 5), status: 'allowed' },
        { key: 'seven_day', utilization: 0.41, resetsAt: new Date(2026, 10, 21, 14, 0).toISOString(), status: 'allowed' },
        { key: 'seven_day_sonnet', utilization: 0.2, resetsAt: 'not a date', status: 'allowed' },
      ],
    };
    expect(usageView(u, now).chips.map((c) => c.text)).toEqual(['Session 13%, 2 h 5 min', 'Week 41%, 3 d 4 h', 'Sonnet 20%']);
    expect(usageView(u, new Date(2026, 10, 18, 10, 1)).chips[0].text).toBe('Session 13%, 2 h 4 min');
    expect(usageView(u, new Date(2026, 10, 18, 12, 4, 30)).chips[0].text).toBe('Session 13%, less than a minute');
    // the tooltip and the accessible name keep every window with its reset time
    const v = usageView(u, now);
    expect(v.rows[0]).toBe(`5-hour window: 13% used, resets at ${resetTime(u.windows[0].resetsAt, now)} (in 2 h 5 min)`);
    expect(v.rows[2]).toBe('Weekly Sonnet limit: 20% used, resets at an unknown time');
    expect(v.aria).toBe(`Plan usage: ${v.rows.slice(0, 3).join('; ')}`);
  });
  it('a chip with a countdown also has a short text without it, for a narrow top bar', () => {
    expect(usageView(usage, now).chips.map((c) => c.shortText)).toEqual(['Session 13%', 'Week 89%', undefined]);
    // a passed reset and an unknown one have no countdown to drop
    expect(usageView(usage, new Date(2026, 10, 18, 15, 30)).chips[0].shortText).toBeUndefined();
  });
  it('says when a refresh runs', () => {
    expect(usageView(usage, now, true).rows.at(-1)).toBe('Refreshing…');
    expect(usageView(null, now).rows).toHaveLength(2);
  });
  it('span', () => {
    expect(span(20000)).toBe('less than a minute');
    expect(span(12 * 60000)).toBe('12 min');
    expect(span(125 * 60000)).toBe('2 h 5 min');
    expect(span(76 * 3600000)).toBe('3 d 4 h');
  });
  it('the reducer keeps the last usage event', () => {
    expect(reducer(initialState, { type: 'usage', usage }).usage).toBe(usage);
  });
  it('keeps the last reading when other events arrive, a different org opens or the active org changes', () => {
    const withUsage = reducer(initialState, { type: 'usage', usage });
    expect(reducer(withUsage, { type: 'set-active', orgId: null }).usage).toBe(usage);
    expect(reducer(withUsage, { type: 'set-active', orgId: 'other' }).usage).toBe(usage);
  });
  it('an old reading is kept, dimmed, with its age in the tooltip', () => {
    const at = new Date(usage.at).getTime();
    const fresh = usageView(usage, new Date(at + 14 * 60 * 1000));
    expect(fresh.stale).toBe(false);
    const old = usageView(usage, new Date(at + USAGE_DIM_MS));
    expect(old.chips.length).toBe(3);
    expect(old.stale).toBe(true);
    expect(old.rows.some((r) => r.startsWith('As of 15 min ago'))).toBe(true);
    expect(usageView(usage, new Date(at + 30000)).rows.some((r) => r.startsWith('As of just now'))).toBe(true);
  });
  it('a full reading, then a model-only reading: the daily and weekly chips are still shown', () => {
    const modelOnly: PlanUsage = { ...usage, at: new Date(2026, 10, 18, 9, 59).toISOString(), limitType: 'seven_day_sonnet', windows: [{ key: 'seven_day_sonnet', utilization: 0.2, resetsAt: null, status: 'allowed' }] };
    const s = reducer(reducer(initialState, { type: 'usage', usage }), { type: 'usage', usage: modelOnly });
    expect(usageView(s.usage, now).chips.map((c) => c.key)).toEqual(['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']);
  });
  it('shows the placeholder, not nothing, when no reading exists or it has no window', () => {
    for (const u of [null, { ...usage, windows: [] }]) {
      const v = usageView(u, now);
      expect(v.chips).toEqual([]);
      expect(v.aria).toBe('Plan usage: Usage unknown');
    }
  });
  it('every screen shows the indicator: the top bar, or the slot where there is none', () => {
    const app = readFileSync('src/renderer/App.tsx', 'utf8');
    expect(app).toContain('{!topBarShown && <UsageSlot usage={state.usage} />}');
    // The top bar itself always renders the indicator, without a condition (the design system keeps its right side when the window is narrow).
    const bar = readFileSync('src/renderer/TopBar.tsx', 'utf8');
    expect(bar).toMatch(/\n\s*usage=\{<Usage usage=\{usage\} \/>\}/);
    expect(bar).not.toMatch(/usage &&|usage \?|if \(!usage\) return null/);
  });
});

describe('usage chips never vanish', () => {
  it('a window past its reset stays as a chip, and a model-only report after a full reading keeps every chip', () => {
    const past: PlanUsage = { ...usage, windows: [{ key: 'five_hour', utilization: 0.5, resetsAt: new Date(2026, 10, 18, 9, 0).toISOString(), status: 'allowed' }, usage.windows[1]] };
    expect(usageView(past, now).chips.map((c) => c.key)).toEqual(['five_hour', 'seven_day']);
    const full = reducer(initialState, { type: 'usage', usage });
    const modelOnly: PlanUsage = { ...usage, windows: [usage.windows[2]] };
    const after = reducer(full, { type: 'usage', usage: modelOnly });
    expect(usageView(after.usage, now).chips.map((c) => c.key)).toEqual(['five_hour', 'seven_day', 'seven_day_opus']);
  });
  it('an empty reading keeps the known windows (org switch does not clear usage)', () => {
    const full = reducer(initialState, { type: 'usage', usage });
    const empty = reducer(full, { type: 'usage', usage: { ...usage, windows: [] } });
    expect(usageView(empty.usage, now).chips).toHaveLength(3);
    const switched = reducer(empty, { type: 'orgs', orgs: [], activeOrgId: null });
    expect(switched.usage?.windows).toHaveLength(3);
  });
});
