// One of the org's tasks, opened inside the Scheduled view. "Keep the change" approves the task as it is now; the actions
// on the task itself are the view's (`scheduled-actions.tsx`). Every text of the task is data: plain text, never markdown or a link of its own.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Banner, ConfirmBar, FactList, RunRow, ScheduledDetail, SkeletonGroup, Skeleton, type RunDetail, type RunLink } from '@ceo-of-agents/design-system';
import type { AddError, ScheduledOwnTask, ScheduledProblem, ScheduledTaskView, ScheduledTaskViewResult, ScheduledViewData } from '../shared/scheduled';
import { hasEnded } from '../shared/scheduled-rules';
import { intlLocale, t } from '../shared/strings';
import type { OrgId } from '../shared/types';
import { api } from './api';
import type { PersonAvatar } from './ds-avatar';
import { ScheduledChooseOrg, ScheduledSyncLine } from './ScheduledConnectDialog';
import { approvedText, changeRows, ownerRulesNote, reportSections, runLines, whatGroups, type ChangeRow, type RunLine } from './scheduled-detail-logic';
import { checksOnClaude, NotSavedBanner, problemActionLabel, problemNote, problemTitle, runningText, withdrawnText, type Available } from './scheduled-actions';
import { missingWords, nameOf, nextText, whenLabel, whenText } from './scheduled-logic';
import { useEscapeBack } from './use-escape-back';
import { SignInNotice } from './SignInNotice';

const RUNS_SHOWN = 10;

/** Why "Keep the change" did not happen. */
const KEEP_ERRORS: Record<AddError, string> = {
  changed: 'scheduled.keep.changed',
  closedOrg: 'scheduled.keep.closedOrg',
  recordUnread: 'scheduled.keep.recordUnread',
  readFailed: 'scheduled.keep.readFailed',
  writeFailed: 'scheduled.keep.writeFailed',
  orgRepo: 'scheduled.keep.orgRepo',
  orgNotChosen: 'scheduled.org.notChosen',
  builtIn: 'scheduled.keep.refused',
  cut: 'scheduled.keep.refused',
  noInstructions: 'scheduled.keep.refused',
  exists: 'scheduled.keep.refused',
  otherOrg: 'scheduled.keep.refused',
  badOwner: 'scheduled.keep.refused',
};

interface Props {
  orgId: OrgId;
  /** The task as the list has it: the head shows it before the read ends. */
  task: ScheduledViewData['own'][number];
  /** The list's reading is a current one: only then is there a next run. */
  current: boolean;
  account: string | null;
  owner: string;
  avatar?: PersonAvatar;
  /** Grows when the org's record changed: the task is read again. */
  version: number;
  onBack(): void;
  onOpenClaude(): void;
  /** Said politely by the view. */
  onStatus(text: string): void;
  /** A change was kept: the list is out of date. */
  onKept(): void;
  can: Available;
  /** An action on this task is under way. */
  busy: boolean;
  /** What the last action on this task left to say. */
  notice: ReactNode;
  onPause(): void;
  onResume(): void;
  /** With what a change starts from, or why only the time can be changed, and the task as read. */
  onEdit(edit: NonNullable<ScheduledTaskView['edit']>, task: ScheduledOwnTask): void;
  /** "Edit" takes the focus once it is there. */
  focusEdit: boolean;
  onEditFocused(): void;
  onDelete(): void;
  onRemove(): void;
  onWithdraw(): void;
  /** Opens the summary of a new approval of a withdrawn task. */
  onApprove(): void;
  /** "Schedule again", when it is offered. */
  onAgain?(): void;
  /** The action under way is "Run now". */
  starting: boolean;
  /** "Run now" waits for a yes: a run was in progress. */
  confirmRun: { startedAt: string; readAt: string } | null;
  onRun(): void;
  onRunAgain(seenRunning: string): void;
  onRunCancel(): void;
  /** "Try again" on a change that is not saved. */
  onSave(): void;
}

