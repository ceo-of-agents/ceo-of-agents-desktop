// Changing a task: what the form holds, whether it needs a summary, what each answer says and the rows of the summary.
// Pure. The main process decides; this only says before the press what it will do.
import type { Fact } from '@ceo-of-agents/design-system';
import { widens, type ScheduledEditCard, type ScheduledEditError, type ScheduledEditInput, type ScheduledEditOutcome, type ScheduledEditStart, type ScheduledEditTime } from '../shared/scheduled-edit';
import { CREATE_LEAD_MS, planNameOf, planPlaceOf, planWhatOf, type ScheduledPlanBlock } from '../shared/scheduled-plan';
import { cronOf, normal, type ScheduleForm } from '../shared/scheduled-form';
import { formatDate } from '../shared/format';
import { intlLocale, t } from '../shared/strings';
import { blockedText } from './scheduled-create-logic';
import { planGroups, whenRow } from './scheduled-detail-logic';
import type { FormValues } from './ScheduledForm';
import { formFrom, plainValues, valuesOf, type TimeValues } from './ScheduleFields';

export type EditStart = Extract<ScheduledEditStart, { ok: true }>;

/** The task a form of change is about, as it was read when the form opened. */
export interface EditTarget {
  id: string;
  /** The name now on the task. */
  name: string;
  cron?: string;
  once?: string;
  /** Null: the form cannot say its time. */
  form: ScheduleForm | null;
  edit: EditStart;
}

/** A time the form cannot say starts the fields empty. */
export function timeValuesOf({ form, cron }: Pick<EditTarget, 'form' | 'cron'>): TimeValues {
  if (form) return valuesOf(form);
  const empty = Object.fromEntries(Object.keys(plainValues('')).map((f) => [f, ''])) as TimeValues;
  return { ...empty, kind: cron === undefined ? 'once' : '' };
}

export function editValuesOf(target: EditTarget): FormValues {
  const { edit } = target;
  return { name: edit.name, what: edit.what, owner: edit.owner, time: timeValuesOf(target), reads: edit.reads ?? '', updates: edit.updates ?? '', onlyMe: !!edit.onlyMe, connectors: edit.connectors ?? [], knows: edit.knows };
}

/** A place as it is sent: one that was not stated and is left empty stays so. */
const placeSent = (field: string, was: string | undefined): string | undefined => {
  const value = planPlaceOf(field)!;
  return value === '' && was === undefined ? undefined : value;
};

/** Who is in charge, the connectors and what it knows, where they differ from what the form started from. */
function reachOf({ edit }: EditTarget, { owner, connectors, knows }: FormValues): Pick<ScheduledEditInput, 'owner' | 'connectors' | 'knows'> {
  const had = new Set(edit.connectors?.map((id) => id.toLowerCase()));
  // Not known: no part of the change.
  const other = !!edit.connectors && (connectors.length !== had.size || connectors.some((id) => !had.has(id.toLowerCase())));
  return { ...(owner === edit.owner ? {} : { owner }), ...(other ? { connectors } : {}), ...(!knows || knows === edit.knows ? {} : { knows }) };
}

export interface EditCheck {
  /** Something differs from what the form started from. */
  changed: boolean;
  /** The change widens: it is shown and approved. */
  summary: boolean;
  /** The time to send; absent: it stays. */
  schedule?: ScheduleForm;
}

