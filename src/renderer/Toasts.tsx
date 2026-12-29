import { useMemo } from 'react';
import { ToastStack, type ToastData } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { Notice } from './logic';
import { TOAST_MS } from './ui/timers';

export { TOAST_MS };

/** The toast region: every notice is one package toast; its button (Undo, or the chat link) is the toast's action and the toast goes after it. */
export function Toasts({ notices, onDone, onAction }: { notices: Notice[]; onDone(id: number): void; onAction?(notice: Notice): void }) {
  const toasts = useMemo<ToastData[]>(
    () =>
      notices.map((n) => ({
        id: String(n.id),
        tone: n.tone ?? 'plain',
        text: n.text,
        duration: n.durationMs ?? TOAST_MS,
        ...(n.action && onAction ? { actionLabel: n.action.label, onAction: () => onAction(n) } : {}),
        // A toast that goes to a chat is also pressable as a whole; its open button is named like the action.
        ...(n.action?.kind === 'focus-cos' && onAction ? { onOpen: () => onAction(n), openLabel: n.action.label } : {}),
      })),
    [notices, onAction],
  );
  return <ToastStack toasts={toasts} onDismiss={(id) => onDone(Number(id))} label={t('toast.region')} dismissLabel={t('toast.dismiss')} />;
}
