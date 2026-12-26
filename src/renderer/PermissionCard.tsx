// The permission card of a chat and of the setup run: the request whole (step 1) and, behind "Always allow", what would be saved
// (step 2). What it says comes from `shared/permission-card`; the look, the two steps and the focus are the design system's.
import { useEffect, useRef, useState } from 'react';
import { PermissionCard as PermissionCardView, type PermissionCardChoice, type PermissionCardNote, type PermissionCardSave } from '@ceo-of-agents/design-system';
import { askOf, canAlwaysAllow, commandError, commandNotes, commandRule, saveOf, SCOPE_TEXT, type Ask, type LabelledText, type SaveView } from '../shared/permission-card';
import { codeShown, commandParts } from '../shared/permission-text';
import { ASK_USER_QUESTION } from '../shared/questions';
import { REMOTE_TRIGGER } from '../shared/remote-trigger';
import { t } from '../shared/strings';
import type { PermissionDecision, PermissionRequest } from '../shared/types';
import { api } from './api';
import { isWindows } from './platform';
import { RemoteTriggerSummary } from './RemoteTriggerSummary';
import { richText } from './rich-text';

/** A search path longer than this goes into the code block, which scrolls, so it cannot push the buttons away. */
const MAX_PATH_LINE = 200;

export interface PermissionCardProps {
  request: PermissionRequest;
  /** Left out where there is no org yet: the Settings link is not shown. */
  onOpenSettings?(): void;
  /** The Create a new org run: nothing is saved there, so no "Always allow". */
  setup?: boolean;
  /** "Allow" is filled only while the card is the view's last item. */
  last?: boolean;
}

/** Keyed by request: step 2 and what was typed there never move to another request. */
export function PermissionCard(props: PermissionCardProps) {
  return <RequestCard key={props.request.requestId} {...props} />;
}

const label = ({ key, labels }: LabelledText): string => t(key, labels && Object.fromEntries(Object.entries(labels).map(([name, k]) => [name, t(k)])));

/** The code block and the lines under it. */
function codeOf(ask: Ask): { code?: { text: string | string[]; label?: string }; codeNotes: string[] } {
  let text = ask.code?.text;
  // A command of several lines comes as one part: given as a part it would be drawn with every line after the first indented.
  if (Array.isArray(text) && text.length === 1 && text[0].includes('\n')) text = text[0];
  let inLine = ask.inText && t(ask.inText.key, ask.inText.vars);
  if (inLine && typeof text === 'string' && (ask.inText?.vars?.path?.length ?? 0) > MAX_PATH_LINE) {
    text = `${text}\n\n${inLine}`;
    inLine = undefined;
  }
  const code = text === undefined ? undefined : { text, label: ask.code?.label && t(ask.code.label) };
  return { code, codeNotes: [...(inLine ? [inLine] : []), ...ask.notes.map((key) => t(key)), ...(ask.cut ? [t('task.textCut')] : [])] };
}