/** `rules`: main said the rules the app writes change too, so a change of the instructions is shown whatever it is. */
export function checkEdit(target: EditTarget, values: FormValues, rules: boolean, now: Date = new Date()): EditCheck {
  const { edit } = target;
  const what = planWhatOf(values.what);
  const reads = placeSent(values.reads, edit.reads);
  const updates = placeSent(values.updates, edit.updates);
  const touched = JSON.stringify(values.time) !== JSON.stringify(timeValuesOf(target));
  const form = touched ? formFrom(values.time) : null;
  const same = !!form && !!target.form && JSON.stringify(normal(form)) === JSON.stringify(normal(target.form));
  const schedule = form && !same ? form : undefined;
  // How many runs a day does not depend on the zone an expression is written in.
  const cron = schedule && target.cron !== undefined ? (cronOf(schedule, 'local', now) ?? undefined) : target.cron;
  const reach = reachOf(target, values);
  // What makes the app write the instructions again.
  const text = what !== edit.what || reads !== edit.reads || updates !== edit.updates || Object.keys(reach).length > 0;
  const changed = text || planNameOf(values.name) !== edit.name || (touched && !same);
  const was = { what: edit.what, reads: edit.reads, updates: edit.updates, cron: target.cron, owner: edit.owner, connectors: edit.connectors, knows: edit.knows };
  const next = { what, reads, updates, cron, owner: values.owner, connectors: edit.connectors && values.connectors, knows: values.knows ?? edit.knows };
  const summary = widens(was, next) || (rules && text);
  return { changed, summary, ...(schedule ? { schedule } : {}) };
}

export function editInput(target: EditTarget, values: FormValues, schedule: ScheduleForm | undefined): ScheduledEditInput {
  const { edit, id } = target;
  const reads = placeSent(values.reads, edit.reads);
  const updates = placeSent(values.updates, edit.updates);
  return {
    id,
    base: edit.base,
    name: values.name,
    what: values.what,
    ...(schedule ? { schedule } : {}),
    ...(reads === undefined ? {} : { reads }),
    ...(updates === undefined ? {} : { updates }),
    ...(values.onlyMe && updates ? { onlyMe: true } : {}),
    ...reachOf(target, values),
  };
}

// ---------- what each answer says ----------

export interface EditOutcome {
  /** `card`: the summary stays; `banner`: it leaves its place to the message; `line`: a plain line. */
  stand: 'card' | 'banner' | 'line';
  tone: 'neutral' | 'warning' | 'danger';
  alert: boolean;
  text: string;
  /** The button of a card that stays; null: nothing can be sent from it. */
  primary: 'approve' | 'again' | 'trial' | 'choose' | null;
  change: boolean;
  /** "Check on Claude", or "Open" the task. */
  button?: 'claude' | 'open';
}

export type EditReason = ScheduledEditError | ScheduledEditOutcome;

type Spec = Partial<Omit<EditOutcome, 'text'>> & { text: () => string };

const change = (): string => t('scheduled.create.change');
const again = (): string => t('scheduled.create.again');
const card = (text: () => string, primary: EditOutcome['primary'] = null, extra: Partial<Omit<EditOutcome, 'text'>> = {}): Spec => ({ text, primary, ...extra });
const gone = (text: () => string, button: 'claude' | 'open', extra: Partial<Omit<EditOutcome, 'text'>> = {}): Spec => ({ text, stand: 'banner', button, change: false, ...extra });
const blocked = card(() => t('scheduled.edit.blocked', { button: change() }));

