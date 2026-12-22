// The design system's CommandBox with the app's copy, clipboard and terminal, and the two helpers that go with it.
import type { MouseEvent, ReactNode } from 'react';
import { CommandBox, Disclosure, type CommandBoxProps } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import { api } from './api';
import { writeClipboard } from './copy-logic';

export const commandBox = (command: string, windows: boolean): CommandBoxProps => ({
  command,
  copyLabel: t('req.claude.copyCommand'),
  copiedLabel: t('prereq.plugin.copied'),
  copyFailedLabel: t('copy.failed'),
  terminalLabel: t(windows ? 'prereq.signIn.openTerminalWindows' : 'prereq.signIn.openTerminal'),
  onOpenTerminal: () => void api().openTerminal(),
  onCopy: writeClipboard,
});

/** The raw output of something that failed: a code block with its own copy button. */
export function OutputBox({ text }: { text: string }) {
  return <CommandBox command={text} copyLabel={t('prereq.plugin.copyDetails')} copiedLabel={t('prereq.plugin.copied')} copyFailedLabel={t('copy.failed')} onCopy={writeClipboard} />;
}

/** The raw reason behind "Show details". */
export function Details({ detail }: { detail: string }) {
  return (
    <Disclosure label={t('req.plugin.showDetails')}>
      <OutputBox text={detail} />
    </Disclosure>
  );
}

/** The app's windows deny new windows, so a link drawn by the design system is opened in the browser through the app instead. */
export function OpenLinks({ children }: { children: ReactNode }) {
  const open = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as HTMLElement).closest('a[href]')?.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    void api().openExternal(href);
  };
  return <div onClick={open}>{children}</div>;
}
