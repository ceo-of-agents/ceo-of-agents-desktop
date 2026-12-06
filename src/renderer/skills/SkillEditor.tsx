import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { EditError } from '../../shared/skills-api';
import { previewSkillMd, type SkillCheckProblem } from '../../shared/skills-edit';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { File as FileIcon, TriangleAlert } from '../icons';
import { Button } from '../ui/Button';
import type { Notify, SkillItem } from './skills-logic';

interface Buf {
  /** What the box holds. */
  text: string;
  /** The text as last read or saved (the box is "not saved" while it differs). */
  saved: string;
  /** The token the next save sends back. */
  version: string;
}
type Slot = Buf | 'loading' | { error: EditError };

const isBuf = (s: Slot | undefined): s is Buf => !!s && s !== 'loading' && !('error' in s);

export interface EditorProps {
  item: SkillItem;
  /** The lists are read again after a save (the problems and the fingerprint follow the new text). */
  onSaved(): void;
  onClose(): void;
  onNotify: Notify;
}

/**
 * The editor of one skill: its text files on the left, a plain text box for the chosen one, Save, and for SKILL.md a live preview of the
 * header checks (for a skill waiting to be added also the account checks). Existing files only; nothing is renamed, created or run.
 */
export function SkillEditor({ item, onSaved, onClose, onNotify }: EditorProps) {
  const pending = item.source.kind === 'personal-pending';
  const files = item.skill.files.filter((f) => !f.binary);
  const first = files.find((f) => f.path === 'SKILL.md') ?? files[0];
  const [selected, setSelected] = useState<string | null>(first?.path ?? null);
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = (path: string) => {
    setSlots((s) => ({ ...s, [path]: 'loading' }));
    api()
      .readSkillFileForEdit(item.source.id, item.folder, path)
      .then((r) => alive.current && setSlots((s) => ({ ...s, [path]: r.ok ? { text: r.text, saved: r.text, version: r.version } : { error: r.error } })))
      .catch(() => alive.current && setSlots((s) => ({ ...s, [path]: { error: 'unreadable' } })));
  };
  useEffect(() => {
    if (selected && slots[selected] === undefined) load(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const slot = selected ? slots[selected] : undefined;
  const dirtyPaths = Object.entries(slots).filter(([, s]) => isBuf(s) && s.text !== s.saved).map(([p]) => p);
  const dirty = dirtyPaths.length > 0;
  const choose = (path: string) => {
    setSelected(path);
    setMessage(null);
    setConflict(false);
  };
  const edit = (text: string) => {
    if (!selected) return;
    setSlots((s) => {
      const cur = s[selected];
      return isBuf(cur) ? { ...s, [selected]: { ...cur, text } } : s;
    });
  };
  const save = async () => {
    if (!selected || !isBuf(slot) || saving) return;
    const path = selected;
    const { text, version } = slot;
    setSaving(true);
    setMessage(null);
    setConflict(false);
    try {
      const r = await api().saveSkillFile(item.source.id, item.folder, path, text, version);
      if (!alive.current) return;
      if (r.ok) {
        setSlots((s) => {
          const cur = s[path];
          return isBuf(cur) ? { ...s, [path]: { text: cur.text, saved: text, version: r.version } } : s;
        });
        onNotify(t(pending ? 'skills.edit.saved.pending' : 'skills.edit.saved.org'));
        onSaved();
      } else if (r.error === 'changed') setConflict(true);
      else setMessage(t(`skills.edit.err.${r.error}`));
    } catch (e) {
      if (alive.current) setMessage(ipcReason(e));
    } finally {
      if (alive.current) setSaving(false);
    }
  };
  const close = () => (dirty ? setLeaving(true) : onClose());
  // Escape never throws edits away: it asks first when there are any, and the Skills view does not also go back.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    close();
  };

  const preview = selected === 'SKILL.md' && isBuf(slot) ? previewSkillMd(slot.text, item.folder, pending) : null;
  const checkText = (p: SkillCheckProblem) => t(p.key, p.values);

  return (
    <article className="skills-detail skills-editor" aria-labelledby="skill-edit-title" onKeyDown={onKeyDown}>
      <header className="skills-detail-head">
        <h1 id="skill-edit-title">{t('skills.edit.title', { skill: item.skill.name })}</h1>
        <div className="skills-actions">
          <Button onClick={close}>{t('skills.edit.back')}</Button>
        </div>
      </header>
      {leaving && (
        <div className="skills-plate attention" role="alert">
          <span>{t('skills.edit.leave')}</span>
          <div className="row">
            <Button onClick={() => setLeaving(false)}>{t('skills.edit.leave.no')}</Button>
            <Button variant="primary" onClick={onClose}>
              {t('skills.edit.leave.yes')}
            </Button>
          </div>
        </div>
      )}
      <div className="skills-files skills-edit-body">
        <ul className="skills-files-list" aria-label={t('skills.edit.files')}>
          {files.map((f) => (
            <li key={f.path}>
              <button type="button" className={`skills-file${selected === f.path ? ' selected' : ''}`} aria-current={selected === f.path ? 'true' : undefined} onClick={() => choose(f.path)}>
                <FileIcon size={14} />
                <span className="skills-ellipsis">{f.path}</span>
                {dirtyPaths.includes(f.path) && <span className="muted skills-edit-dot">{t('skills.edit.dirty')}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="skills-file-view" aria-live="polite">
          {!selected && <p className="muted">{t('skills.edit.pick')}</p>}
          {slot === 'loading' && <p className="muted">{t('loading')}</p>}
          {slot && slot !== 'loading' && 'error' in slot && <p className="error-text">{t(`skills.edit.err.${slot.error}`)}</p>}
          {isBuf(slot) && selected && (
            <>
              <textarea
                className="input skills-textarea skills-edit-text mono"
                aria-label={t('skills.edit.label', { path: selected })}
                spellCheck={false}
                value={slot.text}
                onChange={(e) => edit(e.target.value)}
              />
              {conflict && (
                <div className="skills-plate attention" role="alert">
                  <span>{t('skills.edit.changed')}</span>
                  <Button
                    onClick={() => {
                      setConflict(false);
                      load(selected);
                    }}
                  >
                    {t('skills.edit.reload')}
                  </Button>
                </div>
              )}
              {message && (
                <p className="error-text" role="alert">
                  {message}
                </p>
              )}
              <div className="row end">
                <Button variant="primary" loading={saving} loadingLabel={t('skills.edit.saving')} disabled={slot.text === slot.saved} onClick={() => void save()}>
                  {t('skills.edit.save')}
                </Button>
              </div>
            </>
          )}
          {preview && (
            <section className="skills-edit-checks" aria-labelledby="skill-edit-checks">
              <h2 id="skill-edit-checks" className="skills-h2">
                {t('skills.edit.checks')}
              </h2>
              {preview.problems.length === 0 ? (
                <p className="muted">{t('skills.edit.checks.ok')}</p>
              ) : (
                <ul className="skills-plain-list" aria-label={t('skills.edit.checks')}>
                  {preview.problems.map((p) => (
                    <li key={p} className="skills-attention-text">
                      <TriangleAlert size={12} /> {t(`skills.problem.${p}`)}
                    </li>
                  ))}
                </ul>
              )}
              {pending && (
                <>
                  <h3 className="skills-h3">{t('skills.edit.account')}</h3>
                  {preview.account.length === 0 ? (
                    <p className="muted">{t('skills.edit.account.ok')}</p>
                  ) : (
                    <ul className="skills-plain-list" aria-label={t('skills.edit.account')}>
                      {preview.account.map((p) => (
                        <li key={p.key} className="skills-attention-text">
                          <TriangleAlert size={12} /> {checkText(p)}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="muted">{t('skills.edit.account.note')}</p>
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </article>
  );
}
