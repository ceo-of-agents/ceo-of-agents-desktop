// Creating a task: the summaries waiting for a press, per org, and the form that asks for one. Held by the app, so they
// survive leaving the section; memory only. Only the press on a summary creates, and it sends the plan's id and nothing else.
import { useEffect, useReducer, useRef, useState, type ReactNode, type Ref } from 'react';
import { Banner, LinkButton, SchedulePlanCard, SystemLine } from '@ceo-of-agents/design-system';
import type { ScheduledPlanCard } from '../shared/scheduled-plan';
import { t } from '../shared/strings';
import type { OrgChart, OrgId, ThreadId } from '../shared/types';
import { api } from './api';
import { useDsAvatars } from './ds-avatar';
import { valuesOf } from './ScheduleFields';
import { actionErrorText } from './scheduled-actions';
import { ownerSubject } from './scheduled-add';
import { blockedText, createOutcome, planErrorText, type Outcome } from './scheduled-create-logic';
import { planGroups } from './scheduled-detail-logic';
import { blankForm, type FormValues } from './ScheduledForm';
import { SWITCH_GUARD_MS } from './ScheduledProblemCards';

/** Where a summary is drawn: in the Scheduled view, or at the end of a chat. */
export type Place = 'section' | ThreadId;

export interface PlanEntry {
  /** New for every summary shown. */
  key: number;
  place: Place;
  card: ScheduledPlanCard;
  /** Null: waiting for a press. */
  outcome: Outcome | null;
  /** Being created. */
  busy: boolean;
  /** A new summary of the same task is being asked for. */
  planning: boolean;
  /** What the person said it knows; undefined when the app decided. */
  chosen?: ScheduledPlanCard['input']['knows'];
  /** "Not now": only a line is left. */
  dropped: boolean;
  /** Why no new summary came. */
  planError: string;
  /** Said politely. */
  said: string;
  /** Focus has to go to the card. */
  focus: boolean;
  /** Until then the main button ignores presses: the summary took another's place. */
  guardUntil: number;
}

export interface FormState {
  orgId: OrgId;
  place: Place;
  start: FormValues;
  /** A new task: what is typed is kept until its summary is shown. */
  isNew: boolean;
  /** The summary "Change something" was pressed on. */
  replaces?: number;
  nonce: number;
}

/** One that is being created, or whose result is not certain, is never taken away by another. */
const stays = (e: PlanEntry): boolean => e.busy || !!e.outcome?.sticky || !!e.outcome?.unasked;
/** Its plan is still held by main for a press. */
const holdsPlan = (e: PlanEntry): boolean => !e.dropped && (e.outcome === null || e.outcome.stand === null);
/** A single time that has passed while the summary waited; else when it will. */
export const onceAt = (card: ScheduledPlanCard): number | null => (card.task.once !== undefined && card.task.cron === undefined ? Date.parse(card.task.once) : null);
const passed = (card: ScheduledPlanCard): boolean => (onceAt(card) ?? Infinity) <= Date.now();

