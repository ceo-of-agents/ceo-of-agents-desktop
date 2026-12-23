// The Scheduled view in place of the thread: the user's cloud scheduled tasks, read only. The design system draws it; this
// file reads the data when the view opens (and on "Check now") and maps `scheduledState` to the package's props. The only
// thing a row does is open Claude. The view is mounted per org, so a late answer for another org or a closed view is dropped.
import { useEffect, useRef, useState } from 'react';
import { Banner, EmptyState, ScheduledArea, ScheduledGroup, ScheduledRow, Select } from '@ceo-of-agents/design-system';
import { formatTime } from '../shared/format';
import type { ScheduledViewData } from '../shared/scheduled';
import { t } from '../shared/strings';
import type { OrgChart, OrgId } from '../shared/types';
import { api } from './api';
import { useDsAvatars, type AvatarSubject, type PersonAvatar } from './ds-avatar';
import { scheduledState, type OtherRow, type OwnRow } from './scheduled-logic';

/** Claude's page of the user's scheduled tasks. A task's own page has no established address. To be checked by hand. */
export const CLAUDE_AI_SCHEDULED_URL = 'https://claude.ai/scheduled';
/** How many ended tasks show before "Show all". */
const ENDED_SHOWN = 3;
/** From this many tasks of the org there is a search field. */
const SEARCH_FROM = 10;

const openClaude = () => void api().openExternal(CLAUDE_AI_SCHEDULED_URL);
const moreMenu = () => ({ label: t('scheduled.more'), items: [{ id: 'open', label: t('scheduled.openOnClaude'), onSelect: openClaude }] });
/** A reading that did not even reach the app: what was shown stays, as a failed reading. */
const failedReading = (old: ScheduledViewData | null): ScheduledViewData => ({ account: null, own: [], others: null, readAt: null, unreadable: 0, gone: [], ...old, reason: 'other' });

interface Props {
  orgId: OrgId;
  cosName: string;
  /** Names and looks of who is in charge; null while the org chart is not read. */
  chart: OrgChart | null;
  onBack(): void;
}

