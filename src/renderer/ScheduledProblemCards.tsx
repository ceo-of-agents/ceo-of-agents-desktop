// The problem cards of the org's scheduled tasks in "Waiting on you". The app makes them from its last reading: they are not items
// of the hq, so they have no code, no reply and no answer, and nothing is ever sent to the chief of staff. Their buttons act on
// the task as the Scheduled view does (`scheduled-actions.tsx`); which one is offered is main's decision (`action`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCalmRemoval, WaitingProblemCard, type WaitingProblemAction } from '@ceo-of-agents/design-system';
import type { ScheduledActionResult, ScheduledProblem } from '../shared/scheduled';
import { t } from '../shared/strings';
import { api } from './api';
import { useDsAvatars } from './ds-avatar';
import { ScheduledChooseOrg } from './ScheduledConnectDialog';
import type { ItemOwnerView } from './item-owner';
import { useLeavingRows } from './leaving-rows';
import { useLooksContext } from './look-context';
import { actionErrorText, alarmOf, DeleteTaskDialog, noticeText, problemActionLabel, problemNote, problemTitle, saysCheck, useScheduledActions, type TaskNotice } from './scheduled-actions';
import { CLAUDE_AI_SCHEDULED_URL } from './ScheduledView';
import { nameOf } from './scheduled-logic';

/** A card's own words for a run not confirmed: it has no "Run now", and "Run again" is not on it while the attempt is open. */
const cardNotice = (notice: TaskNotice): string =>
  notice.kind === 'unconfirmed' && notice.run ? t('scheduled.wait.runUnconfirmed', { button: t('scheduled.checkOnClaude') }) : noticeText(notice);

/** After a card turns to another problem of its task, its buttons ignore presses for this long: a double press is not a second answer. */
export const SWITCH_GUARD_MS = 500;

const keyOfProblem = (p: ScheduledProblem) => p.taskId;
const idOfProblem = (p: ScheduledProblem) => `${p.taskId}\n${p.kind}\n${p.key}`;

/**
 * Focus was inside a card that is leaving: it goes to the next card, else the one before, else the heading of the section.
 * To the card itself, never to one of its buttons, so a second press does nothing.
 */
function moveFocus(from: HTMLElement) {
  const section = from.closest('.ds-waiting-list');
  if (!section) return;
  const cards = [...section.querySelectorAll<HTMLElement>('.ds-waiting-list__items > li > .ds-waiting-card')];
  const at = cards.indexOf(from);
  const stays = (c: HTMLElement) => !c.classList.contains('is-leaving');
  const to = cards.slice(at + 1).find(stays) ?? cards.slice(0, at).reverse().find(stays);
  if (!to) return section.querySelector<HTMLElement>('.ds-section-head__toggle')?.focus();
  if (!to.hasAttribute('tabindex')) to.tabIndex = -1;
  to.focus();
}

interface Props {
  orgId: string;
  problems: ScheduledProblem[];
  cosName: string;
  /** Who is in charge, by the role's id; absent or null: no avatar. */
  ownerOfRole?(role: string): ItemOwnerView | null;
  /** Opens the task in the Scheduled view. */
  onOpenTask?(taskId: string): void;
  /** A task was deleted from a card: the Scheduled view says it. */
  onDeleted?(task: { id: string; name: string }): void;
}

type Acting = ReadonlyMap<string, { problem: ScheduledProblem; at: number }>;

/** The list with every card whose action is under way as it was when pressed, in its place. */
function held(problems: ScheduledProblem[], acting: Acting): ScheduledProblem[] {
  if (acting.size === 0) return problems;
  const out = problems.filter((p) => !acting.has(p.taskId));
  for (const { problem, at } of [...acting.values()].sort((a, b) => a.at - b.at)) out.splice(at, 0, problem);
  return out;
}

/**
 * The cards, to put after the org's own in the list, the ref for the element whose pointer or focus holds them, and what goes
 * beside the list: the delete dialog, the choice to share the org and the polite status.
 */
