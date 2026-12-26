// Pause, resume, a new time, delete, "Run now", "Remove from this list", withdrawing an approval and giving it again on a task of the org: what a row and the detail offer, the
// one request at a time per task, and what is said of the outcome. Main decides and reads back; nothing is changed on
// screen before that. Late answers for a closed view (the view is mounted per org) are dropped.
import { useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { Banner, ConfirmDialog } from '@ceo-of-agents/design-system';
import type { ScheduleForm } from '../shared/scheduled-form';
import type { ScheduledActionError, ScheduledActionResult, ScheduledAlarm, ScheduledMissing, ScheduledOwnTask, ScheduledProblem, ScheduledProblemKind, ScheduledReapprovalCard } from '../shared/scheduled';
import { byClaude, hasEnded, outcomeOf, timeIsUp } from '../shared/scheduled-rules';
import { formatDayMonth } from '../shared/format';
import { t } from '../shared/strings';
import type { CoaApi, OrgId } from '../shared/types';
import { api } from './api';
import { missingWords, nameOf, readTime } from './scheduled-logic';

export interface Available {
  pause: boolean;
  resume: boolean;
  edit: boolean;
  /** "Run now". */
  run: boolean;
  delete: boolean;
  /** "Remove from this list". */
  remove: boolean;
}

const NONE: Available = { pause: false, resume: false, edit: false, run: false, delete: false, remove: false };

/** What can be done to the task. `canChange`: resume and a new time are possible in this org. */
export function availableFor(task: ScheduledOwnTask, canChange: boolean, now: Date): Available {
  // Known from the record only: whether it is on, paused or over is not known.
  if (byClaude(task) || task.readAt === null) return NONE;
  if (hasEnded(task, now)) return { ...NONE, remove: true };
  const paused = task.enabled === false;
  return { pause: !paused, resume: paused && canChange && !timeIsUp(task, now), edit: task.time?.blocked === null && task.withdrawn === undefined, run: task.canRun === true, delete: true, remove: false };
}

export const runningNow = (task: ScheduledOwnTask): boolean => outcomeOf(task.lastRun?.status) === 'running';

/** Why an action did not happen. */
export const actionErrorText = (reason: ScheduledActionError): string =>
  // `stillOn` has its own words, which name the task: it is not expected here.
  reason === 'orgNotChosen' ? t('scheduled.org.notChosen') : t(`scheduled.action.error.${reason === 'stillOn' ? 'account' : reason}`);

export const runningText = (readAt: string): string => t('scheduled.runAgain.warnRunning', { time: readTime(readAt, new Date()) });

/** The words of a refusal that speak of what "Run now" did not do. */
const RUN_ERRORS: ScheduledActionError[] = ['readFailed', 'changed', 'notComparable', 'writeFailed'];

export type TaskNotice = { name: string } & (
  /** `run`: of "Run now". */
  | { kind: 'unconfirmed'; run?: true }
  | { kind: 'running' | 'deleteUnconfirmed' }
  /** `other`: of a task of no org, so "Try again" asks the same. */
  | { kind: 'deleteFailed'; other?: true }
  /** `choose`: refused for want of the choice to share the org; said with the way to make it. */
  | { kind: 'failed'; text: string; choose?: true }
);

export interface TaskAlarm {
  name: string;
  reason: ScheduledAlarm;
}
export const alarmOf = (result: ScheduledActionResult): ScheduledAlarm | undefined => (result.reason === 'unasked' || result.reason === 'altered' ? result.reason : undefined);

// Kept outside the hook, so that an action that answers after its view closed still tells. Gone with the window.
interface Alarms {
  byOrg: Map<OrgId, Readonly<Record<string, TaskAlarm>>>;
  listeners: Set<() => void>;
}
const stores = new WeakMap<object, Alarms>();
/** Where there is no window or bridge (a static render). */
const DETACHED = {};
const NO_ALARMS: Readonly<Record<string, TaskAlarm>> = {};
function alarmStore(): Alarms {
  const key: CoaApi | object = (typeof window === 'undefined' ? undefined : api()) ?? DETACHED;
  let store = stores.get(key);
  if (!store) stores.set(key, (store = { byOrg: new Map(), listeners: new Set() }));
  return store;
}
function setAlarm(store: Alarms, orgId: OrgId, id: string, alarm: TaskAlarm | null): void {
  const { [id]: old, ...rest } = store.byOrg.get(orgId) ?? NO_ALARMS;
  if (!old && !alarm) return;
  store.byOrg.set(orgId, alarm ? { ...rest, [id]: alarm } : rest);
  store.listeners.forEach((listener) => listener());
}

/** What a notice says, in one line. */
export function noticeText(notice: TaskNotice): string {
  const { name } = notice;
  switch (notice.kind) {
    case 'deleteFailed':
      return t('scheduled.delete.failed', { name });
    case 'deleteUnconfirmed':
      return t('scheduled.delete.unconfirmed', { name });
    case 'unconfirmed':
      return t(notice.run ? 'scheduled.action.error.run.unconfirmed' : 'scheduled.action.error.unconfirmed');
    case 'running':
      return t('scheduled.pause.running');
    case 'failed':
      return notice.text;
  }
}

/** The messages that say to check on Claude: each has the button for it. */
export function saysCheck(notice: TaskNotice | undefined): boolean {
  if (!notice) return false;
  if (notice.kind === 'unconfirmed' || notice.kind === 'deleteUnconfirmed') return true;
  return notice.kind === 'failed' && checksOnClaude(notice.text);
}
export const checksOnClaude = (text: string): boolean => [actionErrorText('account'), actionErrorText('writeFailed'), actionErrorText('unconfirmed'), t('scheduled.keep.refused'), t('scheduled.withdraw.unconfirmed')].includes(text);

/** Why the approval was not withdrawn, and whether the task may still be running. */
function withdrawErrorText(reason: ScheduledActionError): string {
  // `writeFailed`: nothing was sent.
  if (reason === 'notChanged' || reason === 'writeFailed') return t('scheduled.withdraw.stillOn');
  return reason === 'unconfirmed' || reason === 'readFailed' || reason === 'account' ? t('scheduled.withdraw.unconfirmed') : actionErrorText(reason);
}

/** What the detail of a withdrawn task says; `on`: it is on all the same. `day` is '' when the org gives none. */
export function withdrawnText(day: string, on: boolean, now: Date): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!day) return t(on ? 'scheduled.withdrawn.onNoDate' : 'scheduled.withdrawn.pausedNoDate');
  return t(on ? 'scheduled.withdrawn.on' : 'scheduled.withdrawn.paused', { date: formatDayMonth(new Date(y, m - 1, d), 'long', y !== now.getFullYear()) });
}

