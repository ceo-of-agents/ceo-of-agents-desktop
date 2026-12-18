import { ConfirmDialog } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import type { CloseChoice } from './logic';

interface Props {
  open: boolean;
  persona: string;
  cosName: string;
  /** A turn is running: closing stops it. */
  busy: boolean;
  onChoose(choice: CloseChoice): void;
}

/**
 * Asked when the user closes a department chat that has not handed over (the x and Cmd+W): the package's choice dialog. Hand over is the
 * primary choice and takes the first focus; Escape, a click outside and Cancel all cancel.
 */
export function CloseChatDialog({ open, persona, cosName, busy, onChoose }: Props) {
  return (
    <ConfirmDialog
      open={open}
      variant="choice"
      title={t('tab.closeDialog.title', { persona })}
      confirmLabel={t('tab.closeDialog.handOver', { cosName })}
      onConfirm={() => onChoose('handover')}
      alternativeLabel={t('tab.closeDialog.withoutHandover')}
      onAlternative={() => onChoose('close')}
      cancelLabel={t('tab.closeDialog.cancel')}
      onCancel={() => onChoose('cancel')}
    >
      {t('tab.closeDialog.text', { persona, cosName })}
      {busy && ` ${t('tab.closeDialog.busy')}`}
    </ConfirmDialog>
  );
}
