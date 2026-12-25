// The controls of the "Create a new org" steps (spec sections 4 and 5): a field with its label, help and error line, choice cards,
// text inputs, "Answer later" and selects. All of them are the design system's own parts; this file only maps the wizard's
// questions (strings, answers, errors) onto them. Nothing here preselects an answer.
import type { ReactNode } from 'react';
import { Banner, Checkbox, ChoiceCards, FormField, Select, TextInput, Textarea, type ChoiceCardsProps, type ChoiceOption, type FormFieldControlProps } from '@ceo-of-agents/design-system';
import { LANGUAGES } from '../../shared/languages';
import { t } from '../../shared/strings';
import { helpKey, questionKey, type Deferrable } from '../create-org-logic';

export type Errors = Record<string, string>;

interface FieldProps {
  /** The error key. */
  k: string;
  /** The schema key of the question; defaults to `k`. */
  q?: string;
  errors: Errors;
  /** The question may be deferred: "(you can answer later)" after the label. */
  canWait?: boolean;
  /** One per line is added to the help (a list typed as text). */
  list?: boolean;
  /** A label of its own (a repeated entry); the question's help is then left out. */
  label?: string;
  /** The label is for one input (a `label` element); else the label names the group of controls. */
  input?: boolean;
  children: ReactNode | ((control: FormFieldControlProps) => ReactNode);
}

/** The question's help line, with "One per line." for a list; empty when the strings have none. */
function helpText(q: string, own: string | undefined, list: boolean | undefined): string {
  if (own) return '';
  return [t(helpKey(q), { later: t('createOrg.later') }), list ? t('createOrg.onePerLine') : ''].filter((x) => x !== '' && x !== helpKey(q)).join(' ');
}

/** A question: its label, the help line under the control and the error line (the page marks the first invalid field with `data-invalid`). */
export function Field({ k, q = k, errors, canWait, list, label: own, input, children }: FieldProps) {
  const error = errors[k];
  const help = helpText(q, own, list);
  return (
    <FormField
      group={!input}
      data-invalid={error ? 'true' : undefined}
      label={
        <>
          {own ?? t(questionKey(q))}
          {canWait && <> {t('createOrg.canWait')}</>}
        </>
      }
      hint={help || undefined}
      error={error ? t(error) : undefined}
    >
      {children}
    </FormField>
  );
}

interface TextProps extends Omit<FieldProps, 'children' | 'input'> {
  value: string;
  onChange(v: string): void;
  mono?: boolean;
  /** A textarea of at least 3 rows. */
  area?: boolean;
  disabled?: boolean;
  maxLength?: number;
  /** A hint under the control in place of the question's help (an id suggestion with its button). */
  hint?: ReactNode;
}

export function TextField({ k, q = k, errors, value, onChange, mono, area, list, disabled, maxLength, canWait, hint, label }: TextProps) {
  const error = errors[k];
  const help = hint ?? (helpText(q, label, list) || undefined);
  return (
    <FormField
      data-invalid={error ? 'true' : undefined}
      label={
        <>
          {label ?? t(questionKey(q))}
          {canWait && <> {t('createOrg.canWait')}</>}
        </>
      }
      hint={help}
      error={error ? t(error) : undefined}
    >
      {(c) =>
        area ? (
          <Textarea id={c.id} aria-describedby={c['aria-describedby']} invalid={c.invalid} rows={3} value={value} disabled={disabled} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <TextInput id={c.id} aria-describedby={c['aria-describedby']} invalid={c.invalid} variant={mono ? 'code' : 'text'} value={value} disabled={disabled} maxLength={maxLength} spellCheck={false} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
        )
      }
    </FormField>
  );
}

export interface Option {
  value: string;
  label: string;
  meaning?: string;
  /** The muted SUGGESTED chip: a suggestion, never ticked for the CEO. */
  suggested?: boolean;
  disabled?: boolean;
}

/** The "Later" choice card of a deferrable choice (an explicit answer, never a default). */
export const laterOption = (): Option => ({ value: 'later', label: t('createOrg.later'), meaning: t('createOrg.laterMeaning') });

const cardOptions = (options: Option[]): ChoiceOption[] => options.map((o) => ({ id: o.value, title: o.label, meaning: o.meaning, suggested: o.suggested ? t('createOrg.suggested') : undefined, disabled: o.disabled }));

interface CardsProps extends Omit<FieldProps, 'children' | 'input' | 'list' | 'label'> {
  options: Option[];
  /** Two cards side by side (yes or no). */
  columns?: 2;
}

/** The props of choice cards: the question as the legend, its help and the error line under them. */
export function choiceCardsProps({ k, q = k, errors, canWait, options, columns, multiple, value, onChange }: CardsProps & { multiple: boolean; value: string[]; onChange(v: string[]): void }): ChoiceCardsProps {
  const error = errors[k];
  return {
    legend: `${t(questionKey(q))}${canWait ? ` ${t('createOrg.canWait')}` : ''}`,
    help: helpText(q, undefined, false) || undefined,
    error: error ? t(error) : undefined,
    multiple,
    columns: columns ?? 1,
    options: cardOptions(options),
    value,
    onChange,
  };
}

