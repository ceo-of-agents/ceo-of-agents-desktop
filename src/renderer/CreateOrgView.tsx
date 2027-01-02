import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { CreateOrgWizard, WizardConfirmDialog, type WizardStage, type WizardStep } from '@ceo-of-agents/design-system';
import type { SetupData, SetupFolderPick, SetupRetryOffer, SetupStart, SetupState } from '../shared/setup';
import { setupThreadId } from '../shared/setup';
import { checkAgainVars } from '../shared/button-labels';
import { t } from '../shared/strings';
import type { OrgSummary, PrereqStatus, PrereqFixStates, SignInState } from '../shared/types';
import { api } from './api';
import { CreateOrgStep } from './create-org/CreateOrgStep';
import { FolderStep } from './create-org/FolderStep';
import { ExistingStep, type NotesProblem } from './create-org/steps-existing';
import { Notice, type Errors } from './create-org/fields';
import { DoneView, FailedView } from './create-org/ResultViews';
import { RunView } from './create-org/RunView';
import { fixRunning, IDLE_FIXES } from './prereq-fix-view';
import { GetReadyFailure, GetReadyLoading, Prereqs } from './Prereqs';
import { pluginFailedKey, pluginRetryVars, type PluginFailCode } from './requirements-logic';
import { readSetupDataWithInstall } from './setup-plugin-check';
import { STAGES, STAGE_MINUTES, currentStage, firstInvalid, hasAnswers, keepListed, nextLabelKey, nextStep, prevStep, stageLabelKey, stageStateOf, stageTimeKey, stepClickable, stepLabelKey, stepNumber, stepState, stepUnlockKey, type Stage } from './create-org-flow';
import { changePurposeOrLevel, emptyDraft, todos, toAnswers, withSystemLanguage, type Draft, type PurposePatch, type StepId } from './create-org-logic';
import { firstInvalidExpress, flowSteps, listedSteps, summaryStepOf, toExpressAnswers, validateFlowStep, withExpressDefaults } from './create-org-express';
import { lastAssistantText, problemStep, runPhase, runSteps } from './create-org-run';
import type { Notify } from './skills/skills-logic';
import type { SkillsData } from './skills/useSkillsData';
import { isMac } from './platform';
import { blocksNewOrg, initialState, reducer, threadKey } from './logic';
import { useDismiss, useFocusTrap } from './ui/hooks';
import { Presence } from './ui/Presence';

interface Props {
  open: boolean;
  /** Leaves the view (nothing is kept: answers live in memory only). */
  onClose(): void;
  /** The app-wide sign-in state (the requirements screen shows it). */
  signIn: SignInState;
  /** The installs of Claude Code and Git. */
  fixes?: PrereqFixStates;
  /** The new hq was added to the app's orgs (`openCos`: also select it and open its chief of staff chat). */
  onFinished(org: OrgSummary, openCos: boolean): void | Promise<void>;
  /** The skills data and toasts of the app: the done screen's "Bring your skills" section uses them. */
  skillsData?: SkillsData;
  onNotify?: Notify;
}

/**
 * "Create a new org": a full-window view like Settings with the wizard's questions, a summary, a folder, then the run.
 * Questions, order and rules come from the plugin (see create-org-logic.ts); this file is the frame and the flow between the screens.
 */
export function CreateOrgView({ open, ...rest }: Props) {
  return (
    <Presence present={open} exitMs={120}>
      {(state) => <CreateOrgBody state={state} {...rest} />}
    </Presence>
  );
}

interface Run {
  runId: string;
  startedAt: number;
}

