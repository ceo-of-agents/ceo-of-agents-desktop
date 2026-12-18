import { useState } from 'react';
import { Button, Checkbox, Dialog, FormField, TextInput } from '@ceo-of-agents/design-system';
import { CLAUDE_AI_SKILLS_URL } from '../../shared/skills';
import type { AddedSkill, ImportCandidate, SkipReason } from '../../shared/skills-api';
import { t, tn } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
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
    <Dialog
      open
      onClose={onClose}
      title={t('skills.import.link.title')}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('skills.cancel')}
          </Button>
          <Button type="submit" form="skill-link-form" variant="primary" loading={busy} disabled={!url.trim()}>
            {busy ? t('skills.import.link.going') : t('skills.import.link.go')}
          </Button>
        </>
      }
    >
      <form
        id="skill-link-form"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <FormField label={t('skills.import.link.label')} hint={t('skills.import.link.hint')} error={error ?? undefined}>
          {(control) => (
            // eslint-disable-next-line no-restricted-syntax -- an example address, not language text
            <TextInput {...control} type="url" inputMode="url" spellCheck={false} placeholder="https://github.com/acme/skills" value={url} onChange={(e) => setUrl(e.target.value)} />
          )}
        </FormField>
      </form>
    </Dialog>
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
  const toggle = (id: string) =>
    setPicked((s) => {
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
  const origin = `${t('skills.import.pick.from', { origin: staged.label })}${staged.commit && staged.kind === 'link' ? `, ${t(staged.unpinned ? 'skills.import.pick.unpinned' : 'skills.import.pick.pinned', { commit: staged.commit.replace(/^sha256:/, '').slice(0, 12) })}` : ''}`;
  return (
    <Dialog
      open
      onClose={onCancel}
      title={t('skills.import.pick.title')}
      size="lg"
      error={error ?? undefined}
      actions={
        <>
          <Button variant="quiet" onClick={onCancel}>
            {t('skills.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={picked.size === 0} onClick={() => void add()}>
            {busy ? t('skills.import.pick.adding') : tn('skills.import.pick.add', picked.size)}
          </Button>
        </>
      }
    >
      <FormField group label={origin} hint={t('skills.import.pick.note')}>
        {(control) => (
          <div role="group" aria-labelledby={control['aria-labelledby']}>
            {staged.candidates.map((c) => {
              const ok = candidateSelectable(c);
              const account = accountProblemsText(c.accountProblems);
              const meta = [t('skills.import.files', { count: c.files, size: sizeText(c.sizeBytes) }), c.hasScripts ? t('skills.import.scripts') : '', c.hasAllowedTools ? t('skills.import.tools') : ''].filter(Boolean).join(', ');
              return (
                <Checkbox
                  key={c.id}
                  label={c.name}
                  checked={picked.has(c.id)}
                  disabled={!ok}
                  onChange={() => toggle(c.id)}
                  hint={
                    <>
                      {c.description}
                      <br />
                      {meta}
                      {c.problems.length > 0 && (
                        <>
                          <br />
                          {t('skills.import.pick.cannot', { problems: c.problems.map((p) => t(`skills.problem.${p}`)).join(' ') })}
                        </>
                      )}
                      {c.exists && (
                        <>
                          <br />
                          {t('skills.import.exists')}
                        </>
                      )}
                      {ok && account && (
                        <>
                          <br />
                          {t('skills.import.needsChanges.detail', { problems: account })}
                        </>
                      )}
                    </>
                  }
                />
              );
            })}
          </div>
        )}
      </FormField>
    </Dialog>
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
    <Dialog
      open
      onClose={onClose}
      title={t('skills.import.done.title')}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('skills.import.done.close')}
          </Button>
          {info.added.length > 0 && (
            <>
              <Button variant="quiet" onClick={() => void api().openExternal(CLAUDE_AI_SKILLS_URL)}>
                {t('skills.account.open')}
              </Button>
              <Button variant="primary" onClick={() => onConnect(names)}>
                {t('skills.connect')}
              </Button>
            </>
          )}
        </>
      }
    >
      <p role="status">{addedLine(info.added)}</p>
      {info.added.length > 0 && (
        <>
          <ul>
            {info.added.map((a) => (
              <li key={a.name}>
                <strong>{a.name}</strong>
                {a.accountProblems.length > 0 ? `, ${t('skills.import.needsChanges')}` : ''}
              </li>
            ))}
          </ul>
          <p>{t('skills.import.done.line')}</p>
        </>
      )}
      {info.skipped.length > 0 && <p>{t('skills.import.done.skipped', { list: skippedText(info.skipped) })}</p>}
    </Dialog>
  );
}
