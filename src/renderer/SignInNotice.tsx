// A view that needs a sign-in: what is missing, the button, the help of a running or failed sign-in, and a callback once
// the person is signed in. With no Claude Code found there is nothing to sign in with, so it offers the install instead.
import { useContext, useEffect, useRef } from 'react';
import { Banner } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import { api } from './api';
import { BlockedContext } from './blocked-context';
import { prereqChecklist, type CheckAction } from './prereq-checklist';
import { PrereqFixProgress } from './PrereqFixProgress';
import { signInKey } from './requirements-logic';
import { SignInHelp } from './SignInHelp';

interface Props {
  /** What the view cannot do. */
  text: string;
  /** The button is the view's main one (a view with no other filled button). */
  primary?: boolean;
  /** The view covers the top banner: the help and progress are drawn here even while the banner has them. */
  covers?: boolean;
  onSignedIn(): void;
}

export function SignInNotice({ text, primary, covers, onSignedIn }: Props) {
  const b = useContext(BlockedContext);
  const signIn = b?.signIn ?? { running: false, error: null };
  const prereq = b?.prereq ?? null;
  const install = prereq && !prereq.claude.path ? prereqChecklist({ ...b!, prereq, update: { running: b!.update.updating || b!.updateRunning, run: b!.update.run } }) : null;
  const claude = install?.checks.find((c) => c.id === 'claude');
  const view = install?.installs.find((i) => i.id === 'claude')?.view;

  const done = useRef(onSignedIn);
  done.current = onSignedIn;
  /** One call for each sign-in, whichever of the two signs of it comes first. */
  const told = useRef(false);
  const tell = () => {
    if (told.current) return;
    told.current = true;
    done.current();
  };
  const signedIn = prereq?.signedIn;
  const before = useRef(signedIn);
  useEffect(() => {
    // A check that answers late (unknown, then signed in) is no sign-in: it may be the answer from before the refusal.
    if (signedIn === true && before.current === false) tell();
    if (typeof signedIn === 'boolean') before.current = signedIn;
  }, [signedIn]);
  // A sign-in that ended with no error: also when the app believed it was signed in already. The check is asked for first,
  // so that a view reading again does not find the old answer.
  const ran = useRef(signIn.running);
  useEffect(() => {
    const was = ran.current;
    ran.current = signIn.running;
    if (signIn.running) told.current = false;
    else if (was && !signIn.error && !signIn.cancelled) {
      void api()
        .checkPrereqs(b?.orgId ?? null, true)
        .then((status) => {
          if (status.signedIn === true) tell();
        })
        .catch(() => undefined);
    }
  }, [signIn.running, signIn.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const action: CheckAction | undefined = install
    ? claude?.fix
    : { label: t(signInKey(signIn)), loadingLabel: t('prereq.signIn.signingIn'), loading: signIn.running, run: () => void api().signIn() };
  const label = action && (action.loading && action.loadingLabel ? action.loadingLabel : action.label);
  const button = action ? (primary ? { primaryLabel: label, onPrimary: action.run, primaryBusy: action.loading } : { actionLabel: label, onAction: action.run, actionBusy: action.loading }) : {};
  // The banner has the help only while the check says there is no sign-in.
  const here = covers || !b?.banner || signedIn === true;
  return (
    <div className="signin-notice">
      <Banner tone="neutral" {...button}>
        {install ? (claude?.short ?? text) : text}
      </Banner>
      {here && !install ? <SignInHelp signIn={signIn} /> : null}
      {here && view ? <PrereqFixProgress view={view} heading={t('prereqFix.claude.failed')} /> : null}
    </div>
  );
}
