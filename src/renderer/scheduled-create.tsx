// Creating a task: the summaries waiting for a press, per org, and the form that asks for one. Held by the app, so they
// survive leaving the section; memory only. Only the press on a summary creates, and it sends the plan's id and nothing else.
import { useEffect, useReducer, useRef, useState, type ReactNode, type Ref } from 'react';
import { Banner, LinkButton, SchedulePlanCard, SystemLine, type SchedulePlanCardProps } from '@ceo-of-agents/design-system';
import type { ScheduledPlanCard, ScheduledPlanInput } from '../shared/scheduled-plan';
import type { TrialState } from '../shared/scheduled-trial';
import { t } from '../shared/strings';
import type { OrgChart, OrgId, ThreadId } from '../shared/types';
import { api } from './api';
import type { ChatLines } from './chat-lines';
import { ScheduledChooseOrg, ScheduledSyncLine } from './ScheduledConnectDialog';
import { useDsAvatars } from './ds-avatar';
import { useWindowFocused } from './useDispatchAck';
import { valuesOf } from './ScheduleFields';
import { actionErrorText } from './scheduled-actions';
import { ownerSubject } from './scheduled-add';
import { claudePageFor, blockedText, createOutcome, placeValuesOf, planErrorText, type Outcome } from './scheduled-create-logic';
import { ownerRulesNote, planGroups } from './scheduled-detail-logic';
import { ScheduledTrialResult } from './ScheduledTrialCard';
import { planTrialProps, trialStateOf } from './scheduled-trial-logic';
import { blankForm, type FormValues } from './ScheduledForm';
import { useScheduledEdit } from './scheduled-edit';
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
  /** What main last said of the trial of its plan. */
  trial?: TrialState;
  /** Being created. */
  busy: boolean;
  /** A new summary of the same task is being asked for. */
  planning: boolean;
  /** What the person said it knows; undefined when the app decided. */
  chosen?: ScheduledPlanCard['input']['knows'];
  /** As in `PlaceValues`: kept for "Change something". */
  nothingWith?: string[];
  /** "Not now": only a line is left. */
  dropped: boolean;
  /** Its line went to the chat: only the warning of a call not asked for is left, until closed. */
  lined?: boolean;
  /** Why no new summary came. */
  planError: string;
  /** Said politely. */
  said: string;
  /** Focus has to go to the card. */
  focus: boolean;
  /** Grows each time the card is asked for from elsewhere. */
  reveal?: number;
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
/** It would get the org and that was not chosen. */
const unchosen = (card: ScheduledPlanCard): boolean => !!card.scope.org && !card.scope.org.chosen;

