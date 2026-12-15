import { useState } from 'react';
import { CLAUDE_AI_SKILLS_URL } from '../../shared/skills';
import type { AddedSkill, ImportCandidate, SkipReason } from '../../shared/skills-api';
import { t, tn } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { TriangleAlert } from '../icons';
import { accountProblemsText, addedLine, candidateSelectable, importReasonText, initialPick, sizeText, skippedText } from './skills-logic';

/** "Import from a link…": one https link; the download happens in main, into a temporary folder. The checklist comes next. */
export function LinkDialog({ onClose, onStaged }: { onClose(): void; onStaged(stage: StagedImport): void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api().importSkillsFromLink(url.trim());
      if (!r.ok) setError(importReasonText(r.reason));
      else onStaged({ stage: r.stage, label: r.origin.label, kind: 'link', candidates: r.candidates, commit: r.commit, unpinned: r.unpinned });
    } catch (e) {
      setError(ipcReason(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} label={t('skills.import.link.title')}>
      <h2>{t('skills.import.link.title')}</h2>
      <form
        className="skills-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <label className="skills-field">
          <span>{t('skills.import.link.label')}</span>
          {/* eslint-disable-next-line no-restricted-syntax -- an example address, not language text */}
          <input className="input" type="url" inputMode="url" autoFocus spellCheck={false} placeholder="https://github.com/acme/skills" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <p className="muted">{t('skills.import.link.hint')}</p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="row end">
          <Button type="button" onClick={onClose}>
            {t('skills.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} loadingLabel={t('skills.import.link.going')} disabled={!url.trim()}>
            {t('skills.import.link.go')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** What a folder or a link import found, waiting for the user to tick. */
export interface StagedImport {
  stage: string;
  /** The folder's name, or the link. */
  label: string;
  kind: 'folder' | 'link';
  candidates: ImportCandidate[];
  commit?: string;
  unpinned?: boolean;
}

/** The checklist: every skill that can be added starts ticked; one with problems or one already waiting cannot be ticked. */
export function PickDialog({ staged, onCancel, onDone }: { staged: StagedImport; onCancel(): void; onDone(result: DoneInfo): void }) {
  const [picked, setPicked] = useState<Set<string>>(() => initialPick(staged.candidates));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = (id: string) => setPicked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const add = async () => {
    if (picked.size === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api().commitSkillImport(staged.stage, [...picked]);
      if (!r.ok) setError(importReasonText(r.reason));
      else onDone({ added: r.added, skipped: r.skipped });
    } catch (e) {
      setError(ipcReason(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onCancel} label={t('skills.import.pick.title')}>
      <h2>{t('skills.import.pick.title')}</h2>
      <p className="muted">
        {t('skills.import.pick.from', { origin: staged.label })}
        {staged.commit && staged.kind === 'link' ? ` · ${t(staged.unpinned ? 'skills.import.pick.unpinned' : 'skills.import.pick.pinned', { commit: staged.commit.replace(/^sha256:/, '').slice(0, 12) })}` : ''}
      </p>
      <ul className="skills-pick" aria-label={t('skills.import.pick.title')}>
        {staged.candidates.map((c) => {
          const ok = candidateSelectable(c);
          const account = accountProblemsText(c.accountProblems);
          return (
            <li key={c.id} className="skills-pick-row">
              <label className="skills-check">
                <input type="checkbox" checked={picked.has(c.id)} disabled={!ok} onChange={() => toggle(c.id)} />
                <span className="skills-check-label">
                  <strong>{c.name}</strong>
                  <span className="muted skills-pick-desc">{c.description}</span>
                </span>
              </label>
              <span className="muted skills-pick-meta">
                {t('skills.import.files', { count: c.files, size: sizeText(c.sizeBytes) })}
                {c.hasScripts ? ` · ${t('skills.import.scripts')}` : ''}
                {c.hasAllowedTools ? ` · ${t('skills.import.tools')}` : ''}
              </span>
              {c.problems.length > 0 && (
                <span className="skills-pick-note error-text">
                  {t('skills.import.pick.cannot', { problems: c.problems.map((p) => t(`skills.problem.${p}`)).join(' ') })}
                </span>
              )}
              {c.exists && <span className="skills-pick-note muted">{t('skills.import.exists')}</span>}
              {ok && account && (
                <span className="skills-pick-note skills-attention-text">
                  <TriangleAlert size={12} /> {t('skills.import.needsChanges.detail', { problems: account })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="muted">{t('skills.import.pick.note')}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="row end">
        <Button onClick={onCancel}>{t('skills.cancel')}</Button>
        <Button variant="primary" loading={busy} loadingLabel={t('skills.import.pick.adding')} disabled={picked.size === 0} onClick={() => void add()}>
          {tn('skills.import.pick.add', picked.size)}
        </Button>
      </div>
    </Modal>
  );
}

export interface DoneInfo {
  added: AddedSkill[];
  skipped: Array<{ name: string; reason: SkipReason }>;
}

/** After an import: "N skills added. They are not connected yet." with Connect… (the first, then the next) and the account page. */
export function DoneDialog({ info, onClose, onConnect }: { info: DoneInfo; onClose(): void; onConnect(names: string[]): void }) {
  const names = info.added.map((a) => a.name);
  return (
    <Modal open onClose={onClose} label={t('skills.import.done.title')}>
      <h2>{t('skills.import.done.title')}</h2>
      <p role="status">{addedLine(info.added)}</p>
      {info.added.length > 0 && (
        <>
          <ul className="skills-plain-list">
            {info.added.map((a) => (
              <li key={a.name}>
                <strong>{a.name}</strong>
                {a.accountProblems.length > 0 && (
                  <span className="skills-attention-text">
                    {' '}
                    · <TriangleAlert size={12} /> {t('skills.import.needsChanges')}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="muted">{t('skills.import.done.line')}</p>
        </>
      )}
      {info.skipped.length > 0 && <p className="muted">{t('skills.import.done.skipped', { list: skippedText(info.skipped) })}</p>}
      <div className="row end">
        <Button onClick={onClose}>{t('skills.import.done.close')}</Button>
        {info.added.length > 0 && (
          <>
            <Button onClick={() => void api().openExternal(CLAUDE_AI_SKILLS_URL)}>{t('skills.account.open')}</Button>
            <Button variant="primary" onClick={() => onConnect(names)}>
              {t('skills.connect')}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
