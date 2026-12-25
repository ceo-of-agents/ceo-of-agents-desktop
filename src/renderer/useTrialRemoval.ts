// When an ended trial's line goes: at once when its summary is no longer there to say how it went ("Not now", a new summary,
// the task created), else a few seconds after that summary has been on screen.
import { useEffect, useRef } from 'react';
import type { OrgId, ScheduledTrialRun } from '../shared/types';
import { ACK_AFTER_MS } from './dispatch-logic';

export interface TrialCards {
  /** The summary of this plan is still a card. */
  hasCard(orgId: OrgId, planId: string): boolean;
  /** That card is in view, with the window focused. */
  onScreen(planId: string): boolean;
}

interface Options {
  /** Every org's trials. */
  trials: readonly { orgId: OrgId; trial: ScheduledTrialRun }[];
  cards: TrialCards;
  /** A full-window view hides the card. */
  covered: boolean;
  remove(orgId: OrgId, id: string): void;
}

export function useTrialRemoval({ trials, cards, covered, remove }: Options): void {
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // After every render: the summaries are not state of their own that could be listed.
  useEffect(() => {
    for (const { orgId, trial } of trials) {
      if (trial.state === 'running') continue;
      const drop = (): void => {
        clearTimeout(timers.current.get(trial.id));
        timers.current.delete(trial.id);
        remove(orgId, trial.id);
      };
      if (!cards.hasCard(orgId, trial.planId)) drop();
      else if (!covered && !timers.current.has(trial.id) && cards.onScreen(trial.planId)) timers.current.set(trial.id, setTimeout(drop, ACK_AFTER_MS));
    }
  });
  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const timer of all.values()) clearTimeout(timer);
      all.clear();
    };
  }, []);
}
