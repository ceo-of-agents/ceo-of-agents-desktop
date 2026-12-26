// A result over the whole window: the design system's `ResultFullView` around the same content as the side area. A page is the
// same native view, not loaded again: `ResultPage` places it here once the layer has faded in, and hides it as soon as it closes.
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { ResultFullView, type ResultPreviewMessage } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import { isMac } from './platform';
import { ResultBody } from './ResultBody';
import type { ResultShownContent } from './result-content-store';
import type { ResultAddress } from './result-panel';

export interface ResultFullShown {
  address: ResultAddress;
  kind: 'document' | 'page';
  title: string;
  meta: string;
  actions: ReactNode;
  banner?: ReactNode;
  /** In place of the content. */
  message?: ResultPreviewMessage;
  content: ResultShownContent | null;
  /** The isolated page has loaded: it can be placed. */
  pageReady: boolean;
  newVersion: boolean;
  onUpdate(): void;
}

interface Props {
  open: boolean;
  /** Null once nothing is shown: the last one stays while the view fades out. */
  shown: ResultFullShown | null;
  onClose(): void;
  bodyRef: RefObject<HTMLDivElement>;
  returnFocus: RefObject<HTMLElement>;
  fallbackFocus: RefObject<HTMLElement>;
}

export function ResultFull({ open, shown, onClose, bodyRef, returnFocus, fallbackFocus }: Props) {
  // The fade is over: only then is a page shown.
  const [opened, setOpened] = useState(false);
  if (!open && opened) setOpened(false);
  const last = useRef(shown);
  if (open) last.current = shown;
  const now = last.current;
  if (!now) return null;

  const { kind, address, content, title } = now;
  const common = {
    open,
    title,
    meta: now.meta,
    actions: now.actions,
    banner: now.banner,
    status: now.message ? ('message' as const) : ('ready' as const),
    message: now.message,
    closeLabel: t('images.lightbox.close'),
    closeShortcut: 'Esc',
    windowButtonsInset: isMac(),
    onClose,
    onOpened: () => setOpened(true),
    bodyRef,
    returnFocus,
    fallbackFocus,
  };
  const children = content && (
    <ResultBody content={content} title={title} wide page={{ address, ready: open && opened && now.pageReady, covered: false }} />
  );
  return kind === 'page' ? (
    <ResultFullView
      {...common}
      kind="page"
      isolated={t('result.isolated')}
      newVersion={now.newVersion ? t('result.newVersion') : undefined}
      updateLabel={t('result.update')}
      onUpdate={now.onUpdate}
    >
      {children}
    </ResultFullView>
  ) : (
    <ResultFullView {...common} kind="document">
      {children}
    </ResultFullView>
  );
}