export function useProblemCards({ orgId, problems, cosName, ownerOfRole, onOpenTask, onDeleted }: Props): { cards: ReactNode[]; ref: (el: HTMLElement | null) => void; extra: ReactNode } {
  // A card the person dismissed or acted on goes at once; one that goes by itself waits while the pointer or the focus is on the section.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const removedByUser = useCallback((p: ScheduledProblem) => answered.has(idOfProblem(p)), [answered]);
  const [acting, setActing] = useState<Acting>(() => new Map());
  const [deleting, setDeleting] = useState<ScheduledProblem | null>(null);
  /** The task whose refusal asked for the choice to share the org, while it is being made. */
  const [choosing, setChoosing] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ problem: ScheduledProblem; ok: boolean } | null>(null);
  /** Cards that stay to tell an alarm, after their problem went. */
  const [kept, setKept] = useState<Acting>(() => new Map());
  const [said, setSaid] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const actions = useScheduledActions({
    orgId,
    alive,
    // The view's next reading brings the new list.
    refresh: () => Promise.resolve(),
    say: setSaid,
    onChanged: () => undefined,
    onDeleted: (id, name) => {
      setSaid(t('scheduled.delete.done', { name }));
      onDeleted?.({ id, name });
    },
    onRemoved: () => undefined,
    words: cardNotice,
  });
  useEffect(() => {
    for (const p of problems) if (p.runAttempt === 'found') actions.runFound(p.taskId);
    // When a reading brings a new list, not when a notice is set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problems]);

  const items = useMemo(() => {
    const stay = [...kept].filter(([id]) => actions.alarms[id] && !problems.some((p) => p.taskId === id));
    return held(problems, new Map([...stay, ...acting]));
  }, [problems, acting, kept, actions.alarms]);
  const { items: calm, ref } = useCalmRemoval(items, keyOfProblem, { resetKey: orgId, removedByUser });
  const [rows, done] = useLeavingRows(calm, keyOfProblem);

  // The card stays until the action has answered, and until the dialog has given the focus back to it.
  useEffect(() => {
    if (!outcome) return;
    const { problem, ok } = outcome;
    if (ok) setAnswered((d) => new Set(d).add(idOfProblem(problem)));
    setActing((m) => new Map([...m].filter(([id]) => id !== problem.taskId)));
    setOutcome(null);
  }, [outcome]);

  // What was said of an action goes with its card, also when the card turns to another problem.
  useEffect(() => {
    for (const id of Object.keys(actions.notices)) {
      const now = items.find((p) => p.taskId === id);
      if (!now || idOfProblem(now) !== about.current.get(id)) actions.forget(id);
    }
  }, [items, actions]);

  /** The problem each task's notice was said on. */
  const about = useRef(new Map<string, string>());
  /** The focused button of a card whose action was refused: if it goes, the focus goes to the card. */
  const refocus = useRef(new Map<string, Element>());
  const run = async (problem: ScheduledProblem, call: () => Promise<ScheduledActionResult | null>) => {
    about.current.set(problem.taskId, idOfProblem(problem));
    setActing((m) => new Map(m).set(problem.taskId, { problem, at: Math.max(0, items.findIndex((p) => p.taskId === problem.taskId)) }));
    const result = await call();
    if (!result || !alive.current) return;
    const focused = document.activeElement;
    if ((!result.ok || !result.recordSaved) && focused && nodes.current.get(problem.taskId)?.contains(focused)) refocus.current.set(problem.taskId, focused);
    setDeleting(null);
    const alarm = alarmOf(result);
    if (alarm) {
      const at = Math.max(0, items.findIndex((p) => p.taskId === problem.taskId));
      setKept((m) => new Map(m).set(problem.taskId, { problem: { ...problem, action: undefined }, at }));
    }
    setOutcome({ problem, ok: result.ok && !alarm });
  };

  const owners = new Map(rows.map((r) => [r.key, ownerOfRole?.(r.item.owner) ?? null]));
  const { orgId: looksOrg } = useLooksContext();
  const avatars = useDsAvatars(
    looksOrg,
    rows.flatMap((r) => {
      const owner = owners.get(r.key);
      return owner ? [{ id: r.key, target: owner.target, look: owner.look, name: owner.name || cosName }] : [];
    }),
  );

  const nodes = useRef(new Map<string, HTMLElement>());
  const shown = useRef(new Map<string, string>());
  const guarded = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const next = new Map(rows.map((r) => [r.key, r.leaving ? 'leaving' : idOfProblem(r.item)]));
    for (const [key, now] of next) {
      const was = shown.current.get(key);
      if (was === undefined || was === now) continue;
      if (now !== 'leaving') guarded.current.set(key, Date.now() + SWITCH_GUARD_MS);
      const card = nodes.current.get(key);
      if (!card?.contains(document.activeElement)) continue;
      if (now === 'leaving') moveFocus(card);
      // The same card now tells of something else: focus leaves its buttons.
      else card.focus();
    }
    shown.current = next;
  }, [rows]);
  useLayoutEffect(() => {
    for (const [id, button] of refocus.current) {
      if (button.isConnected && document.activeElement === button) continue;
      refocus.current.delete(id);
      if (!button.isConnected && document.activeElement === document.body) nodes.current.get(id)?.focus();
    }
  });

  /** Nothing while the card has just turned to another problem, or while its action is under way. */
  const pressed = (p: ScheduledProblem, act: () => void) => () => {
    if (Date.now() >= (guarded.current.get(p.taskId) ?? 0) && !acting.has(p.taskId)) act();
  };

  const offered = (p: ScheduledProblem): WaitingProblemAction[] => {
    const task = { id: p.taskId, name: p.name };
    const busy = actions.busy.has(p.taskId);
    if (actions.alarms[p.taskId]) return [];
    if (p.notSaved) return [{ id: 'save', label: t('scheduled.tryAgain'), busy, onClick: pressed(p, () => void run(p, () => actions.save(p.taskId))) }];
    const { action } = p;
    if (!action) return [];
    const label = problemActionLabel(action);
    switch (action) {
      case 'resume':
      case 'pause':
        return [{ id: action, label, busy, onClick: pressed(p, () => void run(p, () => actions[action](task))) }];
      case 'delete':
        return [{ id: 'delete', label, busy, busyLabel: t('scheduled.delete.busy'), onClick: pressed(p, () => setDeleting(p)) }];
      case 'run':
        if (p.runAttempt === 'open') return [];
        return [{ id: 'again', label, busy, onClick: pressed(p, () => void run(p, () => actions.run(task))) }];
    }
  };
  const checkOf = (p: ScheduledProblem): WaitingProblemAction => ({ id: 'check', label: t('scheduled.checkOnClaude'), externalHint: t('scheduled.opensBrowser'), onClick: pressed(p, () => void api().openExternal(CLAUDE_AI_SCHEDULED_URL)) });
  const openOf = (p: ScheduledProblem): WaitingProblemAction => ({ id: 'open', label: t('scheduled.wait.open'), onClick: pressed(p, () => onOpenTask?.(p.taskId)) });
  const actionsOf = (p: ScheduledProblem): WaitingProblemAction[] => {
    // A run not found: Claude is where to look. No "Run now" here.
    if (p.kind === 'missing') return [checkOf(p), openOf(p)];
    const notice = actions.notices[p.taskId];
    // Refused for want of the choice: the button for it takes the place of "Open".
    if (notice?.kind === 'failed' && notice.choose && !actions.alarms[p.taskId]) return [{ id: 'choose', label: t('scheduled.org.choose'), onClick: pressed(p, () => setChoosing(p.taskId)) }, ...offered(p)];
    // A message that says to check on Claude: the button for it takes the place of "Open".
    const open: WaitingProblemAction | null = actions.alarms[p.taskId] || saysCheck(actions.notices[p.taskId])
      ? checkOf(p)
      : p.notSaved
        ? null
        : p.runUrl
          ? { id: 'run', label: t('scheduled.runs.full'), externalHint: t('scheduled.opensBrowser'), onClick: pressed(p, () => void api().openExternal(p.runUrl!)) }
          : openOf(p);
    if (!open) return offered(p);
    // A failure reads first, then stops; the others act first.
    return p.kind === 'failed' ? [open, ...offered(p)] : [...offered(p), open];
  };

  const bodyOf = (p: ScheduledProblem): string | undefined => {
    const notice = actions.notices[p.taskId];
    const alarm = actions.alarms[p.taskId];
    if (alarm) return actionErrorText(alarm.reason);
    // A save that failed again is what the card already says.
    if (p.notSaved) return t('scheduled.action.notSaved');
    return notice ? cardNotice(notice) : problemNote(p);
  };

  const cards = rows.map(({ key, item: p, leaving }) => (
    <WaitingProblemCard
      key={`p:${key}`}
      ref={(el: HTMLElement | null) => {
        if (el) nodes.current.set(key, el);
        else nodes.current.delete(key);
      }}
      tabIndex={-1}
      compact
      title={problemTitle(p.kind, p)}
      body={bodyOf(p)}
      avatar={avatars[key]}
      chipLabel={t('scheduled.title')}
      actions={actionsOf(p)}
      dismiss={{
        label: t('scheduled.wait.dismiss'),
        onClick: pressed(p, () => {
          actions.forget(p.taskId);
          actions.dismissAlarm(p.taskId);
          setAnswered((d) => new Set(d).add(idOfProblem(p)));
          void api()
            .dismissScheduledProblem(orgId, { taskId: p.taskId, kind: p.kind, key: p.key })
            .catch(() => undefined);
        }),
      }}
      leaving={leaving}
      onLeft={() => done(key)}
    />
  ));

  const extra = (
    <>
      {(cards.length > 0 || said !== '') && (
        <span role="status" className="ds-visually-hidden">
          {said}
        </span>
      )}
      {deleting && (
        <DeleteTaskDialog
          name={nameOf(deleting)}
          running={deleting.running === true}
          busy={actions.busy.has(deleting.taskId)}
          onConfirm={() => void run(deleting, () => actions.remove(deleting.taskId, nameOf(deleting)))}
          onCancel={() => setDeleting(null)}
        />
      )}
      {choosing !== null && (
        <ScheduledChooseOrg
          orgId={orgId}
          onClose={() => setChoosing(null)}
          onChosen={() => {
            const id = choosing;
            setChoosing(null);
            actions.forget(id);
            // Nothing is resumed or run by itself. The button that opened the dialog is gone: the card takes the focus.
            setTimeout(() => {
              if (document.activeElement === document.body) nodes.current.get(id)?.focus();
            });
          }}
        />
      )}
    </>
  );
  return { cards, ref, extra };
}
