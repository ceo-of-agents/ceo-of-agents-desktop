// Pause, resume, a new time, delete and "Remove from this list" on a task of the org: what a row and the detail offer, the
// one request at a time per task, and what is said of the outcome. Main decides and reads back; nothing is changed on
// screen before that. Late answers for a closed view (the view is mounted per org) are dropped.
import { useRef, useState, type MutableRefObject } from 'react';
import { Banner } from '@ceo-of-agents/design-system';
import type { ScheduleForm } from '../shared/scheduled-form';
import type { ScheduledActionError, ScheduledActionResult, ScheduledOwnTask } from '../shared/scheduled';
import { byClaude, hasEnded, outcomeOf } from '../shared/scheduled-rules';
import { t } from '../shared/strings';
import type { OrgId } from '../shared/types';
import { api } from './api';
import { nameOf } from './scheduled-logic';

export interface Available {
  pause: boolean;
  resume: boolean;
  edit: boolean;
  delete: boolean;
  /** "Remove from this list". */
  remove: boolean;
}

const NONE: Available = { pause: false, resume: false, edit: false, delete: false, remove: false };

/** What can be done to the task. `canChange`: resume and a new time are possible in this org. */
export function availableFor(task: ScheduledOwnTask, canChange: boolean, now: Date): Available {
  // Known from the record only: whether it is on, paused or over is not known.
  if (byClaude(task) || task.readAt === null) return NONE;
  if (hasEnded(task, now)) return { ...NONE, remove: true };
  const paused = task.enabled === false;
  // A one-time task whose time has passed cannot be resumed.
  const passed = task.cron === undefined && task.once !== undefined && Date.parse(task.once) <= now.getTime();
  return { pause: !paused, resume: paused && canChange && !passed, edit: task.time?.blocked === null, delete: true, remove: false };
}

export const runningNow = (task: ScheduledOwnTask): boolean => outcomeOf(task.lastRun?.status) === 'running';

/** Why an action did not happen. */
export const actionErrorText = (reason: ScheduledActionError): string =>
  // `stillOn` and `unconfirmed` have their own words, which name the task: they are not expected here.
  t(`scheduled.action.error.${reason === 'stillOn' || reason === 'unconfirmed' ? 'account' : reason}`);

export type TaskNotice = { name: string } & (
  | { kind: 'unconfirmed' | 'running' | 'deleteFailed' | 'deleteUnconfirmed' }
  | { kind: 'failed'; text: string }
);

/** Pause or resume that no reading confirms: the old state stays. */
const NOT_CONFIRMED: ScheduledActionError[] = ['notChanged', 'unconfirmed', 'readFailed'];

interface Options {
  orgId: OrgId;
  alive: MutableRefObject<boolean>;
  /** Reads what the app holds now: the only source of the state on screen. */
  refresh(): Promise<void>;
  /** Said politely. */
  say(text: string): void;
  /** Resume was refused because the task is not the one approved. */
  onChanged(id: string): void;
  onDeleted(id: string, name: string): void;
  onRemoved(id: string): void;
}