/** The words of a problem, on its card and in the detail. */
export function problemTitle(kind: ScheduledProblemKind, task: { name?: string; missing?: ScheduledMissing }): string {
  if (kind === 'missing') return missingWords(task.name, task.missing!, new Date()).title;
  const name = nameOf(task);
  const keys = { switchedOn: 'scheduled.wait.switchedOn', changed: 'scheduled.wait.changed', paused: 'scheduled.wait.paused', failed: 'scheduled.wait.failed' };
  return t(keys[kind], { name });
}
export const problemNote = (p: ScheduledProblem): string | undefined =>
  p.kind === 'missing' ? missingWords(p.name, p.missing!, new Date()).body : p.kind === 'failed' && p.action === 'pause' ? t('scheduled.wait.repeat') : undefined;
export const problemActionLabel = (action: NonNullable<ScheduledProblem['action']>): string =>
  t(action === 'run' ? 'scheduled.runAgain' : action === 'delete' ? 'scheduled.delete.action' : `scheduled.${action}`);

/** Pause or resume that no reading confirms: the old state stays. */
const NOT_CONFIRMED: ScheduledActionError[] = ['notChanged', 'unconfirmed', 'readFailed'];

type Named = Pick<ScheduledOwnTask, 'id' | 'name'>;

interface Options {
  orgId: OrgId;
  alive: MutableRefObject<boolean>;
  /** Reads what the app holds now: the only source of the state on screen. */
  refresh(): Promise<void>;
  /** Said politely. */
  say(text: string): void;
  /** Resume was refused because the task is not the one approved. */
  onChanged(id: string): void;
  onDeleted(id: string, name: string, other?: true): void;
  onRemoved(id: string): void;
  /** How a notice is said, where its words are not `noticeText`'s. */
  words?(notice: TaskNotice): string;
}

