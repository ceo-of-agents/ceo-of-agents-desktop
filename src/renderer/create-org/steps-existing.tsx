// The first screens of the create flow: "Start fresh" or "I already have a system", and the intro with the notes folder picker.
import { t } from '../../shared/strings';
import { Button } from '../ui/Button';
import { ChoiceField, ErrorLine, Field } from './fields';
import type { StepProps } from './types';

/** First screen after the requirements: neither choice is preselected. */
export function StartStep({ draft, errors, update }: StepProps) {
  return (
    <ChoiceField
      k="setup.start"
      errors={errors}
      columns={2}
      value={draft.existing}
      options={(['fresh', 'existing'] as const).map((m) => ({ value: m, label: t(`createOrg.o.start.${m}`), meaning: t(`createOrg.o.start.${m}.m`) }))}
      onChange={(v) =>
        update((d) => {
          d.existing = v as 'fresh' | 'existing';
          // Starting fresh forgets a notes folder picked before.
          if (v === 'fresh') d.notes = { mode: null, path: '' };
        })
      }
    />
  );
}

/** What went wrong with the folder access in the app, shown with "Try again" and "Skip". */
export type NotesProblem = 'cancelled' | 'unreadable';

interface ExistingProps {
  mode: 'picked' | 'none' | null;
  path: string;
  problem: NotesProblem | null;
  errors: Record<string, string>;
  onChoose(): void;
  onNone(): void;
}

/** The intro (what is read, why, what is never read), the note before the macOS prompt, and the notes folder choice. */
export function ExistingStep({ mode, path, problem, errors, onChoose, onNone }: ExistingProps) {
  return (
    <>
      <p className="co-intro">{t('createOrg.existing.intro')}</p>
      <section className="co-sum" aria-labelledby="co-existing-reads">
        <h3 id="co-existing-reads">{t('createOrg.existing.reads.title')}</h3>
        <ul>
          {[1, 2, 3].map((n) => (
            <li key={n}>{t(`createOrg.existing.reads.${n}`)}</li>
          ))}
        </ul>
      </section>
      <p className="co-help">{t('createOrg.existing.why')}</p>
      <p className="co-help">{t('createOrg.existing.never')}</p>
      <p className="co-help">{t('createOrg.existing.chatAsks')}</p>
      <p className="co-help">{t('createOrg.existing.protect')}</p>
      <section className="co-sum" aria-labelledby="co-existing-access">
        <h3 id="co-existing-access">{t('createOrg.existing.access.title')}</h3>
        <p className="co-help">{t('createOrg.existing.access')}</p>
        <p className="co-help">{t('createOrg.existing.local')}</p>
      </section>
      <Field k="existing.notes" errors={errors} group="group">
        {mode === 'picked' && path !== '' && !problem ? (
          <div className="co-folder">
            <code className="co-path" id="co-notes-path">
              {path}
            </code>
            <Button id="co-notes-choose" small onClick={onChoose}>
              {t('createOrg.existing.change')}
            </Button>
          </div>
        ) : mode === 'none' && !problem ? (
          <>
            <p className="co-help" id="co-notes-none">
              {t('createOrg.existing.noneChosen')}
            </p>
            <Button id="co-notes-choose" small onClick={onChoose}>
              {t('createOrg.existing.useFolder')}
            </Button>
          </>
        ) : (
          <div className="row">
            <Button id="co-notes-choose" onClick={onChoose}>
              {t('createOrg.existing.choose')}
            </Button>
            {!problem && <Button onClick={onNone}>{t('createOrg.existing.none')}</Button>}
          </div>
        )}
        {problem && (
          <div id="co-notes-problem" role="alert">
            <ErrorLine text={t(`createOrg.existing.${problem}`)} />
            <div className="row">
              <Button small onClick={onChoose}>
                {t('createOrg.existing.tryAgain')}
              </Button>
              <Button small onClick={onNone}>
                {t('createOrg.existing.skip')}
              </Button>
            </div>
          </div>
        )}
      </Field>
    </>
  );
}
