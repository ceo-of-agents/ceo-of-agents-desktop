// Changing a task: what is typed, the summaries of a change waiting for a press and what came of each, per org. Held by
// the app beside those of new tasks, so they survive leaving the section; memory only. "Save" sends a change that widens
// nothing; any other is sent only by the press on its summary, with the plan's id and nothing else.
import { useEffect, useReducer, useRef, useState, type Ref } from 'react';
import { Banner, LinkButton, SchedulePlanCard, SystemLine, type Fact, type SchedulePlanCardProps } from '@ceo-of-agents/design-system';
import type { ScheduledAlarm } from '../shared/scheduled';
import type { ScheduledEditCard, ScheduledEditInput, ScheduledEditResult } from '../shared/scheduled-edit';
import type { TrialState } from '../shared/scheduled-trial';
import { whenText } from '../shared/scheduled-when';
import { COS_ROLE } from '../shared/skills';
import { intlLocale, t } from '../shared/strings';
import type { OrgChart, OrgId } from '../shared/types';
import { api } from './api';
import { useDsAvatars } from './ds-avatar';
import { useWindowFocused } from './useDispatchAck';
import { ownerSubject } from './scheduled-add';
import { claudePageFor, planErrorText } from './scheduled-create-logic';
import { ownerRulesNote } from './scheduled-detail-logic';
import { editBlockedText, editNotes, editOutcome, editRows, sendsVersion, type EditOutcome, type EditReason, type EditTarget } from './scheduled-edit-logic';
import type { EditAnswer, FormValues } from './ScheduledForm';
import { ScheduledChooseOrg, ScheduledSyncLine } from './ScheduledConnectDialog';
import { SWITCH_GUARD_MS } from './ScheduledProblemCards';
import { planTrialProps, trialStateOf } from './scheduled-trial-logic';
import { ScheduledTrialResult } from './ScheduledTrialCard';
import { CREATE_LEAD_MS } from '../shared/scheduled-plan';

/** Where the form of a change was opened from: where focus goes back to. */
export type EditFrom = 'row' | 'detail';

export interface EditEntry {
  /** New for every summary shown. */
  key: number;
  target: EditTarget;
  from: EditFrom;
  /** For "Change something". */
  values: FormValues;
  input: ScheduledEditInput;
  card: ScheduledEditCard;
  /** Null: waiting for a press. */
  outcome: EditOutcome | null;
  trial?: TrialState;
  busy: boolean;
  planning: boolean;
  said: string;
  /** Focus has to go to the card. */
  focus: boolean;
  reveal?: number;
  /** Until then the main button ignores presses: the summary took another's place. */
  guardUntil: number;
}

/** A message on a task that has no summary: after "Save", or "Not now". */
export interface EditNote {
  name: string;
  outcome: EditOutcome;
}

/** What the open view does for a change. */
export interface EditView {
  say(text: string): void;
  /** The list and the opened task are read again. */
  refresh(): Promise<void>;
  /** The summaries of the section take the place of the list. */
  show(): void;
  raise(id: string, name: string, alarm: ScheduledAlarm): void;
  open(id: string): void;
  openClaude(): void;
}

const NO_NOTES: Readonly<Record<string, EditNote>> = {};
const keyOf = (orgId: OrgId, id: string): string => `${orgId}\n${id}`;
const nameIn = (card: ScheduledEditCard): string => card.changes.name?.now || card.input.name;
/** It would get the org again and that was not chosen. */
const unchosen = (card: ScheduledEditCard): boolean => sendsVersion(card) && !!card.scope.org && !card.scope.org.chosen;
const needsTrial = (card: ScheduledEditCard): boolean => card.scope.trial !== 'notNeeded';
const canSend = (e: EditEntry): boolean => !unchosen(e.card) && (!needsTrial(e.card) || trialStateOf(e.card, e.trial).canCreate);
/** Its plan is still held by main for a press. */
const holdsPlan = (e: EditEntry): boolean => e.outcome === null || e.outcome.stand === 'card';

