// The form of a task, new or being changed. It sends nothing to Claude by itself: of a new task it only asks main for a
// summary, and a summary that arrives after the dialog is gone is discarded; of a change the caller sends (`edit.send`). What
// was typed is handed to the caller at each change.
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, FormField, Radio, RadioGroup, Select, Textarea, TextInput } from '@ceo-of-agents/design-system';
import { MAX_PLAN_CONNECTORS, startsWithOrg, type ScheduledConnectors, type ScheduledOrgAccess, type ScheduledPlanCard, type ScheduledPlanError, type ScheduledPlanInput } from '../shared/scheduled-plan';
import { localDay } from '../shared/scheduled-when';
import { COS_ROLE } from '../shared/skills';
import { t } from '../shared/strings';
import type { OrgChart, OrgId } from '../shared/types';
import { api } from './api';
import { checkValues, formFrom, REPEATING, ScheduleFields, plainValues, tomorrow, useScheduleFields, type Field, type TimeValues } from './ScheduleFields';
import { ScheduledConnectDialog } from './ScheduledConnectDialog';
import { ScheduledConnectorPicker } from './ScheduledConnectorPicker';
import { placesOf, planErrorText, saidOfUpdates, type PlaceValues } from './scheduled-create-logic';
import { checkEdit, editInput, type EditTarget } from './scheduled-edit-logic';
import type { ScheduledEditInput } from '../shared/scheduled-edit';
import { normal } from '../shared/scheduled-form';

type Knows = NonNullable<ScheduledPlanInput['knows']>;

export interface FormValues extends PlaceValues {
  name: string;
  what: string;
  owner: string;
  time: TimeValues;
  /** Undefined: the person has not chosen, so it follows the other fields. */
  knows?: Knows;
}

export const blankForm = (): FormValues => ({ name: '', what: '', owner: COS_ROLE, time: plainValues('weekdays'), reads: '', updates: '', onlyMe: false, connectors: [] });

/** Why the org cannot be attached, where there is something to say. */
const ORG_REASONS: Partial<Record<ScheduledOrgAccess['state'], 'notOnGithub' | 'several' | 'insideAnother'>> = { notOnGithub: 'notOnGithub', several: 'several', insideAnother: 'insideAnother' };

const KINDS = [...REPEATING, 'once'] as const;

/** What a press on the form of a change came to. `closed`: the caller has taken the dialog away. */
export type EditAnswer =
  | { kind: 'closed' }
  | { kind: 'field'; field: 'name' | 'what' | 'reads' | 'updates' | 'schedule'; text: string }
  | { kind: 'error'; text: string; action?: { label: string; run(): void } };

export interface EditForm {
  target: EditTarget;
  /** Main said the rules the app writes change too. */
  rules: boolean;
  /** `summary` false: "Save". */
  send(input: ScheduledEditInput, summary: boolean): Promise<EditAnswer>;
}

interface Props {
  orgId: OrgId;
  cosName?: string;
  chart?: OrgChart | null;
  /** Given: the form of a change of a task that is there. */
  edit?: EditForm;
  start: FormValues;
  onChange(values: FormValues): void;
  /** `chosen`: what the person said it knows, when the summary says the same. `nothingWith`: as in `PlaceValues`. */
  onPlanned?(card: ScheduledPlanCard, chosen?: Knows, nothingWith?: string[]): void;
  onClose(): void;
}

type Errors = Partial<Record<'name' | 'what' | 'reads' | 'updates' | 'owner' | 'connectors', string>>;
const FIELDS: readonly (keyof ScheduledPlanInput)[] = ['name', 'what', 'reads', 'updates', 'owner', 'connectors'] satisfies (keyof Errors)[];

