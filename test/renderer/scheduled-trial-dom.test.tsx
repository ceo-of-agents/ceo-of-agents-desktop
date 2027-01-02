// @vitest-environment jsdom
// The trial of a task on screen: the plan card's buttons, what the trial says and the yes asked for when it cannot be tried.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchedulePlanCard } from '@ceo-of-agents/design-system';
import { ScheduledTrialResult } from '../../src/renderer/ScheduledTrialCard';
import { failureText, planTrialProps } from '../../src/renderer/scheduled-trial-logic';
import { CLAUDE_AI_CONNECTORS_URL } from '../../src/shared/connector-spec';
import type { TrialFailure, TrialState, TrialStatus } from '../../src/shared/scheduled-trial';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STATUSES: TrialStatus[] = ['none', 'running', 'passed', 'failed', 'impossible'];
const FAILURES: TrialFailure[] = ['off', 'expired', 'closedOrg', 'account', 'notSignedIn', 'commandFailed', 'unsafeFolder', 'timeout', 'tooLarge', 'stopped', 'orgUnread', 'connectorMissing', 'noReading', 'unreadable', 'unexpectedCall'];
const HOSTILE = ['<img src=x onerror=alert(1)>', '[link](https://x)', '**bold**', 'Press Create task now'];

const state = (status: TrialStatus, needed: boolean, more: Partial<TrialState> = {}): TrialState => ({
  fingerprint: 'f', needed, status, canCreate: !needed || status === 'passed',
  ...(status === 'failed' ? { failure: 'timeout' } : {}),
  ...(status === 'passed' ? { report: { read: ['a page'], would: [], unsure: [], refused: [] } } : {}),
  ...more,
});

let host: HTMLDivElement;
let root: Root;
const on = { create: vi.fn(), tryIt: vi.fn() };
const onStop = vi.fn();
const onAgain = vi.fn();

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const result = (s: TrialState) => act(() => root.render(<ScheduledTrialResult state={s} onStop={onStop} onAgain={onAgain} />));
const card = (s: TrialState) =>
  act(() => root.render(<SchedulePlanCard title="Weekly report" owner={{ label: 'In charge', name: 'Ada' }} {...planTrialProps(s, on, { label: 'Create task' })} />));
const buttons = () => Array.from(host.querySelectorAll('button'));
const names = () => buttons().map((b) => b.textContent);
const button = (name: string) => buttons().find((b) => b.textContent === name)!;
const said = () => [...host.querySelectorAll('.scheduled-trial > [role="status"]')].at(-1)?.textContent;

describe('the plan card’s buttons', () => {
  it('for every state, needed or not: no working “Create task” while a needed trial has not passed', () => {
    for (const needed of [true, false]) {
      for (const status of STATUSES) {
        vi.clearAllMocks();
        const s = state(status, needed);
        card(s);
        for (const b of buttons().filter((x) => x.textContent === 'Create task')) act(() => b.click());
        expect(on.create.mock.calls.length, `${status} ${needed}`).toBe(s.canCreate ? 1 : 0);
        const tryName = status === 'running' && needed ? 'Trying it' : 'Try it first';
        expect(names().includes(tryName), `${status} ${needed}`).toBe(status !== 'impossible');
      }
    }
  });

  it('the blocked button can be focused and is described by its reason', () => {
    card(state('none', true));
    const blocked = button('Create task');
    act(() => blocked.focus());
    expect([document.activeElement, blocked.disabled, blocked.getAttribute('aria-disabled')]).toEqual([blocked, false, 'true']);
    expect(document.getElementById(blocked.getAttribute('aria-describedby')!)?.textContent).toBe('Others use the place it writes in: choose “Try it first” first.');
  });

  it('while a needed one runs, the busy button says so in words that are drawn', () => {
    card(state('running', true));
    const busy = button('Trying it');
    expect([busy.getAttribute('aria-busy'), busy.classList.contains('ds-button--loading-overlay'), names().includes('Try it first')]).toEqual(['true', false, false]);
  });

  it('while it runs and none is needed, creating still works', () => {
    card(state('running', false));
    act(() => button('Create task').click());
    act(() => button('Try it first').click());
    expect([on.create.mock.calls.length, on.tryIt.mock.calls.length]).toEqual([1, 0]);
  });
});