/** The words of a refusal of a field of the form. */
function fieldText(reason: EditReason | undefined, field: string): string | undefined {
  if (field === 'schedule') return reason === 'past' || reason === 'tooSoon' || reason === 'badTime' ? t(`scheduled.form.${reason}`, { minutes: CREATE_LEAD_MS / 60_000 }) : undefined;
  if ((field === 'name' || field === 'what' || field === 'reads' || field === 'updates') && (reason === 'missing' || reason === 'tooLong')) return planErrorText(reason, field, '');
  return undefined;
}

export function useScheduledEdit() {
  const drafts = useRef(new Map<string, { base: string; values: FormValues; rules: boolean }>());
  const all = useRef(new Map<OrgId, EditEntry[]>());
  const notes = useRef(new Map<OrgId, Readonly<Record<string, EditNote>>>());
  const keys = useRef(0);
  const inView = useRef(new Set<string>());
  const [, render] = useReducer((n: number) => n + 1, 0);

  const list = (orgId: OrgId): EditEntry[] => all.current.get(orgId) ?? [];
  const write = (orgId: OrgId, next: EditEntry[]) => {
    all.current.set(orgId, next);
    render();
  };
  const find = (orgId: OrgId, key: number) => list(orgId).find((e) => e.key === key);
  const patch = (orgId: OrgId, key: number, change: Partial<EditEntry>) => write(orgId, list(orgId).map((e) => (e.key === key ? { ...e, ...change } : e)));
  const note = (orgId: OrgId, id: string, value: EditNote | null) => {
    const { [id]: old, ...rest } = notes.current.get(orgId) ?? NO_NOTES;
    if (!old && !value) return;
    notes.current.set(orgId, value ? { ...rest, [id]: value } : rest);
    render();
  };
  const discard = (orgId: OrgId, card: ScheduledEditCard) => void api().discardScheduledPlan(orgId, card.planId).catch(() => undefined);

  const loadTrial = (orgId: OrgId, key: number, card: ScheduledEditCard) => {
    if (!needsTrial(card) || card.blocked.length > 0) return;
    void api()
      .getScheduledTrial(orgId, { planId: card.planId })
      .then((trial) => trial && patch(orgId, key, { trial }))
      .catch(() => undefined);
  };

  /** A summary in the place of any other of the same task. */
  const put = (orgId: OrgId, next: Pick<EditEntry, 'target' | 'from' | 'values' | 'input' | 'card'>, focus: boolean) => {
    const key = ++keys.current;
    note(orgId, next.target.id, null);
    write(orgId, [...list(orgId).filter((e) => e.target.id !== next.target.id), { ...next, key, outcome: null, busy: false, planning: false, said: '', focus, guardUntil: Date.now() + SWITCH_GUARD_MS }]);
    drafts.current.set(keyOf(orgId, next.target.id), { base: next.target.edit.base, values: next.values, rules: !!(next.card.changes.rules || next.card.changes.tools) });
    loadTrial(orgId, key, next.card);
  };

  /** A press on the form. `isOpen`: it has not been closed meanwhile. */
  const send = async (orgId: OrgId, target: EditTarget, values: FormValues, input: ScheduledEditInput, summary: boolean, from: EditFrom, isOpen: () => boolean, view: EditView): Promise<EditAnswer> => {
    const { id, name } = target;
    note(orgId, id, null);
    const answer = summary
      ? await api()
          .planScheduledEdit(orgId, input)
          .catch(() => null)
      : await api()
          .saveScheduledEdit(orgId, input)
          .catch(() => null);
    if (answer && 'card' in answer) {
      // Shown only to a form that is still there; a "Save" that came back with a summary is always shown.
      if (summary && !isOpen()) discard(orgId, answer.card);
      else {
        put(orgId, { target, from, values, input, card: answer.card }, true);
        view.show();
      }
      return { kind: 'closed' };
    }
    if (answer?.ok && 'recordSaved' in answer) {
      drafts.current.delete(keyOf(orgId, id));
      if (answer.alarm) view.raise(id, name, answer.alarm);
      view.say(t(answer.recordSaved ? 'scheduled.edit.saved' : 'scheduled.action.notSaved'));
      await view.refresh();
      return { kind: 'closed' };
    }
    // A "Save" that did not come back may have reached Claude; asking for a summary sends nothing.
    const refused = answer && !answer.ok ? answer : undefined;
    const reason: EditReason = refused ? refused.reason : summary ? 'readFailed' : 'unconfirmed';
    const alarm = refused && 'alarm' in refused ? refused.alarm : undefined;
    if (alarm) view.raise(id, name, alarm);
    const field = refused && 'field' in refused ? refused.field : undefined;
    if (field) {
      const text = fieldText(reason, field);
      if (text && (field === 'name' || field === 'what' || field === 'reads' || field === 'updates' || field === 'schedule')) return { kind: 'field', field, text };
    }
    const outcome = editOutcome(reason);
    if (reason === 'taskChanged') {
      drafts.current.delete(keyOf(orgId, id));
      void view.refresh();
      return { kind: 'error', text: outcome.text, action: { label: t('scheduled.wait.open'), run: () => view.open(id) } };
    }
    if (outcome.stand === 'banner') {
      // What came of it is not an answer to the form any more: it is said on the task.
      drafts.current.delete(keyOf(orgId, id));
      note(orgId, id, { name, outcome });
      if (!outcome.alert) view.say(outcome.text);
      await view.refresh();
      return { kind: 'closed' };
    }
    return { kind: 'error', text: outcome.text };
  };

  const approve = async (orgId: OrgId, key: number, view: EditView) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || Date.now() < e.guardUntil) return;
    if (e.outcome ? e.outcome.primary !== 'approve' && e.outcome.primary !== 'trial' : e.card.blocked.length > 0) return;
    if (!canSend(e)) return;
    const { id, name } = e.target;
    patch(orgId, key, { busy: true, said: '' });
    const answer: ScheduledEditResult | null = await api()
      .approveScheduledEdit(orgId, { planId: e.card.planId })
      .catch(() => null);
    if (answer?.alarm) view.raise(id, name, answer.alarm);
    if (answer?.ok) {
      drafts.current.delete(keyOf(orgId, id));
      if (!answer.recordSaved) {
        // The list says it, with "Try again".
        write(orgId, list(orgId).filter((x) => x.key !== key));
        view.say(t('scheduled.action.notSaved'));
        return view.refresh();
      }
      const held = await api()
        .getScheduledStored(orgId)
        .catch(() => null);
      const at = new Date(held?.own.find((x) => x.id === id)?.nextRun ?? NaN);
      const now = new Date();
      const changed = e.card.changes.name?.new ?? e.card.input.name;
      const text = e.card.on && at > now ? t('scheduled.edit.done', { name: changed, when: whenText(at, now, intlLocale()) }) : t('scheduled.edit.doneNoRun', { name: changed });
      patch(orgId, key, { busy: false, outcome: { stand: 'line', tone: 'neutral', alert: false, primary: null, change: false, text }, said: text });
      return view.refresh();
    }
    const outcome = editOutcome(answer ? answer.reason : 'unconfirmed');
    if (outcome.stand === 'banner') drafts.current.delete(keyOf(orgId, id));
    patch(orgId, key, { busy: false, outcome, said: outcome.alert ? '' : outcome.text });
    if (outcome.primary === 'trial') loadTrial(orgId, key, e.card);
    return view.refresh();
  };

  const tryIt = async (orgId: OrgId, key: number) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || Date.now() < e.guardUntil) return;
    const before = trialStateOf(e.card, e.trial);
    if (before.status === 'running') return;
    const canCreate = !e.card.scope.shared;
    patch(orgId, key, { outcome: null, said: '', trial: { fingerprint: before.fingerprint, needed: before.needed, status: 'running', canCreate } });
    const trial = await api()
      .tryScheduledPlan(orgId, { planId: e.card.planId })
      .catch(() => null);
    patch(orgId, key, { trial: trial ?? { ...before, status: 'failed', failure: 'commandFailed', canCreate }, guardUntil: Date.now() + SWITCH_GUARD_MS });
  };

  const stopTrial = async (orgId: OrgId, key: number) => {
    const e = find(orgId, key);
    if (!e) return;
    const trial = await api()
      .stopScheduledTrial(orgId, { planId: e.card.planId })
      .catch(() => null);
    if (trial) patch(orgId, key, { trial });
  };

  /** A new summary of the same change: "Redo the summary", "Check now" (the account is read first), a choice of the org. */
  const again = async (orgId: OrgId, key: number, check: boolean, focused: () => boolean) => {
    const e = find(orgId, key);
    if (!e || e.busy || e.planning || Date.now() < e.guardUntil) return;
    patch(orgId, key, { planning: true, said: t('scheduled.add.reading') });
    if (check)
      await api()
        .getScheduled(orgId, true)
        .catch(() => undefined);
    const result = await api()
      .planScheduledEdit(orgId, e.input)
      .catch(() => null);
    if (!find(orgId, key)) {
      if (result?.ok) discard(orgId, result.card);
      return;
    }
    if (result?.ok) return put(orgId, { target: e.target, from: e.from, values: e.values, input: e.input, card: result.card }, focused());
    const outcome = editOutcome(result ? result.reason : 'readFailed');
    patch(orgId, key, { planning: false, outcome, said: outcome.text });
  };

  return {
    entries: list,
    notes: (orgId: OrgId): Readonly<Record<string, EditNote>> => notes.current.get(orgId) ?? NO_NOTES,
    forgetNote: (orgId: OrgId, id: string) => note(orgId, id, null),
    /** What the form starts from: what was typed, unless the task changed since. */
    draft: (orgId: OrgId, target: EditTarget): { values: FormValues; rules: boolean } | null => {
      const held = drafts.current.get(keyOf(orgId, target.id));
      if (held && held.base !== target.edit.base) drafts.current.delete(keyOf(orgId, target.id));
      return held && held.base === target.edit.base ? held : null;
    },
    typed: (orgId: OrgId, target: EditTarget, values: FormValues, rules: boolean) => void drafts.current.set(keyOf(orgId, target.id), { base: target.edit.base, values, rules }),
    send,
    approve: (orgId: OrgId, key: number, view: EditView) => void approve(orgId, key, view),
    tryIt: (orgId: OrgId, key: number) => void tryIt(orgId, key),
    stopTrial: (orgId: OrgId, key: number) => void stopTrial(orgId, key),
    again: (orgId: OrgId, key: number, check: boolean, focused: () => boolean) => void again(orgId, key, check, focused),
    /** "Not now": the summary goes, and the task says so. */
    notNow: (orgId: OrgId, key: number): EditEntry | undefined => {
      const e = find(orgId, key);
      if (!e || e.busy) return undefined;
      if (holdsPlan(e)) discard(orgId, e.card);
      drafts.current.delete(keyOf(orgId, e.target.id));
      note(orgId, e.target.id, { name: e.target.name, outcome: { stand: 'line', tone: 'neutral', alert: false, primary: null, change: false, text: t('scheduled.edit.dropped', { name: e.target.name }) } });
      write(orgId, list(orgId).filter((x) => x.key !== key));
      return e;
    },
    close: (orgId: OrgId, key: number) => write(orgId, list(orgId).filter((e) => e.key !== key)),
    /** Back to the list: what is over and said goes. */
    leave: (orgId: OrgId) => write(orgId, list(orgId).filter((e) => e.outcome?.stand !== 'line')),
    focused: (orgId: OrgId, key: number) => patch(orgId, key, { focus: false }),
    hasCard: (orgId: OrgId, planId: string): boolean => list(orgId).some((e) => e.card.planId === planId && holdsPlan(e)),
    onScreen: (planId: string): boolean => inView.current.has(planId),
    see: (planId: string, on: boolean) => {
      if (on === inView.current.has(planId)) return;
      if (!on) return void inView.current.delete(planId);
      inView.current.add(planId);
      render();
    },
    /** Asks for the card to be brought into view with the focus on it; false with none. */
    reveal: (orgId: OrgId, planId: string): boolean => {
      const e = list(orgId).find((x) => x.card.planId === planId);
      if (e) patch(orgId, e.key, { focus: true, reveal: (e.reveal ?? 0) + 1 });
      return !!e;
    },
  };
}

