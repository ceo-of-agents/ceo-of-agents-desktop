// The chief of staff's `propose_scheduled_task` in main: the arguments become the input of a plan, checked as the form's is,
// and the card is shown. Nothing is created here. The arguments are untrusted: they reach no log and no message.
import { MAX_PLAN_NAME, MAX_PLAN_WHAT, type ScheduledPlanCard, type ScheduledPlanResult } from '../../shared/scheduled-plan';
import { COS_ROLE } from '../../shared/skills';
import { CREATE_LEAD_MS } from './create';
import { isObj } from './store';

export interface ProposeHost {
  plan(input: unknown): Promise<ScheduledPlanResult>;
  /** The department ids of the org. */
  departments: string[];
  show(card: ScheduledPlanCard): void;
}

/** What the model is told. Not interface text. */
function replyTo(result: ScheduledPlanResult, departments: string[]): string {
  if (result.ok) {
    const blocked = result.card.blocked.length > 0 ? ' It cannot be created yet: the card says why.' : '';
    return `The card is now shown to the user in the chat. Nothing has been created: only the user's press on that card creates it, so do not say it was created.${blocked}`;
  }
  const field = result.field === 'what' ? 'instructions' : result.field === 'owner' ? 'in_charge' : (result.field ?? 'a field');
  const why: Record<typeof result.error, string> = {
    off: 'Creating scheduled tasks is switched off in this app.',
    closedOrg: 'This org is closed, so no task can be added.',
    recordUnread: "The org's saved scheduled tasks cannot all be read, so no task can be added now. Tell the user.",
    badOwner: `in_charge is not a role of this org. Use one of: ${[COS_ROLE, ...departments].join(', ')}.`,
    missing: `${field} is missing or empty.`,
    tooLong: `${field} is too long: name takes ${MAX_PLAN_NAME} characters, instructions ${MAX_PLAN_WHAT}.`,
    badTime: "schedule is not one the app can create: use one of the shapes in the tool's description, with a date and time that exist. A window of hours needs at least two runs. Some times near midnight or a month's end cannot be written: try another.",
    badConnectors: 'The connectors are not a list the app can use.',
    badKnows: 'What the task may know is not one the app can use.',
    past: 'That time has passed.',
    tooSoon: `The first run is too close: give a time more than ${CREATE_LEAD_MS / 60_000} minutes ahead.`,
  };
  return `${why[result.error]} Nothing was created.`;
}

export async function proposeTask(args: unknown, host: ProposeHost): Promise<{ ok: boolean; message: string }> {
  const a = isObj(args) ? args : {};
  const result = await host.plan({ name: a.name, what: a.instructions, schedule: a.schedule, owner: a.in_charge || COS_ROLE });
  if (result.ok) host.show(result.card);
  return { ok: result.ok, message: replyTo(result, host.departments) };
}