/** Every reason has a text: a new one does not compile without it. */
const OUTCOMES: Record<EditReason, Spec> = {
  off: card(() => t('scheduled.action.error.off'), null, { change: false }),
  closedOrg: card(() => t('scheduled.action.error.closedOrg'), null, { change: false }),
  account: card(() => t('scheduled.edit.account'), 'approve'),
  otherAccount: card(() => t('scheduled.edit.account')),
  recordUnread: card(() => t('scheduled.edit.recordUnread'), 'approve'),
  taskChanged: gone(() => t('scheduled.edit.taskChanged'), 'open'),
  withdrawn: gone(() => t('scheduled.edit.withdrawn'), 'open'),
  scopeChanged: card(() => t('scheduled.edit.scopeChanged', { button: again() }), 'again'),
  badOwner: card(() => t('scheduled.edit.badOwner', { button: change() })),
  past: card(() => t('scheduled.edit.past', { button: change() })),
  tooSoon: card(() => t('scheduled.edit.tooSoon', { button: change(), minutes: CREATE_LEAD_MS / 60_000 })),
  trial: card(() => t('scheduled.edit.trial', { button: t('scheduled.try') }), 'trial'),
  orgNotChosen: card(() => t('scheduled.org.notChosen'), 'choose'),
  blocked,
  expired: card(() => t('scheduled.edit.expired', { button: again() }), 'again'),
  writeFailed: card(() => t('scheduled.edit.writeFailed'), 'approve'),
  zoneUnknown: card(() => t('scheduled.action.error.zoneUnknown'), 'approve'),
  badTime: card(() => t('scheduled.action.error.badTime')),
  nothing: card(() => t('scheduled.edit.nothing')),
  missing: blocked,
  tooLong: blocked,
  badInput: blocked,
  readFailed: card(() => t('scheduled.action.error.readFailed'), 'approve'),
  unconfirmed: gone(() => t('scheduled.action.error.unconfirmed'), 'claude', { alert: true }),
  notChanged: card(() => t('scheduled.edit.notChanged'), 'approve'),
  stillPaused: gone(() => t('scheduled.edit.stillPaused'), 'claude', { alert: true }),
  switchedOff: gone(() => t('scheduled.edit.switchedOff'), 'claude', { alert: true, tone: 'warning' }),
  notSwitchedOff: gone(() => t('scheduled.edit.notSwitchedOff'), 'claude', { alert: true, tone: 'danger' }),
};

/** An answer the screen does not know says nothing about the task: it is not confirmed. */
export function editOutcome(reason: EditReason | undefined): EditOutcome {
  const spec = reason !== undefined && Object.hasOwn(OUTCOMES, reason) ? OUTCOMES[reason] : OUTCOMES.unconfirmed;
  const { text, ...rest } = spec;
  return { stand: 'card', tone: 'neutral', alert: false, primary: null, change: true, ...rest, text: text() };
}

// ---------- the summary ----------

/** Blocks whose words of a new task are true of a change too; any other says only that it cannot be made. */
const SAME_WORDS: readonly string[] = ['connectorMissing', 'connectorNotGiven', 'connectorForbidden', 'connectorUnclear', 'listUnread', 'unknownAccount', 'orgNotOnGithub', 'orgSeveralRepos', 'orgInsideAnother'] satisfies ScheduledPlanBlock[];

export function editBlockedText({ blocked: list, scope }: ScheduledEditCard, owner: string): string | undefined {
  const [first] = list;
  if (first === undefined) return undefined;
  if (!SAME_WORDS.includes(first)) return t('scheduled.edit.blocked', { button: change() });
  return blockedText({ blocked: [first as ScheduledPlanBlock], scope } as Parameters<typeof blockedText>[0], owner);
}

/** A day of an approval as written; the raw word when it is not a day. */
const day = (value: string, locale: string): string => {
  const [y, m, d] = value.split('-').map(Number);
  return y && m && d ? formatDate(new Date(y, m - 1, d), locale) : value;
};

const whenOf = (card: ScheduledEditCard, time: ScheduledEditTime, now: Date, locale: string) =>
  // No next run is passed: it is that of the old time.
  whenRow({ id: card.id, owner: card.input.owner, readAt: now.toISOString(), ...(time.cron === undefined ? {} : { cron: time.cron }), ...(time.once === undefined ? {} : { once: time.once }), time: { form: time.form, blocked: null } }, now, locale);