export type ScheduledEditing = ReturnType<typeof useScheduledEdit>;

interface Props {
  orgId: OrgId;
  cosName: string;
  chart: OrgChart | null;
  edits: ScheduledEditing;
  view: EditView;
  /** "Change something": back to the form with those values. */
  onChange(entry: EditEntry): void;
  /** "Not now" was pressed. */
  onDropped(entry: EditEntry): void;
  /** A message was closed: focus needs a place. */
  onClosed(): void;
}

export function ScheduledEditPlans(p: Props) {
  const entries = p.edits.entries(p.orgId);
  return (
    <>
      {entries.map((entry, i) => (
        <Entry key={entry.key} {...p} entry={entry} last={i === entries.length - 1} />
      ))}
    </>
  );
}

type EntryProps = Props & { entry: EditEntry; last: boolean };

const outcomeButton = (outcome: EditOutcome, view: EditView, id: string) =>
  outcome.button === 'claude' ? { actionLabel: t('scheduled.checkOnClaude'), onAction: view.openClaude } : outcome.button === 'open' ? { actionLabel: t('scheduled.wait.open'), onAction: () => view.open(id) } : {};

/** What a change left to say on a task with no summary. */
export function EditNoteBanner({ note, id, view, onClose, noticeKey }: { note: EditNote; id: string; view: EditView; onClose(): void; noticeKey?: string }) {
  const { outcome, name } = note;
  if (outcome.stand === 'line') return <SystemLine data-notice={noticeKey}>{outcome.text}</SystemLine>;
  return (
    <Banner data-notice={noticeKey} tone={outcome.tone} role={outcome.alert ? 'alert' : 'status'} heading={name} {...outcomeButton(outcome, view, id)} secondaryLabel={t('scheduled.delete.close')} onSecondary={onClose}>
      {outcome.text}
    </Banner>
  );
}

