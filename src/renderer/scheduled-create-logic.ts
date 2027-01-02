// Creating a task: what each answer says and offers, and the words of a summary that could not be made. Pure.
import { CLAUDE_AI_CONNECTORS_URL } from '../shared/connector-spec';
import { SCHEDULED_LIST_URL } from '../shared/scheduled-rules';
import { CREATE_LEAD_MS, MAX_PLAN_NAME, MAX_PLAN_PLACE, MAX_PLAN_WHAT, type ScheduledConnectorState, type ScheduledCreateError, type ScheduledPlanCard, type ScheduledPlanError, type ScheduledPlanInput, type ScheduledPlanPlaces } from '../shared/scheduled-plan';
import type { ScheduledOwnTask } from '../shared/scheduled';
import { byClaude, hasEnded, timeIsUp } from '../shared/scheduled-rules';
import { whenText } from '../shared/scheduled-when';
import { intlLocale, t } from '../shared/strings';

/**
 * Of a place a summary or a record did not state: `unsaid` until the person edits the field, then `edited`. Without it the
 * form's own rule holds. "Not stated" is never turned into "nothing" by opening the form.
 */
export type PlaceSaid = 'unsaid' | 'edited';

/** The fields of the form that say where a task reads and writes. */
export interface PlaceValues {
  reads: string;
  updates: string;
  onlyMe: boolean;
  connectors: string[];
  readsSaid?: PlaceSaid;
  updatesSaid?: PlaceSaid;
  /** "Updates nothing" was taken from a record, said of these connector names: it holds for no others (`saidOfUpdates`). */
  nothingWith?: string[];
}

/** A record's "updates nothing", as the form takes it. With its connectors not known, it is a word about none. */
export const updatesNothingOf = (recorded: string[] | undefined): Pick<PlaceValues, 'updatesSaid' | 'nothingWith'> => (recorded ? { nothingWith: recorded } : { updatesSaid: 'unsaid' });

/**
 * `updatesSaid` as it holds for the picked connectors: not stated once they are not the ones "updates nothing" was said of,
 * by name. One whose name is not known (the choices are not read) is another one.
 */
export function saidOfUpdates({ updatesSaid, nothingWith, connectors }: Pick<PlaceValues, 'updatesSaid' | 'nothingWith' | 'connectors'>, choices: readonly { id: string; name: string }[] = []): PlaceSaid | undefined {
  if (!nothingWith) return updatesSaid;
  const key = (names: (string | undefined)[]): string => JSON.stringify(names.map((n) => n?.toLowerCase() ?? null).sort());
  return key(connectors.map((id) => choices.find((c) => c.id === id)?.name)) === key(nothingWith) ? updatesSaid : 'unsaid';
}

/**
 * What the form sends of them. An empty `updates` states that it updates nothing, unless it is still not stated and there
 * is a connector it could write to. An empty `reads` with a connector is not stated, so it counts as reading what others
 * write, unless the person left it empty in place of one that was not stated. "Only I use it" goes only with a place it updates.
 */
export function placesOf({ reads, updates, onlyMe, connectors, readsSaid, updatesSaid }: PlaceValues): ScheduledPlanPlaces {
  const read = reads.trim();
  const written = updates.trim();
  const noReads = !read && (readsSaid === 'unsaid' || (connectors.length > 0 && readsSaid !== 'edited'));
  return {
    ...(!written && updatesSaid === 'unsaid' && connectors.length ? {} : { updates: written }),
    ...(noReads ? {} : { reads: read }),
    ...(onlyMe && written ? { onlyMe: true } : {}),
    ...(connectors.length ? { connectors } : {}),
  };
}

/**
 * The same fields, filled from the input of a summary. With no connector an empty `updates` says only that there is nothing
 * to write to, so it is not stated once one is picked.
 */