function CreateOrgBody({ state, onClose, onFinished, signIn, fixes = IDLE_FIXES, skillsData, onNotify }: Omit<Props, 'open'> & { state: 'open' | 'closed' }) {
  const open = state === 'open';
  const ref = useRef<HTMLDivElement>(null);
  // ---- before the run
  const [data, setData] = useState<SetupData | null>(null);
  const [prereq, setPrereq] = useState<PrereqStatus | null>(null);
  const [prereqError, setPrereqError] = useState<{ text: string; code: PluginFailCode } | null>(null);
  // The app is installing the add-on by itself (the Get ready check found none).
  const [installing, setInstalling] = useState(false);
  // Both languages start on the system's language (the person can change them).
  const startDraft = useMemo(() => withSystemLanguage(emptyDraft(), navigator.languages?.length ? navigator.languages : [navigator.language]), []);
  const [draft, setDraft] = useState<Draft>(startDraft);
  const [current, setCurrent] = useState<StepId>('start');
  const [done, setDone] = useState<StepId[]>([]);
  const [attention, setAttention] = useState<StepId[]>([]);
  const [visited, setVisited] = useState<StepId[]>(['start']);
  const [notes, setNotes] = useState<Partial<Record<StepId, string>>>({});
  const [errors, setErrors] = useState<Errors>({});
  const [fromSummary, setFromSummary] = useState(false);
  const [announce, setAnnounce] = useState({ text: '', n: 0 });
  const [confirm, setConfirm] = useState<'discard' | 'stop' | 'retry' | null>(null);
  const [pick, setPick] = useState<SetupFolderPick | null>(null);
  const [notesProblem, setNotesProblem] = useState<NotesProblem | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // ---- the run
  const [run, setRun] = useState<Run | null>(null);
  const [setupState, setSetupState] = useState<SetupState | null>(null);
  const [view, dispatch] = useReducer(reducer, initialState);
  const [replying, setReplying] = useState(false);
  // "Try again": where the files of the failed try went, and why it could not start again.
  const [moved, setMoved] = useState<string[]>([]);
  const [retryProblem, setRetryProblem] = useState<{ error: string; aboutFolder?: boolean } | null>(null);
  const [retrying, setRetrying] = useState(false);
  // The run "Try again" is replacing; null again when the person leaves, and the answer is then not followed.
  const retryingId = useRef<string | null>(null);
  // The run to try again once the person agrees to move everything.
  const confirmId = useRef<string | null>(null);
  const [startRetry, setStartRetry] = useState<SetupRetryOffer | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const runId = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const steps = useMemo(() => flowSteps(draft), [draft]);
  // The list and the step count leave out the choice of way; the summary is the express one or the full wizard's.
  const listed = useMemo(() => listedSteps(draft), [draft]);
  const express = draft.mode === 'express';
  const summaryId = summaryStepOf(draft);

  // ---- prerequisites: before step 1 the app checks what the run needs, so no answer is wasted
  // Claude Code, sign-in and Git come from the check; the plugin is judged by whether its catalog can be read (the app's own copy counts).
  const checkPrereqs = useCallback(() => {
    api()
      .checkPrereqs(null, true)
      .then(async (status) => {
        const r = await readSetupDataWithInstall({
          setupData: () => api().setupData(),
          installSetupPlugin: () => api().installSetupPlugin(),
          onInstalling: () => {
            setPrereq(status);
            setData(null);
            setPrereqError(null);
            setInstalling(true);
          },
        });
        setPrereq(status);
        setInstalling(false);
        if ('error' in r) {
          setData(null);
          setPrereqError({ text: r.error, code: r.code });
        } else {
          setData(r.data);
          setPrereqError(null);
        }
      })
      .catch((e: unknown) => {
        setInstalling(false);
        setPrereq(null);
        setPrereqError({ text: e instanceof Error ? e.message : String(e), code: 'check' });
      });
  }, []);
  useEffect(checkPrereqs, [checkPrereqs]);
  // A sign-in that just ended (done or given up) is checked again.
  const wasSigningIn = useRef(false);
  useEffect(() => {
    if (wasSigningIn.current && !signIn.running) checkPrereqs();
    wasSigningIn.current = signIn.running;
  }, [signIn.running, checkPrereqs]);
  // So is an install of Claude Code or Git that just succeeded or was cancelled (this view has no org, so no event reaches it).
  const wasFixing = useRef({ claude: false, git: false });
  const seenEnded = useRef({ claude: fixes.claude.ended ?? 0, git: fixes.git.ended ?? 0 });
  useEffect(() => {
    const ids = ['claude', 'git'] as const;
    // Also an installer that ends after "Stop waiting": nothing was running any more.
    const ended = ids.some((id) => (wasFixing.current[id] && fixes[id].phase === 'idle') || (fixes[id].ended ?? 0) > seenEnded.current[id]);
    seenEnded.current = { claude: fixes.claude.ended ?? 0, git: fixes.git.ended ?? 0 };
    wasFixing.current = { claude: fixRunning(fixes.claude), git: fixRunning(fixes.git) };
    if (ended) checkPrereqs();
  }, [fixes, checkPrereqs]);
  const ready = prereq !== null && data !== null && !blocksNewOrg(prereq) && prereq.signedIn === true;

  // ---- events of the run: its thread, permission cards and the folder facts
  useEffect(
    () =>
      api().onEvent((e) => {
        if (e.type === 'setup-state') {
          if (runId.current === null || e.runId === runId.current) setSetupState(e);
        } else if (e.type === 'prereq' && e.orgId === null) {
          // An answer that came after this view's own check (Windows: the Python checks).
          setPrereq((p) => p && e.status);
        } else if (e.type === 'thread-entry' || e.type === 'thread-delta') {
          if (e.orgId === 'setup') dispatch(e);
        } else if (e.type === 'thread-state') {
          if (e.state.orgId === 'setup') dispatch(e);
        } else if (e.type === 'permission') {
          if (e.request.orgId === 'setup') dispatch(e);
        } else if (e.type === 'permission-resolved') dispatch(e);
      }),
    [],
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  const thread = run ? view.threads[threadKey('setup', setupThreadId(run.runId))] : undefined;
  const permissions = view.permissions.filter((p) => p.orgId === 'setup');
  const last = lastAssistantText(thread);
  const facts = setupState?.facts;
  const phase = !run ? null : replying ? 'working' : runPhase(setupState, last);
  useEffect(() => {
    if (setupState?.busy || setupState?.error) setReplying(false);
  }, [setupState?.busy, setupState?.error]);

  // The step a reported problem belongs to (Failed screen): it gets the orange "!" in the list, and Back to summary leads there.
  const failedText = phase === 'failed' ? (setupState?.error ?? last ?? '') : '';
  const failedStep = phase === 'failed' ? problemStep(failedText, steps) : null;

  // ---- leaving
  const stopRun = useCallback(async () => {
    const id = runId.current ?? retryingId.current;
    runId.current = null;
    retryingId.current = null;
    setRetrying(false);
    setRun(null);
    setSetupState(null);
    setReplying(false);
    setMoved([]);
    setRetryProblem(null);
    if (id) await api().stopSetup(id).catch(() => undefined);
  }, []);

  const backToSummary = async () => {
    setConfirm(null);
    if (failedStep) {
      setAttention((a) => (a.includes(failedStep) ? a : [...a, failedStep]));
      setNotes((n) => ({ ...n, [failedStep]: t('createOrg.problemStep') }));
    }
    await stopRun();
    setCurrent(summaryId);
    setFromSummary(false);
  };

  const requestClose = () => {
    if (confirm) return;
    // A dialog of the skills section handles its own Escape.
    if (document.querySelector('.modal-backdrop[data-state="open"]')) return;
    if (run && (phase === 'working' || phase === 'asking')) setConfirm('stop');
    else if (!run && hasAnswers(draft, startDraft)) setConfirm('discard');
    else void leave();
  };

  /** Leaves the view; a hq that exists is added to the org rail first, even when a later check failed. */
  const leave = async () => {
    const retried = retryingId.current;
    retryingId.current = null;
    const id = runId.current ?? retried;
    // While "Try again" is under way the run is only stopped: its files are being moved.
    if (id && !retried && setupState?.hqReady) {
      const org = await api().finishSetup(id).catch(() => null);
      if (org) onFinished(org, false);
    } else if (id) await api().stopSetup(id).catch(() => undefined);
    onClose();
  };
  useDismiss(open && !confirm, requestClose);
  useFocusTrap(ref, open);

  // ---- moving between steps
  const focusFirstInvalid = () =>
    requestAnimationFrame(() => {
      const field = ref.current?.querySelector<HTMLElement>('[data-invalid="true"], [aria-invalid="true"]');
      const control = 'input, textarea, select, button';
      (field?.matches(control) ? field : field?.querySelector<HTMLElement>(control))?.focus();
    });

  /** Leaving the folder step while "Try again" runs there. */
  const cancelRetry = () => {
    const id = retryingId.current;
    retryingId.current = null;
    setRetrying(false);
    if (id) void api().stopSetup(id).catch(() => undefined);
  };

  const go = (step: StepId) => {
    cancelRetry();
    setErrors({});
    setCurrent(step);
    setVisited((v) => (v.includes(step) ? v : [...v, step]));
    ref.current?.querySelector('main')?.scrollTo?.({ top: 0 });
  };
  // Focus goes to each step's title when it opens (the design system moves it on a step change; this also covers the first one).
  useEffect(() => {
    if (open && data) ref.current?.querySelector<HTMLElement>('main h2')?.focus();
  }, [open, data, current, run === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (fn: (d: Draft) => void) => {
    setDraft((d) => {
      const next = structuredClone(d);
      fn(next);
      return next;
    });
    setErrors({});
  };

  const changePurpose = (patch: PurposePatch) => {
    const r = changePurposeOrLevel(draft, patch);
    const now = flowSteps(r.draft);
    setDraft(r.draft);
    setErrors({});
    setDone((d) => keepListed(d, now));
    setVisited((v) => keepListed(v, now));
    setAttention((a) => keepListed(r.affected && !a.includes(r.affected) ? [...a, r.affected] : a, now));
    if (r.affected) setNotes((n) => ({ ...n, [r.affected as StepId]: t('createOrg.purposeChanged') }));
    if (now.length !== steps.length) setAnnounce((a) => ({ text: t('createOrg.stepsChanged', { total: now.length - 1 }), n: a.n + 1 }));
  };

  /** Edit from the express summary: the defaults become the draft's answers (so the question shows them), then that question opens. */
  const editFromSummary = (step: StepId) => {
    if (express && data) setDraft((d) => withExpressDefaults(d, data));
    setFromSummary(true);
    go(step);
  };

  /** A new way chosen after answers exist keeps them; the steps already passed are not marked done for the other way. */
  const chooseMode = (fn: (d: Draft) => void) => {
    const before = draft.mode;
    update(fn);
    setDone([]);
    setAttention([]);
    setVisited(['mode']);
    setNotes({});
    if (before !== null) setAnnounce((a) => ({ text: t('createOrg.modeChanged'), n: a.n + 1 }));
  };

  const next = () => {
    if (!data) return;
    if (current === 'folder') return void create();
    const errs = validateFlowStep(current, draft, data);
    const count = Object.keys(errs).length;
    if (count > 0) {
      setErrors(errs);
      setAnnounce((a) => ({ text: t('createOrg.attention', { count }), n: a.n + 1 }));
      focusFirstInvalid();
      return;
    }
    setDone((d) => (d.includes(current) ? d : [...d, current]));
    setAttention((a) => a.filter((s) => s !== current));
    setNotes((n) => ({ ...n, [current]: undefined }));
    if (fromSummary && current !== summaryId) {
      setFromSummary(false);
      return go(summaryId);
    }
    if (current === summaryId) {
      const bad = express ? firstInvalidExpress(draft, data) : firstInvalid(draft, data);
      if (bad) {
        setAttention((a) => (a.includes(bad.step) ? a : [...a, bad.step]));
        setFromSummary(true);
        go(bad.step);
        setErrors(bad.errors);
        return;
      }
    }
    const to = nextStep(steps, current);
    if (to) go(to);
  };

  const back = () => {
    const to = fromSummary ? summaryId : prevStep(steps, current);
    setFromSummary(false);
    if (to) go(to);
  };

  /** The notes folder of "I already have a system": the system picker, then a read of the folder (which is where macOS asks). A cancel or an unreadable folder is shown with Try again and Skip. */
  const chooseNotes = async () => {
    const r = await api().pickNotesFolder().catch(() => ({ path: '', ok: false }));
    if (!r) return setNotesProblem('cancelled');
    if (!r.ok) return setNotesProblem('unreadable');
    setNotesProblem(null);
    update((d) => void (d.notes = { mode: 'picked', path: r.path }));
    requestAnimationFrame(() => document.querySelector<HTMLElement>('#co-notes button')?.focus());
  };
  const skipNotes = () => {
    setNotesProblem(null);
    update((d) => void (d.notes = { mode: 'none', path: '' }));
  };

  const chooseFolder = async () => {
    const r = await api().pickSetupFolder();
    if (!r) return;
    setPick(r);
    setStartError(null);
    setStartRetry(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('#co-folder button')?.focus());
  };

  // ---- the run
  const begin = async () => {
    if (!data) return;
    if (!pick) {
      setStartError(t('createOrg.folderNeeded'));
      return;
    }
    if (!pick.ok) {
      focusFirstInvalid();
      return;
    }
    const bad = express ? firstInvalidExpress(draft, data) : firstInvalid(draft, data);
    if (bad) {
      setAttention((a) => (a.includes(bad.step) ? a : [...a, bad.step]));
      go(bad.step);
      setErrors(bad.errors);
      return;
    }
    setStarting(true);
    setStartError(null);
    setStartRetry(null);
    const r = await api()
      .startSetup(express ? toExpressAnswers(draft, data) : toAnswers(draft), pick.path)
      .catch((e: unknown): SetupStart => ({ error: e instanceof Error ? e.message : String(e) }));
    setStarting(false);
    if ('error' in r) {
      setStartError(/not writable|EACCES|EPERM|permission/i.test(r.error) ? t('createOrg.notWritable') : r.error);
      setStartRetry(r.retry ?? null);
      return;
    }
    follow(r.runId);
  };
  /** Shows a run the main process just started. */
  const follow = (id: string) => {
    runId.current = id;
    setRun({ runId: id, startedAt: Date.now() });
    setSetupState(null);
    setReplying(false);
    setStartError(null);
    setStartRetry(null);
    api().getSetupThread(id).then((info) => info && dispatch({ type: 'thread-loaded', info })).catch(() => undefined);
    api().getSetupState(id).then((s) => s && setSetupState(s)).catch(() => undefined);
  };
  const create = () => void begin();

  /** The main process moves what the failed try left out of the folder, then starts again in it. */
  const retry = async (id: string) => {
    if (!data || retryingId.current) return;
    retryingId.current = id;
    setRetrying(true);
    setRetryProblem(null);
    setStartError(null);
    const r = await api()
      .retrySetup(id, express ? toExpressAnswers(draft, data) : toAnswers(draft))
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e), movedTo: [] as string[] }));
    // Back or close meanwhile: the main process was told to stop.
    if (retryingId.current !== id) return;
    retryingId.current = null;
    setRetrying(false);
    // Files moved by an earlier try stay listed.
    setMoved((m) => [...m, ...r.movedTo]);
    if ('runId' in r) follow(r.runId);
    else if ('error' in r) {
      if (run) return setRetryProblem(r);
      setStartError(r.error);
      if (r.movedTo.length > 0) {
        setStartRetry(null);
        setPick((p) => p && { path: p.path, ok: true, entries: [] });
      }
    }
  };
  /** An org left behind may hold the person's own work since: ask before moving it. */
  const askRetry = (id: string, usable: boolean) => {
    if (!usable) return void retry(id);
    confirmId.current = id;
    setConfirm('retry');
  };
  const offer = startRetry ?? pick?.retry;

  const chooseOtherFolder = async () => {
    await stopRun();
    setPick(null);
    go('folder');
    await chooseFolder();
  };

  const send = (text: string) => {
    if (!run || registered.current) return;
    setReplying(true);
    api().sendSetup(run.runId, text).catch(() => setReplying(false));
  };

  /** The org added early by "Connect…" in the skills section (the run is over then). */
  const registered = useRef<OrgSummary | null>(null);
  const [newOrgId, setNewOrgId] = useState<string | null>(null);
  /** Adds the new hq to the app's orgs now, so its roles can be offered when connecting skills; the run ends here. */
  const registerOrg = async (): Promise<boolean> => {
    if (registered.current) return true;
    if (!run) return false;
    const org = await api().finishSetup(run.runId).catch(() => null);
    if (!org) {
      onNotify?.(t('createOrg.openFailed', { folder: pick?.path ?? '' }));
      return false;
    }
    registered.current = org;
    setNewOrgId(org.id);
    runId.current = null;
    await onFinished(org, false);
    return true;
  };

  const open_ = async () => {
    if (!run) return;
    setOpening(true);
    setOpenError(null);
    const org = registered.current ?? (await api().finishSetup(run.runId).catch(() => null));
    setOpening(false);
    if (!org) {
      setOpenError(t('createOrg.openFailed', { folder: pick?.path ?? '' }));
      return;
    }
    runId.current = null;
    onFinished(org, true);
    onClose();
  };

  const total = listed.length;
  const name = facts?.orgName ?? draft.name.trim() ?? '';
  const stepFolder = pick?.path ?? '';
  const todoCount = todos(express && data ? withExpressDefaults(draft, data) : draft).length;
  const showList = ready && draft.mode !== null;
  const stage = currentStage({ ready, running: run !== null, phase: phase ?? null });

  /** The screens that are not a question step (Get ready, the run, the result): they sit in the wizard shell's stage variant. */
  let main;
  if (!ready) {
    const readyTitle = { title: t('createOrg.prereqTitle'), subtitle: t('createOrg.prereqText', checkAgainVars()) };
    main = prereq ? (
      <Prereqs
        orgId={null}
        prereq={prereq}
        signIn={signIn}
        pluginAction={null}
        fixes={fixes}
        pluginReady={data ? { ok: true, error: null } : installing ? { ok: false, error: null, installing: true } : prereqError ? { ok: false, error: prereqError.text, code: prereqError.code } : null}
        {...readyTitle}
        onRecheck={checkPrereqs}
        onRetry={checkPrereqs}
      />
    ) : prereqError ? (
      <GetReadyFailure message={t(pluginFailedKey('check'), pluginRetryVars())} detail={prereqError.text} onRetry={checkPrereqs} {...readyTitle} />
    ) : (
      <GetReadyLoading {...readyTitle} />
    );
  } else if (run && phase && facts) {
    if (phase === 'done') {
      main = <DoneView name={name} cosName={facts.cosName ?? t('cos.role')} folder={stepFolder} facts={facts} todoCount={todoCount} message={last} error={openError} opening={opening} onOpen={() => void open_()} onSend={send} onInstallPlugin={() => api().installSetupOrgPlugin(run.runId)} skills={skillsData && onNotify ? { data: skillsData, onNotify, beforeConnect: registerOrg, orgId: newOrgId } : undefined} />;
    } else if (phase === 'failed') {
      main = <FailedView created={facts.orgYaml} text={failedText} answersFile={retryProblem ? '' : (setupState?.answersFile ?? '')} folder={stepFolder} steps={[...runSteps(thread), ...(setupState?.errorDetail ? [setupState.errorDetail] : [])]} retrying={retrying} retryProblem={retryProblem} needsClaudeUpdate={setupState?.needsClaudeUpdate} onRetry={() => askRetry(run.runId, facts.orgYaml || !!setupState?.hqReady)} onChooseOther={() => void chooseOtherFolder()} onBack={() => void backToSummary()} />;
    } else {
      main = <RunView name={name} phase={phase} startedAt={run.startedAt} facts={facts} thread={thread} message={last} permissions={permissions} onSend={send} onStop={() => setConfirm('stop')} />;
    }
  } else if (run) {
    main = (
      <RunView name={name} phase="working" startedAt={run.startedAt} facts={facts ?? { orgYaml: false, decisionRecord: false, state: false, settings: false, pluginEnabled: false, commit: null, orgName: null, cosName: null }} thread={thread} message={null} permissions={permissions} onSend={send} onStop={() => setConfirm('stop')} />
    );
  }

  const movedNotices = moved.map((to) => <Notice key={to}>{t('createOrg.moved', { path: to })}</Notice>);
  if (run && moved.length > 0) {
    main = (
      <>
        {movedNotices}
        {main}
      </>
    );
  }

  const attentionSteps = failedStep && !attention.includes(failedStep) ? [...attention, failedStep] : attention;
  const stageList: WizardStage[] = STAGES.map((s: Stage) => {
    const time = stageTimeKey(s);
    const st = stageStateOf(s, stage);
    return { id: s, label: t(stageLabelKey(s)), duration: time ? t(time, { minutes: STAGE_MINUTES[s] ?? 0 }) : undefined, state: st === 'todo' ? 'upcoming' : st };
  });
  const stepList: WizardStep[] = listed.map((s) => {
    const st = stepState(s, current, done, attentionSteps);
    const state: WizardStep['state'] = st === 'todo' ? (stepClickable(st, visited.includes(s)) ? 'visited' : 'unvisited') : st;
    return { id: s, label: t(stepLabelKey(s)), state, stateWord: state === 'done' ? t('prereq.status.done') : state === 'attention' ? t('createOrg.needsAttention') : undefined };
  });

  const atStart = current === steps[0];
  const stepTitle = current === 'summary' || current === 'x-summary' ? t('createOrg.summaryTitle') : current === 'folder' ? t('createOrg.folderTitle') : t(stepLabelKey(current));
  const announcement = announce.text + (announce.n % 2 === 1 ? '\u200b' : '');
  const asQuestion = ready && !run && data !== null;
  // The shell is the same for every screen: the question steps are its steps, the others (Get ready, the run, the result) its stage variant.
  const shell = {
    title: t('createOrg.title'),
    backLabel: t('view.back'),
    onBack: requestClose,
    stagesLabel: t('createOrg.stages'),
    stages: stageList,
    stepsLabel: showList ? t('createOrg.stepsLabel') : undefined,
    steps: showList ? stepList : undefined,
    onStepSelect: (s: string) => {
      setFromSummary(false);
      go(s as StepId);
    },
    announce: announcement,
    windowButtonsInset: isMac(),
    stateWords: { done: t('createOrg.state.done'), current: t('createOrg.state.current'), upcoming: t('createOrg.state.upcoming') },
    nextLabel: t(nextLabelKey(current, fromSummary)),
  };
  return (
    <>
      <div ref={ref} className="co-view" data-state={state}>
        {asQuestion ? (
          <CreateOrgWizard
            {...shell}
            counter={listed.includes(current) ? t('createOrg.step', { n: stepNumber(listed, current), total }) : undefined}
            stepTitle={stepTitle}
            stepKey={current}
            animateStep
            unlock={t(stepUnlockKey(current))}
            notice={
              notes[current] || (current === 'folder' && moved.length > 0) ? (
                <>
                  {notes[current] && <Notice>{notes[current]}</Notice>}
                  {current === 'folder' && movedNotices}
                </>
              ) : undefined
            }
            footerBackLabel={!atStart || fromSummary ? t('createOrg.back') : undefined}
            onFooterBack={back}
            nextLoadingLabel={t('createOrg.starting')}
            nextLoading={starting || retrying}
            onNext={next}
          >
            {current === 'folder' ? (
              <FolderStep pick={pick} error={startError} reposGiven={draft.repos.mode === 'list' && draft.repos.items.length > 0} onChoose={() => void chooseFolder()} retrying={retrying} onRetry={offer ? () => askRetry(offer.runId, offer.usable) : undefined} />
            ) : current === 'existing' ? (
              <ExistingStep mode={draft.notes.mode} path={draft.notes.path} problem={notesProblem} errors={errors} onChoose={() => void chooseNotes()} onNone={skipNotes} />
            ) : (
              <CreateOrgStep key={current} step={current} draft={draft} data={data} errors={errors} update={current === 'mode' ? chooseMode : update} changePurpose={changePurpose} onEdit={editFromSummary} />
            )}
          </CreateOrgWizard>
        ) : (
          <CreateOrgWizard {...shell} variant="stage" stepsFrozen={run !== null} stepsReadOnly={run !== null} stepTitle={t('createOrg.title')} stepKey={run ? (phase ?? 'run') : 'ready'}>
            {main}
          </CreateOrgWizard>
        )}
      </div>
      <WizardConfirmDialog
        open={confirm === 'discard'}
        title={t('createOrg.discardTitle')}
        message={t('createOrg.discardText')}
        keepLabel={t('createOrg.keepEditing')}
        leaveLabel={t('createOrg.discard')}
        onKeep={() => setConfirm(null)}
        onLeave={() => {
          setConfirm(null);
          cancelRetry();
          onClose();
        }}
      />
      <WizardConfirmDialog
        open={confirm === 'stop'}
        title={t('createOrg.stopTitle')}
        message={t('createOrg.stopText', { folder: stepFolder })}
        keepLabel={t('createOrg.keepGoing')}
        leaveLabel={t('createOrg.stop')}
        onKeep={() => setConfirm(null)}
        onLeave={() => void backToSummary()}
      />
      <WizardConfirmDialog
        open={confirm === 'retry'}
        title={t('createOrg.retryTitle')}
        message={t('createOrg.retryText')}
        keepLabel={t('createOrg.retryKeep')}
        leaveLabel={t('createOrg.tryAgain')}
        onKeep={() => setConfirm(null)}
        onLeave={() => {
          setConfirm(null);
          if (confirmId.current) void retry(confirmId.current);
        }}
      />
    </>
  );
}
