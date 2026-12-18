import { useState, type MouseEvent } from 'react';
import { Banner, Button, Dialog, FormField, Tab, TabList, TabPanel, Tabs, TextInput, Textarea } from '@ceo-of-agents/design-system';
import { SKILL_NAME_MAX } from '../../shared/skills';
import { composeDescription, newSkillChecks } from '../../shared/skills-edit';
import { t } from '../../shared/strings';
import { api } from '../api';
import { ipcReason } from '../logic';
import { Markdown } from '../Markdown';

/**
 * "Write a new skill": name, what it does, when to use it and the instructions in a plain Markdown box with a preview. The checks run
 * as you type (the same function main uses before it writes anything). The skill lands in the waiting list, "Yours", not connected.
 */
export function NewSkillDialog({ onClose, onCreated }: { onClose(): void; onCreated(name: string): void }) {
  const [name, setName] = useState('');
  const [what, setWhat] = useState('');
  const [when, setWhen] = useState('');
  const [body, setBody] = useState('');
  const [view, setView] = useState('write');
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
    <Dialog
      open
      onClose={onClose}
      title={t('skills.new.title')}
      size="lg"
      error={error ?? undefined}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('skills.cancel')}
          </Button>
          <Button type="submit" form="skill-new-form" variant="primary" loading={busy} disabled={problems.length > 0}>
            {busy ? t('skills.new.creating') : t('skills.new.create')}
          </Button>
        </>
      }
    >
      <form
        id="skill-new-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <FormField label={t('skills.new.name')} hint={t('skills.new.name.hint', { max: SKILL_NAME_MAX })}>
          {(control) => <TextInput {...control} variant="code" spellCheck={false} autoCapitalize="off" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}
        </FormField>
        <FormField label={t('skills.new.what')}>{(control) => <TextInput {...control} value={what} onChange={(e) => setWhat(e.target.value)} />}</FormField>
        <FormField label={t('skills.new.when')} hint={description ? `${t('skills.new.description')}: ${description}` : undefined}>
          {(control) => <TextInput {...control} value={when} onChange={(e) => setWhen(e.target.value)} />}
        </FormField>
        <FormField label={t('skills.new.body')} group>
          {(control) => (
            <Tabs variant="underline" value={view} onValueChange={setView}>
              <TabList aria-labelledby={control['aria-labelledby']}>
                <Tab value="write">{t('skills.new.write')}</Tab>
                <Tab value="preview">{t('skills.new.preview')}</Tab>
              </TabList>
              <TabPanel value="write">
                <Textarea aria-label={t('skills.new.body')} spellCheck={false} rows={10} value={body} onChange={(e) => setBody(e.target.value)} />
              </TabPanel>
              <TabPanel value="preview">
                <div aria-label={t('skills.new.preview')} onClickCapture={noLinks}>
                  {body.trim() ? <Markdown text={body} /> : <p>{t('skills.new.preview.empty')}</p>}
                </div>
              </TabPanel>
            </Tabs>
          )}
        </FormField>
        {shown.length > 0 && (
          <ul aria-label={t('skills.edit.checks')}>
            {shown.map((p) => (
              <li key={p.key}>{t(p.key, p.values)}</li>
            ))}
          </ul>
        )}
        {notice && (
          <Banner role="status" tone="warning">
            {notice}
          </Banner>
        )}
      </form>
    </Dialog>
  );
}