export function useScheduledCreate() {
  const all = useRef(new Map<OrgId, PlanEntry[]>());
  const drafts = useRef(new Map<OrgId, FormValues>());
  /** Orgs whose Scheduled view shows its summaries in place of the list. */
  const open = useRef(new Set<OrgId>());
  const [, render] = useReducer((n: number) => n + 1, 0);
  const [form, setForm] = useState<FormState | null>(null);
  const keys = useRef(0);
  const nonces = useRef(0);

  const list = (orgId: OrgId): PlanEntry[] => all.current.get(orgId) ?? [];
  const write = (orgId: OrgId, next: PlanEntry[]) => {
    all.current.set(orgId, next);
    render();
  };
  const find = (orgId: OrgId, key: number): PlanEntry | undefined => list(orgId).find((e) => e.key === key);
  const patch = (orgId: OrgId, key: number, change: Partial<PlanEntry>) => write(orgId, list(orgId).map((e) => (e.key === key ? { ...e, ...change } : e)));
  const discard = (orgId: OrgId, card: ScheduledPlanCard) => void api().discardScheduledPlan(orgId, card.planId).catch(() => undefined);

  const entry = (place: Place, card: ScheduledPlanCard, extra: Partial<PlanEntry>): PlanEntry => ({
    key: ++keys.current,
    place,
    card,
    outcome: null,
    busy: false,
    planning: false,
    dropped: false,
    planError: '',
    said: '',
    focus: false,
    guardUntil: 0,
    ...extra,
  });

  /** A summary at the end of its place, in place of the ones there that only wait. */
  const put = (orgId: OrgId, place: Place, card: ScheduledPlanCard, focus: boolean, chosen?: PlanEntry['chosen']) => {
    const gone = list(orgId).filter((e) => e.place === place && !stays(e));
    for (const e of gone) if (holdsPlan(e)) discard(orgId, e.card);
    write(orgId, [...list(orgId).filter((e) => !gone.includes(e)), entry(place, card, { focus, chosen, guardUntil: gone.length ? Date.now() + SWITCH_GUARD_MS : 0 })]);
  };

  /** A new summary where an old one is. */
  const replace = (orgId: OrgId, old: PlanEntry, card: ScheduledPlanCard, extra: Partial<PlanEntry>) => {
    if (holdsPlan(old)) discard(orgId, old.card);
    write(orgId, list(orgId).map((e) => (e.key === old.key ? entry(old.place, card, { ...extra, guardUntil: Date.now() + SWITCH_GUARD_MS }) : e)));
  };

  const create = async (orgId: OrgId, key: number) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || e.dropped || Date.now() < e.guardUntil) return;
    if (e.outcome ? e.outcome.primary !== 'retry' : e.card.blocked.length > 0) return;
    // Drawn again, the card says why it cannot.
    if (passed(e.card)) return render();
    patch(orgId, key, { busy: true, said: '' });
    const answer = await api()
      .createScheduledTask(orgId, { planId: e.card.planId })
      .catch(() => null);
    const outcome = createOutcome(answer, e.card.input.name, new Date());
    patch(orgId, key, { busy: false, outcome, said: outcome.unasked ? `${outcome.text} ${actionErrorText('unasked')}` : outcome.text });
  };

  /** "Check now" (the account is read first) and "Make it again": the same input, a new summary, a new press. */
  const remake = async (orgId: OrgId, key: number, check: boolean, focused: () => boolean) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || Date.now() < e.guardUntil) return;
    patch(orgId, key, { planning: true, planError: '', said: t('scheduled.add.reading') });
    if (check)
      await api()
        .getScheduled(orgId, true)
        .catch(() => undefined);
    const result = await api()
      .planScheduledTask(orgId, e.card.input)
      .catch(() => null);
    const now = find(orgId, key);
    if (!now || now.dropped) {
      if (result?.ok) discard(orgId, result.card);
      return;
    }
    if (!result?.ok) {
      const text = planErrorText(result?.error, result?.field);
      return patch(orgId, key, { planning: false, planError: text, said: text });
    }
    const same = check && result.card.blocked.join() === e.card.blocked.join() && result.card.blocked.length > 0;
    replace(orgId, now, result.card, { focus: focused(), chosen: now.chosen, said: same ? t('scheduled.create.nothingChanged') : '' });
  };

  const openForm = (next: Omit<FormState, 'nonce'>) => setForm({ ...next, nonce: ++nonces.current });

  return {
    form,
    entries: (orgId: OrgId, place: Place): PlanEntry[] => list(orgId).filter((e) => e.place === place),
    sectionOpen: (orgId: OrgId): boolean => open.current.has(orgId) && list(orgId).some((e) => e.place === 'section'),
    showSection: (orgId: OrgId) => {
      open.current.add(orgId);
      render();
    },
    /** Back to the list: what is over and said goes; what waits or is not certain is kept. */
    leaveSection: (orgId: OrgId) => {
      open.current.delete(orgId);
      write(orgId, list(orgId).filter((e) => e.place !== 'section' || stays(e) || (!e.dropped && e.outcome?.stand !== 'line')));
    },
    /** The chief of staff's chat proposed one. */
    fromChat: (orgId: OrgId, card: ScheduledPlanCard) => put(orgId, 'cos', card, false),
    openNew: (orgId: OrgId) => openForm({ orgId, place: 'section', start: drafts.current.get(orgId) ?? blankForm(), isNew: true }),
    openWith: (orgId: OrgId, start: FormValues) => openForm({ orgId, place: 'section', start, isNew: false }),
    openChange: (orgId: OrgId, key: number) => {
      const e = find(orgId, key);
      if (!e) return;
      const { name, what, owner, schedule, reads = '', updates = '', onlyMe = false, connectors = [] } = e.card.input;
      // What it knows is kept: without the org it stays without, with it by the person's choice it stays with it.
      const knows = e.card.scope.knows === 'instructions' ? ('instructions' as const) : e.chosen;
      openForm({ orgId, place: e.place, start: { name, what, owner, time: valuesOf(schedule), reads, updates, onlyMe, connectors, ...(knows ? { knows } : {}) }, isNew: false, replaces: key });
    },
    typed: (values: FormValues) => {
      if (form?.isNew) drafts.current.set(form.orgId, values);
    },
    planned: (card: ScheduledPlanCard, chosen?: PlanEntry['chosen']) => {
      if (!form) return;
      const { orgId, place, isNew, replaces } = form;
      if (isNew) drafts.current.delete(orgId);
      setForm(null);
      if (place === 'section') open.current.add(orgId);
      const old = replaces === undefined ? undefined : find(orgId, replaces);
      if (old && !stays(old)) replace(orgId, old, card, { focus: true, chosen });
      else put(orgId, place, card, true, chosen);
    },
    closeForm: () => setForm(null),
    create: (orgId: OrgId, key: number) => void create(orgId, key),
    check: (orgId: OrgId, key: number, focused: () => boolean) => void remake(orgId, key, true, focused),
    again: (orgId: OrgId, key: number, focused: () => boolean) => void remake(orgId, key, false, focused),
    notNow: (orgId: OrgId, key: number) => {
      const e = find(orgId, key);
      if (!e || e.busy) return;
      if (holdsPlan(e)) discard(orgId, e.card);
      patch(orgId, key, { dropped: true, planning: false, said: t('scheduled.create.dropped', { name: e.card.input.name }) });
    },
    close: (orgId: OrgId, key: number) => write(orgId, list(orgId).filter((e) => e.key !== key)),
    closeAlarm: (orgId: OrgId, key: number) => {
      const e = find(orgId, key);
      if (e?.outcome) patch(orgId, key, { outcome: { ...e.outcome, unasked: false } });
    },
    focused: (orgId: OrgId, key: number) => patch(orgId, key, { focus: false }),
  };
}

