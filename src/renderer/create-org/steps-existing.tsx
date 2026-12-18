// The first screens of the create flow: "Start fresh" or "I already have a system", and the intro with the notes folder picker.
import { t } from '../../shared/strings';
import { Button, WizardFolder } from '@ceo-of-agents/design-system';
import { helpKey, questionKey } from '../create-org-logic';
import { ChoiceField, Subhead } from './fields';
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
  const picked = mode === 'picked' && path !== '' && !problem;
  const none = mode === 'none' && !problem;
  return (
    <>
      <p className="co-lead">{t('createOrg.existing.intro')}</p>
      <section aria-labelledby="co-existing-reads" className="co-text">
        <Subhead id="co-existing-reads">{t('createOrg.existing.reads.title')}</Subhead>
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
      <section aria-labelledby="co-existing-access" className="co-text">
        <Subhead id="co-existing-access">{t('createOrg.existing.access.title')}</Subhead>
        <p className="co-help">{t('createOrg.existing.access')}</p>
        <p className="co-help">{t('createOrg.existing.local')}</p>
      </section>
      <div id="co-notes" data-invalid={errors['existing.notes'] ? 'true' : undefined} className="co-text">
        <Subhead>{t(questionKey('existing.notes'))}</Subhead>
        <WizardFolder
          text={none ? t('createOrg.existing.noneChosen') : t(helpKey('existing.notes'))}
          chooseLabel={t('createOrg.existing.choose')}
          changeLabel={t('createOrg.existing.change')}
          onChoose={onChoose}
          path={picked ? path : undefined}
          error={problem ? t(`createOrg.existing.${problem}`) : errors['existing.notes'] ? t(errors['existing.notes']) : undefined}
        />
      </div>
      {none && (
        <div>
          <Button variant="quiet" onClick={onChoose}>
            {t('createOrg.existing.useFolder')}
          </Button>
        </div>
      )}
      {!picked && !none && !problem && (
        <div>
          <Button variant="quiet" onClick={onNone}>
            {t('createOrg.existing.none')}
          </Button>
        </div>
      )}
      {problem && (
        <div className="co-row">
          <Button size="sm" onClick={onChoose}>
            {t('createOrg.existing.tryAgain')}
          </Button>
          <Button size="sm" onClick={onNone}>
            {t('createOrg.existing.skip')}
          </Button>
        </div>
      )}
    </>
  );
}
