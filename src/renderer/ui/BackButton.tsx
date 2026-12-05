import { t } from '../../shared/strings';
import { ArrowLeft } from '../icons';
import { Button } from './Button';

/**
 * The control that leaves a full-window view (Settings, Create a new org, the "Waiting on you" focus view): an arrow and
 * the word "Back", never a bare X that reads like the window's close button. It sits at the start of the view's top strip.
 */
export function BackButton({ onClick, label }: { onClick(): void; /** Another word than "Back to app" (the Skills detail says "All skills"). */ label?: string }) {
  return (
    <Button variant="quiet" small className="back-btn" icon={<ArrowLeft size={14} />} onClick={onClick}>
      {label ?? t('view.back')}
    </Button>
  );
}