/** With `lines`, what is left of a card of a chat becomes a line of that chat; in the section it stays where the card was. */
export function useScheduledCreate(lines?: ChatLines) {
  const all = useRef(new Map<OrgId, PlanEntry[]>());
  const drafts = useRef(new Map<OrgId, FormValues>());
  /** Orgs whose Scheduled view shows its summaries in place of the list. */
  const open = useRef(new Set<OrgId>());
  const [, render] = useReducer((n: number) => n + 1, 0);
  const [form, setForm] = useState<FormState | null>(null);
  const keys = useRef(0);
  const nonces = useRef(0);
  /** The plans whose card is in view now, with the window focused. */
  const inView = useRef(new Set<string>());
  /** Changes of tasks that are there: their drafts and summaries. */
  const edits = useScheduledEdit();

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

  /** What main knows of the trial of a plan: of a new card, and after an answer that asks for one. */
  const loadTrial = (orgId: OrgId, key: number, { planId, blocked }: ScheduledPlanCard) => {
    // A plan with something in its way is never sent, so never tried.
    if (blocked.length > 0) return;
    void api()
      .getScheduledTrial(orgId, { planId })
      .then((trial) => trial && patch(orgId, key, { trial }))
      .catch(() => undefined);
  };

  /** The card leaves for a line of its chat. The entry stays only while it has a warning to show. */
  const toChat = (orgId: OrgId, e: PlanEntry, change: Partial<PlanEntry>, text: string, thread: ThreadId) => {
    const next = { ...e, ...change };
    lines?.add(orgId, thread, { text, open: next.outcome?.open, card: `[data-plan="${e.key}"]` });
    if (next.outcome?.unasked) patch(orgId, e.key, { ...change, lined: true, said: '' });
    else write(orgId, list(orgId).filter((x) => x.key !== e.key));
  };

  /** A summary at the end of its place, in place of the ones there that only wait. */
  const put = (orgId: OrgId, place: Place, card: ScheduledPlanCard, focus: boolean, chosen?: PlanEntry['chosen'], nothingWith?: string[]) => {
    const gone = list(orgId).filter((e) => e.place === place && !stays(e));
    for (const e of gone) if (holdsPlan(e)) discard(orgId, e.card);
    const next = entry(place, card, { focus, chosen, nothingWith, guardUntil: gone.length ? Date.now() + SWITCH_GUARD_MS : 0 });
    write(orgId, [...list(orgId).filter((e) => !gone.includes(e)), next]);
    loadTrial(orgId, next.key, card);
  };

  /** A new summary where an old one is. */
  const replace = (orgId: OrgId, old: PlanEntry, card: ScheduledPlanCard, extra: Partial<PlanEntry>) => {
    if (holdsPlan(old)) discard(orgId, old.card);
    const next = entry(old.place, card, { ...extra, guardUntil: Date.now() + SWITCH_GUARD_MS });
    write(orgId, list(orgId).map((e) => (e.key === old.key ? next : e)));
    loadTrial(orgId, next.key, card);
  };

  const create = async (orgId: OrgId, key: number) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || e.dropped || Date.now() < e.guardUntil) return;
    if (e.outcome ? e.outcome.primary !== 'retry' && e.outcome.primary !== 'trial' : e.card.blocked.length > 0) return;
    if (unchosen(e.card) || !trialStateOf(e.card, e.trial).canCreate) return;
    // Drawn again, the card says why it cannot.
    if (passed(e.card)) return render();
    patch(orgId, key, { busy: true, said: '' });
    const answer = await api()
      .createScheduledTask(orgId, { planId: e.card.planId })
      .catch(() => null);
    const outcome = createOutcome(answer, e.card.input.name, new Date());
    const now = find(orgId, key);
    if (lines && now && now.place !== 'section' && outcome.stand === 'line') return toChat(orgId, now, { busy: false, outcome }, outcome.text, now.place);
    patch(orgId, key, { busy: false, outcome, said: outcome.unasked ? `${outcome.text} ${actionErrorText('unasked')}` : outcome.text });
    if (outcome.primary === 'trial') loadTrial(orgId, key, e.card);
  };

  const tryIt = async (orgId: OrgId, key: number) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || e.dropped || Date.now() < e.guardUntil) return;
    const before = trialStateOf(e.card, e.trial);
    if (before.status === 'running') return;
    patch(orgId, key, { outcome: null, planError: '', said: '', trial: { fingerprint: before.fingerprint, needed: before.needed, status: 'running', canCreate: !e.card.scope.shared } });
    const trial = await api()
      .tryScheduledPlan(orgId, { planId: e.card.planId })
      .catch(() => null);
    // What the card offers changes under the pointer: a press at once is not an answer to it.
    patch(orgId, key, { trial: trial ?? { ...before, status: 'failed', failure: 'commandFailed', canCreate: !e.card.scope.shared }, guardUntil: Date.now() + SWITCH_GUARD_MS });
  };

  const stopTrial = async (orgId: OrgId, key: number) => {
    const e = find(orgId, key);
    if (!e) return;
    const trial = await api()
      .stopScheduledTrial(orgId, { planId: e.card.planId })
      .catch(() => null);
    if (trial) patch(orgId, key, { trial });
  };

  /**
   * "Check now" (the account is read first), "Redo the summary", and another value of what it knows: a new summary, a new press.
   * `change`: what differs from the input, always a choice of the person. `button`: what was pressed, named if it fails.
   */
  const remake = async (orgId: OrgId, key: number, check: boolean, focused: () => boolean, change?: Pick<ScheduledPlanInput, 'knows'>, button = t(check ? 'scheduled.refresh' : 'scheduled.create.again')) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || Date.now() < e.guardUntil) return;
    patch(orgId, key, { planning: true, planError: '', said: t('scheduled.add.reading') });
    if (check)
      await api()
        .getScheduled(orgId, true)
        .catch(() => undefined);
    const result = await api()
      .planScheduledTask(orgId, { ...e.card.input, ...change })
      .catch(() => null);
    const now = find(orgId, key);
    if (!now || now.dropped) {
      if (result?.ok) discard(orgId, result.card);
      return;
    }
    if (!result?.ok) {
      const text = planErrorText(result?.error, result?.field, button);
      return patch(orgId, key, { planning: false, planError: text, said: text });
    }
    const same = check && result.card.blocked.join() === e.card.blocked.join() && result.card.blocked.length > 0;
    replace(orgId, now, result.card, { focus: focused(), chosen: change ? change.knows : now.chosen, nothingWith: now.nothingWith, said: same ? t('scheduled.create.nothingChanged') : '' });
  };

  const openForm = (next: Omit<FormState, 'nonce'>) => setForm({ ...next, nonce: ++nonces.current });

  const planOf = (orgId: OrgId, planId: string): PlanEntry | undefined => list(orgId).find((e) => e.card.planId === planId);

  return {
    form,
    edits,
    /** The summary of this plan is still a card: not dropped, not over, not replaced by another. */
    hasCard: (orgId: OrgId, planId: string): boolean => {
      if (edits.hasCard(orgId, planId)) return true;
      const e = planOf(orgId, planId);
      return !!e && !e.dropped && (e.outcome?.stand ?? 'card') === 'card';
    },
    onScreen: (planId: string): boolean => inView.current.has(planId) || edits.onScreen(planId),
    see: (planId: string, on: boolean) => {
      if (on === inView.current.has(planId)) return;
      if (!on) return void inView.current.delete(planId);
      inView.current.add(planId);
      render();
    },
    /** Asks for the card to be brought into view with the focus on it. Gives the place it is in; null with no card. */
    reveal: (orgId: OrgId, planId: string): Place | null => {
      if (edits.reveal(orgId, planId)) {
        open.current.add(orgId);
        render();
        return 'section';
      }
      const e = planOf(orgId, planId);
      if (!e || e.dropped) return null;
      if (e.place === 'section') open.current.add(orgId);
      patch(orgId, e.key, { focus: true, reveal: (e.reveal ?? 0) + 1 });
      return e.place;
    },
    entries: (orgId: OrgId, place: Place): PlanEntry[] => list(orgId).filter((e) => e.place === place),
    sectionOpen: (orgId: OrgId): boolean => open.current.has(orgId) && (list(orgId).some((e) => e.place === 'section') || edits.entries(orgId).length > 0),
    showSection: (orgId: OrgId) => {
      open.current.add(orgId);
      render();
    },
    /** Back to the list: what is over and said goes; what waits or is not certain is kept. */
    leaveSection: (orgId: OrgId) => {
      open.current.delete(orgId);
      edits.leave(orgId);
      write(orgId, list(orgId).filter((e) => e.place !== 'section' || stays(e) || (!e.dropped && e.outcome?.stand !== 'line')));
    },
    /** The chief of staff's chat proposed one. */
    fromChat: (orgId: OrgId, card: ScheduledPlanCard) => put(orgId, 'cos', card, false),
    openNew: (orgId: OrgId) => openForm({ orgId, place: 'section', start: drafts.current.get(orgId) ?? blankForm(), isNew: true }),
    openWith: (orgId: OrgId, start: FormValues) => openForm({ orgId, place: 'section', start, isNew: false }),
    openChange: (orgId: OrgId, key: number) => {
      const e = find(orgId, key);
      if (!e) return;
      const { name, what, owner, schedule } = e.card.input;
      // What it knows is kept: without the org it stays without, with it by the person's choice it stays with it.
      const knows = e.card.scope.knows === 'instructions' ? ('instructions' as const) : e.chosen;
      openForm({ orgId, place: e.place, start: { name, what, owner, time: valuesOf(schedule), ...placeValuesOf(e.card.input), ...(e.nothingWith ? { nothingWith: e.nothingWith } : {}), ...(knows ? { knows } : {}) }, isNew: false, replaces: key });
    },
    typed: (values: FormValues) => {
      if (form?.isNew) drafts.current.set(form.orgId, values);
    },
    planned: (card: ScheduledPlanCard, chosen?: PlanEntry['chosen'], nothingWith?: string[]) => {
      if (!form) return;
      const { orgId, place, isNew, replaces } = form;
      if (isNew) drafts.current.delete(orgId);
      setForm(null);
      if (place === 'section') open.current.add(orgId);
      const old = replaces === undefined ? undefined : find(orgId, replaces);
      if (old && !stays(old)) replace(orgId, old, card, { focus: true, chosen, nothingWith });
      else put(orgId, place, card, true, chosen, nothingWith);
    },
    closeForm: () => setForm(null),
    create: (orgId: OrgId, key: number) => void create(orgId, key),
    check: (orgId: OrgId, key: number, focused: () => boolean) => void remake(orgId, key, true, focused),
    again: (orgId: OrgId, key: number, focused: () => boolean, button?: string) => void remake(orgId, key, false, focused, undefined, button),
    knows: (orgId: OrgId, key: number, knows: 'instructions' | 'org', focused: () => boolean) => void remake(orgId, key, false, focused, { knows }, t('scheduled.plan.knowsChange')),
    tryIt: (orgId: OrgId, key: number) => void tryIt(orgId, key),
    stopTrial: (orgId: OrgId, key: number) => void stopTrial(orgId, key),
    notNow: (orgId: OrgId, key: number) => {
      const e = find(orgId, key);
      if (!e || e.busy) return;
      if (holdsPlan(e)) discard(orgId, e.card);
      const text = t('scheduled.create.dropped', { name: e.card.input.name });
      const change = { dropped: true, planning: false };
      if (lines && e.place !== 'section') toChat(orgId, e, change, text, e.place);
      else patch(orgId, key, { ...change, said: text });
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
  const lastCard = entries.filter((e) => !e.lined).at(-1);
  return (
    <>
      {entries.map((entry) => (
        <Entry key={entry.key} {...p} entry={entry} last={p.last && entry === lastCard} />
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
  const stand = entry.lined ? 'lined' : dropped ? 'dropped' : (outcome?.stand ?? 'card');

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
      if (entry.reveal || p.place !== 'section' || box.current?.previousElementSibling) cardRef.current?.scrollIntoView({ block: 'start' });
      plans.focused(orgId, entry.key);
    }, 0);
    return () => clearTimeout(timer);
    // When the summary is new (it is mounted per key), and each time it is asked for again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.reveal]);

  // Whether the card is in view: the line of an ended trial waits for that.
  const windowFocused = useWindowFocused();
  useEffect(() => {
    const el = box.current;
    if (!el || stand !== 'card' || !windowFocused) return;
    const planId = card.planId;
    const gone = () => plans.see(planId, false);
    if (typeof IntersectionObserver === 'undefined') {
      plans.see(planId, true);
      return gone;
    }
    const observer = new IntersectionObserver((entries) => plans.see(planId, entries.some((x) => x.isIntersecting)));
    observer.observe(el);
    return () => {
      observer.disconnect();
      gone();
    };
    // `plans` is new on every render; what it does here holds no state of one render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.planId, stand, windowFocused]);

  // Said after the region exists, or it is not announced.
  const [status, setStatus] = useState('');
  useEffect(() => setStatus(entry.said), [entry.said]);

  const trial = trialStateOf(card, entry.trial);
  // The button under the focus would become "Create task" when a trial ends: the card is read first.
  const trialStatus = trial.status;
  const tried = useRef(trialStatus);
  useEffect(() => {
    const before = tried.current;
    tried.current = trialStatus;
    if (before !== 'running' || trialStatus === 'running') return;
    if (document.activeElement?.closest('.ds-schedule-plan__buttons') && box.current?.contains(document.activeElement)) cardRef.current?.focus({ preventScroll: true });
  }, [trialStatus]);

  const inside = () => !!(document.activeElement && (document.activeElement === document.body || document.activeElement.closest('.ds-schedule-plan')));
  /** The dialog of the org is open; `knows`: the choice also asks for a summary with the org. */
  const [choosing, setChoosing] = useState<'same' | 'knows' | null>(null);
  const changeKnows = async () => {
    if (card.scope.knows === 'org') return plans.knows(orgId, entry.key, 'instructions', inside);
    const access = await api()
      .getScheduledOrgAccess(orgId)
      .catch(() => null);
    if (access?.state === 'ready' && access.chosenOn) plans.knows(orgId, entry.key, 'org', inside);
    else setChoosing('knows');
  };

  const name = card.input.name;
  const alarm = !!outcome?.unasked;
  const check = { actionLabel: t('scheduled.checkOnClaude'), onAction: p.onOpenClaude };
  const alarmBanner = alarm ? (
    <Banner tone="danger" role="alert" {...check} {...(stand === 'line' || stand === 'dropped' || stand === 'lined'
        ? {
            secondaryLabel: t('scheduled.delete.close'),
            onSecondary: () => {
              if (stand !== 'lined') return plans.closeAlarm(orgId, entry.key);
              plans.close(orgId, entry.key);
              p.onClosed?.();
            },
          }
        : {})}>
      {actionErrorText('unasked')}
    </Banner>
  ) : null;

  return (
    <div ref={box} className="scheduled-plan" data-plan={entry.key} tabIndex={-1}>
      {stand === 'card' && card.blocked.length === 0 && <ScheduledTrialResult state={trial} onStop={() => plans.stopTrial(orgId, entry.key)} onAgain={() => plans.tryIt(orgId, entry.key)} />}
      {stand === 'card' && <Card {...p} cardRef={cardRef} alarmBanner={alarmBanner} inside={inside} onChoose={() => setChoosing('same')} onChangeKnows={() => void changeKnows()} />}
      {stand === 'card' && choosing && (
        <ScheduledChooseOrg
          orgId={orgId}
          onClose={() => setChoosing(null)}
          onChosen={() => {
            setChoosing(null);
            if (choosing === 'knows') plans.knows(orgId, entry.key, 'org', inside);
            // Back on the card, the button to press again is the one that opened the dialog.
            else plans.again(orgId, entry.key, inside, t('scheduled.org.choose'));
          }}
        />
      )}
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
            {t('scheduled.openInSection', { section: t('scheduled.title') })}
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

type CardProps = EntryProps & { cardRef: Ref<HTMLElement>; alarmBanner: ReactNode; inside(): boolean; onChoose(): void; onChangeKnows(): void };

function Card({ orgId, cosName, chart, entry, plans, last, cardRef, alarmBanner, inside, onChoose, onChangeKnows }: CardProps) {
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

  const blocked = passed(card) ? t('scheduled.form.past') : blockedText(card, ownerName);
  const checkAgain = !passed(card) && card.blocked.length > 0 ? { label: t('scheduled.refresh'), onClick: () => plans.check(orgId, key, inside) } : undefined;
  const create = { busy: entry.busy, busyLabel: t('scheduled.create.busy') };
  const send = { ...create, onClick: () => plans.create(orgId, key) };

  const actions = (): Pick<SchedulePlanCardProps, 'primary' | 'secondary' | 'blocked'> => {
    if (outcome?.primary === 'again') return { primary: { label: t('scheduled.create.again'), onClick: () => plans.again(orgId, key, inside), busy: entry.planning, busyLabel: t('scheduled.create.againBusy') } };
    if (outcome && outcome.primary !== 'retry' && outcome.primary !== 'trial') return {};
    const label = outcome?.primary === 'retry' ? t('scheduled.tryAgain') : t('scheduled.create.confirm');
    if (blocked !== undefined) {
      const page = passed(card) ? null : claudePageFor(card.blocked);
      return { primary: { label, ...send, blockedReason: blocked, reasonAction: checkAgain }, ...(page ? { secondary: { label: t('scheduled.openClaude'), onClick: () => void api().openExternal(page) } } : {}) };
    }
    const state = trialStateOf(card, entry.trial);
    const trial = planTrialProps(state, { create: send.onClick, tryIt: () => plans.tryIt(orgId, key) }, { label, ...create });
    const choose = { reason: t('scheduled.org.notChosen'), reasonAction: { label: t('scheduled.org.choose'), onClick: onChoose } };
    // It can be tried before the org is chosen, not created.
    if (unchosen(card)) {
      if (!state.canCreate) return { primary: trial.primary, blocked: { label, ...choose } };
      return { primary: { label, blockedReason: choose.reason, reasonAction: choose.reasonAction }, secondary: trial.secondary };
    }
    // Sent once and turned down: only the way to send it again.
    return outcome?.primary === 'retry' && state.canCreate ? { primary: trial.primary } : trial;
  };

  const groups = planGroups(card, new Date(), undefined, { owner: ownerName, ...(!outcome || outcome.change ? { onChangeKnows } : {}) }).map((group) => ({
    ...group,
    items: group.items.map((row) => (row.id === 'text' ? { ...row, value: <div className="scheduled-text">{row.value}</div> } : row)),
  }));
  const unsynced = card.scope.org?.unsynced;
  // "Choose" stays with the answer that asks for it, also under the message of a summary that did not come.
  const choice = outcome?.primary === 'choose' ? { actionLabel: t('scheduled.org.choose'), onAction: onChoose } : {};
  // An answer that asks for a trial is not said where the card has no way to try.
  const noTrial = outcome?.primary === 'trial' && (blocked !== undefined || trialStateOf(card, entry.trial).status === 'impossible');
  const banner =
    outcome || entry.planError || alarmBanner || unsynced === true ? (
      <>
        {entry.planError ? (
          <Banner tone="neutral" {...choice}>
            {entry.planError}
          </Banner>
        ) : outcome && !noTrial ? (
          <Banner tone={outcome.tone} role={outcome.tone === 'danger' ? 'alert' : 'status'} {...choice}>
            {outcome.text}
          </Banner>
        ) : null}
        <ScheduledSyncLine
          unsynced={unsynced}
          onSync={() =>
            void api()
              .sync(orgId)
              .catch(() => undefined)
              .then(() => plans.again(orgId, key, inside, t('scheduled.org.syncNow')))
          }
        />
        {alarmBanner}
      </>
    ) : undefined;

  return (
    <SchedulePlanCard
      ref={cardRef}
      title={card.input.name}
      owner={{ label: t('scheduled.plan.owner'), name: ownerName, avatar: avatars[owner], note: ownerRulesNote(card.ownerRules, ownerName) }}
      groups={groups}
      instructions={{ label: t('scheduled.plan.full'), text: card.instructions }}
      banner={banner}
      {...actions()}
      change={!outcome || outcome.change ? { label: t('scheduled.create.change'), onClick: () => plans.openChange(orgId, key) } : undefined}
      dismiss={{ label: t('scheduled.notNow'), onClick: () => plans.notNow(orgId, key) }}
      last={last}
      announcement={t('scheduled.plan.ready', { name: card.input.name })}
    />
  );
}