export function ScheduledView({ orgId, cosName, chart, onBack }: Props) {
  const [data, setData] = useState<ScheduledViewData | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState('');
  const [query, setQuery] = useState('');
  const [endedOpen, setEndedOpen] = useState(true);
  const [endedAll, setEndedAll] = useState(false);
  /** Null until the user opens or closes it: open while the org has no task of its own. */
  const [othersOpen, setOthersOpen] = useState<boolean | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reading = useRef(false);
  const alive = useRef(true);
  /** What `data` was last set to: a reading that fails starts from it. */
  const last = useRef<ScheduledViewData | null>(null);

  const read = (force: boolean) => {
    if (reading.current) return;
    reading.current = true;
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
        if (!force) return;
        const done = scheduledState(answer, new Date());
        setStatus(done.kind === 'failed' ? done.title! : answer?.readAt ? t('scheduled.checkedAt', { time: formatTime(new Date(answer.readAt)) }) : '');
      });
  };

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    read(false);
    return () => {
      alive.current = false;
    };
    // Once per opening: the view is mounted per org.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const state = scheduledState(data, new Date());
  const shown = state.kind === 'list' || state.kind === 'empty' || state.kind === 'failed' ? state : null;

  // Who is in charge: a department of the chart, else the chief of staff.
  const departmentOf = (id: string) => chart?.departments.find((d) => d.id === id);
  const owners = [...new Set(data?.own.map((x) => x.owner) ?? [])];
  const subjects: AvatarSubject[] = chart
    ? owners.map((id) => {
        const dep = departmentOf(id);
        return dep
          ? { id, target: { kind: 'department', id: dep.id }, look: dep.look, name: dep.displayName }
          : { id, target: { kind: 'cos' }, look: chart.looks?.cos.resolved, name: cosName };
      })
    : [];
  const avatars: Record<string, PersonAvatar> = useDsAvatars(orgId, subjects);

  const total = data?.own.length ?? 0;
  const inCharge = owners.length > 1 && owners.includes(owner) ? owner : '';
  const searched = total >= SEARCH_FROM ? query.trim().toLowerCase() : '';
  const matching = (rows: OwnRow[]) => rows.filter((r) => (!inCharge || r.owner === inCharge) && (!searched || (r.name ?? r.id).toLowerCase().includes(searched)));
  const on = matching(shown?.groups.on ?? []);
  const paused = matching(shown?.groups.paused ?? []);
  const ended = matching(shown?.groups.ended ?? []);
  const unread = matching(shown?.unread ?? []);
  const others = shown?.others ?? [];
  const showOthers = othersOpen ?? total === 0;

  const ownRow = (r: OwnRow) => (
    <ScheduledRow
      key={r.id}
      name={r.name ?? r.id}
      frequency={r.frequency}
      nextRun={r.next}
      status={r.result ? { tone: r.result.tone, label: r.result.text } : undefined}
      avatar={avatars[r.owner]}
      more={moreMenu()}
    />
  );
  const otherRow = (r: OtherRow) => (
    <ScheduledRow
      key={r.id}
      name={r.name ?? r.id}
      frequency={r.frequency}
      nextRun={r.next}
      // Later runs not confirmed carries the mark of what is not known; a plain last run is a plain line.
      status={r.laterMissing ? { tone: 'unknown', label: r.lastRun! } : undefined}
      lastRunText={r.laterMissing ? undefined : r.lastRun}
      {...(r.byClaude
        ? { chip: t('scheduled.madeByClaude'), link: { label: t('scheduled.openOnClaude'), hint: t('scheduled.opensBrowser'), onClick: openClaude } }
        : { more: moreMenu() })}
    />
  );

  const answered = state.kind === 'notSignedIn' || state.kind === 'unavailable' ? state : null;
  const checkedText = state.kind === 'failed' ? state.checked : shown && data?.readAt ? t('scheduled.checkedAt', { time: formatTime(new Date(data.readAt)) }) : undefined;

  return (
    <ScheduledArea
      label={t('scheduled.title')}
      title={t('scheduled.title')}
      headingRef={heading}
      backLabel={t('scheduled.back')}
      onBack={onBack}
      accountLine={shown && data?.account ? t('scheduled.account', { email: data.account }) : undefined}
      filter={
        shown && owners.length > 1 ? (
          <Select size="sm" aria-label={t('scheduled.filter.name')} value={inCharge} onChange={(e) => setOwner(e.target.value)}>
            <option value="">{t('scheduled.filter.all')}</option>
            {owners.map((id) => (
              <option key={id} value={id}>
                {departmentOf(id)?.displayName ?? cosName}
              </option>
            ))}
          </Select>
        ) : undefined
      }
      checkedText={checkedText}
      refresh={shown ? { label: t('scheduled.refresh'), onClick: () => read(true), busy } : undefined}
      checksNote={answered ? undefined : t('scheduled.checksOnOpen')}
      notes={answered ? undefined : [t('scheduled.runBy'), t('scheduled.other.explain')]}
      notices={
        shown && (state.kind === 'failed' || shown.notices.length > 0) ? (
          <>
            {state.kind === 'failed' && (
              <Banner tone="neutral" actionLabel={t('scheduled.tryAgain')} onAction={() => read(true)} actionBusy={busy} secondaryLabel={t('scheduled.openOnClaude')} onSecondary={openClaude}>
                {state.title}
              </Banner>
            )}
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
      empty={state.kind === 'empty' ? { title: state.title! } : undefined}
      status={status}
    >
      {answered && <EmptyState variant="error" headingLevel={3} title={answered.title} />}
      {searched && on.length + paused.length + ended.length + unread.length === 0 ? <p className="scheduled-none">{t('scheduled.search.none')}</p> : null}
      {on.length > 0 && <ScheduledGroup label={t('scheduled.group.on')}>{on.map(ownRow)}</ScheduledGroup>}
      {paused.length > 0 && <ScheduledGroup label={t('scheduled.group.paused')}>{paused.map(ownRow)}</ScheduledGroup>}
      {ended.length > 0 && (
        <ScheduledGroup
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
    </ScheduledArea>
  );
}
