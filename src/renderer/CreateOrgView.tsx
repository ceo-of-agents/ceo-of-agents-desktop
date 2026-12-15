import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import type { SetupData, SetupFolderPick, SetupState } from '../shared/setup';
import { setupThreadId } from '../shared/setup';
import { t } from '../shared/strings';
import type { OrgSummary, PrereqStatus, SignInState } from '../shared/types';
import { api } from './api';
import { CreateOrgStep } from './create-org/CreateOrgStep';
import { FolderStep } from './create-org/FolderStep';
import { ExistingStep, type NotesProblem } from './create-org/steps-existing';
import { Notice, type Errors } from './create-org/fields';
import { DoneView, FailedView } from './create-org/ResultViews';
import { RunView } from './create-org/RunView';
import { StageBar } from './create-org/StageBar';
import { StepList } from './create-org/StepList';
import { PluginFailure, Prereqs } from './Prereqs';
import { pluginFailedKey, type PluginFailCode } from './requirements-logic';
import { readSetupDataWithInstall } from './setup-plugin-check';
import { currentStage, firstInvalid, hasAnswers, keepListed, nextLabelKey, nextStep, prevStep, stepLabelKey, stepNumber, stepUnlockKey } from './create-org-flow';
import { changePurposeOrLevel, emptyDraft, todos, toAnswers, withSystemLanguage, type Draft, type PurposePatch, type StepId } from './create-org-logic';
import { firstInvalidExpress, flowSteps, listedSteps, summaryStepOf, toExpressAnswers, validateFlowStep, withExpressDefaults } from './create-org-express';
import { folderUntouched, lastAssistantText, problemStep, runPhase, runSteps } from './create-org-run';
import { X } from './icons';
import type { Notify } from './skills/skills-logic';
import type { SkillsData } from './skills/useSkillsData';
import { initialState, isBlocking, reducer, threadKey } from './logic';
import { Button } from './ui/Button';
import { BackButton } from './ui/BackButton';
import { useDismiss, useFocusTrap } from './ui/hooks';
import { Modal } from './ui/Modal';
import { Presence } from './ui/Presence';

interface Props {
  open: boolean;
  /** Leaves the view (nothing is kept: answers live in memory only). */
  onClose(): void;
  /** The app-wide sign-in state (the requirements screen shows it). */
  signIn: SignInState;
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

/** Step changes: the old step fades out (120 ms, 80 ms under reduced motion), then the new one comes in. */
const fadeMs = (): number => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 80 : 120);