export type ScheduledCreation = ReturnType<typeof useScheduledCreate>;

interface Props {
  orgId: OrgId;
  cosName: string;
  chart: OrgChart | null;
  plans: ScheduledCreation;
  place: Place;
  /** Nothing else to approve comes after these: the last one's button is filled. */
  last: boolean;
  onOpen(id: string): void;
  onOpenClaude(): void;
  /** A summary was closed: focus needs a place. */
  onClosed?(): void;
}

/** The summaries of one place, oldest first. */
export function ScheduledPlans(p: Props) {
  const entries = p.plans.entries(p.orgId, p.place);
  return (
    <>
      {entries.map((entry, i) => (
        <Entry key={entry.key} {...p} entry={entry} last={p.last && i === entries.length - 1} />
      ))}
    </>
  );
}

type EntryProps = Props & { entry: PlanEntry };

function Entry(p: EntryProps) {
  const { entry, plans, orgId } = p;
  const { outcome, dropped, card } = entry;
  const box = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const stand = dropped ? 'dropped' : (outcome?.stand ?? 'card');

  // Read before the page changes: whether what is about to leave held the focus.
  const shape = `${stand} ${outcome ? (outcome.primary ?? 'none') : 'create'}`;
  const was = useRef({ shape, held: false });
  if (was.current.shape !== shape) was.current = { shape, held: !!box.current?.contains(document.activeElement) };
  useEffect(() => {
    if (!was.current.held || box.current?.contains(document.activeElement)) return;
    was.current.held = false;
    (cardRef.current ?? box.current?.querySelector<HTMLElement>('button') ?? box.current)?.focus();
  }, [shape]);

  // After the view's own focus handling: the card, never a button, so it is read before it is approved.
  useEffect(() => {
    if (!entry.focus) return;
    const timer = setTimeout(() => {
      cardRef.current?.focus({ preventScroll: true });
      // In the view the first one is at the top already, with the way back above it.
      if (p.place !== 'section' || box.current?.previousElementSibling) cardRef.current?.scrollIntoView({ block: 'start' });
      plans.focused(orgId, entry.key);
    }, 0);
    return () => clearTimeout(timer);
    // Once per summary: it is mounted per key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Said after the region exists, or it is not announced.
  const [status, setStatus] = useState('');
  useEffect(() => setStatus(entry.said), [entry.said]);

  const name = card.input.name;
  const alarm = !!outcome?.unasked;
  const check = { actionLabel: t('scheduled.checkOnClaude'), onAction: p.onOpenClaude };
  const alarmBanner = alarm ? (
    <Banner tone="danger" role="alert" {...check} {...(stand === 'line' || stand === 'dropped' ? { secondaryLabel: t('scheduled.delete.close'), onSecondary: () => plans.closeAlarm(orgId, entry.key) } : {})}>
      {actionErrorText('unasked')}
    </Banner>
  ) : null;

  return (
    <div ref={box} className="scheduled-plan" tabIndex={-1}>
      {stand === 'card' && <Card {...p} cardRef={cardRef} alarmBanner={alarmBanner} />}
      {stand === 'dropped' && <SystemLine>{t('scheduled.create.dropped', { name })}</SystemLine>}
      {stand === 'line' && outcome?.open !== undefined && (
        <SystemLine>
          {outcome.text}{' '}
          <LinkButton
            onClick={() => {
              plans.close(orgId, entry.key);
              p.onOpen(outcome.open!);
            }}
          >
            {t('scheduled.openInSection')}
          </LinkButton>
        </SystemLine>
      )}
      {stand === 'banner' && outcome && (
        <Banner
          tone={outcome.tone}
          role={outcome.tone === 'danger' ? 'alert' : 'status'}
          heading={name}
          {...check}
          secondaryLabel={t('scheduled.delete.close')}
          onSecondary={() => {
            plans.close(orgId, entry.key);
            p.onClosed?.();
          }}
        >
          {outcome.text}
        </Banner>
      )}
      {stand !== 'card' && alarmBanner}
      <span role="status" className="ds-visually-hidden">
        {status}
      </span>
    </div>
  );
}

function Card({ orgId, cosName, chart, entry, plans, last, cardRef, alarmBanner }: EntryProps & { cardRef: Ref<HTMLElement>; alarmBanner: ReactNode }) {
  const { card, outcome, key } = entry;
  const owner = card.input.owner;
  const ownerName = chart?.departments.find((d) => d.id === owner)?.displayName ?? cosName;
  const avatars = useDsAvatars(orgId, chart ? [ownerSubject(owner, chart, cosName)] : []);

  // A single time that passes while the summary waits is said then.
  const [, tick] = useState(0);
  const at = onceAt(card);
  useEffect(() => {
    if (at === null || at <= Date.now()) return;
    const timer = setTimeout(() => tick((n) => n + 1), Math.min(at - Date.now(), 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [at]);

  const inside = () => !!(document.activeElement && (document.activeElement === document.body || document.activeElement.closest('.ds-schedule-plan')));
  const blocked = passed(card) ? t('scheduled.form.past') : blockedText(card, ownerName);
  const checkAgain = !passed(card) && card.blocked.length > 0 ? { label: t('scheduled.refresh'), onClick: () => plans.check(orgId, key, inside) } : undefined;
  const send = { onClick: () => plans.create(orgId, key), busy: entry.busy, busyLabel: t('scheduled.create.busy'), blockedReason: blocked, reasonAction: checkAgain };
  const primary = !outcome
    ? { label: t('scheduled.create.confirm'), ...send }
    : outcome.primary === 'retry'
      ? { label: t('scheduled.tryAgain'), ...send }
      : outcome.primary === 'again'
        ? { label: t('scheduled.create.again'), onClick: () => plans.again(orgId, key, inside), busy: entry.planning, busyLabel: t('scheduled.create.againBusy') }
        : undefined;
  const groups = planGroups(card, new Date()).map((group) => ({
    ...group,
    items: group.items.map((row) => (row.id === 'text' ? { ...row, value: <div className="scheduled-text">{row.value}</div> } : row)),
  }));
  const banner =
    outcome || entry.planError || alarmBanner ? (
      <>
        {entry.planError ? (
          <Banner tone="neutral">{entry.planError}</Banner>
        ) : outcome ? (
          <Banner tone={outcome.tone} role={outcome.tone === 'danger' ? 'alert' : 'status'}>
            {outcome.text}
          </Banner>
        ) : null}
        {alarmBanner}
      </>
    ) : undefined;

  return (
    <SchedulePlanCard
      ref={cardRef}
      title={card.input.name}
      owner={{ label: t('scheduled.plan.owner'), name: ownerName, avatar: avatars[owner] }}
      groups={groups}
      instructions={{ label: t('scheduled.plan.full'), text: card.instructions }}
      banner={banner}
      // Slot (b), the trial: `secondary`, or `blocked` while creating waits for it.
      primary={primary}
      change={!outcome || outcome.change ? { label: t('scheduled.create.change'), onClick: () => plans.openChange(orgId, key) } : undefined}
      dismiss={{ label: t('scheduled.notNow'), onClick: () => plans.notNow(orgId, key) }}
      last={last}
      announcement={t('scheduled.plan.ready', { name: card.input.name })}
    />
  );
}
