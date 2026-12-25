// A scheduled task on trial as a line of running work: who it belongs under, and the props of the design system's process
// line, beside `process-lines.ts`. No DOM, no clock of its own (the caller passes `nowMs`).
import { createElement, Fragment } from 'react';
import type { DispatchItem, DispatchState as LineState } from '@ceo-of-agents/design-system';
import { formatLineDuration } from '../shared/duration';
import { COS_ROLE } from '../shared/skills';
import { t } from '../shared/strings';
import type { Department, ScheduledTrialRun, ScheduledTrialRunState } from '../shared/types';

const TONE: Record<ScheduledTrialRunState, LineState> = { running: 'working', passed: 'done', failed: 'failed', stopped: 'stopped', impossible: 'unknown' };

export interface PlacedTrials {
  /** Under the row of the department in charge. */
  departments: ScheduledTrialRun[];
  /** The chief of staff's, in the block at the top. */
  cos: ScheduledTrialRun[];
  /** Of someone the org does not have: in the same block, last, and under nobody's name. */
  unknown: ScheduledTrialRun[];
}

export function placeTrials(trials: readonly ScheduledTrialRun[], departments: readonly Department[]): PlacedTrials {
  const out: PlacedTrials = { departments: [], cos: [], unknown: [] };
  for (const x of trials) out[departments.some((d) => d.id === x.owner) ? 'departments' : x.owner === COS_ROLE ? 'cos' : 'unknown'].push(x);
  return out;
}

/** `unknownOwner`: the one in charge is someone the org does not have, and the tooltip names them. */
export function trialItem(trial: ScheduledTrialRun, nowMs: number, unknownOwner = false): DispatchItem {
  const start = Date.parse(trial.startedAt);
  const end = trial.state === 'running' ? nowMs : Date.parse(trial.endedAt ?? '');
  const timed = (trial.state === 'running' || trial.state === 'passed') && Number.isFinite(start) && Number.isFinite(end);
  const tip = t('trial.line.tip');
  return {
    id: trial.id,
    kind: 'scheduled',
    state: TONE[trial.state],
    stateLabel: t(`trial.line.${trial.state}`),
    description: trial.name,
    time: timed ? formatLineDuration(end - start) : undefined,
    ariaLabel: t('trial.line.name', { name: trial.name }),
    tooltip: unknownOwner ? createElement(Fragment, null, tip, createElement('br'), t('trial.line.owner', { owner: trial.owner })) : tip,
  };
}