export function useScheduledActions({ orgId, alive, refresh, say, onChanged, onDeleted, onRemoved, words = noticeText }: Options) {
  const sending = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [notices, setNotices] = useState<Record<string, TaskNotice>>({});
  /** Tasks whose action under way is "Run now". */
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const store = alarmStore();
  const alarms = useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener);
      return () => void store.listeners.delete(listener);
    },
    () => store.byOrg.get(orgId) ?? NO_ALARMS,
    () => NO_ALARMS,
  );

  const note = (id: string, notice: TaskNotice | null) =>
    setNotices(({ [id]: _old, ...rest }) => (notice ? { ...rest, [id]: notice } : rest));

  /** One request for a task at a time; null when there is one already, or nobody is left to tell. */
  const send = async (id: string, name: string, call: () => Promise<ScheduledActionResult>): Promise<ScheduledActionResult | null> => {
    if (sending.current.has(id)) return null;
    sending.current.add(id);
    setBusy(new Set(sending.current));
    note(id, null);
    setAlarm(store, orgId, id, null);
    say('');
    // A request that did not come back may have reached Claude.
    const result = await call().catch((): ScheduledActionResult => ({ ok: false, reason: 'unconfirmed', running: false }));
    const reason = alarmOf(result);
    if (reason) setAlarm(store, orgId, id, { name, reason });
    if (alive.current) await refresh();
    sending.current.delete(id);
    if (!alive.current) return null;
    setBusy(new Set(sending.current));
    if (reason) say(actionErrorText(reason));
    return result;
  };

  const failed = (id: string, name: string, reason: ScheduledActionError, text = actionErrorText(reason)) => {
    note(id, { name, kind: 'failed', text, ...(reason === 'orgNotChosen' ? { choose: true } : {}) });
    say(text);
  };

  const unconfirmed = (id: string, name: string, run?: true) => {
    const notice: TaskNotice = { name, kind: 'unconfirmed', ...(run ? { run } : {}) };
    note(id, notice);
    say(words(notice));
  };

  const toggle = async (task: Named, to: 'pause' | 'resume'): Promise<ScheduledActionResult | null> => {
    const { id } = task;
    const name = nameOf(task);
    const result = await send(id, name, () => api()[to === 'pause' ? 'pauseScheduledTask' : 'resumeScheduledTask'](orgId, { id }));
    if (!result || alarmOf(result)) return result;
    if (result.ok) {
      const done = result.recordSaved ? t(to === 'pause' ? 'scheduled.action.paused' : 'scheduled.action.resumed', { name }) : t('scheduled.action.notSaved');
      if (to === 'pause' && result.running) {
        note(id, { name, kind: 'running' });
        say(`${done} ${t('scheduled.pause.running')}`);
      } else say(done);
    } else if (NOT_CONFIRMED.includes(result.reason)) unconfirmed(id, name);
    else {
      failed(id, name, result.reason);
      if (result.reason === 'changed') onChanged(id);
    }
    return result;
  };

  /**
   * "Run now". With `ask`, a run in progress is left to the caller to confirm and nothing is noted. Null: not sent, or nobody
   * left to tell.
   */
  const run = async (task: Named, seenRunning?: string, ask = false): Promise<ScheduledActionResult | null> => {
    const { id } = task;
    const name = nameOf(task);
    if (sending.current.has(id)) return null;
    setStarting((s) => new Set(s).add(id));
    // Pressed under "not confirmed": the run may have been found since, and then nothing more is sent.
    const shown = notices[id];
    const onlyCheck = shown?.kind === 'unconfirmed' && shown.run ? { onlyCheck: true as const } : {};
    const result = await send(id, name, () => api().runScheduledTask(orgId, { id, ...(seenRunning === undefined ? {} : { seenRunning }), ...onlyCheck }));
    if (alive.current) setStarting((s) => new Set([...s].filter((x) => x !== id)));
    if (!result || alarmOf(result)) return result;
    if (result.ok) say(t('scheduled.action.runStarted', { name }));
    else if (result.reason === 'unconfirmed') unconfirmed(id, name, true);
    else if (result.reason === 'running') {
      if (!(ask && result.inProgress?.startedAt !== undefined)) failed(id, name, result.reason, runningText(result.inProgress?.readAt ?? new Date().toISOString()));
    } else failed(id, name, result.reason, RUN_ERRORS.includes(result.reason) ? t(`scheduled.action.error.run.${result.reason}`) : actionErrorText(result.reason));
    return result;
  };

  const withdraw = async (task: Named): Promise<ScheduledActionResult | null> => {
    const { id } = task;
    const name = nameOf(task);
    const result = await send(id, name, () => api().withdrawScheduledApproval(orgId, { id }));
    if (!result || alarmOf(result)) return result;
    if (result.ok) say(result.recordSaved ? t('scheduled.withdraw.done', { name }) : t('scheduled.withdraw.notSaved'));
    else failed(id, name, result.reason, withdrawErrorText(result.reason));
    return result;
  };

  /** The press on the summary of a new approval. `changedSince` and `running` are left to the caller to show. */
  const reapprove = async (task: Named, { token, mode }: Pick<ScheduledReapprovalCard, 'token' | 'mode'>): Promise<ScheduledActionResult | null> => {
    const { id } = task;
    const name = nameOf(task);
    const result = await send(id, name, () => api().reapproveScheduledTask(orgId, { id, token }));
    if (!result || alarmOf(result)) return result;
    const run = mode === 'run';
    if (result.ok) say(!result.recordSaved ? t('scheduled.action.notSaved') : t(run ? 'scheduled.action.runStarted' : mode === 'resume' ? 'scheduled.action.resumed' : 'scheduled.reapprove.done', { name }));
    else if (result.reason === 'unconfirmed' || result.reason === 'notChanged') unconfirmed(id, name, run ? true : undefined);
    else if (result.reason !== 'changedSince' && result.reason !== 'running') failed(id, name, result.reason, run && RUN_ERRORS.includes(result.reason) ? t(`scheduled.action.error.run.${result.reason}`) : actionErrorText(result.reason));
    return result;
  };

  /** `other`: a task of no org. Null: not sent, or nobody left to tell. */
  const remove = async (id: string, name: string, other?: true): Promise<ScheduledActionResult | null> => {
    const result = await send(id, name, () => api()[other ? 'deleteOtherScheduledTask' : 'deleteScheduledTask'](orgId, { id }));
    if (!result) return null;
    if (result.ok) {
      onDeleted(id, name, other);
      // Said last, over "deleted".
      const alarm = alarmOf(result);
      if (alarm) say(actionErrorText(alarm));
    } else if (alarmOf(result)) return result;
    else if (result.reason === 'stillOn') note(id, { name, kind: 'deleteFailed', ...(other ? { other } : {}) });
    else if (result.reason === 'unconfirmed') note(id, { name, kind: 'deleteUnconfirmed' });
    else failed(id, name, result.reason);
    return result;
  };

  const dismiss = async (task: ScheduledOwnTask): Promise<void> => {
    const { id } = task;
    const result = await send(id, nameOf(task), () => api().dismissScheduledTask(orgId, { id }));
    if (!result) return;
    if (result.ok) onRemoved(id);
    else failed(id, nameOf(task), result.reason);
  };

  /** "Try again" after a change that is not saved: only saves. Null: not sent, or nobody left to tell. */
  const save = (id: string): Promise<ScheduledActionResult | null> =>
    send(id, '', async () => {
      const saved = await api().saveScheduledTask(orgId, { id }).catch(() => false);
      return saved ? { ok: true, running: false, recordSaved: true } : { ok: false, reason: 'writeFailed', running: false };
    });

  /** The dialog shows what did not happen; only what nobody can confirm outlives it. */
  const setTime = async (id: string, name: string, schedule: ScheduleForm, seen: { cron?: string; once?: string }) => {
    const result = await send(id, name, () => api().setScheduledTime(orgId, { id, schedule, seen }));
    if (!result || alarmOf(result)) return result;
    if (result.ok) say(t(result.recordSaved ? 'scheduled.action.timeSaved' : 'scheduled.action.notSaved'));
    else if (result.reason === 'unconfirmed') unconfirmed(id, name);
    return result;
  };

  return {
    busy,
    starting,
    run,
    notices,
    /** What Claude did beside what was asked; stays until closed, or until the task is acted on again. */
    alarms,
    dismissAlarm: (id: string) => setAlarm(store, orgId, id, null),
    /** What Claude did beside a change sent from elsewhere. */
    raise: (id: string, name: string, reason: ScheduledAlarm) => setAlarm(store, orgId, id, { name, reason }),
    /** An action that did not happen, said on the task. */
    fail: (id: string, name: string, reason: ScheduledActionError) => failed(id, name, reason),
    /** "Check now" reads everything again: what was said of earlier actions is out of date. */
    clear: () => setNotices({}),
    forget: (id: string) => note(id, null),
    /** A reading found the run that "not confirmed" was about. */
    runFound: (id: string) =>
      setNotices((all) => {
        const notice = all[id];
        if (notice?.kind !== 'unconfirmed' || !notice.run) return all;
        const { [id]: _old, ...rest } = all;
        return rest;
      }),
    pause: (task: Named) => toggle(task, 'pause'),
    resume: (task: Named) => toggle(task, 'resume'),
    remove,
    withdraw,
    reapprove,
    save,
    dismiss,
    setTime,
  };
}

