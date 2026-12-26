// What creating a task adds to the Scheduled view: the "New" menu, the empty state, the summaries in place of the list and
// the line back to them, "Schedule again", and the tasks switched off later. With `create` absent there is none of it.
import { useRef, useState, type ComponentProps, type MutableRefObject, type ReactNode } from 'react';
import { Banner, LinkButton, type ScheduledArea } from '@ceo-of-agents/design-system';
import { placeStated } from '../shared/scheduled-plan';
import type { ScheduledOwnTask, ScheduledViewData } from '../shared/scheduled';
import type { ScheduledLateCreation } from '../shared/scheduled-plan';
import { COS_ROLE } from '../shared/skills';
import { t, type StringKey } from '../shared/strings';
import type { OrgChart, OrgId } from '../shared/types';
import { api } from './api';
import { blankForm } from './ScheduledForm';
import { plainValues, tomorrow } from './ScheduleFields';
import { useEscapeBack } from './use-escape-back';
import { actionErrorText } from './scheduled-actions';
import { ScheduledPlans, type ScheduledCreation } from './scheduled-create';
import { ScheduledEditPlans, type EditEntry, type EditView } from './scheduled-edit';
import { canScheduleAgain, updatesNothingOf } from './scheduled-create-logic';
import { nameOf } from './scheduled-logic';

/** Examples of the empty state. One is added only when it works with what a task can be given. */
export const SCHEDULED_EXAMPLES: { id: string; label: StringKey; what: StringKey }[] = [];

export interface SectionCreate {
  plans: ScheduledCreation;
  /** To the chief of staff's chat, with the phrase in its box, not sent. */
  onAsk(phrase: string): void;
  /** Opens a task just created. */
  onOpenTask(id: string): void;
}

interface Options {
  create: SectionCreate | undefined;
  orgId: OrgId;
  cosName: string;
  chart: OrgChart | null;
  data: ScheduledViewData | null;
  /** The view shows tasks, or that there are none. */
  shown: 'list' | 'empty' | 'failed' | null;
  /** The list is filtered by someone with no task: the empty state is theirs, and "New" is only there, set to them. */
  ownerEmpty?: { id: string; name: string };
  alive: MutableRefObject<boolean>;
  say(text: string): void;
  onOpenClaude(): void;
  readStored(): Promise<void>;
  /** What had the focus is gone. */
  onGone(): void;
  /** For the summaries of changes. */
  editView: EditView;
  onEditChange(entry: EditEntry): void;
  onEditDropped(entry: EditEntry): void;
}

type Area = ComponentProps<typeof ScheduledArea>;

