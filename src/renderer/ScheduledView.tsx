// The Scheduled view in place of the thread: the user's cloud scheduled tasks. The design system draws it; this file reads
// the data when the view opens (and on "Check now", and from what the app already holds when the org's record changes) and
// maps `scheduledState` to the package's props. A row of the org opens its detail and offers its actions
// (`scheduled-actions.tsx`); any other only opens Claude. The view is mounted per org, so a late answer for another org or a closed view is dropped.
import { Fragment, useEffect, useRef, useState } from 'react';
import { Banner, EmptyState, LinkButton, ScheduledArea, ScheduledGroup, ScheduledRow, Select } from '@ceo-of-agents/design-system';
import { formatTime } from '../shared/format';
import type { ScheduledAddCard, ScheduledReapprovalCard, ScheduledViewData } from '../shared/scheduled';
import { outcomeOf, SCHEDULED_LIST_URL, taskPage } from '../shared/scheduled-rules';
import { t, tn } from '../shared/strings';
import type { OrgChart, OrgId } from '../shared/types';
import { api } from './api';
import { useDsAvatars, type PersonAvatar } from './ds-avatar';
import { prefersReducedMotion } from './jump-scroll';
import { availableFor, DeleteTaskDialog, NotSavedBanner, runningNow, TaskNoticeBanner, useScheduledActions, actionErrorText, WithdrawTaskDialog, type TaskNotice } from './scheduled-actions';
import { ownerSubject } from './scheduled-add';
import { SignInNotice } from './SignInNotice';
import { addReadError, ScheduledAddDialog } from './ScheduledAddDialog';
import { ScheduledDetailView } from './ScheduledDetailView';
import { ScheduledReapprove } from './ScheduledReapprove';
import { ScheduledChooseOrg } from './ScheduledConnectDialog';
import { useSectionCreate, type SectionCreate } from './scheduled-section';
import { ScheduledTimeDialog, type TimeTarget } from './ScheduledTimeDialog';
import { ScheduledForm, type FormValues } from './ScheduledForm';
import { EditNoteBanner, type EditEntry, type EditFrom, type EditView } from './scheduled-edit';
import { editValuesOf, type EditStart, type EditTarget } from './scheduled-edit-logic';
import type { ScheduledOwnTask, ScheduledTaskView } from '../shared/scheduled';
import { nameOf, scheduledState, type OtherRow, type OwnRow } from './scheduled-logic';

/** Where "Open on Claude" and "Check on Claude" go: the list, not a task's own page. */
export const CLAUDE_AI_SCHEDULED_URL = SCHEDULED_LIST_URL;
/** How many ended tasks show before "Show all". */
const ENDED_SHOWN = 3;
/** From this many tasks of the org there is a search field. */
const SEARCH_FROM = 10;

const openClaude = () => void api().openExternal(CLAUDE_AI_SCHEDULED_URL);
const openItem = () => ({ id: 'open', label: t('scheduled.openOnClaude'), onSelect: openClaude });
/** A reading that did not even reach the app: what was shown stays, as a failed reading. */
const failedReading = (old: ScheduledViewData | null): ScheduledViewData => ({ account: null, own: [], others: null, readAt: null, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, canChange: false, late: [], unrecorded: { count: 0, busy: false }, ...old, reason: 'other' });

/** `from`: not before the list is another than this one. */
type FocusOn = ({ row: string; button: string } | { ended: true } | { heading: true }) & { from?: ScheduledViewData | null };

interface Props {
  orgId: OrgId;
  cosName: string;
  /** Names and looks of who is in charge; null while the org chart is not read. */
  chart: OrgChart | null;
  onBack(): void;
  /** Who is in charge, already picked in the filter (from the org chart). */
  initialOwner?: string;
  /** A task of the org to open at once. */
  initialTask?: string;
  /** A task was read to be added: the app shows its card in a chat, the one of `inCharge` when a department. */
  onAddCard(card: ScheduledAddCard, inCharge: string): void;
  /** A task deleted from a problem card, said at the top of the list until closed; it takes no focus. */
  deletedByCard?: { id: string; name: string };
  onDeletedByCardClose?(): void;
  /** Creating a task; absent while it is switched off. */
  create?: SectionCreate;
}

