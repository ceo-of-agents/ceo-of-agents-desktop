import { useState } from 'react';
import { t } from '../shared/strings';
import { api } from './api';
import { writeClipboard } from './copy-logic';
import { isWindows } from './platform';
import { Button } from './ui/Button';

/** A Terminal command to run by hand: the command, "Copy command" and "Open Terminal". */
export function CommandFix({ command }: { command: string }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <>
      <code className="req-command">{command}</code>
      <div className="check-actions">
        <Button small onClick={() => void writeClipboard(command).then((ok) => setCopied(ok ? 'copied' : 'failed'))}>
          {t(copied === 'copied' ? 'prereq.plugin.copied' : copied === 'failed' ? 'copy.failed' : 'req.claude.copyCommand')}
        </Button>
        <Button small variant="quiet" onClick={() => void api().openTerminal()}>{t(isWindows() ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal')}</Button>
      </div>
    </>
  );
}
