// Creating a task: what each answer says and offers, and the words of a summary that could not be made. Pure.
import { MAX_PLAN_NAME, MAX_PLAN_WHAT, type ScheduledCreateError, type ScheduledPlanCard, type ScheduledPlanError, type ScheduledPlanInput } from '../shared/scheduled-plan';
import type { ScheduledOwnTask } from '../shared/scheduled';
import { byClaude, hasEnded, timeIsUp } from '../shared/scheduled-rules';
import { whenText } from '../shared/scheduled-when';
import { intlLocale, t } from '../shared/strings';

export interface Outcome {
  /** What takes the card's place: a line, a banner of its own, or nothing (the card stays). */
  stand: 'line' | 'banner' | null;
  tone: 'neutral' | 'warning' | 'danger';
  text: string;
  /** The button of a card that stays; null: none, so nothing can be sent. */
  primary: 'retry' | 'again' | null;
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

/** The words that name the button that is the way out. */
const way = (key: 'past' | 'tooSoon' | 'badOwner' | 'blocked'): string => t(`scheduled.create.${key}`, { button: t('scheduled.create.change') });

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
  if (r.ok !== true || typeof r.id !== 'string') return { ...failure(r.ok === false ? (r.reason as ScheduledCreateError) : 'unconfirmed'), unasked };
  if (r.recordSaved !== true) return { ...uncertain(t('scheduled.create.notSaved', { name }), 'neutral'), unasked };
  const at = new Date(typeof r.firstRun === 'string' ? r.firstRun : NaN);
  const text = Number.isNaN(at.getTime())
    ? t('scheduled.create.doneNoRun', { name })
    : t(r.once === true ? 'scheduled.create.doneOnce' : 'scheduled.create.done', { name, when: whenText(at, now, locale) });
  return { stand: 'line', tone: 'neutral', text, primary: null, change: false, check: false, sticky: false, open: r.id, unasked };
}

/** Why a summary could not be made, as the field it is about says it, or the form as a whole. */
export function planErrorText(error: ScheduledPlanError | undefined, field?: keyof ScheduledPlanInput): string {
  switch (error) {
    case 'missing':
      return t(field === 'name' ? 'scheduled.form.nameMissing' : field === 'what' ? 'scheduled.form.whatMissing' : 'scheduled.form.required');
    case 'tooLong':
      return t('scheduled.form.tooLong', { limit: field === 'name' ? MAX_PLAN_NAME : MAX_PLAN_WHAT });
    case 'badOwner':
      return t('scheduled.add.error.badOwner');
    case 'badTime':
    case 'past':
    case 'tooSoon':
    case 'closedOrg':
    case 'recordUnread':
    case 'off':
      return t(`scheduled.form.${error}`);
    default:
      return t('scheduled.form.failed');
  }
}

/** Why a summary cannot be created yet, and whether checking again is offered. */
export function blockedText(plan: ScheduledPlanCard): string | undefined {
  const [first] = plan.blocked;
  if (first === undefined) return undefined;
  return t(`scheduled.create.${first}`, { button: t('scheduled.refresh') });
}

/** "Schedule again": a one-time task that is over, or one paused past its time, which cannot be resumed. */
export function canScheduleAgain(task: ScheduledOwnTask, now: Date): boolean {
  if (byClaude(task) || task.readAt === null || task.once === undefined || task.cron !== undefined) return false;
  return hasEnded(task, now) || (task.enabled === false && timeIsUp(task, now));
}