export function useSectionCreate({ create, orgId, cosName, chart, data, shown, ownerEmpty, alive, say, onOpenClaude, readStored, onGone, editView, onEditChange, onEditDropped }: Options) {
  const reading = useRef(false);
  const plans = create?.plans;
  const offered = !!create && !!shown && !!data?.canAdd;
  const showing = !!plans?.sectionOpen(orgId);
  const entries = plans?.entries(orgId, 'section') ?? [];

  /** With `owner`, the form opens with them chosen and the phrase names them; the chat stays the chief of staff's, who prepares tasks. */
  const menu = (owner?: { id: string; name: string }) => ({
    label: t('scheduled.new.action'),
    menuLabel: t('scheduled.new.menu'),
    items: [
      { id: 'ask', label: t('scheduled.new.ask'), description: t('scheduled.new.askHint', { cosName }), onSelect: () => create!.onAsk(owner && owner.id !== COS_ROLE ? t('scheduled.new.phraseFor', { owner: owner.name }) : t('scheduled.new.phrase')) },
      { id: 'form', label: t('scheduled.new.form'), description: t('scheduled.new.formHint'), onSelect: () => (owner ? plans!.openWith(orgId, { ...blankForm(), owner: owner.id }) : plans!.openNew(orgId)) },
    ],
  });

  const empty = (title: string): NonNullable<Area['empty']> => {
    if (!offered) return { title };
    const examples = SCHEDULED_EXAMPLES.map((x) => ({
      id: x.id,
      label: t(x.label),
      description: t(x.what),
      onClick: () => plans!.openWith(orgId, { ...blankForm(), name: t(x.label), what: t(x.what), ...(ownerEmpty ? { owner: ownerEmpty.id } : {}) }),
    }));
    return { title, body: t('scheduled.empty.body'), action: menu(ownerEmpty), ...(examples.length ? { examples } : {}) };
  };

  /** The form opens filled from the task; what the app cannot read of it is left empty. */
  const again = async (task: ScheduledOwnTask) => {
    if (reading.current) return;
    reading.current = true;
    say(t('scheduled.add.reading'));
    const read = await api()
      .getScheduledTask(orgId, task.id)
      .catch(() => null);
    reading.current = false;
    if (!alive.current) return;
    say('');
    const was = new Date(task.once ?? '');
    const two = (n: number): string => String(n).padStart(2, '0');
    // What the record states is filled in; connectors and what it knows are chosen again. What it does not state stays so.
    const stated = (value: string | undefined): string => placeStated(value) ?? '';
    const notStated = (value: string | undefined) => (value === undefined ? ('unsaid' as const) : undefined);
    const readsSaid = notStated(read?.ok ? read.detail.stated.reads : undefined);
    const updatesSaid = notStated(read?.ok ? read.detail.stated.updates : undefined);
    // "Updates nothing" was said of the record's connectors: it is not carried to others.
    const nothing = read?.ok && read.detail.stated.updates === 'none' ? updatesNothingOf(read.detail.stated.connectors) : {};
    plans!.openWith(orgId, {
      ...blankForm(),
      reads: stated(read?.ok ? read.detail.stated.reads : undefined),
      updates: stated(read?.ok ? read.detail.stated.updates : undefined),
      ...(readsSaid ? { readsSaid } : {}),
      ...(updatesSaid ? { updatesSaid } : {}),
      ...nothing,
      name: task.name ?? '',
      what: (read?.ok && read.detail.what) || '',
      owner: task.owner,
      time: { ...plainValues('once'), date: tomorrow(), ...(Number.isNaN(was.getTime()) ? {} : { at: `${two(was.getHours())}:${two(was.getMinutes())}` }) },
    });
  };
  const againFor = (task: ScheduledOwnTask): (() => void) | undefined => (offered && canScheduleAgain(task, new Date()) ? () => void again(task) : undefined);

  // The newest one that waits for a press or is not certain.
  const changes = create && !showing ? create.plans.edits.entries(orgId).filter((e) => e.outcome?.stand !== 'line') : [];
  const pending = showing ? undefined : [...entries].reverse().find((e) => e.outcome?.unasked || (!e.dropped && e.outcome?.stand !== 'line'));
  const line = pending ? (
    <p className="scheduled-line">
      {t(pending.busy || pending.outcome?.sticky ? 'scheduled.create.unsettled' : 'scheduled.create.waiting', { name: pending.card.input.name })}{' '}
      <LinkButton onClick={() => plans!.showSection(orgId)}>{t('scheduled.create.see')}</LinkButton>
    </p>
  ) : null;
  const changeLines = changes.map((e) => (
    <p key={e.key} className="scheduled-line">
      {t(e.busy || e.outcome?.stand === 'banner' ? 'scheduled.create.unsettled' : 'scheduled.edit.waiting', { name: e.target.name })}{' '}
      <LinkButton onClick={() => plans!.showSection(orgId)}>{t('scheduled.create.see')}</LinkButton>
    </p>
  ));
  const late = create ? (data?.late ?? []) : [];

  const back = () => plans?.leaveSection(orgId);
  const detail: ReactNode =
    create && showing ? (
      <SectionPlans onBack={back}>
        <ScheduledPlans
          orgId={orgId}
          cosName={cosName}
          chart={chart}
          plans={create.plans}
          place="section"
          last={create.plans.edits.entries(orgId).length === 0}
          onOpen={create.onOpenTask}
          onOpenClaude={onOpenClaude}
          onClosed={onGone}
        />
        <ScheduledEditPlans orgId={orgId} cosName={cosName} chart={chart} edits={create.plans.edits} view={editView} onChange={onEditChange} onDropped={onEditDropped} onClosed={onGone} />
      </SectionPlans>
    ) : undefined;

  return {
    showing,
    back,
    detail,
    newMenu: offered && shown !== 'empty' && !ownerEmpty ? menu() : undefined,
    empty,
    againFor,
    hasNotices: !!pending || changes.length > 0 || late.length > 0,
    notices: (
      <>
        {late.map((x) => (
          <LateBanner key={x.key} orgId={orgId} late={x} onOpenClaude={onOpenClaude} onForgotten={() => (onGone(), void readStored())} />
        ))}
        {line}
        {changeLines}
      </>
    ),
  };
}

function SectionPlans({ onBack, children }: { onBack(): void; children: ReactNode }) {
  useEscapeBack(onBack);
  return <div className="scheduled-detail">{children}</div>;
}

/** A task of an attempt left open that main switched off, or could not confirm is off. */
function LateBanner({ orgId, late, onOpenClaude, onForgotten }: { orgId: OrgId; late: ScheduledLateCreation; onOpenClaude(): void; onForgotten(): void }) {
  const [busy, setBusy] = useState(false);
  const off = late.state === 'off';
  const key: StringKey = late.closed ? (off ? 'scheduled.late.closedOff' : 'scheduled.late.closedOn') : off ? 'scheduled.late.off' : 'scheduled.late.on';
  const text = t(key, { name: nameOf(late) });
  const close = async () => {
    if (busy) return;
    setBusy(true);
    const done = await api()
      .dismissScheduledCreation(orgId, late.key)
      .catch(() => false);
    setBusy(false);
    if (done) onForgotten();
  };
  return (
    <Banner
      tone={off ? 'warning' : 'danger'}
      actionLabel={t('scheduled.checkOnClaude')}
      onAction={onOpenClaude}
      // One that may still be on stays: it is tried again at each opening.
      {...(off ? { secondaryLabel: t('scheduled.delete.close'), onSecondary: () => void close(), secondaryBusy: busy } : {})}
    >
      {late.unasked ? `${text} ${actionErrorText('unasked')}` : text}
    </Banner>
  );
}