export function ScheduledForm({ orgId, cosName = '', chart = null, edit: change, start, onChange, onPlanned, onClose }: Props) {
  const [name, setName] = useState(start.name);
  const [what, setWhat] = useState(start.what);
  const [owner, setOwner] = useState(start.owner);
  const [reads, setReads] = useState(start.reads);
  const [updates, setUpdates] = useState(start.updates);
  const [readsSaid, setReadsSaid] = useState(start.readsSaid);
  const [updatesSaid, setUpdatesSaid] = useState(start.updatesSaid);
  const [nothingWith, setNothingWith] = useState(start.nothingWith);
  const [onlyMe, setOnlyMe] = useState(start.onlyMe);
  const [connectors, setConnectors] = useState(start.connectors);
  const [chosen, setChosen] = useState(start.knows);
  /** Null while it is read, or when it cannot be. */
  const [access, setAccess] = useState<ScheduledOrgAccess | null>(null);
  /** The connectors of the one in charge. */
  const [offered, setOffered] = useState<ScheduledConnectors | null>(null);
  /** The org was picked with no choice recorded: what sharing it means is asked. */
  const [connecting, setConnecting] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const time = useScheduleFields(
    // A single day that is not said yet, or has passed since, is tomorrow. A change starts from the task's own.
    () => (change ? start.time : { ...start.time, date: start.time.date >= localDay(new Date()) ? start.time.date : tomorrow() }),
    () => {
      setFailure('');
      setAction(undefined);
    },
  );
  /** The button of the message of a change. */
  const [action, setAction] = useState<{ label: string; run(): void }>();
  /** A "Save" is under way: what was sent cannot be taken back. */
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const alive = useRef(true);
  const id = useId();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const departments = chart?.departments.map((d) => d.id) ?? [];
  // The one a task has stays offered when the org no longer has it: nothing changes unsaid, and another can be picked.
  const gone = change && change.target.edit.owner !== COS_ROLE && !departments.includes(change.target.edit.owner) ? [change.target.edit.owner] : [];
  const owners = [COS_ROLE, ...departments, ...gone];
  const inCharge = owners.includes(owner) ? owner : COS_ROLE;
  const ownerName = (role: string) => chart?.departments.find((d) => d.id === role)?.displayName ?? (role === COS_ROLE ? cosName : role);
  const kept = useRef(onChange);
  kept.current = onChange;
  useEffect(
    () => kept.current({ name, what, owner, time: time.values, reads, updates, onlyMe, connectors, ...(readsSaid ? { readsSaid } : {}), ...(updatesSaid ? { updatesSaid } : {}), ...(nothingWith ? { nothingWith } : {}), ...(chosen ? { knows: chosen } : {}) }),
    [name, what, owner, time.values, reads, updates, onlyMe, connectors, chosen, readsSaid, updatesSaid, nothingWith],
  );

  /** Of a change, connectors that are not known are no part of it. */
  const choosesConnectors = !change || change.target.edit.connectors !== undefined;
  const choosing = !change;
  useEffect(() => {
    let current = true;
    api()
      .getScheduledOrgAccess(orgId)
      .then((found) => current && setAccess(found))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [orgId]);

  // The GitHub name is read again each time the dialog opens.
  useEffect(() => {
    if (!connecting) return;
    let current = true;
    api()
      .getScheduledOrgAccess(orgId)
      .then((found) => current && found.state === 'ready' && setAccess((held) => held && { ...held, githubAccount: found.githubAccount }))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [orgId, connecting]);

  useEffect(() => {
    if (!choosesConnectors) return;
    let current = true;
    api()
      .getScheduledConnectors(orgId, inCharge)
      .then((found) => {
        if (!current || !found) return;
        setOffered(found);
        // Of a whole list, one that is not there is not ticked any more: nothing stays ticked unseen. A change takes nothing
        // away by itself: main refuses what it does not know.
        if (found.complete && choosing) setConnectors((ids) => (ids.every((id) => found.choices.some((c) => c.id === id)) ? ids : ids.filter((id) => found.choices.some((c) => c.id === id))));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [orgId, inCharge, choosesConnectors, choosing]);

  const places = placesOf({ reads, updates, onlyMe, connectors, readsSaid, updatesSaid: saidOfUpdates({ updatesSaid, nothingWith, connectors }, offered?.choices) });
  const attachable = access?.state === 'ready';
  // What a task knows never moves by itself.
  const knows: Knows = change ? (chosen ?? change.target.edit.knows) : !attachable ? 'instructions' : (chosen ?? (startsWithOrg(places, true) ? 'org' : 'instructions'));
  const orgReason = access ? ORG_REASONS[access.state] : undefined;

  const edit = <V,>(field: keyof Errors, set: (v: V) => void) => (value: V) => {
    set(value);
    setErrors(({ [field]: _old, ...rest }) => rest);
    setFailure('');
    setAction(undefined);
  };

  /** The person's own edit of a place: from here on the field says what it holds. */
  const editPlace = (field: 'reads' | 'updates', value: string) => {
    edit(field, field === 'reads' ? setReads : setUpdates)(value);
    (field === 'reads' ? setReadsSaid : setUpdatesSaid)((said) => (said ? 'edited' : said));
    if (field === 'updates') setNothingWith(undefined);
  };

  const refused = (error: ScheduledPlanError | undefined, field?: keyof ScheduledPlanInput) => {
    const text = planErrorText(error, field, t('scheduled.form.submit'));
    if (field && FIELDS.includes(field)) setErrors({ [field]: text });
    else if (field === 'schedule') {
      const at: Field = time.values.kind === 'hours' ? 'to' : 'at';
      time.setErrors({ [at]: text });
    } else setFailure(text);
  };

  const typed = { name, what, owner, time: time.values, reads, updates, onlyMe, connectors, knows };
  const check = change ? checkEdit(change.target, typed, change.rules) : null;

  const submitChange = async (form: EditForm, { changed, summary, schedule }: NonNullable<typeof check>) => {
    if (sending.current || !changed) return;
    setFailure('');
    setAction(undefined);
    setErrors({});
    // A time that was not touched is not checked: it stays as it is.
    const touched = JSON.stringify(time.values) !== JSON.stringify(start.time) || !form.target.form;
    let sent = schedule;
    if (touched && time.values.kind !== '') {
      const checked = checkValues(time.values);
      if ('errors' in checked) return time.setErrors(checked.errors);
      const own = 'bad' in checked ? formFrom(time.values) : checked.form;
      if (!own) return refused('badTime', 'schedule');
      sent = form.target.form && JSON.stringify(normal(own)) === JSON.stringify(normal(form.target.form)) ? undefined : own;
    }
    if (connectors.length > MAX_PLAN_CONNECTORS) return setErrors({ connectors: t('scheduled.form.tooManyConnectors', { limit: MAX_PLAN_CONNECTORS }) });
    sending.current = true;
    setBusy(true);
    setSaving(!summary);
    const answer = await form.send(editInput(form.target, { ...typed, onlyMe: summary ? onlyMe : !!form.target.edit.onlyMe }, sent), summary);
    sending.current = false;
    if (!alive.current || answer.kind === 'closed') return;
    setBusy(false);
    setSaving(false);
    if (answer.kind === 'error') {
      setFailure(answer.text);
      setAction(answer.action);
    } else if (answer.field === 'schedule') time.setErrors({ [time.values.kind === 'hours' ? 'to' : 'at']: answer.text });
    else setErrors({ [answer.field]: answer.text });
  };

  const submit = async () => {
    if (change) return submitChange(change, check!);
    if (sending.current) return;
    setFailure('');
    setErrors({});
    const checked = checkValues(time.values);
    if ('errors' in checked) return time.setErrors(checked.errors);
    const schedule = 'bad' in checked ? formFrom(time.values) : checked.form;
    if (!schedule) return refused('badTime', 'schedule');
    if (connectors.length > MAX_PLAN_CONNECTORS) return setErrors({ connectors: t('scheduled.form.tooManyConnectors', { limit: MAX_PLAN_CONNECTORS }) });
    sending.current = true;
    setBusy(true);
    const result = await api()
      .planScheduledTask(orgId, { name, what, schedule, owner: inCharge, ...places, knows })
      .catch(() => null);
    sending.current = false;
    if (!alive.current) {
      if (result?.ok) void api().discardScheduledPlan(orgId, result.card.planId);
      return;
    }
    setBusy(false);
    if (result?.ok) onPlanned!(result.card, chosen === knows ? chosen : undefined, nothingWith);
    else refused(result?.error, result?.field);
  };

  const pickKnows = (value: string) => {
    // What sharing the org means is said before it is chosen: until then the selection stays.
    // Back to what the task has is no new choice: main still asks for the one in force.
    if (value === 'org' && !access?.chosenOn && change?.target.edit.knows !== 'org') return setConnecting(true);
    setChosen(value as Knows);
    setFailure('');
  };

  const useOrg = async () => {
    const result = await api().chooseScheduledOrg(orgId, { repository: access!.repository!, visibility: access!.visibility! });
    if (result.ok && alive.current) {
      setAccess({ ...access!, chosenOn: localDay(new Date()) });
      setChosen('org');
      setConnecting(false);
    }
    return result;
  };

  // "Only I use it" is asked only where the change is shown; "Save" keeps what was said.
  const showOnlyMe = updates.trim() !== '' && (!check || check.summary);
  const written = change ? (change.target.cron ?? change.target.once) : undefined;
  const submitLabel = !check || check.summary ? t('scheduled.form.submit') : t('scheduled.form.save');

  const form = (
    <Dialog
      open
      size="lg"
      onClose={() => {
        if (!saving) onClose();
      }}
      // A click beside it is not a decision to leave the form.
      dismissOnScrim={false}
      title={change ? t('scheduled.form.editTitle', { name: change.target.name }) : t('scheduled.form.newTitle')}
      error={failure || undefined}
      errorActionLabel={action?.label}
      onErrorAction={action?.run}
      actions={
        check ? (
          <div className="scheduled-edit-actions">
            <p id={`${id}-ok`} className="scheduled-line" role="status">
              {check.changed && check.summary ? t('scheduled.edit.needsOk') : ''}
            </p>
            <div className="scheduled-edit-actions__row">
              {!check.changed && (
                <span id={`${id}-nothing`} className="scheduled-line">
                  {t('scheduled.edit.nothing')}
                </span>
              )}
              <Button variant="quiet" disabled={saving} onClick={onClose}>
                {t('tab.closeDialog.cancel')}
              </Button>
              {/* One button whatever it says, so that it keeps the focus. */}
              <Button type="submit" form={id} variant="primary" loading={busy} aria-disabled={!check.changed || undefined} aria-describedby={!check.changed ? `${id}-nothing` : check.summary ? `${id}-ok` : undefined}>
                {submitLabel}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Button variant="quiet" onClick={onClose}>
              {t('tab.closeDialog.cancel')}
            </Button>
            <Button type="submit" form={id} variant="primary" loading={busy}>
              {submitLabel}
            </Button>
          </>
        )
      }
    >
      <form
        id={id}
        className="scheduled-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div role="group" aria-labelledby={`${id}-what`} >
          <h3 id={`${id}-what`}>{t('scheduled.form.groupWhat')}</h3>
          <FormField label={t('scheduled.form.name')} error={errors.name}>
            {(control) => <TextInput {...control} data-autofocus="" value={name} onChange={(e) => edit('name', setName)(e.target.value)} />}
          </FormField>
          {/* Nothing is cut while typing or pasting: what is over the limit is said, with the limit. */}
          <FormField label={t('scheduled.form.what')} hint={t('scheduled.form.whatHelp')} error={errors.what}>
            {(control) => <Textarea {...control} rows={6} value={what} onChange={(e) => edit('what', setWhat)(e.target.value)} />}
          </FormField>
          <FormField label={t('scheduled.plan.reads')} hint={t('scheduled.form.readsHint')} error={errors.reads}>
            {(control) => <TextInput {...control} value={reads} onChange={(e) => editPlace('reads', e.target.value)} />}
          </FormField>
          <FormField label={t('scheduled.form.updates')} hint={t((change ? change.target.edit.updates === undefined && updates.trim() === '' : places.updates === undefined) ? 'scheduled.form.updatesHintUnstated' : 'scheduled.form.updatesHint')} error={errors.updates}>
            {(control) => <TextInput {...control} value={updates} onChange={(e) => editPlace('updates', e.target.value)} />}
          </FormField>
          {showOnlyMe && (
            <FormField variant="inline" label={t('scheduled.form.onlyMe')}>
              {(control) => <Checkbox id={control.id} label={control.label} checked={onlyMe} onChange={(e) => setOnlyMe(e.target.checked)} />}
            </FormField>
          )}
          {/* Slot (c), the report: its field ends this group. */}
        </div>
        <div role="group" aria-labelledby={`${id}-when`}>
          <h3 id={`${id}-when`}>{t('scheduled.form.groupWhen')}</h3>
          {change && !change.target.form && written !== undefined && <p className="scheduled-line scheduled-text">{t('scheduled.diff.expression', { expression: written })}</p>}
          {change ? (
            <ScheduleFields values={time.values} errors={time.errors} onChange={time.set} kinds={change.target.cron === undefined ? undefined : REPEATING} own={change.target.form} />
          ) : (
            <ScheduleFields values={time.values} errors={time.errors} onChange={time.set} kinds={KINDS} own={formFrom(start.time)} />
          )}
          <FormField variant="readonly" label={t('scheduled.plan.runsOn')}>
            {t('scheduled.plan.runsOnClaude')}
          </FormField>
          <FormField group label={t('scheduled.plan.knows')}>
            {(control) => (
              <RadioGroup name={`${id}-knows`} aria-labelledby={control['aria-labelledby']} aria-describedby={control['aria-describedby']} value={knows} onValueChange={pickKnows}>
                <Radio value="org" label={t('scheduled.plan.knowsOrg')} hint={orgReason ? t(`scheduled.org.${orgReason}`) : undefined} disabled={!attachable && change?.target.edit.knows !== 'org'} />
                <Radio value="instructions" label={t('scheduled.plan.knowsInstructions')} />
              </RadioGroup>
            )}
          </FormField>
          <FormField label={t('scheduled.plan.owner')} error={errors.owner}>
            {(control) => (
              <Select {...control} value={inCharge} onChange={(e) => {
                edit('owner', setOwner)(e.target.value);
                // Of a new task the ticks go with the owner; a change keeps them, and each says whether this one has it.
                if (!change) setConnectors([]);
                setOffered(null);
              }}>
                {owners.map((role) => (
                  <option key={role} value={role}>
                    {ownerName(role)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {!choosesConnectors ? (
            <FormField variant="readonly" label={t('scheduled.plan.uses')} hint={t('scheduled.plan.unsaid')}>
              {t('scheduled.connector.unknown')}
            </FormField>
          ) : (
            offered && <ScheduledConnectorPicker choices={offered.choices} complete={offered.complete} ownerName={ownerName(inCharge)} value={connectors} onChange={edit('connectors', setConnectors)} error={errors.connectors} ticked={!!change} />
          )}
        </div>
      </form>
    </Dialog>
  );

  return (
    <>
      {form}
      {connecting && access && (
        <ScheduledConnectDialog
          access={access}
          onUse={useOrg}
          onInstructions={() => {
            setChosen('instructions');
            setConnecting(false);
          }}
          onClose={() => setConnecting(false)}
        />
      )}
    </>
  );
}