function CreateOrgBody({ state, onClose, onFinished, signIn, skillsData, onNotify }: Omit<Props, 'open'> & { state: 'open' | 'closed' }) {
  const open = state === 'open';
  const ref = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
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
  const [leaving, setLeaving] = useState(false);
  const [announce, setAnnounce] = useState({ text: '', n: 0 });
  const [confirm, setConfirm] = useState<'discard' | 'stop' | null>(null);
  const [pick, setPick] = useState<SetupFolderPick | null>(null);
  const [notesProblem, setNotesProblem] = useState<NotesProblem | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // ---- the run
  const [run, setRun] = useState<Run | null>(null);
  const [setupState, setSetupState] = useState<SetupState | null>(null);
  const [view, dispatch] = useReducer(reducer, initialState);
  const [replying, setReplying] = useState(false);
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
  const ready = prereq !== null && data !== null && !isBlocking(prereq) && prereq.signedIn === true;

  // ---- events of the run: its thread, permission cards and the folder facts
  useEffect(
    () =>
      api().onEvent((e) => {
        if (e.type === 'setup-state') {
          if (runId.current === null || e.runId === runId.current) setSetupState(e);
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
    const id = runId.current;
    runId.current = null;
    setRun(null);
    setSetupState(null);
    setReplying(false);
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
    const id = runId.current;
    if (id && setupState?.hqReady) {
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
      const field = mainRef.current?.querySelector<HTMLElement>('.co-field[data-invalid="true"]');
      field?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    });

  const go = (step: StepId) => {
    setErrors({});
    setLeaving(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setCurrent(step);
      setVisited((v) => (v.includes(step) ? v : [...v, step]));
      setLeaving(false);
      mainRef.current?.scrollTo?.({ top: 0 });
    }, fadeMs());
  };
  // Focus goes to each step's title when it opens.
  useEffect(() => {
    if (open && data && !leaving) titleRef.current?.focus();
  }, [open, data, current, run === null, leaving]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!data || leaving) return;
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
        window.setTimeout(() => setErrors(bad.errors), fadeMs() + 20);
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
    requestAnimationFrame(() => document.getElementById('co-notes-choose')?.focus());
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
    requestAnimationFrame(() => document.getElementById('co-folder-change')?.focus());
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
      window.setTimeout(() => setErrors(bad.errors), fadeMs() + 20);
      return;
    }
    setStarting(true);
    setStartError(null);
    const r = await api()
      .startSetup(express ? toExpressAnswers(draft, data) : toAnswers(draft), pick.path)
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
    setStarting(false);
    if ('error' in r) {
      setStartError(/not writable|EACCES|EPERM|permission/i.test(r.error) ? t('createOrg.notWritable') : r.error);
      return;
    }
    runId.current = r.runId;
    setRun({ runId: r.runId, startedAt: Date.now() });
    setReplying(false);
    api().getSetupThread(r.runId).then((info) => info && dispatch({ type: 'thread-loaded', info })).catch(() => undefined);
    api().getSetupState(r.runId).then((s) => s && setSetupState(s)).catch(() => undefined);
  };
  const create = () => void begin();

  const retry = async () => {
    await stopRun();
    await begin();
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

  // ---- keys: Enter in a one-line field and Cmd+Enter anywhere mean Next
  const onKey = (e: KeyboardEvent) => {
    if (run || !ready || e.nativeEvent.isComposing) return;
    const el = e.target as HTMLElement;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      next();
    } else if (e.key === 'Enter' && el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'text') {
      e.preventDefault();
      next();
    }
  };

  const total = listed.length;
  const name = facts?.orgName ?? draft.name.trim() ?? '';
  const stepFolder = pick?.path ?? '';
  const todoCount = todos(express && data ? withExpressDefaults(draft, data) : draft).length;
  const showSteps = ready;
  const showList = ready && draft.mode !== null;
  const stage = currentStage({ ready, running: run !== null, phase: phase ?? null });

  let main;
  if (!ready) {
    main = prereq ? (
      <Prereqs
        orgId={null}
        prereq={prereq}
        signIn={signIn}
        pluginAction={null}
        pluginReady={data ? { ok: true, error: null } : installing ? { ok: false, error: null, installing: true } : prereqError ? { ok: false, error: prereqError.text, code: prereqError.code } : null}
        title={t('createOrg.prereqTitle')}
        subtitle={t('createOrg.prereqText')}
        onRecheck={checkPrereqs}
        onRetry={checkPrereqs}
      />
    ) : prereqError ? (
      <div className="prereqs">
        <h1>{t('createOrg.prereqTitle')}</h1>
        <p className="muted">{t('createOrg.prereqText')}</p>
        <ul className="checklist">
          <li>
            <span className="mark20 failed" role="img" aria-label={t('prereq.status.failed')}>
              <X size={12} strokeWidth={3} />
            </span>
            <div className="check-body">
              <PluginFailure message={t(pluginFailedKey('check'))} detail={prereqError.text} onRetry={checkPrereqs} />
            </div>
          </li>
        </ul>
        <div className="prereqs-foot">
          <span />
          <Button onClick={checkPrereqs}>{t('prereq.checkAgain')}</Button>
        </div>
      </div>
    ) : (
      <p className="muted" role="status">
        {t('createOrg.loading')}
      </p>
    );
  } else if (run && phase && facts) {
    if (phase === 'done') {
      main = <DoneView name={name} cosName={facts.cosName ?? t('cos.role')} folder={stepFolder} facts={facts} todoCount={todoCount} message={last} error={openError} opening={opening} onOpen={() => void open_()} onSend={send} skills={skillsData && onNotify ? { data: skillsData, onNotify, beforeConnect: registerOrg, orgId: newOrgId } : undefined} />;
    } else if (phase === 'failed') {
      main = <FailedView created={facts.orgYaml} text={failedText} answersFile={setupState?.answersFile ?? ''} folder={stepFolder} steps={runSteps(thread)} canRetry={folderUntouched(facts)} onRetry={() => void retry()} onBack={() => void backToSummary()} />;
    } else {
      main = <RunView name={name} phase={phase} startedAt={run.startedAt} facts={facts} thread={thread} message={last} permissions={permissions} onSend={send} onStop={() => setConfirm('stop')} />;
    }
  } else if (run) {
    main = (
      <RunView name={name} phase="working" startedAt={run.startedAt} facts={facts ?? { orgYaml: false, decisionRecord: false, state: false, settings: false, pluginEnabled: false, commit: null, orgName: null, cosName: null }} thread={thread} message={null} permissions={permissions} onSend={send} onStop={() => setConfirm('stop')} />
    );
  } else {
    const title = current === 'summary' || current === 'x-summary' ? t('createOrg.summaryTitle') : current === 'folder' ? t('createOrg.folderTitle') : t(stepLabelKey(current));
    main = (
      <div className={`co-step${leaving ? ' leaving' : ''}`} key={current}>
        {listed.includes(current) ? (
          <p className="co-stepcount" aria-live="polite">
            {t('createOrg.step', { n: stepNumber(listed, current), total })}
          </p>
        ) : null}
        <h2 className="co-title" tabIndex={-1} ref={titleRef}>
          {title}
        </h2>
        <p className="co-unlock">{t(stepUnlockKey(current))}</p>
        {current === 'folder' && <p className="co-intro">{t('createOrg.folderText')}</p>}
        {notes[current] && <Notice>{notes[current]}</Notice>}
        {current === 'folder' ? (
          <FolderStep pick={pick} error={startError} reposGiven={draft.repos.mode === 'list' && draft.repos.items.length > 0} onChoose={() => void chooseFolder()} />
        ) : current === 'existing' ? (
          <ExistingStep mode={draft.notes.mode} path={draft.notes.path} problem={notesProblem} errors={errors} onChoose={() => void chooseNotes()} onNone={skipNotes} />
        ) : (
          <CreateOrgStep step={current} draft={draft} data={data} errors={errors} update={current === 'mode' ? chooseMode : update} changePurpose={changePurpose} onEdit={editFromSummary} />
        )}
      </div>
    );
  }

  const atStart = current === steps[0];
  return (
    <>
    <div ref={ref} className="co-view" data-state={state} role="dialog" aria-modal="true" aria-label={t('createOrg.title')} tabIndex={-1}>
      <header className="co-strip">
        <BackButton onClick={requestClose} />
        <h2>{t('createOrg.title')}</h2>
      </header>
      <StageBar current={stage} />
      <div className="co-body">
        {showList && <StepList steps={listed} current={current} done={done} attention={failedStep && !attention.includes(failedStep) ? [...attention, failedStep] : attention} visited={visited} frozen={run !== null} onGo={(s) => { setFromSummary(false); go(s); }} />}
        <div className="co-main" ref={mainRef} onKeyDown={onKey}>
          <div className={`co-col${showList ? '' : ' alone'}`}>{main}</div>
        </div>
      </div>
      <span className="sr-only" aria-live="polite" key={announce.n}>
        {announce.text}
      </span>
      {showSteps && !run && (
        <footer className="co-foot">
          <div className="co-foot-inner">
            {!atStart || fromSummary ? <Button onClick={back}>{t('createOrg.back')}</Button> : <span />}
            <Button variant="primary" loading={starting} loadingLabel={t('createOrg.starting')} onClick={next}>
              {t(nextLabelKey(current, fromSummary))}
            </Button>
          </div>
        </footer>
      )}
    </div>
      <Modal open={confirm === 'discard'} onClose={() => setConfirm(null)} label={t('createOrg.discardTitle')} role="alertdialog">
        <h2>{t('createOrg.discardTitle')}</h2>
        <p>{t('createOrg.discardText')}</p>
        <div className="row end">
          <Button variant="primary" onClick={() => setConfirm(null)}>
            {t('createOrg.keepEditing')}
          </Button>
          <Button
            onClick={() => {
              setConfirm(null);
              onClose();
            }}
          >
            {t('createOrg.discard')}
          </Button>
        </div>
      </Modal>
      <Modal open={confirm === 'stop'} onClose={() => setConfirm(null)} label={t('createOrg.stopTitle')} role="alertdialog">
        <h2>{t('createOrg.stopTitle')}</h2>
        <p>{t('createOrg.stopText', { folder: stepFolder })}</p>
        <div className="row end">
          <Button variant="primary" onClick={() => setConfirm(null)}>
            {t('createOrg.keepGoing')}
          </Button>
          <Button onClick={() => void backToSummary()}>{t('createOrg.stop')}</Button>
        </div>
      </Modal>
    </>
  );
}
