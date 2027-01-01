import { useEffect, useState } from 'react';
import { Button, FormField, TextInput } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { SignInState } from '../shared/types';
import { api } from './api';

/** The field for the code the sign-in page can show. Drawn once Claude Code has asked for it. */
export function SignInCode({ status }: { status: SignInState['codeStatus'] }) {
  const [code, setCode] = useState('');
  const sent = status === 'sent';
  useEffect(() => {
    if (sent) setCode('');
  }, [sent]);
  return (
    <form
      className="signin-code"
      onSubmit={(e) => {
        e.preventDefault();
        if (!sent) void api().submitSignInCode(code);
      }}
    >
      <FormField label={t('prereq.signIn.code')} error={status === 'badFormat' ? t('prereq.signIn.codeBad') : undefined}>
        {(control) => (
          // The data attributes keep password managers away: this is a one-time code.
          <TextInput {...control} variant="code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other" />
        )}
      </FormField>
      <div>
        <Button type="submit" size="sm" loading={sent}>
          {sent ? t('prereq.signIn.codeChecking') : t('prereq.signIn.codeContinue')}
        </Button>
      </div>
    </form>
  );
}