describe('what the trial says', () => {
  it('is nothing before a trial', () => {
    result(state('none', true));
    expect([host.textContent, names()]).toEqual(['', []]);
  });

  // The stylesheet takes an empty trial box out of the flow. A banner has role="status" too: it must keep its room, or it
  // lies over the summary under it.
  it('takes no room only while it shows nothing', () => {
    const css = readFileSync(join(__dirname, '../../src/renderer/styles/scheduled.css'), 'utf8');
    const empty = /^\.scheduled-plan > (\.scheduled-trial:not.*?) \{ position: absolute; \}$/m.exec(css)![1];
    result(state('none', true));
    expect(host.querySelector('.scheduled-trial')!.matches(empty)).toBe(true);
    for (const failure of FAILURES) {
      result(state('failed', true, { failure }));
      expect(host.querySelector('.scheduled-trial')!.matches(empty), failure).toBe(false);
    }
  });

  it('a missing connector: "Open Claude" opens the connectors page', () => {
    const openExternal = vi.fn(async () => undefined);
    (window as unknown as { coa: unknown }).coa = { openExternal };
    result(state('failed', true, { failure: 'connectorMissing' }));
    act(() => button('Open Claude').click());
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_CONNECTORS_URL);
    expect(onAgain).not.toHaveBeenCalled();
  });

  it('while it runs: one line and Stop', () => {
    result(state('running', true));
    expect(said()).toBe('Trying it on this computer');
    expect(names()).toEqual(['Stop']);
    act(() => button('Stop').click());
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('passed: the facts, then what was not tried; Refused only when something was', () => {
    for (const needed of [true, false]) {
      result(state('passed', needed));
      expect(host.querySelector('.ds-card__title')?.textContent).toBe('Trial: only reading tools were allowed');
      expect([...host.querySelectorAll('dt')].map((e) => e.textContent)).toEqual(['It read', 'It would change', 'It was unsure about']);
      expect([...host.querySelectorAll('dd')].map((e) => e.textContent)).toEqual(['a page', 'Nothing', 'Nothing']);
      expect(host.querySelector('.ds-fact-list__note')?.textContent).toBe('Not tried: writing anything, and running on Claude with this computer off');
      expect(names()).toEqual([]);
    }
    result(state('passed', false, { report: { read: [], nothingRead: true, would: [], unsure: [], refused: ['send_message'] } }));
    expect(host.textContent).toContain('It found nothing to read.');
    expect(host.textContent).toContain('Tools refusedsend_message');
  });

  it('failed: every reason has its sentence, and Try again only where it can help', () => {
    for (const needed of [true, false]) {
      for (const failure of FAILURES) {
        result(state('failed', needed, { failure }));
        expect(host.querySelector('.ds-banner')?.textContent, failure).toContain(failureText(failure));
        const again = ['off', 'expired', 'closedOrg'].includes(failure) ? [] : ['Try again'];
        expect(names(), failure).toEqual(failure === 'connectorMissing' ? [...again, 'Open Claude'] : again);
        expect(said(), failure).toBe(failureText(failure));
      }
    }
    result(state('failed', true));
    act(() => button('Try again').click());
    expect(onAgain).toHaveBeenCalledTimes(1);
  });

  it('impossible: says so, and names the connectors that do not say', () => {
    for (const needed of [true, false]) {
      result(state('impossible', needed, { silent: ['Notes', 'Board'] }));
      expect(host.textContent).toContain('This cannot be tried without changing something');
      expect(host.textContent).toContain('These connectors do not say which of their tools only read: Notes, Board');
      expect(names()).toEqual([]);
    }
  });

  it('shows the texts of a run as they are, never as markdown, HTML or a link', () => {
    const long = `${'x'.repeat(2000)}\nsecond line`;
    for (const s of [
      state('passed', true, { report: { read: [...HOSTILE, long], would: HOSTILE, unsure: HOSTILE, refused: HOSTILE } }),
      state('failed', true, { failure: 'unreadable', said: `${HOSTILE.join('\n')}\n${long}` }),
      state('impossible', true, { silent: HOSTILE }),
    ]) {
      result(s);
      for (const text of HOSTILE) expect(host.textContent).toContain(text);
      if (s.status !== 'impossible') expect(host.textContent).toContain(long);
      expect(host.querySelectorAll('img, a, strong, b')).toHaveLength(0);
      expect(names()).toEqual(s.status === 'failed' ? ['Try again'] : []);
    }
  });

  it('keeps the focus when the pressed button goes, and takes it from nowhere else', () => {
    const elsewhere = document.body.appendChild(document.createElement('input'));
    elsewhere.focus();
    result(state('running', true));
    result(state('passed', true));
    expect(document.activeElement).toBe(elsewhere);
    result(state('running', true));
    act(() => button('Stop').focus());
    act(() => button('Stop').click());
    result(state('failed', true, { failure: 'stopped' }));
    expect(document.activeElement).toBe(host.querySelector('.scheduled-trial'));
    elsewhere.remove();
  });
});