export function ScheduledView({ orgId, cosName, chart, onBack, initialOwner = '', initialTask, onAddCard, deletedByCard, onDeletedByCardClose, create }: Props) {
  const [data, setData] = useState<ScheduledViewData | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState(initialOwner);
  /** The task whose detail is shown. */
  const [openId, setOpenId] = useState<string | null>(initialTask ?? null);
  /** Grows when the org's record changed. */
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [endedOpen, setEndedOpen] = useState(true);
  const [endedAll, setEndedAll] = useState(false);
  /** Null until the user opens or closes it: open while the org has no task of its own. */
  const [othersOpen, setOthersOpen] = useState<boolean | null>(null);
  /** The add-by-link dialog; null removes it at once, so focus goes to what replaces it. */
  const [adding, setAdding] = useState<{ open: boolean } | null>(null);
  /** The row being read to be added, and why the last one gave no card. */
  const [assigning, setAssigning] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<{ id: string; text: string; retry: boolean } | null>(null);
  const assignBusy = useRef(false);
  /** The task whose delete is being confirmed. */
  const [deleting, setDeleting] = useState<{ id: string; name: string; running: boolean; fromRow: boolean; other?: true } | null>(null);
  /** The task whose withdrawal is being confirmed. */
  const [withdrawing, setWithdrawing] = useState<{ id: string; name: string } | null>(null);
  /** The withdrawn task whose summary for a new approval is shown in place of its detail. */
  const [approving, setApproving] = useState<string | null>(null);
  /** The task just deleted: its banner stays until closed. */
  const [deleted, setDeleted] = useState<{ id: string; name: string; other?: true } | null>(null);
  const [editing, setEditing] = useState<(TimeTarget & { fromRow: boolean }) | null>(null);
  /** The open form of a change; `nonce` tells one opening from the next. */
  const [changing, setChanging] = useState<{ target: EditTarget; start: FormValues; rules: boolean; from: EditFrom; nonce: number } | null>(null);
  const changingNow = useRef(0);
  const opening = useRef(false);
  /** The task whose detail takes the focus on "Edit". */
  const [focusEdit, setFocusEdit] = useState<string | null>(null);
  /** The task whose "Run now" waits for a yes, beside the run in progress. */
  const [confirming, setConfirming] = useState<{ id: string; startedAt: string; readAt: string } | null>(null);
  /** Tasks whose action, started from the menu of their row, is under way: the row says so. */
  const [asking, setAsking] = useState<ReadonlySet<string>>(new Set());
  /** The task whose message, of an action started from its row, is to be brought into view. */
  const [reveal, setReveal] = useState<string | null>(null);
  /** Where focus goes once the list shows the outcome of an action. */
  const [focusOn, setFocusOn] = useState<FocusOn | null>(null);
  const deletedBanner = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reading = useRef(false);
  const alive = useRef(true);
  /** What `data` was last set to: a reading that fails starts from it. */
  const last = useRef<ScheduledViewData | null>(null);
  /** The newest request of each kind: an older answer never replaces a newer one. */
  const latest = useRef({ read: 0, stored: 0 });
  /** The record changed during a reading: look again when it ends. */
  const again = useRef(false);

  /** What the app already holds, with the record as it is now. Starts no process. */
  const readStored = (): Promise<void> => {
    if (reading.current) {
      again.current = true;
      return Promise.resolve();
    }
    if (last.current?.reason === 'notSignedIn' || last.current?.reason === 'unavailable') return Promise.resolve();
    const { read: after } = latest.current;
    const mine = ++latest.current.stored;
    return api()
      .getScheduledStored(orgId)
      .then((next) => {
        if (!alive.current || after !== latest.current.read || mine !== latest.current.stored) return;
        setData((last.current = next));
      })
      .catch(() => undefined);
  };

  const actions = useScheduledActions({
    orgId,
    alive,
    refresh: async () => {
      await readStored();
      // The opened task is read again too.
      if (alive.current) setVersion((n) => n + 1);
    },
    say: setStatus,
    onChanged: (id) => setOpenId(id),
    onDeleted: (id, name, other) => {
      setOpenId(null);
      onDeletedByCardClose?.();
      setDeleted({ id, name, other });
    },
    onRemoved: (id) => {
      setOpenId(null);
      // The next row, else the heading above: the one of Ended while it has rows.
      const list = endedBefore.current;
      const at = list.indexOf(id);
      const next = list[at + 1];
      setFocusOn(next ? { row: next, button: '.ds-scheduled-row__main' } : list.length > 1 ? { ended: true } : { heading: true });
    },
  });
  /** The task whose refusal asked for the choice to share the org, while it is being made. */
  const [choosing, setChoosing] = useState<string | null>(null);
  /** After the choice the banner goes; nothing is resumed or run by itself. */
  const chosen = (id: string) => {
    setChoosing(null);
    actions.forget(id);
    setVersion((n) => n + 1);
    // The button that opened the dialog went with the banner.
    setTimeout(() => {
      if (document.activeElement !== document.body) return;
      const area = heading.current?.closest('.ds-scheduled');
      (area?.querySelector<HTMLElement>(`.scheduled-detail h2, [data-row="${rowKey(id)}"] .ds-scheduled-row__main`) ?? heading.current)?.focus();
    });
  };
  useEffect(() => {
    for (const task of data?.own ?? []) if (task.runAttempt === 'found') actions.runFound(task.id);
    // When a reading brings new tasks, not when a notice is set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  /** The ended rows as they were when "Remove from this list" was pressed. */
  const endedBefore = useRef<string[]>([]);
  /** Stands for a task in the page, to give a row the focus: the id itself is never put there. */
  const rowKeys = useRef(new Map<string, string>());
  const rowKey = (id: string): string => rowKeys.current.get(id) ?? rowKeys.current.set(id, `row-${rowKeys.current.size}`).get(id)!;

  const read = (force: boolean) => {
    if (reading.current) return;
    reading.current = true;
    if (force) actions.clear();
    latest.current.read++;
    setBusy(true);
    setStatus('');
    // Known before `finally` announces it: React may run a state updater later than that.
    let answer: ScheduledViewData | null = null;
    const show = (next: ScheduledViewData) => {
      answer = last.current = next;
      if (alive.current) setData(next);
    };
    api()
      .getScheduled(orgId, force)
      .then(show)
      .catch(() => show(failedReading(last.current)))
      .finally(() => {
        reading.current = false;
        if (!alive.current) return;
        setBusy(false);
        if (again.current) {
          again.current = false;
          readStored();
        }
        if (!force) return;
        const done = scheduledState(answer, new Date());
        setStatus(done.kind === 'failed' ? done.title! : answer?.readAt ? t('scheduled.checkedAt', { time: formatTime(new Date(answer.readAt)) }) : '');
      });
  };

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    read(false);
    const off = api().onEvent((e) => {
      if (e.type !== 'scheduled' || e.orgId !== orgId) return;
      setVersion((n) => n + 1);
      readStored();
    });
    return () => {
      alive.current = false;
      off();
    };
    // Once per opening: the view is mounted per org.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** "Try again" on the results not recorded is under way: the banner stays as it was, with its button, until it ends. */
  const [retried, setRetried] = useState<number | null>(null);
  const retrying = useRef(false);
  const waitingText = (count: number) => t(count === 1 ? 'scheduled.record.waitingOne' : 'scheduled.record.waitingMany', { count });
  const record = async (count: number) => {
    if (retrying.current) return;
    retrying.current = true;
    setRetried(count);
    setStatus('');
    const done = await api()
      .recordScheduledResults(orgId)
      .catch(() => false);
    await readStored();
    retrying.current = false;
    if (!alive.current) return;
    setRetried(null);
    if (!done) return setStatus(waitingText(last.current?.unrecorded.count || count));
    // The button goes with the banner.
    setTimeout(() => {
      if (document.activeElement === document.body) heading.current?.focus();
    });
  };

  const state = scheduledState(data, new Date());
  const unrecorded = retried ?? data?.unrecorded.count ?? 0;
  const shown = state.kind === 'list' || state.kind === 'empty' || state.kind === 'failed' ? state : null;

  // Who is in charge: a department of the chart, else the chief of staff.
  const departmentOf = (id: string) => chart?.departments.find((d) => d.id === id);
  const ownerName = (id: string) => departmentOf(id)?.displayName ?? cosName;
  // The owner the view was opened with (a clock, "Show all") is listed also when it has no task, or is the only one.
  const owners = [...new Set([...(data?.own.map((x) => x.owner) ?? []), ...(initialOwner ? [initialOwner] : [])])];
  const subjects = chart ? owners.map((id) => ownerSubject(id, chart, cosName)) : [];
  const avatars: Record<string, PersonAvatar> = useDsAvatars(orgId, subjects);

  const total = data?.own.length ?? 0;
  const filterShown = owners.length > 1 || !!initialOwner;
  const inCharge = filterShown && owners.includes(owner) ? owner : '';
  const searched = total >= SEARCH_FROM ? query.trim().toLowerCase() : '';
  const matching = (rows: OwnRow[]) => rows.filter((r) => (!inCharge || r.owner === inCharge) && (!searched || nameOf(r).toLowerCase().includes(searched)));
  const on = matching(shown?.groups.on ?? []);
  const paused = matching(shown?.groups.paused ?? []);
  const ended = matching(shown?.groups.ended ?? []);
  const unread = matching(shown?.unread ?? []);
  // Nothing of this owner's: said only on a good reading of a whole record, never for one that failed or was not read.
  const ownerEmpty =
    !!inCharge && !data?.recordUnread && (shown?.kind === 'list' || shown?.kind === 'empty') && ![shown.groups.on, shown.groups.paused, shown.groups.ended, shown.unread].some((rows) => rows.some((r) => r.owner === inCharge));
  const others = shown?.others ?? [];
  const showOthers = othersOpen ?? total === 0;

  const edits = create?.plans.edits;
  const openForm = (target: EditTarget, from: EditFrom, held?: { values: FormValues; rules: boolean } | null) => {
    const draft = held === undefined ? edits!.draft(orgId, target) : held;
    setChanging({ target, start: draft?.values ?? editValuesOf(target), rules: !!draft?.rules, from, nonce: ++changingNow.current });
  };
  const closeForm = () => {
    changingNow.current++;
    setChanging(null);
  };
  const editView: EditView = {
    say: (text) => alive.current && setStatus(text),
    refresh: async () => {
      if (!alive.current) return;
      await readStored();
      if (alive.current) setVersion((n) => n + 1);
    },
    // The form goes in the same frame as the summary comes, so that the card keeps the focus it is given.
    show: () => {
      closeForm();
      create!.plans.showSection(orgId);
    },
    raise: actions.raise,
    open: (id) => {
      closeForm();
      create!.plans.leaveSection(orgId);
      setOpenId(id);
    },
    openClaude,
  };
  const creation = useSectionCreate({
    create,
    orgId,
    cosName,
    chart,
    data,
    shown: shown?.kind ?? null,
    ownerEmpty: ownerEmpty ? { id: inCharge, name: ownerName(inCharge) } : undefined,
    alive,
    say: setStatus,
    onOpenClaude: openClaude,
    readStored,
    onGone: () => setFocusOn({ heading: true }),
    editView,
    onEditChange: (entry: EditEntry) => openForm(entry.target, entry.from, { values: entry.values, rules: !!(entry.card.changes.rules || entry.card.changes.tools) }),
    // Back to where the change was started.
    onEditDropped: (entry: EditEntry) => {
      create!.plans.leaveSection(orgId);
      if (entry.from === 'detail') {
        setOpenId(entry.target.id);
        setFocusEdit(entry.target.id);
      } else setFocusOn({ row: entry.target.id, button: '.ds-scheduled-row__actions button' });
    },
  });
  // Summaries take the place of an opened task.
  useEffect(() => {
    if (creation.showing) setOpenId(null);
  }, [creation.showing]);

  const assign = async (id: string) => {
    // Not while another is read, nor while this one is being deleted.
    if (assignBusy.current || actions.busy.has(id)) return;
    assignBusy.current = true;
    setAssigning(id);
    setAssignError(null);
    setStatus(t('scheduled.add.reading'));
    const answer = await api()
      .readScheduledForAdd(orgId, { id })
      .catch(() => ({ kind: 'failed' as const, reason: 'other' as const }));
    assignBusy.current = false;
    if (!alive.current) return;
    setAssigning(null);
    const failed = addReadError(answer);
    const why = failed ? ('field' in failed ? failed.field : failed.dialog) : '';
    setStatus(why);
    if (answer.kind === 'card') onAddCard(answer.card, inCharge);
    else if (answer.kind === 'own') setOpenId(answer.id);
    else setAssignError({ id, text: why, retry: answer.kind === 'failed' });
  };

  const opened = shown ? data?.own.find((x) => x.id === openId) : undefined;
  // A task that left the list takes its detail with it.
  useEffect(() => {
    if (openId && data && !data.own.some((x) => x.id === openId)) setOpenId(null);
  }, [openId, data]);
  // Back from a detail whose row is no longer there to take the focus.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !opened && document.activeElement === document.body) heading.current?.focus();
    wasOpen.current = !!opened;
  }, [opened]);

  useEffect(() => {
    if (!focusOn || (focusOn.from !== undefined && focusOn.from === data)) return;
    const active = document.activeElement;
    // Only when the focused thing is gone, or about to be.
    if (!active || active === document.body || active.closest('[inert]')) {
      const list = heading.current?.closest('.ds-scheduled');
      const target =
        'row' in focusOn
          ? list?.querySelector<HTMLElement>(`[data-row="${rowKey(focusOn.row)}"]:not([inert]) ${focusOn.button}`)
          : 'ended' in focusOn
            ? list?.querySelector<HTMLElement>('[data-group="ended"] .ds-scheduled-group__toggle')
            : heading.current;
      (target ?? heading.current)?.focus();
    }
    setFocusOn(null);
  }, [focusOn, data]);
  // The row of the deleted task is gone: focus goes to the banner that says so.
  useEffect(() => {
    if (deleted !== null) deletedBanner.current?.focus();
  }, [deleted]);

  /** A run in progress is confirmed first, in the detail; `seen`: the start of the one the yes is for. */
  const runTask = async (task: OwnRow['task'], seen?: string) => {
    const { id, lastRun, readAt } = task;
    // Run only through a new approval.
    if (task.withdrawn !== undefined) return approveFor(id);
    const ask = (startedAt: string, at: string) => {
      setOpenId(id);
      setConfirming({ id, startedAt, readAt: at });
    };
    setConfirming(null);
    if (seen === undefined && runningNow(task) && lastRun?.startedAt !== undefined && readAt !== null) return ask(lastRun.startedAt, readAt);
    const result = await actions.run(task, seen, true);
    if (result && !result.ok && result.reason === 'running' && result.inProgress?.startedAt !== undefined) ask(result.inProgress.startedAt, result.inProgress.readAt);
  };
  /** Resume or "Run now" of a withdrawn task: the summary of a new approval, never the action itself. */
  const approveFor = (id: string) => {
    setStatus('');
    setOpenId(id);
    setApproving(id);
  };
  useEffect(() => {
    if (approving !== null && approving !== openId) setApproving(null);
  }, [openId, approving]);
  const approve = async (task: OwnRow['task'], card: ScheduledReapprovalCard) => {
    const result = await actions.reapprove(task, card);
    // The task changed: the summary stays and is made again.
    if (!result || !alive.current || result.reason === 'changedSince') return result;
    setApproving(null);
    // Approved, and a run was in progress: the detail asks.
    if (!result.ok && result.reason === 'running' && result.inProgress?.startedAt !== undefined) setConfirming({ id: task.id, startedAt: result.inProgress.startedAt, readAt: result.inProgress.readAt });
    return result;
  };
  const confirmWithdraw = async () => {
    if (!withdrawing) return;
    if ((await actions.withdraw(withdrawing)) && alive.current) setWithdrawing(null);
  };
  // The question goes with the detail it is asked in.
  useEffect(() => {
    if (confirming && confirming.id !== openId) setConfirming(null);
  }, [openId, confirming]);

  /** An action started from the menu of a row: the row says it is under way, then its message is shown. */
  const asRow = async <T,>(id: string, act: () => Promise<T>): Promise<T> => {
    setAsking((ids) => new Set(ids).add(id));
    try {
      return await act();
    } finally {
      setAsking((ids) => new Set([...ids].filter((x) => x !== id)));
      setReveal(id);
    }
  };
  // An effect, so it comes after a closing dialog has given the focus back, which would scroll away from the message.
  useEffect(() => {
    if (reveal === null) return;
    const message = heading.current?.closest('.ds-scheduled')?.querySelector<HTMLElement>(`[data-notice="${rowKey(reveal)}"]`);
    message?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
    setReveal(null);
  }, [reveal]);

  const askDelete = (task: OwnRow['task'], fromRow = false) => setDeleting({ id: task.id, name: nameOf(task), running: runningNow(task), fromRow });
  /** "Edit": the whole form, or only the time with why. */
  const editTask = (task: ScheduledOwnTask, edit: NonNullable<ScheduledTaskView['edit']>, from: EditFrom) => {
    const facts = { id: task.id, cron: task.cron, once: task.once, form: task.time?.form ?? null };
    edits!.forgetNote(orgId, task.id);
    if (edit.ok) openForm({ ...facts, name: nameOf(task), edit: edit as EditStart }, from);
    else setEditing({ ...facts, name: nameOf(task), why: edit.why, fromRow: from === 'row' });
  };
  /** A row does not hold what a change starts from: the task is read. */
  const editRow = async (task: OwnRow['task']) => {
    if (opening.current) return;
    opening.current = true;
    const read = await api()
      .getScheduledTask(orgId, task.id)
      .catch(() => null);
    opening.current = false;
    if (!alive.current) return;
    if (!read?.ok) return actions.fail(task.id, nameOf(task), 'readFailed');
    if (read.detail.edit) editTask(read.detail.task, read.detail.edit, 'row');
    // It cannot be changed any more: the list says why.
    else await readStored();
  };
  const confirmDelete = async () => {
    if (!deleting) return;
    const { id, name, fromRow, other } = deleting;
    setDeleted(null);
    const remove = async () => {
      if ((await actions.remove(id, name, other)) && alive.current) setDeleting(null);
    };
    await (fromRow ? asRow(id, remove) : remove());
  };
  /** From the list, the row may move to another group: focus follows it. */
  const follow = (id: string) => setFocusOn({ row: id, button: '.ds-scheduled-row__actions button', from: data });
  const removeEnded = (task: OwnRow['task']) => {
    endedBefore.current = ended.map((r) => r.id);
    return actions.dismiss(task);
  };

  const available = (task: OwnRow['task']) => {
    const can = availableFor(task, data?.canChange ?? false, new Date());
    // Changing is there where creating is.
    return { ...can, edit: can.edit && !!create };
  };
  const rowMenu = (r: OwnRow) => {
    const can = available(r.task);
    const disabled = actions.busy.has(r.id) || undefined;
    const open = () => {
      setStatus('');
      setOpenId(r.id);
    };
    if (can.remove)
      return {
        label: t('scheduled.more'),
        items: [
          { id: 'detail', label: t('scheduled.wait.open'), onSelect: open },
          openItem(),
          // "Remove from this list" asks nothing of Claude, so the row does not say it does; only a refusal is shown.
          { id: 'remove', label: t('scheduled.sure.remove'), description: t('scheduled.ended.stays'), disabled, onSelect: () => void removeEnded(r.task).then(() => setReveal(r.id)) },
        ],
      };
    const toggle = (to: 'pause' | 'resume') => ({
      id: 'toggle',
      label: t(`scheduled.${to}`),
      disabled,
      onSelect: () => {
        if (to === 'resume' && r.task.withdrawn !== undefined) return approveFor(r.id);
        follow(r.id);
        void asRow(r.id, () => actions[to](r.task));
      },
    });
    return {
      label: t('scheduled.more'),
      items: [
        ...(can.pause ? [toggle('pause')] : []),
        ...(can.resume ? [toggle('resume')] : []),
        ...(can.edit ? [{ id: 'edit', label: t('scheduled.edit'), disabled, onSelect: () => void asRow(r.id, () => editRow(r.task)) }] : []),
        ...(can.run ? [{ id: 'run', label: t('scheduled.runNow'), disabled, onSelect: () => (r.task.withdrawn !== undefined ? approveFor(r.id) : void asRow(r.id, () => runTask(r.task))) }] : []),
        ...(can.delete ? [{ id: 'delete', label: t('scheduled.delete.action'), disabled, onSelect: () => askDelete(r.task, true) }] : []),
        openItem(),
      ],
    };
  };
  const withAgain = (task: OwnRow['task'], menu: ReturnType<typeof rowMenu>) => {
    const again = creation.againFor(task);
    return again ? { ...menu, items: [{ id: 'again', label: t('scheduled.again'), onSelect: again }, ...menu.items] } : menu;
  };
  const ownRow = (r: OwnRow) => {
    const result = actions.notices[r.id]?.kind === 'unconfirmed' ? { tone: 'unknown' as const, text: t('scheduled.result.unconfirmed') } : r.result;
    // While Claude is asked, plain words take the place of the mark.
    const working = asking.has(r.id) ? t('scheduled.action.busy') : undefined;
    return (
      <ScheduledRow
        key={r.id}
        data-row={rowKey(r.id)}
        name={nameOf(r)}
        onOpen={() => {
          setStatus('');
          setOpenId(r.id);
        }}
        openLabel={[nameOf(r), t('scheduled.detail.owner', { owner: ownerName(r.owner) }), r.frequency, r.next, working ?? result?.text].filter(Boolean).join(', ')}
        frequency={r.frequency}
        nextRun={r.next}
        status={result && !working && !('plain' in result) ? { tone: result.tone, label: result.text } : undefined}
        statusText={working ?? (result && 'plain' in result ? result.text : undefined)}
        avatar={avatars[r.owner]}
        more={withAgain(r.task, rowMenu(r))}
      />
    );
  };
  const retryDelete = (id: string, notice: TaskNotice) => {
    const other = notice.kind === 'deleteFailed' ? notice.other : undefined;
    const again = () => actions.remove(id, notice.name, other);
    void (other ? asRow(id, again) : again());
  };
  const changeNotes = edits?.notes(orgId) ?? {};
  const noticeOf = (id: string) => {
    const notice = actions.notices[id];
    const alarm = actions.alarms[id];
    const changed = Object.hasOwn(changeNotes, id) ? changeNotes[id] : undefined;
    if (!notice && !alarm && !changed) return null;
    return (
      <Fragment key={id}>
        {alarm && (
          <Banner data-notice={rowKey(id)} tone="danger" role="alert" heading={alarm.name} actionLabel={t('scheduled.checkOnClaude')} onAction={openClaude} secondaryLabel={t('scheduled.delete.close')} onSecondary={() => actions.dismissAlarm(id)}>
            {actionErrorText(alarm.reason)}
          </Banner>
        )}
        {changed && <EditNoteBanner noticeKey={rowKey(id)} id={id} note={changed} view={editView} onClose={() => edits!.forgetNote(orgId, id)} />}
        {notice && <TaskNoticeBanner noticeKey={rowKey(id)} notice={notice} busy={actions.busy.has(id)} onRetry={() => retryDelete(id, notice)} onCheck={openClaude} onChoose={() => setChoosing(id)} />}
      </Fragment>
    );
  };
  const noticed = [...new Set([...Object.keys(actions.alarms), ...Object.keys(actions.notices), ...Object.keys(changeNotes)])];
  const unsaved = opened ? [] : (data?.own.filter((x) => x.notSaved) ?? []);
  const gone = deleted ?? deletedByCard ?? null;
  const otherMenu = (r: OtherRow) => ({
    label: t('scheduled.more'),
    items: [
      // With the org's record not read whole, it may be one of the org's.
      ...(data?.recordUnread
        ? []
        : [
            {
              id: 'delete',
              label: t('scheduled.delete.action'),
              disabled: actions.busy.has(r.id) || assigning === r.id || undefined,
              onSelect: () => setDeleting({ id: r.id, name: nameOf(r), running: outcomeOf(r.task.lastRun?.status) === 'running', fromRow: true, other: true }),
            },
          ]),
      openItem(),
    ],
  });
  const otherRow = (r: OtherRow) => {
    const reading = assigning === r.id;
    const working = asking.has(r.id) ? t('scheduled.action.busy') : undefined;
    // Later runs not confirmed carries the mark of what is not known; a plain last run is a plain line.
    const status = !working && r.laterMissing ? { tone: 'unknown' as const, label: r.lastRun! } : undefined;
    return (
      <ScheduledRow
        key={r.id}
        data-row={rowKey(r.id)}
        name={nameOf(r)}
        frequency={r.frequency}
        nextRun={r.next}
        status={status}
        statusText={working}
        lastRunText={working || r.laterMissing ? undefined : r.lastRun}
        assign={
          data?.canAdd && !r.byClaude
            ? {
                label: reading ? t('scheduled.add.reading') : t('scheduled.assign'),
                // The name starts with the word on the button.
                ariaLabel: reading ? [t('scheduled.add.reading'), nameOf(r)].join(', ') : t('scheduled.assign.name', { name: nameOf(r) }),
                onClick: () => void assign(r.id),
                busy: reading,
                // One task is read at a time: every Assign waits, and keeps its focus.
                disabled: assigning !== null || actions.busy.has(r.id),
              }
            : undefined
        }
        {...(r.byClaude
          ? { chip: t('scheduled.madeByClaude'), link: { label: t('scheduled.openOnClaude'), hint: t('scheduled.opensBrowser'), onClick: openClaude } }
          : { more: otherMenu(r) })}
      />
    );
  };

  const answered = state.kind === 'notSignedIn' || state.kind === 'unavailable' ? state : null;
  const checkedText = state.kind === 'failed' ? state.checked : shown && data?.readAt ? t('scheduled.checkedAt', { time: formatTime(new Date(data.readAt)) }) : undefined;

  return (
    <>
      <ScheduledArea
        label={t('scheduled.title')}
        title={t('scheduled.title')}
        headingRef={heading}
        backLabel={creation.detail || opened ? t('scheduled.backToList') : t('scheduled.back')}
        onBack={creation.detail ? creation.back : opened ? () => setOpenId(null) : onBack}
        newMenu={creation.newMenu}
        detail={
          creation.detail ? (
            creation.detail
          ) : opened && approving === opened.id && opened.withdrawn !== undefined ? (
            <ScheduledReapprove
              key={opened.id}
              orgId={orgId}
              task={opened}
              owner={ownerName(opened.owner)}
              avatar={avatars[opened.owner]}
              busy={actions.busy.has(opened.id)}
              onApprove={(card) => approve(opened, card)}
              onClose={() => setApproving(null)}
              onOpenClaude={openClaude}
            />
          ) : opened ? (
            <ScheduledDetailView
              key={opened.id}
              orgId={orgId}
              task={opened}
              onAgain={creation.againFor(opened)}
              current={state.kind !== 'failed'}
              account={data?.account ?? null}
              owner={ownerName(opened.owner)}
              avatar={avatars[opened.owner]}
              version={version}
              onBack={() => setOpenId(null)}
              onOpenClaude={openClaude}
              onStatus={setStatus}
              onKept={() => void readStored()}
              can={available(opened)}
              busy={actions.busy.has(opened.id)}
              notice={noticeOf(opened.id)}
              onPause={() => void actions.pause(opened)}
              onResume={() => (opened.withdrawn !== undefined ? approveFor(opened.id) : void actions.resume(opened))}
              onApprove={() => approveFor(opened.id)}
              onWithdraw={() => setWithdrawing({ id: opened.id, name: nameOf(opened) })}
              onEdit={(edit, task) => editTask(task, edit, 'detail')}
              focusEdit={focusEdit === opened.id}
              onEditFocused={() => setFocusEdit(null)}
              starting={actions.starting.has(opened.id)}
              confirmRun={confirming?.id === opened.id ? confirming : null}
              onRun={() => void runTask(opened)}
              onRunAgain={(seen) => void runTask(opened, seen)}
              onRunCancel={() => setConfirming(null)}
              onSave={() => void actions.save(opened.id)}
              onDelete={() => askDelete(opened)}
              onRemove={() => void removeEnded(opened)}
            />
          ) : undefined
        }
        accountLine={shown && data?.account ? t('scheduled.account', { email: data.account }) : undefined}
        filter={
          shown && filterShown ? (
            <Select size="sm" aria-label={t('scheduled.filter.name')} value={inCharge} onChange={(e) => setOwner(e.target.value)}>
              <option value="">{t('scheduled.filter.all')}</option>
              {owners.map((id) => (
                <option key={id} value={id}>
                  {ownerName(id)}
                </option>
              ))}
            </Select>
          ) : undefined
        }
        checkedText={checkedText}
        refresh={shown ? { label: t('scheduled.refresh'), onClick: () => read(true), busy } : undefined}
        checksNote={answered ? undefined : t('scheduled.checksOnOpen')}
        notes={
          answered
            ? undefined
            : [
                t('scheduled.runBy'),
                ...(shown && data?.unreadable
                  ? [
                      <>
                        {tn('scheduled.unread', data.unreadable)}{' '}
                        <LinkButton aria-label={`${t('scheduled.openOnClaude')}, ${t('scheduled.opensBrowser')}`} onClick={openClaude}>
                          {t('scheduled.openOnClaude')}
                        </LinkButton>
                      </>,
                    ]
                  : []),
                t('scheduled.other.explain'),
              ]
        }
        notices={
          shown && (gone !== null || unsaved.length > 0 || noticed.length > 0 || state.kind === 'failed' || shown.notices.length > 0 || unrecorded > 0 || data?.recordUnread || data?.otherAccount || assignError || creation.hasNotices) ? (
            <>
              {gone !== null && (
                <Banner
                  ref={deletedBanner}
                  tabIndex={-1}
                  tone="neutral"
                  actionLabel={t('scheduled.delete.removeCopy')}
                  onAction={() => void api().openExternal(taskPage(gone.id))}
                  secondaryLabel={t('scheduled.delete.close')}
                  onSecondary={() => {
                    setDeleted(null);
                    onDeletedByCardClose?.();
                    heading.current?.focus();
                  }}
                >
                  {t(deleted?.other ? 'scheduled.delete.other.done' : 'scheduled.delete.done', { name: gone.name })}
                </Banner>
              )}
              {unsaved.map((x) => (
                <NotSavedBanner key={x.id} noticeKey={rowKey(x.id)} name={nameOf(x)} busy={actions.busy.has(x.id)} onSave={() => void actions.save(x.id)} />
              ))}
              {!opened && noticed.map(noticeOf)}
              {state.kind === 'failed' && (
                <Banner tone="neutral" actionLabel={t('scheduled.tryAgain')} onAction={() => read(true)} actionBusy={busy} secondaryLabel={t('scheduled.openOnClaude')} onSecondary={openClaude}>
                  {state.title}
                </Banner>
              )}
              {assignError && (
                <Banner tone="neutral" {...(assignError.retry ? { actionLabel: t('scheduled.tryAgain'), onAction: () => void assign(assignError.id), actionBusy: assigning !== null } : {})}>
                  {assignError.text}
                </Banner>
              )}
              {unrecorded > 0 && (
                // A closed org records nothing: no button there.
                <Banner tone="neutral" {...(data?.canChange ? { actionLabel: t('scheduled.tryAgain'), onAction: () => void record(unrecorded), actionBusy: retried !== null || data.unrecorded.busy } : {})}>
                  {waitingText(unrecorded)}
                </Banner>
              )}
              {creation.notices}
              {data?.recordUnread && <Banner tone="neutral">{t('scheduled.recordUnread')}</Banner>}
              {data?.otherAccount && <Banner tone="neutral">{t('scheduled.otherAccount')}</Banner>}
              {shown.notices.map((notice, i) => (
                <Banner key={i} tone="neutral">
                  {notice}
                </Banner>
              ))}
            </>
          ) : undefined
        }
        search={total >= SEARCH_FROM && shown ? { label: t('scheduled.search'), value: query, onChange: setQuery } : undefined}
        loading={state.kind === 'loading' ? { label: t('scheduled.loading') } : undefined}
        empty={ownerEmpty ? creation.empty(t('scheduled.empty.owner', { owner: ownerName(inCharge) })) : state.kind === 'empty' ? creation.empty(state.title!) : undefined}
        footer={shown && data?.canAdd ? { text: t('scheduled.elsewhere'), linkLabel: t('scheduled.elsewhere.add'), onClick: () => setAdding({ open: true }) } : undefined}
        status={status}
      >
        {state.kind === 'notSignedIn' ? (
          <SignInNotice primary text={state.title} onSignedIn={() => read(true)} />
        ) : (
          answered && <EmptyState variant="error" headingLevel={3} title={answered.title} />
        )}
        {searched && !ownerEmpty && on.length + paused.length + ended.length + unread.length === 0 ? <p className="scheduled-none">{t('scheduled.search.none')}</p> : null}
        {on.length > 0 && <ScheduledGroup label={t('scheduled.group.on')}>{on.map(ownRow)}</ScheduledGroup>}
        {paused.length > 0 && <ScheduledGroup label={t('scheduled.group.paused')}>{paused.map(ownRow)}</ScheduledGroup>}
        {ended.length > 0 && (
          <ScheduledGroup
            data-group="ended"
            label={t('scheduled.group.ended')}
            open={endedOpen}
            onToggle={() => setEndedOpen(!endedOpen)}
            showAll={!endedAll && ended.length > ENDED_SHOWN ? { label: t('scheduled.showAll'), onClick: () => setEndedAll(true) } : undefined}
          >
            {(endedAll ? ended : ended.slice(0, ENDED_SHOWN)).map(ownRow)}
          </ScheduledGroup>
        )}
        {/* Known from the org's record only: no group says whether they are on, so they have no heading. */}
        {unread.length > 0 && (
          <ul className="scheduled-unread" aria-label={t('scheduled.title')}>
            {unread.map(ownRow)}
          </ul>
        )}
        {others.length > 0 && (
          <ScheduledGroup label={t('scheduled.group.other')} count={showOthers ? undefined : others.length} open={showOthers} onToggle={() => setOthersOpen(!showOthers)}>
            {others.map(otherRow)}
          </ScheduledGroup>
        )}
        {shown &&
          data?.otherOrgs.map(({ org, count }) => (
            <p key={org} className="scheduled-line">
              {tn('scheduled.otherOrg', count, { org })}
            </p>
          ))}
      </ScheduledArea>
      {editing && (
        <ScheduledTimeDialog
          key={editing.id}
          target={editing}
          onSave={(schedule) => {
            const save = () => actions.setTime(editing.id, editing.name, schedule, { ...(editing.cron === undefined ? {} : { cron: editing.cron }), ...(editing.once === undefined ? {} : { once: editing.once }) });
            return editing.fromRow ? asRow(editing.id, save) : save();
          }}
          onClose={() => setEditing(null)}
          onOpenClaude={openClaude}
        />
      )}
      {changing && (
        <ScheduledForm
          key={changing.nonce}
          orgId={orgId}
          cosName={cosName}
          chart={chart}
          start={changing.start}
          onChange={(values) => edits!.typed(orgId, changing.target, values, changing.rules)}
          onClose={closeForm}
          edit={{
            target: changing.target,
            rules: changing.rules,
            send: async (input, summary) => {
              const { nonce, target, from } = changing;
              const values = edits!.draft(orgId, target)?.values ?? changing.start;
              const answer = await edits!.send(orgId, target, values, input, summary, from, () => alive.current && changingNow.current === nonce, editView);
              if (answer.kind === 'closed' && changingNow.current === nonce) closeForm();
              return answer;
            },
          }}
        />
      )}
      {/* Taken out of the tree when done, so that focus can go to the banner. */}
      {deleting && (
        <DeleteTaskDialog name={deleting.name} running={deleting.running} other={deleting.other} busy={actions.busy.has(deleting.id)} onConfirm={() => void confirmDelete()} onCancel={() => setDeleting(null)} />
      )}
      {withdrawing && <WithdrawTaskDialog name={withdrawing.name} busy={actions.busy.has(withdrawing.id)} onConfirm={() => void confirmWithdraw()} onCancel={() => setWithdrawing(null)} />}
      {choosing !== null && <ScheduledChooseOrg orgId={orgId} onClose={() => setChoosing(null)} onChosen={() => chosen(choosing)} />}
      {adding && (
        <ScheduledAddDialog
          orgId={orgId}
          open={adding.open}
          onClose={() => setAdding({ open: false })}
          onOwn={(id) => {
            setAdding(null);
            setOpenId(id);
          }}
          onCard={(card) => {
            setAdding(null);
            onAddCard(card, inCharge);
          }}
        />
      )}
    </>
  );
}
