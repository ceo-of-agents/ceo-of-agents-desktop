// One of the org's tasks, opened inside the Scheduled view. "Keep the change" approves the task as it is now; the actions
// on the task itself are the view's (`scheduled-actions.tsx`). Every text of the task is data: plain text, never markdown or a link of its own.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Banner, FactList, RunRow, ScheduledDetail, SkeletonGroup, Skeleton } from '@ceo-of-agents/design-system';
import type { AddError, ScheduledTaskViewResult, ScheduledViewData } from '../shared/scheduled';
import { hasEnded } from '../shared/scheduled-rules';
import { intlLocale, t } from '../shared/strings';
import type { OrgId } from '../shared/types';
import { api } from './api';
import type { PersonAvatar } from './ds-avatar';
import { approvedText, changeRows, runLines, whatGroups, type ChangeRow } from './scheduled-detail-logic';
import type { Available } from './scheduled-actions';
import { laterRunsMissing, nameOf, nextText, staleText, whenLabel } from './scheduled-logic';

const RUNS_SHOWN = 10;

/** Why "Keep the change" did not happen. */
const KEEP_ERRORS: Record<AddError, string> = {
  changed: 'scheduled.keep.changed',
  closedOrg: 'scheduled.keep.closedOrg',
  recordUnread: 'scheduled.keep.recordUnread',
  readFailed: 'scheduled.keep.readFailed',
  writeFailed: 'scheduled.keep.writeFailed',
  orgRepo: 'scheduled.keep.orgRepo',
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
  onEdit(): void;
  onDelete(): void;
  onRemove(): void;
}

/** Mounted per task, so a late answer for another one (or another org) is dropped. */
export function ScheduledDetailView({ orgId, task: listed, current, account, owner, avatar, version, onBack, onOpenClaude, onStatus, onKept, can, busy: acting, notice, onPause, onResume, onEdit, onDelete, onRemove }: Props) {
  const [result, setResult] = useState<ScheduledTaskViewResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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

  // Escape goes back to the list. A menu or dialog stops it before the document; the view's own listener is on the window.
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as Element).closest?.('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      e.preventDefault();
      back.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const heading = () => box.current?.querySelector<HTMLElement>('h2')?.focus();

  const keep = async (token: string) => {
    if (keeping.current) return;
    keeping.current = true;
    setBusy(true);
    setError('');
    const written = await api()
      .keepScheduledChange(orgId, { id: listed.id, token })
      .catch(() => ({ ok: false as const, error: 'writeFailed' as const }));
    // Whatever happened, what is shown next is read again: nothing is approved without being seen.
    await load();
    keeping.current = false;
    if (!alive.current) return;
    setBusy(false);
    const said = written.ok ? t('scheduled.keep.done') : t(KEEP_ERRORS[written.error]);
    if (!written.ok) setError(said);
    onStatus(said);
    if (written.ok) {
      // The banner and its button are gone.
      heading();
      onKept();
    }
  };

  const now = new Date();
  const locale = intlLocale();
  const detail = result?.ok ? result.detail : last.current?.detail;
  const task = detail?.task ?? listed;
  // A task that is off has no next run, also while the detail is being read again.
  const next = current && listed.enabled !== false && task.readAt !== null && !task.stale && !hasEnded(task, now) ? nextText(task, now, locale) : undefined;
  const changes = detail?.change ? changeRows(detail.change, now, locale) : [];
  const token = detail?.change?.token ?? null;
  const runs = detail && task.readAt !== null ? runLines(detail, now, locale) : null;
  const openClaude = { label: t('scheduled.checkOnClaude'), onClick: onOpenClaude };

  return (
    <div ref={box} className="scheduled-detail">
      <ScheduledDetail
        backLabel={t('scheduled.backToList')}
        onBack={onBack}
        focusHeading
        name={nameOf(task)}
        owner={{ name: owner, ...(avatar ? { avatar } : {}) }}
        ownerLine={t('scheduled.detail.owner', { owner })}
        ownerNote={t('scheduled.plan.ownerDoes')}
        frequency={whenLabel(task, now, locale) ?? task.when ?? ''}
        nextRun={next}
        // The same id for Pause and Resume: the button stays, and so does focus on it.
        actions={[
          ...(can.pause || can.resume ? [{ id: 'toggle', label: t(can.pause ? 'scheduled.pause' : 'scheduled.resume'), onClick: can.pause ? onPause : onResume, busy: acting }] : []),
          ...(can.edit ? [{ id: 'edit', label: t('scheduled.edit'), onClick: acting ? undefined : onEdit }] : []),
        ]}
        more={{
          label: t('scheduled.more'),
          items: [
            { id: 'open', label: t('scheduled.openOnClaude'), onSelect: onOpenClaude },
            ...(can.delete ? [{ id: 'delete', label: t('scheduled.delete.action'), disabled: acting || undefined, onSelect: onDelete }] : []),
            ...(can.remove ? [{ id: 'remove', label: t('scheduled.sure.remove'), description: t('scheduled.ended.stays'), disabled: acting || undefined, onSelect: onRemove }] : []),
          ],
        }}
        problem={
          <>
            {notice}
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
            {result && !result.ok && (
              <Banner tone="neutral" actionLabel={t('scheduled.tryAgain')} onAction={() => void load()} secondaryLabel={t('scheduled.openOnClaude')} onSecondary={onOpenClaude}>
                {t(result.reason === 'notSignedIn' ? 'scheduled.notSignedIn' : 'scheduled.readFailed')}
              </Banner>
            )}
            {error && <Banner tone="danger">{error}</Banner>}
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
            {detail && task.readAt !== null && laterRunsMissing(task, now) && (
              <Banner tone="neutral" actionLabel={openClaude.label} onAction={openClaude.onClick}>
                {staleText(task, now, locale)}
              </Banner>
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
                    run={{
                      kind: 'closed',
                      note: r.note,
                      link: r.note
                        ? openClaude
                        : r.url
                          ? { label: t('scheduled.runs.full'), href: r.url, onClick: openRun(r.url) }
                          : undefined,
                    }}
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
                approved: approvedText(detail.approvedOn, locale),
                instructions: detail.instructions ? { label: t('scheduled.plan.full'), text: detail.instructions } : undefined,
              }
            : undefined
        }
      />
    </div>
  );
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