export function placeValuesOf({ reads, updates, onlyMe = false, connectors = [] }: ScheduledPlanPlaces): PlaceValues {
  const readsSaid: PlaceSaid | undefined = reads === undefined ? 'unsaid' : reads === '' && connectors.length ? 'edited' : undefined;
  const unsaidUpdates = updates === undefined || (updates === '' && connectors.length === 0);
  return { reads: reads ?? '', updates: updates ?? '', onlyMe, connectors, ...(readsSaid ? { readsSaid } : {}), ...(unsaidUpdates ? { updatesSaid: 'unsaid' as const } : {}) };
}

export const connectorStateText = (state: ScheduledConnectorState, owner: string): string => (state === 'notGiven' ? t('scheduled.connector.notGiven', { owner }) : t(`scheduled.connector.${state}`));

export interface Outcome {
  /** What takes the card's place: a line, a banner of its own, or nothing (the card stays). */
  stand: 'line' | 'banner' | null;
  tone: 'neutral' | 'warning' | 'danger';
  text: string;
  /**
   * The button of a card that stays; null: none, so nothing can be sent. `trial`: it has to be tried, with the card's
   * buttons of a trial. `choose`: sharing the org has to be chosen, offered on the answer itself.
   */
  primary: 'retry' | 'again' | 'trial' | 'choose' | null;
  change: boolean;
  /** "Check on Claude". */
  check: boolean;
  /** Stays until the user closes it: a new summary never takes its place. */
  sticky: boolean;
  /** The task to open in Scheduled. */
  open?: string;
  /** A call the app did not ask for was tried. */
  unasked: boolean;
}

const card = (text: string, extra: Partial<Outcome> = {}): Omit<Outcome, 'unasked'> => ({ stand: null, tone: 'neutral', text, primary: null, change: true, check: false, sticky: false, ...extra });
const uncertain = (text: string, tone: Outcome['tone']): Omit<Outcome, 'unasked'> => ({ stand: 'banner', tone, text, primary: null, change: false, check: true, sticky: true });

const LEAD_MINUTES = CREATE_LEAD_MS / 60_000;

/** The words that name the button that is the way out. */
const way = (key: 'past' | 'tooSoon' | 'badOwner' | 'blocked'): string => t(`scheduled.create.${key}`, { button: t('scheduled.create.change'), minutes: LEAD_MINUTES });

function failure(reason: ScheduledCreateError): Omit<Outcome, 'unasked'> {
  const unconfirmed = () => uncertain(t('scheduled.create.unconfirmed'), 'warning');
  switch (reason) {
    case 'refused':
    case 'notSent':
    case 'writeFailed':
      return card(t(`scheduled.create.${reason}`), { tone: 'danger', primary: 'retry' });
    case 'expired':
    case 'account':
      return card(t(`scheduled.create.${reason}`, { button: t('scheduled.create.again') }), { primary: 'again' });
    case 'past':
    case 'tooSoon':
    case 'badOwner':
    case 'blocked':
      return card(way(reason));
    case 'scopeChanged':
      return card(t('scheduled.create.scopeChanged', { button: t('scheduled.create.again') }), { primary: 'again' });
    case 'trial':
      return card(t('scheduled.create.trial', { button: t('scheduled.try') }), { primary: 'trial' });
    case 'orgNotChosen':
      return card(t('scheduled.org.notChosen'), { primary: 'choose' });
    case 'closedOrg':
    case 'recordUnread':
    case 'off':
      return card(t(`scheduled.create.${reason}`), { change: false });
    case 'unconfirmed':
      return unconfirmed();
    case 'switchedOff':
      return uncertain(t('scheduled.create.switchedOff'), 'warning');
    case 'notSwitchedOff':
      return uncertain(t('scheduled.create.notSwitchedOff'), 'danger');
    default: {
      // A reason this screen does not know says nothing about the task.
      const unknown: never = reason;
      void unknown;
      return unconfirmed();
    }
  }
}