function Entry(p: EntryProps) {
  const { entry, edits, orgId, view } = p;
  const { outcome, card } = entry;
  const box = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const stand = outcome?.stand ?? 'card';

  // Read before the page changes: whether what is about to leave held the focus.
  const shape = `${stand} ${outcome ? (outcome.primary ?? 'none') : 'approve'}`;
  const was = useRef({ shape, held: false });
  if (was.current.shape !== shape) was.current = { shape, held: !!box.current?.contains(document.activeElement) };
  useEffect(() => {
    if (!was.current.held || box.current?.contains(document.activeElement)) return;
    was.current.held = false;
    (cardRef.current ?? box.current?.querySelector<HTMLElement>('button') ?? box.current)?.focus();
  }, [shape]);

  // The card, never a button, so it is read before it is approved.
  useEffect(() => {
    if (!entry.focus) return;
    const timer = setTimeout(() => {
      cardRef.current?.focus({ preventScroll: true });
      if (entry.reveal || box.current?.previousElementSibling) cardRef.current?.scrollIntoView({ block: 'start' });
      edits.focused(orgId, entry.key);
    }, 0);
    return () => clearTimeout(timer);
    // When the summary is new (it is mounted per key), and each time it is asked for again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.reveal]);

  const windowFocused = useWindowFocused();
  useEffect(() => {
    const el = box.current;
    if (!el || stand !== 'card' || !windowFocused) return;
    const planId = card.planId;
    const gone = () => edits.see(planId, false);
    if (typeof IntersectionObserver === 'undefined') {
      edits.see(planId, true);
      return gone;
    }
    const observer = new IntersectionObserver((seen) => edits.see(planId, seen.some((x) => x.isIntersecting)));
    observer.observe(el);
    return () => {
      observer.disconnect();
      gone();
    };
    // `edits` is new on every render; what it does here holds no state of one render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.planId, stand, windowFocused]);

  const [status, setStatus] = useState('');
  useEffect(() => setStatus(entry.said), [entry.said]);

  const trial = trialStateOf(card, entry.trial);
  // The button under the focus would become "Approve the change" when a trial ends: the card is read first.
  const tried = useRef(trial.status);
  useEffect(() => {
    const before = tried.current;
    tried.current = trial.status;
    if (before !== 'running' || trial.status === 'running') return;
    if (document.activeElement?.closest('.ds-schedule-plan__buttons') && box.current?.contains(document.activeElement)) cardRef.current?.focus({ preventScroll: true });
  }, [trial.status]);

  const inside = () => !!(document.activeElement && (document.activeElement === document.body || document.activeElement.closest('.ds-schedule-plan')));
  const [choosing, setChoosing] = useState(false);

  return (
    <div ref={box} className="scheduled-plan" tabIndex={-1}>
      {stand === 'card' && needsTrial(card) && card.blocked.length === 0 && <ScheduledTrialResult state={trial} onStop={() => edits.stopTrial(orgId, entry.key)} onAgain={() => edits.tryIt(orgId, entry.key)} />}
      {stand === 'card' && <Card {...p} cardRef={cardRef} inside={inside} onChoose={() => setChoosing(true)} />}
      {stand === 'card' && choosing && (
        <ScheduledChooseOrg
          orgId={orgId}
          onClose={() => setChoosing(false)}
          onChosen={() => {
            setChoosing(false);
            edits.again(orgId, entry.key, false, inside);
          }}
        />
      )}
      {stand === 'line' && outcome && (
        <SystemLine>
          {outcome.text}{' '}
          <LinkButton
            onClick={() => {
              edits.close(orgId, entry.key);
              view.open(entry.target.id);
            }}
          >
            {t('scheduled.openInSection', { section: t('scheduled.title') })}
          </LinkButton>
        </SystemLine>
      )}
      {stand === 'banner' && outcome && (
        <Banner
          tone={outcome.tone}
          role={outcome.alert ? 'alert' : 'status'}
          heading={nameIn(card)}
          {...(outcome.button === 'open'
            ? {
                actionLabel: t('scheduled.wait.open'),
                onAction: () => {
                  edits.close(orgId, entry.key);
                  view.open(entry.target.id);
                },
              }
            : outcomeButton(outcome, view, entry.target.id))}
          secondaryLabel={t('scheduled.delete.close')}
          onSecondary={() => {
            edits.close(orgId, entry.key);
            p.onClosed();
          }}
        >
          {outcome.text}
        </Banner>
      )}
      <span role="status" className="ds-visually-hidden">
        {status}
      </span>
    </div>
  );
}

const plain = (text: string): Fact['value'] => <div className="scheduled-text">{text}</div>;

function Card({ orgId, cosName, chart, entry, edits, view, last, cardRef, inside, onChoose, onChange, onDropped }: EntryProps & { cardRef: Ref<HTMLElement>; inside(): boolean; onChoose(): void }) {
  const { card, outcome, key } = entry;
  const owner = card.input.owner;
  const nameOf = (role: string) => chart?.departments.find((d) => d.id === role)?.displayName ?? (role === COS_ROLE ? cosName : role);
  const ownerName = nameOf(owner);
  const avatars = useDsAvatars(orgId, chart ? [ownerSubject(owner, chart, cosName)] : []);
  const now = new Date();

  const blocked = editBlockedText(card, ownerName);
  const approveLabel = t('scheduled.diff.approve');
  const busy = { busy: entry.busy, busyLabel: t('scheduled.edit.busy') };
  const approve = () => edits.approve(orgId, key, view);

  const actions = (): Pick<SchedulePlanCardProps, 'primary' | 'secondary' | 'blocked'> => {
    if (outcome?.primary === 'again') return { primary: { label: t('scheduled.create.again'), onClick: () => edits.again(orgId, key, false, inside), busy: entry.planning, busyLabel: t('scheduled.create.againBusy') } };
    if (outcome && outcome.primary !== 'approve' && outcome.primary !== 'trial') return {};
    const press = { label: approveLabel, onClick: approve, ...busy };
    if (blocked !== undefined) {
      const check = card.blocked[0] === 'connectorMissing' ? { label: t('scheduled.refresh'), onClick: () => edits.again(orgId, key, true, inside) } : undefined;
      const page = claudePageFor(card.blocked[0]);
      return { primary: { ...press, blockedReason: blocked, reasonAction: check }, ...(page ? { secondary: { label: t('scheduled.openClaude'), onClick: () => void api().openExternal(page) } } : {}) };
    }
    const state = trialStateOf(card, entry.trial);
    const trial: Pick<SchedulePlanCardProps, 'primary' | 'secondary' | 'blocked'> = needsTrial(card)
      ? planTrialProps(state, { create: approve, tryIt: () => edits.tryIt(orgId, key) }, { label: approveLabel, ...busy }, t('scheduled.edit.cannotTry', { button: t('scheduled.create.change') }))
      : { primary: press };
    if (unchosen(card)) {
      const choose = { reason: t('scheduled.org.notChosen'), reasonAction: { label: t('scheduled.org.choose'), onClick: onChoose } };
      // It can be tried before the org is chosen, not approved.
      if (needsTrial(card) && !state.canCreate) return { primary: trial.primary, blocked: { label: approveLabel, ...choose } };
      return { primary: { label: approveLabel, blockedReason: choose.reason, reasonAction: choose.reasonAction }, secondary: trial.secondary };
    }
    return trial;
  };

  const choice = outcome?.primary === 'choose' ? { actionLabel: t('scheduled.org.choose'), onAction: onChoose } : {};
  // An answer that asks for a trial is not said where the card has no way to try.
  const noTrial = outcome?.primary === 'trial' && (blocked !== undefined || trialStateOf(card, entry.trial).status === 'impossible');
  const unsynced = sendsVersion(card) ? card.scope.org?.unsynced : undefined;
  const banner =
    (outcome && !noTrial) || unsynced === true ? (
      <>
        {outcome && !noTrial && (
          <Banner tone={outcome.tone} role={outcome.alert ? 'alert' : 'status'} {...choice}>
            {outcome.text}
          </Banner>
        )}
        <ScheduledSyncLine
          unsynced={unsynced}
          onSync={() =>
            void api()
              .sync(orgId)
              .catch(() => undefined)
              .then(() => edits.again(orgId, key, false, inside))
          }
        />
      </>
    ) : undefined;

  return (
    <SchedulePlanCard
      ref={cardRef}
      title={nameIn(card)}
      owner={{ label: t('scheduled.plan.owner'), name: ownerName, avatar: avatars[owner], note: ownerRulesNote(card.ownerRules, ownerName) }}
      groups={[{ id: 'changes', title: t('scheduled.diff.title'), items: editRows(card, plain, now, intlLocale(), nameOf), notes: editNotes(card, now) }]}
      instructions={{ label: t('scheduled.plan.full'), text: card.instructions }}
      banner={banner}
      {...actions()}
      change={!outcome || outcome.change ? { label: t('scheduled.create.change'), onClick: () => onChange(entry) } : undefined}
      dismiss={{
        label: t('scheduled.notNow'),
        onClick: () => {
          const gone = edits.notNow(orgId, key);
          if (!gone) return;
          view.say(t('scheduled.edit.dropped', { name: gone.target.name }));
          onDropped(gone);
        },
      }}
      last={last}
      announcement={t('scheduled.plan.ready', { name: nameIn(card) })}
    />
  );
}
