import { useState, type MouseEvent } from 'react';
import { SKILL_NAME_MAX } from '../../shared/skills';
import { composeDescription, newSkillChecks } from '../../shared/skills-edit';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { Markdown } from '../Markdown';
import { TriangleAlert } from '../icons';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/**
 * "Write a new skill": name, what it does, when to use it and the instructions in a plain Markdown box with a preview. The checks run
 * as you type (the same function main uses before it writes anything). The skill lands in the waiting list, "Yours", not connected.
 */
export function NewSkillDialog({ onClose, onCreated }: { onClose(): void; onCreated(name: string): void }) {
  const [name, setName] = useState('');
  const [what, setWhat] = useState('');
  const [when, setWhen] = useState('');
  const [body, setBody] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const input = { name, whatItDoes: what, whenToUse: when, body };
  const problems = newSkillChecks(input);
  // A missing field is not nagged about (the button stays off); what is wrong with what was typed is shown.
  const shown = problems.filter((p) => !p.key.endsWith('Missing'));
  const description = composeDescription(what, when);

  const create = async () => {
    if (problems.length > 0 || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api().writeNewSkill(input);
      if (r.ok) onCreated(r.name);
      else if (r.error === 'exists') {
        setNotice(t('skills.new.exists', { name, suggestion: r.suggestion }));
        setName(r.suggestion);
      } else if (r.error === 'invalid') setError(r.problems.map((p) => t(p.key, p.values)).join(' '));
      else setError(t('skills.new.err.writeFailed'));
    } catch (e) {
      setError(ipcReason(e));
    } finally {
      setBusy(false);
    }
  };
  // Links in the preview are only shown, never followed.
  const noLinks = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <Modal open onClose={onClose} label={t('skills.new.title')}>
      <h2>{t('skills.new.title')}</h2>
      <form
        className="skills-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="skills-field">
          <span>{t('skills.new.name')}</span>
          <input className="input mono" autoFocus spellCheck={false} autoCapitalize="off" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          <span className="muted">{t('skills.new.name.hint', { max: SKILL_NAME_MAX })}</span>
        </label>
        <label className="skills-field">
          <span>{t('skills.new.what')}</span>
          <input className="input" value={what} onChange={(e) => setWhat(e.target.value)} />
        </label>
        <label className="skills-field">
          <span>{t('skills.new.when')}</span>
          <input className="input" value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
        {description && (
          <p className="muted skills-new-desc">
            {t('skills.new.description')}: {description}
          </p>
        )}
        <div className="skills-field">
          <div className="skills-section-head">
            <span id="skills-new-body-label">{t('skills.new.body')}</span>
            <div className="row">
              <Button type="button" variant="quiet" aria-pressed={!previewing} onClick={() => setPreviewing(false)}>
                {t('skills.new.write')}
              </Button>
              <Button type="button" variant="quiet" aria-pressed={previewing} onClick={() => setPreviewing(true)}>
                {t('skills.new.preview')}
              </Button>
            </div>
          </div>
          {previewing ? (
            <div className="skills-md skills-new-preview" aria-label={t('skills.new.preview')} onClickCapture={noLinks}>
              {body.trim() ? <Markdown text={body} /> : <p className="muted">{t('skills.new.preview.empty')}</p>}
            </div>
          ) : (
            <textarea className="input skills-textarea skills-edit-text mono" aria-labelledby="skills-new-body-label" spellCheck={false} rows={10} value={body} onChange={(e) => setBody(e.target.value)} />
          )}
        </div>
        {shown.length > 0 && (
          <ul className="skills-plain-list" aria-label={t('skills.edit.checks')}>
            {shown.map((p) => (
              <li key={p.key} className="skills-attention-text">
                <TriangleAlert size={12} /> {t(p.key, p.values)}
              </li>
            ))}
          </ul>
        )}
        {notice && (
          <p className="skills-attention-text" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="row end">
          <Button type="button" onClick={onClose}>
            {t('skills.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} loadingLabel={t('skills.new.creating')} disabled={problems.length > 0}>
            {t('skills.new.create')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