/** What an answer of `createScheduledTask` means. Anything that is not one (also a rejected call, null) may have reached Claude. */
export function createOutcome(answer: unknown, name: string, now: Date, locale: string = intlLocale()): Outcome {
  const r = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  const unasked = r.alarm === 'unasked';
  if (r.ok !== true || typeof r.id !== 'string') {
    const failed = failure(r.ok === false ? (r.reason as ScheduledCreateError) : 'unconfirmed');
    // Turned down with the org attached: said beside what came of it.
    return { ...failed, ...(r.noAccess === true ? { text: `${failed.text} ${t('scheduled.org.noAccess')}` } : {}), unasked };
  }
  if (r.recordSaved !== true) return { ...uncertain(t('scheduled.create.notSaved', { name }), 'neutral'), unasked };
  const at = new Date(typeof r.firstRun === 'string' ? r.firstRun : NaN);
  const text = Number.isNaN(at.getTime())
    ? t('scheduled.create.doneNoRun', { name })
    : t(r.once === true ? 'scheduled.create.doneOnce' : 'scheduled.create.done', { name, when: whenText(at, now, locale) });
  return { stand: 'line', tone: 'neutral', text, primary: null, change: false, check: false, sticky: false, open: r.id, unasked };
}

/** Why a summary could not be made, as the field it is about says it, or the form as a whole. `button`: what was pressed for it. */
export function planErrorText(error: ScheduledPlanError | undefined, field: keyof ScheduledPlanInput | undefined, button: string): string {
  switch (error) {
    case 'missing':
      return t(field === 'name' ? 'scheduled.form.nameMissing' : field === 'what' ? 'scheduled.form.whatMissing' : 'scheduled.form.required');
    case 'tooLong':
      return t('scheduled.form.tooLong', { limit: field === 'name' ? MAX_PLAN_NAME : field === 'reads' || field === 'updates' ? MAX_PLAN_PLACE : MAX_PLAN_WHAT });
    case 'badOwner':
      return t('scheduled.add.error.badOwner');
    case 'badTime':
    case 'past':
    case 'tooSoon':
    case 'closedOrg':
    case 'recordUnread':
    case 'off':
      return t(`scheduled.form.${error}`, { minutes: LEAD_MINUTES });
    default:
      return t('scheduled.form.failed', { button });
  }
}

/** Why a summary cannot be created yet, naming the one in charge and the picked connectors it is about. */
export function blockedText(plan: ScheduledPlanCard, owner: string): string | undefined {
  const [first] = plan.blocked;
  if (first === undefined) return undefined;
  const names = (state: ScheduledConnectorState): string =>
    plan.scope.connectors
      .filter((c) => c.state === state)
      .map((c) => c.name)
      .join(', ');
  const change = t('scheduled.create.change');
  switch (first) {
    case 'connectorMissing':
      return t('scheduled.create.connectorMissing', { names: names('missing'), button: t('scheduled.refresh') });
    case 'connectorNotGiven':
      return t('scheduled.create.connectorNotGiven', { owner, names: names('notGiven'), button: change });
    case 'connectorForbidden':
      return t('scheduled.create.connectorForbidden', { names: names('forbidden'), button: change });
    case 'connectorUnclear':
      return t('scheduled.create.connectorUnclear', { button: change });
    case 'orgNotOnGithub':
      return t('scheduled.org.notOnGithub');
    case 'orgSeveralRepos':
      return t('scheduled.org.several');
    case 'orgInsideAnother':
      return t('scheduled.org.insideAnother');
    case 'roleFiles':
      return t('scheduled.create.roleFiles', { owner, button: change });
    default:
      return t(`scheduled.create.${first}`, { button: t('scheduled.refresh') });
  }
}

/** The page of claude.ai for the first block that is solved there, or null when none is. */
export function claudePageFor(blocked: readonly string[]): string | null {
  for (const block of blocked) {
    if (block === 'noEnvironment') return SCHEDULED_LIST_URL;
    if (block === 'connectorMissing') return CLAUDE_AI_CONNECTORS_URL;
  }
  return null;
}

/** "Schedule again": a one-time task that is over, or one paused past its time, which cannot be resumed. */
export function canScheduleAgain(task: ScheduledOwnTask, now: Date): boolean {
  if (byClaude(task) || task.readAt === null || task.once === undefined || task.cron !== undefined) return false;
  return hasEnded(task, now) || (task.enabled === false && timeIsUp(task, now));
}
