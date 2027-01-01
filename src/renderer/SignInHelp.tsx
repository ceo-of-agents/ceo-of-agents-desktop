// What the sign-in row of Get ready and the banner of an open org show while a sign-in runs or after it failed: the page in
// the browser first, then the second way, in a window of the system, for a page that shows a code. The only place on these
// two screens that names a terminal. There is no field for the code: the app never sees it.
import { useState } from 'react';
import { Banner, Button, CommandBox, Disclosure } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { SignInState } from '../shared/types';
import { api } from './api';
import { commandBox } from './command-box';
import { isWindows } from './platform';

/** The command to run by hand, with its own button that opens an empty window. */
function ByHand({ command, windows }: { command: string; windows: boolean }) {
  const open = t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal');
  return (
    <>
      <p>{t(windows ? 'prereq.signIn.fallbackHowWindows' : 'prereq.signIn.fallbackHow', { open })}</p>
      <CommandBox {...commandBox(command, windows)} />
    </>
  );
}

export function SignInHelp({ signIn }: { signIn: SignInState }) {
  const [asked, setAsked] = useState(false);
  const windows = isWindows();
  const system = (key: string) => t(windows ? `${key}Windows` : key);
  const inWindow = signIn.mode === 'terminal';
  const open = inWindow || asked || !!signIn.again;
  const again = { again: t('prereq.signIn.again') };

  const retry = <Button size="sm" variant="quiet" onClick={() => void api().retrySignIn()}>{t('prereq.signIn.again')}</Button>;
  const cancel = <Button size="sm" variant="ghost" onClick={() => void api().cancelSignIn()}>{t('prereq.cancel')}</Button>;

  // An error while it runs: the window did not open, and the app watches for the command run by hand.
  if (signIn.error) {
    return (
      <div className="signin-help">
        <Banner tone="danger">{signIn.error}</Banner>
        {signIn.command ? <ByHand command={signIn.command} windows={windows} /> : null}
        {signIn.running ? (
          <>
            <p>{t('prereq.signIn.noPasteInWindow')}</p>
            <div className="signin-help__actions">
              {retry}
              {cancel}
            </div>
          </>
        ) : null}
      </div>
    );
  }
  if (!signIn.running) return null;

  const start = system('prereq.signIn.startWindow');
  const steps = [
    ...(inWindow ? [] : [t('prereq.signIn.step.start', { start })]),
    system('prereq.signIn.step.window'),
    t('prereq.signIn.step.page'),
    t('prereq.signIn.step.copy'),
    system('prereq.signIn.step.paste'),
    t('prereq.signIn.step.done'),
  ];
  return (
    <div className="signin-help">
      <p>{inWindow ? system('prereq.signIn.inWindow') : t('prereq.signIn.browser', again)}</p>
      <div className="signin-help__actions">
        {retry}
        {open ? null : <Button size="sm" variant="quiet" onClick={() => setAsked(true)}>{t('prereq.signIn.codeShown')}</Button>}
        {cancel}
      </div>
      {open ? (
        <>
          <p>{inWindow ? t('prereq.signIn.noPasteInWindow') : t('prereq.signIn.noPaste', again)}</p>
          {inWindow ? null : <p>{t('prereq.signIn.steps')}</p>}
          <ol>
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {inWindow ? null : <Button size="sm" variant="quiet" onClick={() => void api().startSignInInTerminal()}>{start}</Button>}
          {signIn.command ? (
            <Disclosure label={t('prereq.signIn.fallback')}>
              <ByHand command={signIn.command} windows={windows} />
            </Disclosure>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
