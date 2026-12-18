// The running state (spec section 8): the real activity line, elapsed time, the milestones that appeared in the folder, the details fold,
// permission cards of the run and, when the wizard waits for an answer, its message verbatim with a reply box.
import { useEffect, useState } from 'react';
import { Button, CreateOrgAsking, CreateOrgRun, Disclosure, PermissionCard } from '@ceo-of-agents/design-system';
import type { SetupFacts } from '../../shared/setup';
import { ASK_USER_QUESTION } from '../../shared/questions';
import type { PermissionDecision, PermissionRequest, ThreadInfo } from '../../shared/types';
import { t } from '../../shared/strings';
import { api } from '../api';
import { formatElapsed, looksLikeQuestion, mentionsNonEmptyFolder, milestones, runSteps, throttleStep, type Throttled } from '../create-org-run';
import { livePhase } from '../logic';
import { Markdown } from '../Markdown';

const ACTIVITY_MS = 2000;

/** The latest value, but never changing more often than every `ms` (the live region says at most one thing per interval). */
function useThrottledLine(value: string, ms: number): string {
  const [state, setState] = useState<Throttled>({ shown: value, at: Date.now() });
  useEffect(() => {
    const { next, waitMs } = throttleStep(state, value, Date.now(), ms);
    if (next !== state) setState(next);
    if (waitMs > 0) {
      const id = setTimeout(() => setState((s) => throttleStep(s, value, Date.now(), ms).next), waitMs);
      return () => clearTimeout(id);
    }
  }, [value, ms, state]);
  return state.shown;
}

function useElapsed(startedAt: number): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return formatElapsed(now - startedAt);
}

/** A permission request of the run, as the design system's card. No org exists yet, so there is no link to its settings. */
function RunPermission({ request, last }: { request: PermissionRequest; last: boolean }) {
  const respond = (d: PermissionDecision, rule?: string) => void api().respondPermission(request.requestId, d, rule);
  // An AskUserQuestion call that did not parse lands here: Allow would answer nothing, so the one way out is to have Claude ask in the chat.
  const unreadable = request.toolName === ASK_USER_QUESTION ? { message: t('permission.question.unreadableNote'), askLabel: t('permission.question.askInChat'), onAsk: () => respond('deny') } : undefined;
  return (
    <PermissionCard
      title={t('permission.title')}
      summary={request.summary}
      rule={request.rule ? { label: t('permission.ruleLabel'), value: request.rule } : undefined}
      allowLabel={t('permission.allow')}
      alwaysAllowLabel={request.rule ? t('permission.always') : undefined}
      denyLabel={t('permission.deny')}
      last={last}
      onAllow={() => respond('allow')}
      onAlwaysAllow={(rule) => respond('always', rule)}
      onDeny={() => respond('deny')}
      unreadable={unreadable}
    />
  );
}

interface Props {
  name: string;
  phase: 'working' | 'asking';
  startedAt: number;
  facts: SetupFacts;
  thread: ThreadInfo | undefined;
  /** The wizard's latest message, shown verbatim when it waits for an answer. */
  message: string | null;
  permissions: PermissionRequest[];
  onSend(text: string): void;
  onStop(): void;
}

export function RunView({ name, phase, startedAt, facts, thread, message, permissions, onSend, onStop }: Props) {
  const elapsed = useElapsed(startedAt);
  const [reply, setReply] = useState('');
  const live = livePhase({ permissionPending: permissions.length > 0, streaming: thread?.streaming ?? '', current: thread?.activity?.current });
  const line = useThrottledLine(live.text, ACTIVITY_MS);
  const steps = runSteps(thread);
  const cards = permissions.map((p, i) => <RunPermission key={p.requestId} request={p} last={i === permissions.length - 1} />);
  const details = steps.length > 0 ? (
    <ul className="co-steps">
      {steps.map((s, i) => (
        <li key={i}>{s}</li>
      ))}
    </ul>
  ) : undefined;
  if (phase === 'working') {
    return (
      <CreateOrgRun
        title={t('createOrg.running', { name })}
        phase={line}
        elapsed={elapsed}
        elapsedLabel={t('createOrg.elapsed', { time: elapsed })}
        milestonesLabel={t('createOrg.milestones')}
        milestones={milestones(facts).map((m) => ({ id: m.id, label: t(`createOrg.milestone.${m.id}`), done: m.done, stateWord: t(m.done ? 'prereq.status.done' : 'prereq.status.waiting') }))}
        stopLabel={t('createOrg.stop')}
        onStop={onStop}
        detailsLabel={t('createOrg.details')}
        details={details}
      >
        {cards}
      </CreateOrgRun>
    );
  }
  // The wizard's Step 0 message about a folder that is not empty: continuing needs an explicit, worded confirmation, never one click.
  // Yes and No only for a message that asks something.
  const oneClick = looksLikeQuestion(message) && !mentionsNonEmptyFolder(message);
  const send = (text: string) => {
    setReply('');
    onSend(text);
  };
  return (
    <>
      <CreateOrgAsking
        title={t('createOrg.asking')}
        message={
          <div className="text md">
            <Markdown text={message ?? ''} />
          </div>
        }
        yesLabel={oneClick ? t('createOrg.o.yes') : undefined}
        noLabel={oneClick ? t('createOrg.o.no') : undefined}
        onYes={() => send(t('createOrg.o.yes'))}
        onNo={() => send(t('createOrg.o.no'))}
        replyLabel={t(oneClick ? 'createOrg.replyOwn' : 'createOrg.reply')}
        replyHint={t('composer.hint')}
        sendLabel={t('createOrg.send')}
        value={reply}
        onChange={setReply}
        onSend={() => reply.trim() !== '' && send(reply.trim())}
      />
      {cards.length > 0 && <div className="co-run-extra">{cards}</div>}
      <div className="co-run-extra">
        <div>
          <Button variant="quiet" onClick={onStop}>
            {t('createOrg.stop')}
          </Button>
        </div>
      </div>
      {details && (
        <div className="co-run-extra">
          <Disclosure label={t('createOrg.details')}>{details}</Disclosure>
        </div>
      )}
    </>
  );
}
