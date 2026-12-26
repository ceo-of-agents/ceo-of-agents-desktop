// What a result's card says and does, from what the main process knows of the file. Pure.
import type { IconName, ResultCardStatus } from '@ceo-of-agents/design-system';
import { sizeText } from '../shared/attachments';
import { formatDayMonth, formatTime } from '../shared/format';
import type { ResultKind } from '../shared/results';
import { t } from '../shared/strings';
import type { ResultView } from '../shared/types';

/** What a press does: show it beside the chat, hand it to the default app, or show it in its folder. */
export type ResultAction = 'panel' | 'app' | 'reveal';

export function resultAction(view: ResultView, pages: boolean): ResultAction | null {
  if (view.state === 'missing' || view.state === 'outside') return null;
  if (view.opens === 'panel') return view.kind === 'page' && !pages ? 'reveal' : 'panel';
  if (view.opens === 'app') return 'app';
  return view.opens === 'folder' ? 'reveal' : null;
}

export const resultIcon = (kind: ResultKind): IconName => (kind === 'document' ? 'file-text' : kind === 'picture' ? 'image' : 'file');

export const resultMeta = (kind: ResultKind, name: string): string => t('result.by', { kind: t(`result.kind.${kind}`), name });

export const revealLabel = (windows: boolean): string => t(windows ? 'skills.reveal.win' : 'skills.reveal.mac');

/** "last changed at 10:46", with the date when not today, as it reads after the maker's name. */
export function changedText(changedAt: string, now: Date): string {
  const at = new Date(changedAt);
  if (Number.isNaN(at.getTime())) return '';
  const today = at.toDateString() === now.toDateString();
  return today ? t('result.updated', { time: formatTime(at) }) : t('result.updatedOn', { date: formatDayMonth(at, 'long', at.getFullYear() !== now.getFullYear()) });
}

/** "Last changed at 10:46", on its own. */
export function changedNote(changedAt: string, now: Date): string {
  const text = changedText(changedAt, now);
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

export interface ResultCardFacts {
  status: ResultCardStatus;
  note?: string;
  excerpt?: string;
  action: ResultAction | null;
  /** The accessible name of the title button. */
  openLabel?: string;
}

export function resultCardFacts(
  view: ResultView,
  o: { pages: boolean; current: boolean; /** The version last shown beside the chat, null when never. */ seen: string | null; windows: boolean; now: Date },
): ResultCardFacts {
  const action = resultAction(view, o.pages);
  const words = action === 'panel' ? t('result.open') : action === 'app' ? t('result.opensOutside') : revealLabel(o.windows);
  const facts = (status: ResultCardStatus, note?: string, excerpt?: string): ResultCardFacts => ({
    status,
    action,
    ...(note ? { note } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(action ? { openLabel: t('result.openTitle', { title: view.title, action: words }) } : {}),
  });
  switch (view.state) {
    case 'outside':
      return facts('outside', t('result.error.outside'));
    case 'missing':
      return facts('not-found', t('result.error.missing'));
    case 'tooLarge':
      return facts('too-large', t('result.error.tooLarge', { size: sizeText(view.size ?? 0) }));
    case 'unreadable':
      return facts('not-found', t('result.error.unreadable'));
    case 'empty':
      return facts('default', t('result.error.empty'));
  }
  if (o.current) return facts('open', t('result.isOpen'));
  if (action === 'panel' && o.seen && view.changedAt && o.seen !== view.changedAt) return facts('changed', changedNote(view.changedAt, o.now));
  if (action === 'app') return facts('external', t('result.opensOutside'));
  if (action === 'reveal') return facts('default', revealLabel(o.windows));
  return facts('default', undefined, view.excerpt);
}
