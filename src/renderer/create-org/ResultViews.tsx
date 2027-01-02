// The done state (spec section 9) and the error state (section 10) of "Create a new org": the design system's screens, fed with what the setup reported.
import { useRef, useState } from 'react';
import { Button, CreateOrgAsking, CreateOrgDone, CreateOrgFailed, type DoneItem } from '@ceo-of-agents/design-system';
import type { SetupFacts, SetupPluginInstall } from '../../shared/setup';
import { t } from '../../shared/strings';
import { initFleetCommand } from '../create-org-run';
import { Details } from '../command-box';
import { Markdown } from '../Markdown';
import { ClaudeFix } from '../ClaudeFix';
import { useBringSkills, type BringSkills, type BringSkillsProps } from './BringSkills';

const item = (id: string, tone: DoneItem['tone'], text: string): DoneItem => ({ id, tone, text, stateWord: t(tone === 'done' ? 'prereq.status.done' : 'prereq.status.action') });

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
  /** Installs the add-on into the new org's folder; the facts then arrive updated. */
  onInstallPlugin(): Promise<SetupPluginInstall>;
  /** The "Bring your skills" section's data and toasts. */
  skills: BringSkillsProps;
}

export function DoneView({ skills, ...p }: Omit<DoneProps, 'skills'> & { skills?: BringSkillsProps }) {
  return skills ? <DoneWithSkills {...p} skills={skills} /> : <DoneBody {...p} bring={null} />;
}

function DoneWithSkills({ skills, ...p }: DoneProps) {
  return <DoneBody {...p} bring={useBringSkills(skills)} />;
}

function DoneBody({ name, cosName, folder, facts, todoCount, message, error, opening, onOpen, onSend, onInstallPlugin, bring }: Omit<DoneProps, 'skills'> & { bring: BringSkills | null }) {
  // The plugin is not enabled or nothing was committed: the wizard may still be waiting for an answer (the app cannot read its
  // questions), so its last message stays visible with the reply box, and "Bring your skills" is left out.
  const incomplete = !facts.pluginEnabled || !facts.commit;
  const [reply, setReply] = useState('');
  const showSkills = bring !== null && !incomplete;
  return (
    <>
      <CreateOrgDone
        title={t('createOrg.ready', { name })}
        checklistLabel={t('createOrg.checklist')}
        items={[
          item('hq', 'done', t('createOrg.done.hq', { folder })),
          facts.pluginEnabled ? item('plugin', 'done', t('createOrg.done.plugin')) : item('plugin', 'action', t('createOrg.done.pluginNo')),
          facts.commit ? item('saved', 'done', t('createOrg.done.saved', { commit: facts.commit })) : item('saved', 'action', t('createOrg.done.savedNo')),
          item('todos', 'done', t('createOrg.done.todos', { count: todoCount })),
        ]}
        skills={showSkills ? bring.skills : undefined}
        openLabel={t('createOrg.openCos', { cosName })}
        openLoadingLabel={t('createOrg.opening')}
        opening={opening}
        onOpen={onOpen}
        openError={error ?? undefined}
        detailsLabel={t('createOrg.details')}
        details={
          !incomplete && message ? (
            <div className="text md">
              <Markdown text={message} />
            </div>
          ) : undefined
        }
      />
      {!facts.pluginEnabled && <InstallAddon onInstall={onInstallPlugin} />}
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

/** The done screen's own button for a missing add-on (the design system's checklist has no place for one). */
function InstallAddon({ onInstall }: { onInstall(): Promise<SetupPluginInstall> }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ error: string; detail: string | null } | null>(null);
  const running = useRef(false);
  const install = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    const r = await onInstall().catch((e: unknown): SetupPluginInstall => ({ ok: false, offline: false, error: String(e), detail: String(e) }));
    running.current = false;
    setBusy(false);
    if (!r.ok) setFailure({ error: r.error.split('\n')[0], detail: r.detail });
  };
  return (
    <div className="co-fix">
      {failure && <p role="alert">{failure.error}</p>}
      <div className="co-row">
        <Button size="sm" loading={busy} onClick={() => void install()}>
          {t(busy ? 'createOrg.done.installing' : failure ? 'prereq.plugin.tryAgain' : 'createOrg.done.install')}
        </Button>
      </div>
      {failure?.detail && <Details detail={failure.detail} />}
    </div>
  );
}

interface FailedProps {
  /** The hq exists but a check failed (title "Created with problems"), else "The org was not created". */
  created: boolean;
  /** What the wizard reported, verbatim. */
  text: string;
  /** Empty once the run was stopped: its answers file is gone. */
  answersFile: string;
  folder: string;
  steps: string[];
  /** "Try again" is starting. */
  retrying?: boolean;
  /** Why "Try again" could not start again; with `aboutFolder` another folder is offered too. */
  retryProblem?: { error: string; aboutFolder?: boolean } | null;
  /** Claude Code is too old for the model: the fix is offered first. */
  needsClaudeUpdate?: boolean;
  onRetry(): void;
  onChooseOther(): void;
  onBack(): void;
}

export function FailedView({ created, text, answersFile, folder, steps, retrying, retryProblem, onRetry, onChooseOther, onBack, needsClaudeUpdate }: FailedProps) {
  const [updated, setUpdated] = useState(false);
  // Until Claude Code is updated, trying again would fail the same way: the update is the one button.
  const blocked = needsClaudeUpdate === true && !updated;
  const byHand = answersFile ? [t('createOrg.byHand', { folder }), initFleetCommand(answersFile)] : [];
  const details = [...steps, ...(steps.length > 0 && byHand.length > 0 ? [''] : []), ...byHand].join('\n');
  return (
    <>
      <CreateOrgFailed
        bannerText={t(created ? 'createOrg.problemsBanner' : 'createOrg.failedBanner')}
        title={t(created ? 'createOrg.problems' : 'createOrg.failed')}
        message={text}
        keptLine={t('createOrg.answersKept')}
        answersPath={answersFile || undefined}
        retryLabel={blocked ? undefined : t(retrying ? 'createOrg.starting' : 'createOrg.tryAgain')}
        onRetry={onRetry}
        backLabel={t('createOrg.backToSummary')}
        onBack={onBack}
        detailsLabel={t('createOrg.details')}
        details={details || undefined}
      />
      {blocked && <ClaudeFix need="old" primary onDone={() => setUpdated(true)} />}
      {retryProblem && (
        <div className="co-fix">
          <p role="alert">{retryProblem.error}</p>
          {retryProblem.aboutFolder && (
            <div className="co-row">
              <Button size="sm" onClick={onChooseOther}>
                {t('createOrg.chooseOther')}
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
