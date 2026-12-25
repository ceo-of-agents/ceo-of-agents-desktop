// Steps 1 to 5: language and profile, purpose and level, name and id, about the org, file language.
import { useState } from 'react';
import { Button, Disclosure } from '@ceo-of-agents/design-system';
import { t } from '../../shared/strings';
import { stageKey, stagesFor, aboutVariant, renameOrg, suggestOrgId, type Draft } from '../create-org-logic';
import { ChoiceField, LanguageField, Notice, TextField } from './fields';
import type { StepProps } from './types';

const PURPOSES = ['job', 'product', 'startup', 'company', 'personal'] as const;
const LEVELS = ['company', 'holding'] as const;

const meaning = (key: string): string => t(`${key}.m`);

export function LanguageProfileStep({ draft, errors, update }: StepProps) {
  return (
    <>
      <LanguageField k="language.chat" errors={errors} value={draft.language.chat} onChange={(v) => update((d) => void (d.language.chat = v))} />
      <ChoiceField
        k="ceo.profile"
        errors={errors}
        value={draft.profile}
        options={(['technical', 'non-technical'] as const).map((p) => ({ value: p, label: t(`createOrg.o.profile.${p}`), meaning: meaning(`createOrg.o.profile.${p}`) }))}
        onChange={(v) => update((d) => void (d.profile = v as Draft['profile']))}
      />
    </>
  );
}

export function PurposeLevelStep({ draft, errors, changePurpose }: StepProps) {
  return (
    <>
      <ChoiceField
        k="org.purpose"
        errors={errors}
        value={draft.purpose}
        options={PURPOSES.map((p) => ({ value: p, label: t(`createOrg.o.purpose.${p}`), meaning: meaning(`createOrg.o.purpose.${p}`) }))}
        onChange={(v) => changePurpose({ purpose: v as (typeof PURPOSES)[number] })}
      />
      {draft.purpose === 'job' && <Notice>{t('createOrg.n.job')}</Notice>}
      {draft.purpose === 'personal' && <Notice>{t('createOrg.n.personal')}</Notice>}
      {draft.purpose === 'company' && (
        <ChoiceField
          k="org.level"
          errors={errors}
          value={draft.level}
          options={LEVELS.map((l) => ({ value: l, label: t(`createOrg.o.level.${l}`), meaning: meaning(`createOrg.o.level.${l}`) }))}
          onChange={(v) => changePurpose({ level: v as (typeof LEVELS)[number] })}
        />
      )}
      {draft.purpose !== null && draft.purpose !== 'company' && <Notice>{t('createOrg.n.levelNotAsked')}</Notice>}
    </>
  );
}

export function NameIdStep({ draft, errors, update }: StepProps) {
  // The id follows the name; it is only asked under "Advanced options", which opens by itself when the id has an error.
  const [shown, setShown] = useState(false);
  const open = shown || 'org.id' in errors;
  // An id that does not pass comes with one that does, made from the name.
  const suggestion = 'org.id' in errors ? suggestOrgId(draft.id, draft.name) : '';
  const idPreview = draft.id.trim() !== '' && !open ? t('createOrg.idPreview', { id: draft.id.trim(), advanced: t('createOrg.advanced') }) : undefined;
  return (
    <>
      <TextField k="org.name" errors={errors} value={draft.name} hint={idPreview} onChange={(v) => update((d) => renameOrg(d, v))} />
      <Disclosure label={t('createOrg.advanced')} open={open} onToggle={(e) => setShown(e.currentTarget.open)}>
        <TextField
          k="org.id"
          errors={errors}
          value={draft.id}
          mono
          maxLength={8}
          onChange={(v) => update((d) => void (d.id = v))}
          hint={suggestion && suggestion !== draft.id.trim() ? <IdSuggestion id={suggestion} onUse={() => update((d) => void (d.id = suggestion))} /> : undefined}
        />
      </Disclosure>
    </>
  );
}

export function AboutStep({ draft, errors, update }: StepProps) {
  const v = aboutVariant(draft.purpose, draft.level);
  return (
    <>
      <TextField k="about.what" q={`about.what.${v}`} errors={errors} area value={draft.about.what} onChange={(x) => update((d) => void (d.about.what = x))} />
      <TextField k="about.why" q={`about.why.${v}`} errors={errors} area value={draft.about.why} onChange={(x) => update((d) => void (d.about.why = x))} />
      <ChoiceField
        k="about.stage"
        q={`about.stage.${v}`}
        errors={errors}
        value={draft.about.stage}
        options={stagesFor(draft.purpose, draft.level).map((s) => ({ value: s, label: t(stageKey(s)) }))}
        onChange={(x) => update((d) => void (d.about.stage = x))}
      />
    </>
  );
}

export function FileLanguageStep({ draft, errors, update }: StepProps) {
  return <LanguageField k="language.files" errors={errors} value={draft.language.files} onChange={(v) => update((d) => void (d.language.files = v))} />;
}

/** "Use ACME": the valid id made from the name, offered under an id that did not pass. */
function IdSuggestion({ id, onUse }: { id: string; onUse(): void }) {
  return (
    <>
      {t('createOrg.idSuggest', { id })}{' '}
      <Button size="sm" onClick={onUse}>
        {t('createOrg.idUse', { id })}
      </Button>
    </>
  );
}
