import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import { SkillEditor as DsSkillEditor } from '@ceo-of-agents/design-system';
import type { EditError } from '../../shared/skills-api';
import { previewSkillMd, type SkillCheckProblem } from '../../shared/skills-edit';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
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
  /** Where the view's top strip finds "leave": it asks first when there are unsaved edits. */
  leaveRef: MutableRefObject<(() => void) | null>;
}

/**
 * The editor of one skill: its text files on the left, a plain text box for the chosen one, Save, and for SKILL.md a live preview of the
 * header checks (for a skill waiting to be added also the account checks). Existing files only; nothing is renamed, created or run.
 * The look is the design system's `SkillEditor`; this holds the files, the saves and the leave question.
 */
export function SkillEditor({ item, onSaved, onClose, onNotify, leaveRef }: EditorProps) {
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
  // The top strip of the view holds the one "Back to the skill"; it comes here and gets the same question as Escape.
  useEffect(() => {
    leaveRef.current = close;
    return () => {
      leaveRef.current = null;
    };
  });
  // Escape never throws edits away: it asks first when there are any, and the Skills view does not also go back.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    close();
  };

  const preview = selected === 'SKILL.md' && isBuf(slot) ? previewSkillMd(slot.text, item.folder, pending) : null;
  const checkText = (p: SkillCheckProblem) => t(p.key, p.values);
  const chooseText = !selected ? t('skills.edit.pick') : slot === 'loading' ? t('loading') : slot && 'error' in slot ? t(`skills.edit.err.${slot.error}`) : t('skills.edit.pick');

  // The checks show only for SKILL.md, the account checks only for a skill waiting to be added, and a failed save is told under the text.
  return (
    <div className="skills-editor" onKeyDown={onKeyDown}>
      <DsSkillEditor
        title={t('skills.edit.title', { skill: item.skill.name })}
        backLabel={t('skills.edit.back')}
        onBack={close}
        hideBackButton
        leave={leaving ? { text: t('skills.edit.leave'), keepLabel: t('skills.edit.leave.no'), leaveLabel: t('skills.edit.leave.yes'), onKeep: () => setLeaving(false), onLeave: onClose } : undefined}
        filesLabel={t('skills.edit.files')}
        files={files.map((f) => ({ path: f.path, selected: f.path === selected && isBuf(slot), changed: dirtyPaths.includes(f.path) }))}
        onSelectFile={choose}
        notSavedLabel={t('skills.edit.dirty')}
        chooseText={chooseText}
        textLabel={selected ? t('skills.edit.label', { path: selected }) : undefined}
        value={isBuf(slot) ? slot.text : ''}
        onChange={edit}
        disk={conflict && selected ? { text: t('skills.edit.changed'), reloadLabel: t('skills.edit.reload'), onReload: () => { setConflict(false); load(selected); } } : undefined}
        saveLabel={saving ? t('skills.edit.saving') : t('skills.edit.save')}
        saving={saving}
        saveDisabled={!isBuf(slot) || slot.text === slot.saved}
        onSave={() => void save()}
        checksHeading={t('skills.edit.checks')}
        checks={preview ? (preview.problems.length === 0 ? [t('skills.edit.checks.ok')] : preview.problems.map((p) => t(`skills.problem.${p}`))) : []}
        accountHeading={t('skills.edit.account')}
        accountChecks={preview && pending ? (preview.account.length === 0 ? [t('skills.edit.account.ok')] : preview.account.map(checkText)) : []}
        accountNote={pending ? t('skills.edit.account.note') : undefined}
        error={isBuf(slot) && selected && message ? message : undefined}
        checksHidden={!preview}
        accountChecksHidden={!pending}
      />
    </div>
  );
}