function RequestCard({ request, onOpenSettings, setup = false, last }: PermissionCardProps) {
  // An AskUserQuestion call that did not parse lands here: Allow would answer nothing, so the one way out is to have Claude ask in the chat.
  const unreadable = request.toolName === ASK_USER_QUESTION;
  const ask = askOf(request);
  const proposal = saveOf(request.rule, isWindows());
  const save: SaveView | null = !setup && canAlwaysAllow(request, ask, proposal) ? proposal : null;

  const input = (typeof request.input === 'object' && request.input !== null ? request.input : {}) as Record<string, unknown>;
  const command = typeof input.command === 'string' ? input.command : '';

  /** What the edit form holds, null while it is closed. */
  const [choice, setChoice] = useState<PermissionCardChoice | null>(null);
  const [error, setError] = useState<LabelledText | null>(null);
  /** Moves with every change of the form, Cancel included: an answer about an older text is dropped. */
  const version = useRef(0);
  const answered = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stale = (at: number): boolean => at !== version.current || !mounted.current;

  const respond = (decision: PermissionDecision, rule?: string): void => {
    void api().respondPermission(request.requestId, decision, rule);
  };
  /** What main says of a text as chosen and as an exact command. A failed call counts as refused. */
  const check = async (picked: PermissionCardChoice): Promise<{ chosen: boolean; exact: boolean }> => {
    const accepts = async (c: PermissionCardChoice): Promise<boolean> => {
      try {
        return (await api().checkPermissionRule(request.requestId, commandRule(c))) === true;
      } catch {
        return false;
      }
    };
    const chosen = await accepts(picked);
    if (picked.kind === 'exact') return { chosen, exact: chosen };
    // The error for a start points to "One exact command", which holds the whole command: not when that is refused too.
    const exact = !chosen && (await accepts({ kind: 'exact', text: picked.text })) && (await accepts({ kind: 'exact', text: command.trim() }));
    return { chosen, exact };
  };

  const onChange = (next: PermissionCardChoice | null): void => {
    const at = ++version.current;
    setChoice(next);
    const local = next && commandError(next, null);
    setError(local);
    if (!next || local) return;
    void check(next).then((accepts) => {
      if (!stale(at)) setError(commandError(next, accepts));
    });
  };

  const confirm = (picked?: PermissionCardChoice): void | false | Promise<void | false> => {
    if (answered.current) return;
    const answer = (rule: string) => {
      answered.current = true;
      respond('always', rule);
    };
    if (!picked) return answer(request.rule);
    const local = commandError(picked, null);
    if (local) {
      setError(local);
      return false;
    }
    const at = version.current;
    return check(picked).then((accepts) => {
      // Cancelled or changed while the question was out: nothing is saved and nothing is answered.
      if (stale(at)) return;
      if (accepts.chosen) return answer(commandRule(picked));
      setError(commandError(picked, accepts));
      return false;
    });
  };

  const step2 = (view: SaveView): PermissionCardSave => {
    const proposed = view.command;
    let notes: PermissionCardNote[] = view.wider ? [{ text: t(view.wider.key), tone: view.wider.tone }] : [];
    let edit: PermissionCardSave['edit'];
    if (proposed) {
      const current = choice ?? proposed;
      const edited = current.kind !== proposed.kind || current.text.trim() !== proposed.text;
      const parts = request.details?.parts ?? commandParts(command, 'bash');
      notes = commandNotes(current, command, parts, edited).map((key) => ({ text: t(key) }));
      const whole = command.trim();
      edit = {
        label: t('permission.edit'),
        ariaLabel: t('permission.edit.label'),
        kindLabel: t('permission.edit.kind'),
        startLabel: t('permission.edit.start'),
        exactLabel: t('permission.edit.exact'),
        fieldLabel: t('permission.edit.field'),
        initial: { kind: proposed.kind, start: proposed.kind === 'start' ? proposed.text : whole, exact: whole },
        error: error ? label(error) : undefined,
        onChange,
      };
    }
    return {
      sentence: richText(view.sentence.key, view.sentence.vars, view.sentence.codeVars),
      code: view.code,
      notes,
      scope: label(SCOPE_TEXT),
      confirmLabel: t('permission.save.confirm'),
      cancelLabel: t('permission.save.cancel'),
      edit,
    };
  };

  // A scheduled-task request is spelled out by its own summary; an artifact keeps the sentence main wrote for it.
  const summary = ask.sentence ? (
    richText(ask.sentence.key, ask.sentence.vars, ask.sentence.codeVars)
  ) : request.toolName === REMOTE_TRIGGER ? (
    <RemoteTriggerSummary input={request.input} />
  ) : (
    codeShown(request.summary).text
  );
  const { code, codeNotes } = codeOf(ask);

  return (
    <PermissionCardView
      title={t('permission.title')}
      summary={summary}
      code={code}
      codeNotes={codeNotes}
      scrollLabel={t('permission.scroll')}
      save={save ? step2(save) : undefined}
      onceOnly={save ? undefined : t(setup ? 'permission.onceOnly.setup' : 'permission.onceOnly')}
      allowLabel={t('permission.allow')}
      alwaysAllowLabel={save ? t('permission.always') : undefined}
      denyLabel={t('permission.deny')}
      changeLabel={!unreadable && !setup && onOpenSettings ? t('permission.settingsLink') : undefined}
      last={last}
      onAllow={() => respond('allow')}
      onAlwaysAllow={confirm}
      onDeny={() => respond('deny')}
      onChange={onOpenSettings}
      unreadable={unreadable ? { message: t('permission.question.unreadableNote'), askLabel: t('permission.question.askInChat'), onAsk: () => respond('deny') } : undefined}
    />
  );
}