interface NoticeProps {
  notice: TaskNotice;
  busy: boolean;
  onRetry(): void;
  onCheck(): void;
  /** Opens the choice to share the org. */
  onChoose(): void;
  /** Marks the banner in the page, so that the view can bring it into view. */
  noticeKey?: string;
}

export function TaskNoticeBanner({ notice, busy, onRetry, onCheck, onChoose, noticeKey }: NoticeProps) {
  const check = { actionLabel: t('scheduled.checkOnClaude'), onAction: onCheck };
  const at = { 'data-notice': noticeKey };
  const { name } = notice;
  const text = noticeText(notice);
  switch (notice.kind) {
    case 'deleteFailed':
      return (
        <Banner {...at} tone="danger" role="alert" actionLabel={t('scheduled.tryAgain')} onAction={onRetry} actionBusy={busy}>
          {text}
        </Banner>
      );
    case 'deleteUnconfirmed':
      return (
        <Banner {...at} tone="danger" role="alert" {...check}>
          {text}
        </Banner>
      );
    case 'unconfirmed':
      return (
        <Banner {...at} tone="neutral" heading={name} {...check}>
          {text}
        </Banner>
      );
    default:
      return (
        <Banner {...at} tone="neutral" heading={name} {...(notice.kind === 'failed' && notice.choose ? { actionLabel: t('scheduled.org.choose'), onAction: onChoose } : saysCheck(notice) ? check : {})}>
          {text}
        </Banner>
      );
  }
}

