// The done state (spec section 9) and the error state (section 10) of "Create a new org": the design system's screens, fed with what the setup reported.
import { useState } from 'react';
import { CreateOrgAsking, CreateOrgDone, CreateOrgFailed, Disclosure, type DoneItem } from '@ceo-of-agents/design-system';
import type { SetupFacts } from '../../shared/setup';
import { t } from '../../shared/strings';
import { INSTALL_COMMAND, initFleetCommand } from '../create-org-run';
import { isWindows } from '../platform';
import { Markdown } from '../Markdown';
import { useBringSkills, type BringSkills, type BringSkillsProps } from './BringSkills';

const item = (id: string, tone: DoneItem['tone'], text: string, command?: string): DoneItem => ({ id, tone, text, command, stateWord: t(tone === 'done' ? 'prereq.status.done' : 'prereq.status.action') });

interface DoneProps {
  name: string;
  cosName: string;
  folder: string;
  facts: SetupFacts;
  todoCount: number;
  /** The wizard's last message. */
  message: string | null;
  error: string | null;
  opening: boolean;
  onOpen(): void;
  /** A reply to the wizard (the run is still alive until the CEO opens the org). */
  onSend(text: string): void;
  /** The "Bring your skills" section's data and toasts. */
  skills: BringSkillsProps;
}

/**
 * The package's done view always draws "Bring your skills" (its `skills` prop cannot be left out) and shows its details as plain code.
 * While the setup is incomplete, or with no skills data, the section is hidden (`co-done-plain`) and the placeholder below is never seen;
 * the details are drawn here as Markdown. Both go away when the package makes the section optional and the details rich (design-system issue 37).
 */
const HIDDEN_SKILLS: BringSkills['skills'] = { title: t('createOrg.done.skills.heading'), hint: t('createOrg.done.skills.hint'), importFolderLabel: t('createOrg.done.skills.folder'), importLinkLabel: t('createOrg.done.skills.link') };

export function DoneView({ skills, ...p }: Omit<DoneProps, 'skills'> & { skills?: BringSkillsProps }) {
  return skills ? <DoneWithSkills {...p} skills={skills} /> : <DoneBody {...p} bring={null} />;
}

function DoneWithSkills({ skills, ...p }: DoneProps) {
  return <DoneBody {...p} bring={useBringSkills(skills)} />;
}

function DoneBody({ name, cosName, folder, facts, todoCount, message, error, opening, onOpen, onSend, bring }: Omit<DoneProps, 'skills'> & { bring: BringSkills | null }) {
  // The plugin is not enabled or nothing was committed: the wizard may still be waiting for an answer (the app cannot read its
  // questions), so its last message stays visible with the reply box.
  const incomplete = !facts.pluginEnabled || !facts.commit;
  const [reply, setReply] = useState('');
  const showSkills = bring !== null && !incomplete;
  return (
    <>
      <div className={showSkills ? undefined : 'co-done-plain'}>
        <CreateOrgDone
          title={t('createOrg.ready', { name })}
          checklistLabel={t('createOrg.checklist')}
          items={[
            item('hq', 'done', t('createOrg.done.hq', { folder })),
            facts.pluginEnabled ? item('plugin', 'done', t('createOrg.done.plugin')) : item('plugin', 'action', t('createOrg.done.pluginNo'), INSTALL_COMMAND),
            facts.commit ? item('saved', 'done', t('createOrg.done.saved', { commit: facts.commit })) : item('saved', 'action', t('createOrg.done.savedNo')),
            item('todos', 'done', t('createOrg.done.todos', { count: todoCount })),
          ]}
          skills={showSkills ? bring.skills : HIDDEN_SKILLS}
          openLabel={t('createOrg.openCos', { cosName })}
          openLoadingLabel={t('createOrg.opening')}
          opening={opening}
          onOpen={onOpen}
          openError={error ?? undefined}
          detailsLabel={t('createOrg.details')}
        />
      </div>
      {!incomplete && message && (
        <div className="co-run-extra">
          <Disclosure label={t('createOrg.details')}>
            <div className="text md">
              <Markdown text={message} />
            </div>
          </Disclosure>
        </div>
      )}
      {incomplete && message && (
        <CreateOrgAsking
          title={t('createOrg.lastMessage')}
          message={
            <div className="text md">
              <Markdown text={message} />
            </div>
          }
          replyLabel={t('createOrg.reply')}
          replyHint={t('composer.hint')}
          sendLabel={t('createOrg.send')}
          value={reply}
          onChange={setReply}
          onSend={() => {
            const text = reply.trim();
            if (text === '') return;
            setReply('');
            onSend(text);
          }}
        />
      )}
      {showSkills && bring.dialogs}
    </>
  );
}

interface FailedProps {
  /** The hq exists but a check failed (title "Created with problems"), else "The org was not created". */
  created: boolean;
  /** What the wizard reported, verbatim. */
  text: string;
  answersFile: string;
  folder: string;
  steps: string[];
  /** "Try again" only while the folder is still empty. */
  canRetry: boolean;
  onRetry(): void;
  onBack(): void;
}

export function FailedView({ created, text, answersFile, folder, steps, canRetry, onRetry, onBack }: FailedProps) {
  return (
    <CreateOrgFailed
      bannerText={t(created ? 'createOrg.problemsBanner' : 'createOrg.failedBanner')}
      title={t(created ? 'createOrg.problems' : 'createOrg.failed')}
      message={text}
      keptLine={t('createOrg.answersKept')}
      answersPath={answersFile || undefined}
      runLine={answersFile ? t(isWindows() ? 'createOrg.terminalWindows' : 'createOrg.terminal', { folder }) : undefined}
      command={answersFile ? initFleetCommand(answersFile) : undefined}
      retryLabel={canRetry ? t('createOrg.tryAgain') : undefined}
      onRetry={onRetry}
      backLabel={t('createOrg.backToSummary')}
      onBack={onBack}
      detailsLabel={t('createOrg.details')}
      details={steps.length > 0 ? steps.join('\n') : undefined}
    />
  );
}
