// The chief of staff's `propose_scheduled_task` in main: the arguments become the input of a plan, checked as the form's is,
// and the card is shown. Nothing is created here. The arguments are untrusted: they reach no log and no message. The model
// never says that only the user uses a place, nor what the task knows: `onlyMe` is never taken, and the app decides the rest.
import { line } from '../../shared/remote-trigger';
import { MAX_PLAN_CONNECTORS, MAX_PLAN_NAME, MAX_PLAN_PLACE, MAX_PLAN_WHAT, pickable, startsWithOrg, type ScheduledConnectors, type ScheduledOrgAccess, type ScheduledPlanCard, type ScheduledPlanPlaces, type ScheduledPlanResult } from '../../shared/scheduled-plan';
import { COS_ROLE } from '../../shared/skills';
import { CREATE_LEAD_MS } from './create';
import { isObj } from './store';

export interface ProposeHost {
  plan(input: unknown): Promise<ScheduledPlanResult>;
  /** The department ids of the org. */
  departments: string[];
  /** The account's connectors as a new task of `owner` may be given them. */
  connectors(owner: string): ScheduledConnectors;
  orgAccess(): Promise<ScheduledOrgAccess>;
  show(card: ScheduledPlanCard): void;
}

const MAX_NAME_SHOWN = 100;
/** Past this a list is not read at all. */
const MAX_NAMES_READ = 100;

/** What the model is told. Not interface text. */
function replyTo(result: ScheduledPlanResult, departments: string[]): string {
  if (result.ok) {
    const { blocked, scope } = result.card;
    const why = blocked.length > 0 ? ' It cannot be created yet: the card says why.' : '';
    const trial = scope.trial === 'missing' ? ' The card asks for a trial before it can be created.' : '';
    const org = scope.org && !scope.org.chosen ? ' The user has to choose on the card whether to share the org with it.' : '';
    return `The card is now shown to the user in the chat. Nothing has been created: only the user's press on that card creates it, so do not say it was created.${why}${trial}${org}`;
  }
  const field = result.field === 'what' ? 'instructions' : result.field === 'owner' ? 'in_charge' : (result.field ?? 'a field');
  const why: Record<typeof result.error, string> = {
    off: 'Creating scheduled tasks is switched off in this app.',
    closedOrg: 'This org is closed, so no task can be added.',
    recordUnread: "The org's saved scheduled tasks cannot all be read, so no task can be added now. Tell the user.",
    badOwner: `in_charge is not a role of this org. Use one of: ${[COS_ROLE, ...departments].join(', ')}.`,
    missing: `${field} is missing or empty.`,
    tooLong: `${field} is too long: name takes ${MAX_PLAN_NAME} characters, instructions ${MAX_PLAN_WHAT}, reads and updates ${MAX_PLAN_PLACE}.`,
    badTime: "schedule is not one the app can create: use one of the shapes in the tool's description, with a date and time that exist. A window of hours needs at least two runs. Some times near midnight or a month's end cannot be written: try another.",
    badConnectors: 'The connectors are not a list the app can use.',
    badKnows: 'What the task may know is not one the app can use.',
    past: 'That time has passed.',
    tooSoon: `The first run is too close: give a time more than ${CREATE_LEAD_MS / 60_000} minutes ahead.`,
  };
  return `${why[result.error]} Nothing was created.`;
}

/** A place as given: undefined when not stated (missing, or nothing left of it once cleaned); null when it is not a text. */
function placeOf(v: unknown): string | undefined | null {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') return null;
  // Cleaned as the plan cleans it: what would be emptied there is not a statement that there is nothing.
  return line(v, MAX_PLAN_PLACE + 1).text.trim() === '' ? undefined : v;
}

/** The ids of the connectors named, or what to say. Each name must be of one that can be picked: nothing is dropped. */
function connectorsNamed(v: unknown, offered: () => ScheduledConnectors): { ids: string[] } | { message: string } {
  const notAList = { message: 'connectors must be a list of connector names. Nothing was created.' };
  if (v === undefined || v === null) return { ids: [] };
  if (!Array.isArray(v) || v.length > MAX_NAMES_READ || !v.every((n) => typeof n === 'string')) return notAList;
  if (v.length === 0) return { ids: [] };
  const { choices } = offered();
  const key = (name: string): string => name.trim().toLowerCase();
  const ids = new Set<string>();
  for (const name of v as string[]) {
    const found = choices.filter((c) => key(c.name) === key(name));
    if (found.length !== 1 || !pickable(found[0].state)) {
      const usable = choices.filter((c) => pickable(c.state) && choices.filter((o) => key(o.name) === key(c.name)).length === 1).map((c) => line(c.name, MAX_NAME_SHOWN).text);
      return { message: `A name in connectors is not one that can be used. ${usable.length ? `The names that can be used: ${usable.join(', ')}.` : 'No connector can be used by this one in charge now.'} Nothing was created.` };
    }
    ids.add(found[0].id);
  }
  return ids.size > MAX_PLAN_CONNECTORS ? { message: `connectors takes at most ${MAX_PLAN_CONNECTORS}. Nothing was created.` } : { ids: [...ids] };
}

export async function proposeTask(args: unknown, host: ProposeHost): Promise<{ ok: boolean; message: string }> {
  const a = isObj(args) ? args : {};
  const refused = (message: string) => ({ ok: false, message });
  const owner = a.in_charge || COS_ROLE;
  const reads = placeOf(a.reads);
  const updates = placeOf(a.updates);
  if (reads === null || updates === null) return refused(`${reads === null ? 'reads' : 'updates'} must be a text. Nothing was created.`);
  // Looked at before the connectors: it also drops what was read under another account.
  const access = await host.orgAccess();
  // With a role that is none, the plan says so.
  const known = typeof owner === 'string' && [COS_ROLE, ...host.departments].includes(owner);
  const named = known ? connectorsNamed(a.connectors, () => host.connectors(owner)) : { ids: [] };
  if ('message' in named) return refused(named.message);
  const places: ScheduledPlanPlaces = {
    ...(reads === undefined ? {} : { reads }),
    // Not stated, with a connector, it may write where others look. With none there is nothing it can write to.
    ...(updates === undefined ? (named.ids.length ? {} : { updates: '' }) : { updates }),
    ...(named.ids.length ? { connectors: named.ids } : {}),
  };
  const result = await host.plan({ name: a.name, what: a.instructions, schedule: a.schedule, owner, ...places, knows: startsWithOrg(places, access.state === 'ready') ? 'org' : 'instructions' });
  if (result.ok) host.show(result.card);
  return { ok: result.ok, message: replyTo(result, host.departments) };
}