/** Choice cards. */
function Cards(p: CardsProps & { multiple: boolean; value: string[]; onChange(v: string[]): void }) {
  return <ChoiceCards {...choiceCardsProps(p)} />;
}

interface ChoiceProps extends CardsProps {
  value: string | null;
  onChange(v: string): void;
}

/** The props of single-choice cards (for a part that draws them itself). */
export const singleChoiceProps = ({ value, onChange, ...p }: ChoiceProps): ChoiceCardsProps => choiceCardsProps({ ...p, multiple: false, value: value === null ? [] : [value], onChange: (v) => v[0] !== undefined && onChange(v[0]) });

export function ChoiceField({ value, onChange, ...p }: ChoiceProps) {
  return <Cards {...p} multiple={false} value={value === null ? [] : [value]} onChange={(v) => v[0] !== undefined && onChange(v[0])} />;
}

interface MultiProps extends CardsProps {
  values: string[];
  onToggle(v: string, on: boolean): void;
}

export function MultiField({ values, onToggle, ...p }: MultiProps) {
  return (
    <Cards
      {...p}
      multiple
      value={values}
      onChange={(next) => {
        const added = next.find((id) => !values.includes(id));
        const removed = values.find((id) => !next.includes(id));
        if (added !== undefined) onToggle(added, true);
        else if (removed !== undefined) onToggle(removed, false);
      }}
    />
  );
}

interface DeferProps extends Omit<FieldProps, 'children' | 'input' | 'list' | 'canWait'> {
  value: Deferrable;
  onChange(v: Deferrable): void;
  /** "None" is a valid answer too (a second checkbox). */
  allowNone?: boolean;
  mono?: boolean;
}

/** A text answer that may be deferred: the field plus an "Answer later" checkbox that disables it (and "None" where it is valid). */
export function DeferField({ k, q = k, errors, value, onChange, allowNone, mono }: DeferProps) {
  const off = value.mode === 'later' || value.mode === 'none';
  const toggle = (mode: 'later' | 'none', on: boolean) => onChange(on ? { ...value, mode } : { ...value, mode: value.value.trim() === '' ? null : 'value' });
  const error = errors[k];
  const help = helpText(q, undefined, false);
  return (
    <FormField
      data-invalid={error ? 'true' : undefined}
      label={
        <>
          {t(questionKey(q))} {t('createOrg.canWait')}
        </>
      }
      hint={help || undefined}
      error={error ? t(error) : undefined}
    >
      {(c) => (
        <>
          <TextInput id={c.id} aria-describedby={c['aria-describedby']} invalid={c.invalid} variant={mono ? 'code' : 'text'} value={value.value} disabled={off} spellCheck={false} autoComplete="off" onChange={(e) => onChange({ mode: e.target.value.trim() === '' ? null : 'value', value: e.target.value })} />
          <Checkbox label={t('createOrg.answerLater')} checked={value.mode === 'later'} onChange={(e) => toggle('later', e.target.checked)} />
          {allowNone && <Checkbox label={t('createOrg.o.none')} checked={value.mode === 'none'} onChange={(e) => toggle('none', e.target.checked)} />}
        </>
      )}
    </FormField>
  );
}

interface SelectProps extends Omit<FieldProps, 'children' | 'input' | 'list'> {
  value: string;
  onChange(v: string): void;
  /** The first, empty option is "Choose…": the field starts with nothing picked. */
  options: { value: string; label: string }[];
}

export function SelectField({ k, q = k, errors, value, onChange, options, canWait, label }: SelectProps) {
  const error = errors[k];
  const help = helpText(q, label, false);
  return (
    <FormField
      data-invalid={error ? 'true' : undefined}
      label={
        <>
          {label ?? t(questionKey(q))}
          {canWait && <> {t('createOrg.canWait')}</>}
        </>
      }
      hint={help || undefined}
      error={error ? t(error) : undefined}
    >
      {(c) => (
        <Select id={c.id} aria-describedby={c['aria-describedby']} invalid={c.invalid} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t('createOrg.choose')}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}

/** A language chosen from a list of names (each in its own language); the value is the two-letter code. Reusable wherever a language is asked. */
export function LanguageField({ k, q = k, errors, value, onChange }: { k: string; q?: string; errors: Errors; value: string; onChange(code: string): void }) {
  return <SelectField k={k} q={q} errors={errors} value={value} onChange={onChange} options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))} />;
}

/** A notice from the wizard. */
export function Notice({ children }: { children: ReactNode }) {
  return <Banner tone="neutral">{children}</Banner>;
}