/** One row for each thing that changes, in the order of the full summary. `plain`: how a text is drawn whole. */
export function editRows(card: ScheduledEditCard, plain: (text: string) => Fact['value'], now: Date, locale: string = intlLocale(), ownerName: (role: string) => string = (role) => role): Fact[] {
  const { changes } = card;
  const rows: Fact[] = [];
  const row = (id: string, label: string, was: string, next: string, extra: Partial<Fact> = {}) =>
    rows.push({ id, label, change: { nowLabel: t('scheduled.diff.now'), now: plain(was), newLabel: t('scheduled.diff.new'), next: plain(next) }, ...extra });
  const unknown = t('scheduled.connector.unknown');
  if (changes.name) row('name', t('scheduled.form.name'), changes.name.now || t('scheduled.noName'), changes.name.new);
  if (changes.owner) row('owner', t('scheduled.plan.owner'), ownerName(changes.owner.now), ownerName(changes.owner.new));
  const knows = (value: 'instructions' | 'org') => t(value === 'org' ? 'scheduled.plan.knowsOrg' : 'scheduled.plan.knowsInstructions');
  if (changes.knows) row('knows', t('scheduled.plan.knows'), knows(changes.knows.now), knows(changes.knows.new));
  if (changes.when) {
    const [was, next] = [whenOf(card, changes.when.now, now, locale), whenOf(card, changes.when.new, now, locale)];
    const lines = (value: Fact['value']): string => (Array.isArray(value) ? value.join('\n') : String(value ?? unknown));
    const detail = [...(changes.when.more ? [t('scheduled.edit.moreOften')] : []), ...(next.detail ? [String(next.detail)] : [])].join(' ');
    const warning = next.warning ?? was.warning;
    row('when', t('scheduled.plan.when'), lines(was.value), lines(next.value), { ...(detail ? { detail } : {}), ...(warning ? { warning } : {}) });
  }
  const uses = (names: readonly string[]) => names.join('\n') || t('scheduled.plan.usesNone');
  if (changes.connectors) row('uses', t('scheduled.plan.uses'), uses(changes.connectors.now), uses(changes.connectors.new));
  // The words say what is removed, never what is left.
  if (changes.tools) row('tools', t('scheduled.diff.tools'), changes.tools.now === null ? unknown : t('scheduled.diff.toolsOpen'), t('scheduled.diff.toolsOff'));
  if (changes.what) row('text', t('scheduled.create.text'), changes.what.now, changes.what.new);
  const place = (value: string | undefined, none: string): string => (value === undefined ? unknown : value || none);
  if (changes.reads) row('reads', t('scheduled.plan.reads'), place(changes.reads.now, t('scheduled.diff.none')), place(changes.reads.new, t('scheduled.diff.none')));
  if (changes.updates) row('updates', t('scheduled.plan.updates'), place(changes.updates.now, t('scheduled.plan.noUpdate')), place(changes.updates.new, t('scheduled.plan.noUpdate')));
  if (changes.never) row('never', t('scheduled.plan.never'), changes.never.now ?? unknown, changes.never.new);
  if (changes.rules) row('rules', t('scheduled.edit.rules'), changes.rules.now === 'none' ? t('scheduled.edit.rulesNone') : t('scheduled.edit.rulesOld', { date: day(card.approvedOn, locale) }), t('scheduled.edit.rulesNew'));
  return rows;
}

/** The notes under the changes: what stays, then every note and warning of the full summary of the new version. */
export function editNotes(card: ScheduledEditCard, now: Date, locale: string = intlLocale()): string[] {
  const groups = planGroups({ input: card.input, scope: card.scope, stated: card.stated, account: card.account, task: { ...card.task, nextRun: undefined } }, now, locale);
  const rows = groups.flatMap((g) => g.items);
  const changedWhen = !!card.changes.when;
  const warnings = rows.flatMap((r) => {
    if (r.id === 'when' && changedWhen) return [];
    // The task exists already: the create summary's "it starts without the org" does not fit a change.
    const detail = r.id === 'knows' && card.scope.knows !== 'org' && r.detail ? t('scheduled.edit.knowsShared') : r.detail;
    return [...(r.id === 'knows' || r.id === 'when' ? [detail] : []), r.warning].filter((x): x is string => typeof x === 'string');
  });
  return [
    t('scheduled.edit.rest', { date: day(card.approvedOn, locale) }),
    t(card.on ? 'scheduled.edit.untilOn' : 'scheduled.edit.untilOff'),
    ...groups.flatMap((g) => (g.notes ?? []).map(String)),
    ...warnings,
  ];
}

/** The instructions, the repository or the tools are sent again: the org is given with them. */
export const sendsVersion = ({ changes }: ScheduledEditCard): boolean => !!(changes.what || changes.reads || changes.updates || changes.owner || changes.knows || changes.connectors || changes.rules || changes.tools);
