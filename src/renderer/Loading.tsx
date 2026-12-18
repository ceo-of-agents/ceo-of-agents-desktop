import { LoadingView } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import { useDelayed } from './ui/hooks';

/** Loading an org (7): the layout stays; the package's skeleton shapes show after 300 ms, so a quick load never flashes them. This is the centre column; the top bar and the side panel's placeholders are the frame's other slots. `showMark`: the first load of the app draws the logo mark above the shapes. */
export function Loading({ showMark = false }: { showMark?: boolean }) {
  const show = useDelayed(true);
  return show ? (
    <div className="loading-slot">
      <LoadingView layout="thread" label={t('loading')} showMark={showMark} />
    </div>
  ) : null;
}

/** The side panel's placeholders while an org loads (the centre column already says "Loading"). */
export function LoadingSide() {
  const show = useDelayed(true);
  return show ? (
    <div className="loading-side" aria-hidden="true">
      <LoadingView layout="side-panel" label={t('loading')} />
    </div>
  ) : null;
}