/** A change confirmed on Claude that the org does not say yet. */
export function NotSavedBanner({ name, busy, onSave, noticeKey }: { name: string; busy: boolean; onSave(): void; noticeKey?: string }) {
  return (
    <Banner data-notice={noticeKey} tone="neutral" heading={name} actionLabel={t('scheduled.tryAgain')} onAction={onSave} actionBusy={busy}>
      {t('scheduled.action.notSaved')}
    </Banner>
  );
}

interface DeleteDialogProps {
  name: string;
  /** The last reading found a run in progress. */
  running: boolean;
  busy: boolean;
  /** A task of no org. */
  other?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

/** The one confirmation before a task is deleted, from the view and from a problem card. */
export function DeleteTaskDialog({ name, running, busy, other, onConfirm, onCancel }: DeleteDialogProps) {
  return (
    <ConfirmDialog
      open
      variant="destructive"
      title={t('scheduled.delete.title', { name })}
      confirmLabel={busy ? t('scheduled.delete.busy') : t('scheduled.delete.action')}
      cancelLabel={t('tab.closeDialog.cancel')}
      busy={busy}
      cancelDisabled={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {t(other ? 'scheduled.delete.other.body' : 'scheduled.delete.body')}
      {running ? ` ${t('scheduled.pause.running')}` : ''}
    </ConfirmDialog>
  );
}

/** The confirmation before an approval is withdrawn. */
export function WithdrawTaskDialog({ name, busy, onConfirm, onCancel }: { name: string; busy: boolean; onConfirm(): void; onCancel(): void }) {
  return (
    <ConfirmDialog
      open
      variant="destructive"
      title={t('scheduled.withdraw.title', { name })}
      confirmLabel={busy ? t('scheduled.withdraw.busy') : t('scheduled.withdraw.confirm')}
      cancelLabel={t('tab.closeDialog.cancel')}
      busy={busy}
      cancelDisabled={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {t('scheduled.withdraw.body')}
    </ConfirmDialog>
  );
}