/** Mounted per task, so a late answer for another one (or another org) is dropped. */
export function ScheduledDetailView({ orgId, task: listed, current, account, owner, avatar, version, onBack, onOpenClaude, onStatus, onKept, can, busy: acting, notice, onPause, onResume, onEdit, focusEdit, onEditFocused, onDelete, onRemove, onWithdraw, onApprove, onAgain, starting, confirmRun, onRun, onRunAgain, onRunCancel, onSave }: Props) {
  const [result, setResult] = useState<ScheduledTaskViewResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** "Keep the change" asked for the choice of giving the org. */
  const [refusedChoice, setRefusedChoice] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [shownRuns, setShownRuns] = useState(RUNS_SHOWN);
  const box = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const latest = useRef(0);
  const keeping = useRef(false);
  /** What was last read whole: kept on screen while a later read fails. */
  const last = useRef<Extract<ScheduledTaskViewResult, { ok: true }> | null>(null);
  if (result?.ok) last.current = result;

  const load = async (): Promise<void> => {
    const mine = ++latest.current;
    const next = await api()
      .getScheduledTask(orgId, listed.id)
      .catch((): ScheduledTaskViewResult => ({ ok: false, reason: 'other' }));
    if (alive.current && mine === latest.current) setResult(next);
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  // Once per opening, after the first read: what the runs reported. Nothing waits for it.
  const asked = useRef(false);
  const [reading, setReading] = useState(false);
  const read = result?.ok === true;
  useEffect(() => {
    if (!read || asked.current) return;
    asked.current = true;
    setReading(true);
    void (async () => {
      try {
        await api().getScheduledReports(orgId, listed.id);
      } catch {
        // the rows stay as they are
      }
      if (alive.current) setReading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read]);

  useEscapeBack(onBack);

  const heading = () => box.current?.querySelector<HTMLElement>('h2')?.focus();

  // The bar comes after the detail, so that its focus is not taken back by the heading or by a closing menu.
  const [asking, setAsking] = useState<Props['confirmRun']>(null);
  useEffect(() => {
    const timer = setTimeout(() => setAsking(confirmRun));
    return () => clearTimeout(timer);
  }, [confirmRun]);
  /** Once the bar is gone, focus goes to "Run now", else to the heading. */
  const toRun = () =>
    setTimeout(() => {
      const button = [...(box.current?.querySelectorAll('button') ?? [])].find((b) => b.textContent === t('scheduled.runNow'));
      if (button) button.focus();
      else heading();
    });

  const keep = async (token: string) => {
    if (keeping.current) return;
    keeping.current = true;
    setBusy(true);
    setError('');
    setRefusedChoice(false);
    const written = await api()
      .keepScheduledChange(orgId, { id: listed.id, token })
      .catch(() => ({ ok: false as const, error: 'writeFailed' as const }));
    // Whatever happened, what is shown next is read again: nothing is approved without being seen.
    await load();
    keeping.current = false;
    if (!alive.current) return;
    setBusy(false);
    const said = written.ok ? t('scheduled.keep.done') : t(KEEP_ERRORS[written.error]);
    if (!written.ok) {
      // That one is said with the way to choose.
      if (written.error === 'orgNotChosen') setRefusedChoice(true);
      else setError(said);
    }
    onStatus(said);
    if (written.ok) {
      // The banner and its button are gone.
      heading();
      onKept();
    }
  };

  /** A run was not found: "Run now" asks first. */
  const [warned, setWarned] = useState(false);
  const run = () => (listed.missing ? setWarned(true) : onRun());

  const openNote = async () => {
    setError('');
    onStatus('');
    const opened = await api()
      .openScheduledNote(orgId, listed.id)
      .catch(() => false);
    if (opened || !alive.current) return;
    const said = t('scheduled.record.openFailed');
    setError(said);
    onStatus(said);
  };
  const noteLink: RunLink = { label: t('scheduled.record.open'), onClick: () => void openNote() };

  /** "Sync now", then the task is read again. A failed sync leaves the line as it was. */
  const syncing = useRef(false);
  const sync = async () => {
    if (syncing.current) return;
    syncing.current = true;
    await api()
      .sync(orgId)
      .catch(() => undefined);
    await load();
    syncing.current = false;
    // The line, with its button, may be gone.
    if (alive.current)
      setTimeout(() => {
        if (document.activeElement === document.body) heading();
      });
  };

  const now = new Date();
  const locale = intlLocale();
  const detail = result?.ok ? result.detail : last.current?.detail;
  const edit = can.edit ? detail?.edit : undefined;
  useEffect(() => {
    if (!focusEdit || !edit) return;
    // After the heading has taken the focus of a detail just opened.
    const timer = setTimeout(() => {
      [...(box.current?.querySelectorAll('button') ?? [])].find((b) => b.textContent === t('scheduled.edit'))?.focus();
      onEditFocused();
    });
    return () => clearTimeout(timer);
  }, [focusEdit, edit, onEditFocused]);
  const task = detail?.task ?? listed;
  /** Withdrawn, and on all the same: somebody turned it on outside the app. */
  const onAnyway = task.withdrawn !== undefined && task.enabled === true && can.pause;
  // A task that is off has no next run, also while the detail is being read again.
  const next = current && listed.enabled !== false && task.readAt !== null && !task.stale && !hasEnded(task, now) ? nextText(task, now, locale) : undefined;
  const changes = detail?.change ? changeRows(detail.change, now, locale) : [];
  const token = detail?.change?.token ?? null;
  const runs = detail && task.readAt !== null ? runLines(detail, now, locale) : null;
  const askChoice = refusedChoice || (changes.length > 0 && detail?.orgRepo === true && detail.orgChosen === false);
  const openClaude = { label: t('scheduled.checkOnClaude'), onClick: onOpenClaude };
  // From the list, as the row says it; it stays after the card is dismissed.
  const missing = listed.missing && missingWords(listed.name, listed.missing, now, locale);
  // The other kinds have their own banners below.
  const found = detail?.problem;
  const problem = !task.notSaved && (found?.kind === 'failed' || found?.kind === 'paused') ? found : undefined;

  return (
    <div ref={box} className="scheduled-detail">
      <ScheduledDetail
        focusHeading
        name={nameOf(task)}
        owner={{ name: owner, ...(avatar ? { avatar } : {}) }}
        ownerLine={t('scheduled.detail.owner', { owner })}
        ownerNote={ownerRulesNote(detail?.ownerRules, owner)}
        frequency={whenLabel(task, now, locale) ?? task.when ?? ''}
        nextRun={next}
        // The same id for Pause and Resume: the button stays, and so does focus on it.
        actions={[
          ...(can.pause || can.resume ? [{ id: 'toggle', label: t(can.pause ? 'scheduled.pause' : 'scheduled.resume'), onClick: can.pause ? onPause : onResume, busy: acting && !starting }] : []),
          ...(edit ? [{ id: 'edit', label: t('scheduled.edit'), onClick: acting ? undefined : () => onEdit(edit, task as ScheduledOwnTask) }] : []),
          ...(can.run ? [{ id: 'run', label: t('scheduled.runNow'), onClick: acting ? undefined : run, busy: starting }] : []),
          ...(onAgain ? [{ id: 'again', label: t('scheduled.again'), onClick: onAgain }] : []),
        ]}
        more={{
          label: t('scheduled.more'),
          items: [
            { id: 'open', label: t('scheduled.openOnClaude'), onSelect: onOpenClaude },
            ...(detail?.canWithdraw && task.withdrawn === undefined ? [{ id: 'withdraw', label: t('scheduled.withdraw.action'), disabled: acting || undefined, onSelect: onWithdraw }] : []),
            ...(can.delete ? [{ id: 'delete', label: t('scheduled.delete.action'), disabled: acting || undefined, onSelect: onDelete }] : []),
            ...(can.remove ? [{ id: 'remove', label: t('scheduled.sure.remove'), description: t('scheduled.ended.stays'), disabled: acting || undefined, onSelect: onRemove }] : []),
          ],
        }}
        problem={
          <>
            {notice}
            {task.notSaved && <NotSavedBanner name={nameOf(task)} busy={acting} onSave={onSave} />}
            {task.withdrawn !== undefined && (
              <Banner
                {...(onAnyway
                  ? {
                      actionLabel: t('scheduled.pause'),
                      onAction: onPause,
                      actionBusy: acting,
                      ...(detail?.canChange ? { secondaryLabel: t(task.canRun ? 'scheduled.reapprove.run' : 'scheduled.reapprove.approve'), onSecondary: onApprove } : {}),
                    }
                  : { tone: 'neutral' as const })}
              >
                {withdrawnText(task.withdrawn, onAnyway, now)}
              </Banner>
            )}
            {problem && <ProblemBanner problem={problem} busy={acting} starting={starting} act={{ resume: onResume, pause: onPause, run, delete: onDelete }} />}
            {asking && confirmRun && can.run && (
              <ConfirmBar
                key={asking.startedAt}
                question={runningText(asking.readAt)}
                confirmLabel={t('scheduled.runAgain')}
                cancelLabel={t('tab.closeDialog.cancel')}
                onConfirm={() => {
                  onRunAgain(asking.startedAt);
                  toRun();
                }}
                onCancel={() => {
                  onRunCancel();
                  toRun();
                }}
              />
            )}
            {warned && listed.missing && can.run && (
              <ConfirmBar
                question={t('scheduled.missing.runWarn', { when: whenText(new Date(listed.missing.first), now, locale) })}
                confirmLabel={t('scheduled.runNow')}
                cancelLabel={t('tab.closeDialog.cancel')}
                onConfirm={() => {
                  setWarned(false);
                  onRun();
                  toRun();
                }}
                onCancel={() => {
                  setWarned(false);
                  toRun();
                }}
              />
            )}
            {listed.switchedOn && (
              <Banner actionLabel={t('scheduled.delete.action')} onAction={onDelete}>
                {t('scheduled.result.switchedOn')}
              </Banner>
            )}
            {!result && !detail && (
              <SkeletonGroup label={t('scheduled.loading')}>
                <Skeleton variant="title" width="40%" />
                <Skeleton variant="line" width="70%" />
              </SkeletonGroup>
            )}
            {result && !result.ok && result.reason === 'notSignedIn' && <SignInNotice primary text={t('scheduled.notSignedIn')} onSignedIn={() => void load()} />}
            {result && !result.ok && result.reason !== 'notSignedIn' && (
              <Banner tone="neutral" actionLabel={t('scheduled.tryAgain')} onAction={() => void load()} secondaryLabel={t('scheduled.openOnClaude')} onSecondary={onOpenClaude}>
                {t('scheduled.readFailed')}
              </Banner>
            )}
            {error && (
              <Banner tone="danger" {...(checksOnClaude(error) ? { actionLabel: openClaude.label, onAction: openClaude.onClick } : {})}>
                {error}
              </Banner>
            )}
            {askChoice && (
              <Banner tone="neutral" actionLabel={t('scheduled.org.choose')} onAction={() => setChoosing(true)}>
                {t('scheduled.org.notChosen')}
              </Banner>
            )}
            {changes.length > 0 && (
              <Banner
                // "Pause" is there also when the change cannot be kept.
                {...(token
                  ? {
                      actionLabel: t('scheduled.keepChange'),
                      onAction: () => void keep(token),
                      actionBusy: busy,
                      ...(can.pause ? { secondaryLabel: t('scheduled.pause'), onSecondary: onPause, secondaryBusy: acting } : {}),
                    }
                  : can.pause
                    ? { actionLabel: t('scheduled.pause'), onAction: onPause, actionBusy: acting }
                    : {})}
                details={<FactList items={changes.map(changeFact)} />}
              >
                {t('scheduled.changedOutside')}
              </Banner>
            )}
            {missing && (
              <Banner tone="neutral" heading={missing.title} actionLabel={openClaude.label} onAction={openClaude.onClick}>
                {missing.body}
              </Banner>
            )}
            <ScheduledSyncLine unsynced={detail?.unsynced} onSync={() => void sync()} />
            {reading && (
              <p className="scheduled-line" role="status">
                {t('scheduled.report.reading')}
              </p>
            )}
          </>
        }
        runs={
          runs
            ? {
                title: t('scheduled.runs'),
                note: t('scheduled.runs.incomplete'),
                emptyLabel: task.lastRun ? undefined : t('scheduled.runs.none'),
                earlier: runs.length > shownRuns ? { label: t('scheduled.runs.earlier'), onClick: () => setShownRuns(shownRuns + RUNS_SHOWN) } : undefined,
                children: runs.slice(0, shownRuns).map((r) => (
                  <RunRow
                    key={r.id}
                    when={r.when}
                    status={{ tone: r.tone, label: r.label }}
                    externalHint={t('scheduled.opensBrowser')}
                    run={runDetail(r, openClaude, noteLink, now, locale)}
                  />
                )),
              }
            : undefined
        }
        what={
          detail
            ? {
                title: t('scheduled.what'),
                groups: whatGroups(detail, account, now, locale),
                // A date of approval would read as still standing.
                approved: task.withdrawn === undefined ? approvedText(detail.approvedOn, locale) : undefined,
                instructions: detail.instructions ? { label: t('scheduled.plan.full'), text: detail.instructions } : undefined,
              }
            : undefined
        }
      />
      {choosing && (
        <ScheduledChooseOrg
          orgId={orgId}
          onClose={() => setChoosing(false)}
          onChosen={() => {
            setChoosing(false);
            setRefusedChoice(false);
            // The button that opened it goes with the next reading.
            void load().then(() => setTimeout(heading));
          }}
        />
      )}
    </div>
  );
}

/** The warning of the task's card, with its words and actions; "Open" is where this is. */
function ProblemBanner({ problem, busy, starting, act }: { problem: ScheduledProblem; busy: boolean; starting: boolean; act: Record<NonNullable<ScheduledProblem['action']>, () => void> }) {
  const { action, runUrl } = problem;
  const full = runUrl ? { label: t('scheduled.runs.full'), onClick: () => void api().openExternal(runUrl), busy: false } : null;
  const own = action ? { label: problemActionLabel(action), onClick: act[action], busy: action === 'run' ? starting : busy && !starting } : null;
  const [first, second] = [full, own].filter((a) => a !== null);
  const title = problemTitle(problem.kind, problem);
  const note = problemNote(problem);
  return (
    <Banner
      {...(note ? { heading: title } : {})}
      {...(first ? { actionLabel: first.label, onAction: first.onClick, actionBusy: first.busy } : {})}
      {...(second ? { secondaryLabel: second.label, onSecondary: second.onClick, secondaryBusy: second.busy } : {})}
    >
      {note ?? title}
    </Banner>
  );
}

/** What opens under a run. Every text of the run is plain text. */
function runDetail(r: RunLine, openClaude: RunLink, openNote: RunLink, now: Date, locale: string): RunDetail {
  if (r.note) return { kind: 'closed', note: r.note, link: openClaude };
  const full: RunLink | undefined = r.url ? { label: t('scheduled.runs.full'), href: r.url, onClick: openRun(r.url) } : undefined;
  const said = r.recorded && (r.recorded.when ? t('scheduled.record.on', { when: r.recorded.when }) : t('scheduled.record.done'));
  // A row that does not open has one line and one link: Claude's page of the run comes before the note.
  const closed = (note?: string, link?: RunLink): RunDetail => ({ kind: 'closed', note: [note, said].filter(Boolean).join(' ') || undefined, link: link ?? (said ? openNote : undefined) });
  const { held } = r;
  if (!held) return closed(undefined, full);
  if (held.kind === 'unread') return closed(t('scheduled.report.unreadable'), full ?? openClaude);
  const opened = { heading: t('scheduled.runs.reported'), links: full ? [full] : [], ...(said ? { recorded: { text: said, link: openNote } } : {}) };
  if (held.kind === 'report') return { ...opened, kind: 'report', summary: held.report.summary, sections: reportSections(held.report, now, locale) };
  if (!held.cut) return { ...opened, kind: 'quote', text: held.text };
  // The line names a link, so there is always one. It and the record's line share the one quiet line.
  const link = full ?? openClaude;
  const cut = t('scheduled.report.cut', { link: link.label });
  return { ...opened, kind: 'quote', text: held.text, links: [link], recorded: said ? { text: `${cut} ${said}`, link: openNote } : { text: cut } };
}

/** The window opens nothing by itself: the address goes to main, which lets only claude.ai through. */
const openRun = (url: string) =>
  ((e?: { preventDefault(): void }) => {
    e?.preventDefault();
    void api().openExternal(url);
  }) as () => void;

const plain = (v: string | string[]) => <div className="scheduled-text">{Array.isArray(v) ? v.join('\n') : v}</div>;
const changeFact = (r: ChangeRow) => ({
  id: r.id,
  label: r.label,
  change: { nowLabel: t('scheduled.diff.now'), now: plain(r.now), newLabel: t('scheduled.diff.approved'), next: plain(r.approved) },
  detail: r.detail,
});