export function useScheduledActions({ orgId, alive, refresh, say, onChanged, onDeleted, onRemoved }: Options) {
  const sending = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [notices, setNotices] = useState<Record<string, TaskNotice>>({});

  const note = (id: string, notice: TaskNotice | null) =>
    setNotices(({ [id]: _old, ...rest }) => (notice ? { ...rest, [id]: notice } : rest));

  /** One request for a task at a time; null when there is one already, or nobody is left to tell. */
  const send = async (id: string, call: () => Promise<ScheduledActionResult>): Promise<ScheduledActionResult | null> => {
    if (sending.current.has(id)) return null;
    sending.current.add(id);
    setBusy(new Set(sending.current));
    note(id, null);
    say('');
    // A request that did not come back may have reached Claude.
    const result = await call().catch((): ScheduledActionResult => ({ ok: false, reason: 'unconfirmed', running: false }));
    if (alive.current) await refresh();
    sending.current.delete(id);
    if (!alive.current) return null;
    setBusy(new Set(sending.current));
    return result;
  };

  const failed = (id: string, name: string, reason: ScheduledActionError) => {
    const text = actionErrorText(reason);
    note(id, { name, kind: 'failed', text });
    say(text);
  };

  const unconfirmed = (id: string, name: string) => {
    note(id, { name, kind: 'unconfirmed' });
    say(t('scheduled.result.unconfirmed'));
  };

  const toggle = async (task: ScheduledOwnTask, to: 'pause' | 'resume'): Promise<void> => {
    const { id } = task;
    const name = nameOf(task);
    const result = await send(id, () => api()[to === 'pause' ? 'pauseScheduledTask' : 'resumeScheduledTask'](orgId, { id }));
    if (!result) return;
    if (result.ok) {
      const done = t(to === 'pause' ? 'scheduled.action.paused' : 'scheduled.action.resumed', { name });
      if (to === 'pause' && result.running) {
        note(id, { name, kind: 'running' });
        say(`${done} ${t('scheduled.pause.running')}`);
      } else say(done);
    } else if (NOT_CONFIRMED.includes(result.reason)) unconfirmed(id, name);
    else {
      failed(id, name, result.reason);
      if (result.reason === 'changed') onChanged(id);
    }
  };

  const remove = async (id: string, name: string): Promise<boolean> => {
    const result = await send(id, () => api().deleteScheduledTask(orgId, { id }));
    if (!result) return false;
    if (result.ok) onDeleted(id, name);
    else if (result.reason === 'stillOn') note(id, { name, kind: 'deleteFailed' });
    else if (result.reason === 'unconfirmed') note(id, { name, kind: 'deleteUnconfirmed' });
    else failed(id, name, result.reason);
    return true;
  };

  const dismiss = async (task: ScheduledOwnTask): Promise<void> => {
    const { id } = task;
    const result = await send(id, () => api().dismissScheduledTask(orgId, { id }));
    if (!result) return;
    if (result.ok) onRemoved(id);
    else failed(id, nameOf(task), result.reason);
  };

  /** The dialog shows what did not happen; only what nobody can confirm outlives it. */
  const setTime = async (id: string, name: string, schedule: ScheduleForm, seen: { cron?: string; once?: string }) => {
    const result = await send(id, () => api().setScheduledTime(orgId, { id, schedule, seen }));
    if (result?.ok) say(t('scheduled.action.timeSaved'));
    else if (result?.reason === 'unconfirmed') unconfirmed(id, name);
    return result;
  };

  return {
    busy,
    notices,
    /** "Check now" reads everything again: what was said of earlier actions is out of date. */
    clear: () => setNotices({}),
    pause: (task: ScheduledOwnTask) => void toggle(task, 'pause'),
    resume: (task: ScheduledOwnTask) => void toggle(task, 'resume'),
    remove,
    dismiss: (task: ScheduledOwnTask) => void dismiss(task),
    setTime,
  };
}

interface NoticeProps {
  notice: TaskNotice;
  busy: boolean;
  onRetry(): void;
  onCheck(): void;
}

export function TaskNoticeBanner({ notice, busy, onRetry, onCheck }: NoticeProps) {
  const check = { actionLabel: t('scheduled.checkOnClaude'), onAction: onCheck };
  const { name } = notice;
  switch (notice.kind) {
    case 'deleteFailed':
      return (
        <Banner tone="danger" role="alert" actionLabel={t('scheduled.tryAgain')} onAction={onRetry} actionBusy={busy}>
          {t('scheduled.delete.failed', { name })}
        </Banner>
      );
    case 'deleteUnconfirmed':
      return (
        <Banner tone="danger" role="alert" {...check}>
          {t('scheduled.delete.unconfirmed', { name })}
        </Banner>
      );
    case 'unconfirmed':
      return (
        <Banner tone="neutral" heading={name} {...check}>
          {t('scheduled.result.unconfirmed')}
        </Banner>
      );
    default:
      return (
        <Banner tone="neutral" heading={name}>
          {notice.kind === 'failed' ? notice.text : t('scheduled.pause.running')}
        </Banner>
      );
  }
}
